import { filterByAccess } from '../utils/entryAccess.js';
import { getFmsLayout } from '../utils/fmsLayout.js';
import { toViewUrl } from '../utils/driveUrl.js';

/**
 * API Service for Pete Cash Management System
 * 
 * Adapts to the generic Apps Script backend (fetch raw sheets, send rowData arrays)
 * Also includes local storage mock fallback.
 */

const APPSCRIPT_URL = (import.meta.env.VITE_APPSCRIPT_URL || "https://script.google.com/macros/s/AKfycbzfsDq0UaJ81eXDVzQ9Qn9rHiyqTovbGqsZOJQRdWbSscRH0_XiTu3A-H3L7QY3lliJBQ/exec").trim();
// One request per approval/verification. A deployment without updateCells answers
// "Unknown action" and we fall back to cell-by-cell writes. Set 'false' to disable.
const FMS_BATCH_UPDATES = import.meta.env.VITE_FMS_BATCH_UPDATES !== 'false';

const MOCK_STORAGE_KEY_ENTRIES = "pete_cash_entries";
const MOCK_STORAGE_KEY_USERS = "pete_cash_users";
const MOCK_STORAGE_KEY_MASTER = "pete_cash_master";

function initMockData() {
  if (!localStorage.getItem(MOCK_STORAGE_KEY_USERS)) {
    localStorage.setItem(MOCK_STORAGE_KEY_USERS, JSON.stringify([
      { email: "admin@pete.com", name: "System Admin", role: "Admin", status: "Active", createdAt: new Date().toISOString() }
    ]));
  }
  if (!localStorage.getItem(MOCK_STORAGE_KEY_ENTRIES)) {
    localStorage.setItem(MOCK_STORAGE_KEY_ENTRIES, JSON.stringify([]));
  }

  // Clear legacy mock master data if present
  try {
    const cachedMaster = JSON.parse(localStorage.getItem(MOCK_STORAGE_KEY_MASTER) || "[]");
    if (Array.isArray(cachedMaster) && cachedMaster.some(item => item.groupHead === "Fuel" || item.groupHead === "Repair Crane")) {
      localStorage.removeItem(MOCK_STORAGE_KEY_MASTER);
    }
  } catch (e) {
    localStorage.removeItem(MOCK_STORAGE_KEY_MASTER);
  }

  if (!localStorage.getItem(MOCK_STORAGE_KEY_MASTER)) {
    localStorage.setItem(MOCK_STORAGE_KEY_MASTER, JSON.stringify([]));
  }
}
initMockData();

/* ==========================================================================
   HELPERS
   ========================================================================== */
function getLocal(key) { return JSON.parse(localStorage.getItem(key) || "[]"); }
function setLocal(key, data) {
  // The local copy is only a convenience; a full browser storage must not break loading.
  try { localStorage.setItem(key, JSON.stringify(data)); } catch (e) { console.warn('Local copy not saved:', e); }
}

// Apps Script returns the whole sheet on every GET, so reuse a recent download
// (and share one in-flight request) instead of re-fetching on every page/navigation.
const SHEET_CACHE_TTL_MS = 60 * 1000;
const sheetCache = new Map(); // sheetName -> { rows, at }
const sheetInflight = new Map(); // sheetName -> Promise
const sheetWrites = new Map(); // sheetName -> number of writes, to discard reads that started before one
let lastFmsRows = null; // last FMS download; used only for column positions and PT No
const unsupportedActions = new Set(); // actions the deployed Apps Script does not know

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    if (response.ok === false) throw new Error(`Server returned HTTP ${response.status}. Please refresh and check the entry.`);
    return text;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Server response timed out. Save status is unconfirmed; refresh and check the entry before submitting again.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function invalidateSheetCache(sheetName) {
  sheetCache.delete(sheetName);
  sheetInflight.delete(sheetName);
  sheetWrites.set(sheetName, (sheetWrites.get(sheetName) || 0) + 1);
}

async function fetchSheetData(sheetName, { force = false } = {}) {
  const cached = sheetCache.get(sheetName);
  if (!force && cached && Date.now() - cached.at < SHEET_CACHE_TTL_MS) return cached.rows;
  if (sheetInflight.has(sheetName)) return sheetInflight.get(sheetName);

  const writesBefore = sheetWrites.get(sheetName);
  const request = fetchSheetDataFresh(sheetName)
    .then(rows => {
      // A save happened while downloading: this copy may be older than the sheet.
      if (sheetWrites.get(sheetName) !== writesBefore) return fetchSheetData(sheetName, { force: true });
      if (rows) sheetCache.set(sheetName, { rows, at: Date.now() });
      return rows;
    })
    .finally(() => { if (sheetInflight.get(sheetName) === request) sheetInflight.delete(sheetName); });
  sheetInflight.set(sheetName, request);
  return request;
}

async function fetchSheetDataFresh(sheetName) {
  if (!APPSCRIPT_URL) {
    console.warn("APPSCRIPT_URL is not set in .env!");
    return null;
  }
  try {
    const cleanUrl = APPSCRIPT_URL.trim();
    const url = new URL(cleanUrl);
    url.searchParams.append("sheet", sheetName);
    const text = await fetchWithTimeout(url.toString(), { method: "GET", redirect: "follow" });
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      console.error(`Apps Script returned non-JSON response for sheet '${sheetName}'. Please ensure Apps Script deployment access is set to 'Anyone'. Snippet:`, text.substring(0, 200));
      return null;
    }
    if (!json.success) {
      console.warn(`Apps Script error for sheet '${sheetName}':`, json.error);
      return null;
    }
    if (sheetName === 'FMS') lastFmsRows = json.data;
    return json.data;
  } catch (err) {
    console.warn(`Failed to fetch sheet '${sheetName}':`, err);
    return null;
  }
}

async function postGeneric(action, sheetName, payload = {}) {
  if (!APPSCRIPT_URL) return { success: true };
  try {
    const cleanUrl = APPSCRIPT_URL.trim();
    const url = new URL(cleanUrl);
    url.searchParams.append("action", action);
    url.searchParams.append("sheetName", sheetName);
    
    if (payload.rowIndex) url.searchParams.append("rowIndex", payload.rowIndex);
    if (payload.columnIndex) url.searchParams.append("columnIndex", payload.columnIndex);
    if (payload.value !== undefined && payload.value !== null) url.searchParams.append("value", payload.value);

    const formData = new URLSearchParams();
    if (payload.rowData) formData.append("rowData", payload.rowData);
    if (payload.rowsData) formData.append("rowsData", payload.rowsData);
    if (payload.cells) formData.append("cells", JSON.stringify(payload.cells));
    if (payload.expectPtNo) formData.append("expectPtNo", payload.expectPtNo);

    const text = await fetchWithTimeout(url.toString(), {
      method: "POST",
      body: formData
    });
    invalidateSheetCache(sheetName);
    try {
      const result = JSON.parse(text);
      return typeof result?.success === 'boolean' ? result : { success: false, unconfirmed: true, error: 'Invalid server response. Refresh and check the entry before submitting again.' };
    } catch (e) {
      return { success: false, unconfirmed: true, error: 'Server did not confirm the save. Check Apps Script deployment access and refresh the entry before submitting again.' };
    }
  } catch (err) {
    console.warn(`Apps Script POST failed for ${action}`, err);
    return { success: false, unconfirmed: true, error: err.message };
  } finally {
    // A lost response can still mean the server wrote successfully.
    invalidateSheetCache(sheetName);
  }
}

function isUnknownAction(result, action) {
  return new RegExp(`^(?:Error:\\s*)?Unknown action:\\s*${action}\\s*$`, 'i').test(String(result.error || '').trim());
}

// A response can be lost after the server saved. Read only; never repeat the write.
async function confirmSave(result, rows, layout, rowIndex, cells) {
  if (!result.unconfirmed) return result;
  const savedRows = await fetchSheetDataFresh('FMS');
  const savedLayout = getFmsLayout(savedRows);
  const savedRow = savedRows?.[rowIndex - 1];
  if (!savedLayout || !savedRow) return result;
  const sameEntry = ['PT No', 'Timestamp', 'Name'].every(name => {
    const beforeCol = layout.column(name);
    const afterCol = savedLayout.column(name);
    return beforeCol && afterCol && String(rows[rowIndex - 1][beforeCol - 1] ?? '') === String(savedRow[afterCol - 1] ?? '');
  });
  const confirmed = sameEntry && cells.every(([name, expected]) => {
    const col = savedLayout.column(name);
    if (!col) return false;
    const actual = savedRow[col - 1];
    if (String(actual ?? '') === String(expected)) return true;
    if (name === 'Actual 1' || name === 'Actual 2') {
      const expectedTime = new Date(expected).getTime();
      return Number.isFinite(expectedTime) && new Date(actual).getTime() === expectedTime;
    }
    return false;
  });
  return confirmed ? { success: true, confirmedAfterError: true } : result;
}

// Send only the cells owned by this action. Older deployed backends may write
// entire update rows, including empty placeholders over sheet formulas.
async function updateFmsCells(rowIndex, cells, freshRows = null) {
  // Fast path: one request, no sheet download first. Apps Script itself checks
  // that the row still has this PT No and each column still has this header.
  const checked = 'updateCellsChecked';
  if (!freshRows && FMS_BATCH_UPDATES && !unsupportedActions.has(checked) && lastFmsRows) {
    const known = lastFmsRows;
    const knownLayout = getFmsLayout(known);
    const ptColumn = knownLayout?.column('PT No');
    const ptNo = ptColumn ? String(known[rowIndex - 1]?.[ptColumn - 1] || '').trim() : '';
    const payloadCells = ptNo ? cells.map(([name, value]) => ({ columnIndex: knownLayout.column(name), name, value })) : [];
    if (ptNo && rowIndex > knownLayout.headerIndex + 1 && payloadCells.every(cell => cell.columnIndex)) {
      const result = await postGeneric(checked, 'FMS', { rowIndex, expectPtNo: ptNo, cells: payloadCells });
      if (result.success) return result;
      if (result.unconfirmed) return confirmSave(result, known, knownLayout, rowIndex, cells);
      if (!isUnknownAction(result, checked)) return result;
      unsupportedActions.add(checked);
    }
  }
  const rows = freshRows || await fetchSheetDataFresh('FMS');
  const layout = getFmsLayout(rows);
  if (!layout || !Number.isInteger(rowIndex) || rowIndex <= layout.headerIndex + 1 || !rows[rowIndex - 1]) {
    return { success: false, error: 'Entry or sheet headers not found. Refresh and try again.' };
  }
  const allowed = new Set(['Debit Amount', 'Credit Amount', 'HOD Name', 'Remark 1', 'Actual 1', 'Status', 'Actual 2', 'Remark 2']);
  const resolved = cells.map(([name, value]) => [allowed.has(name) ? layout.column(name) : 0, value]);
  // Resolve every column before the first write. Missing/duplicate headers must
  // stop the action, never fall back onto a Planned/Delay or another input cell.
  if (resolved.some(([columnIndex]) => !columnIndex)) {
    return { success: false, error: 'Required FMS columns are missing or duplicated. Check the sheet headers.' };
  }
  const confirmUncertainSave = result => confirmSave(result, rows, layout, rowIndex, cells);
  if (FMS_BATCH_UPDATES) {
    const batch = await postGeneric('updateCells', 'FMS', {
      rowIndex, cells: resolved.map(([columnIndex, value]) => ({ columnIndex, value }))
    });
    // Retry only explicit unsupported-action errors, never ambiguous saves.
    if (batch.success || !isUnknownAction(batch, 'updateCells')) return confirmUncertainSave(batch);
  }
  for (const [columnIndex, value] of resolved) {
    const name = cells.find(([cellName]) => layout.column(cellName) === columnIndex)?.[0];
    // A full approval already has the requested amount; avoid a redundant
    // server execution, while still persisting changed partial amounts first.
    if ((name === 'Debit Amount' || name === 'Credit Amount') &&
        Number(rows[rowIndex - 1][columnIndex - 1]) === Number(value)) continue;
    const result = await postGeneric('updateCell', 'FMS', { rowIndex, columnIndex, value });
    if (!result.success) return confirmUncertainSave(result);
  }
  return { success: true };
}

/* ==========================================================================
   MAPPERS
   ========================================================================== */
function mapRowsToEntries(rows) {
  if (!rows || rows.length === 0) return [];
  
  // Find which row actually contains the table headers (real header is row 6 in the sheet)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const rowStr = (rows[i] || []).join(" ").toLowerCase();
    if (rowStr.includes("date") || rowStr.includes("firm") || rowStr.includes("debit") || rowStr.includes("reason")) {
      headerIdx = i;
      break;
    }
  }

  const cleanHeaders = rows[headerIdx].map(h => h ? h.toString().toLowerCase().replace(/[^a-z0-9]/g, "") : "");
  
  let tsIdx = cleanHeaders.findIndex(h => h.includes("time"));
  let nameIdx = cleanHeaders.findIndex(h => (h === "name" || h.includes("username")) && !h.includes("person") && !h.includes("firm"));
  let dateIdx = cleanHeaders.findIndex(h => h.includes("date"));
  let deptIdx = cleanHeaders.findIndex(h => h.includes("dept"));
  let debitIdx = cleanHeaders.findIndex(h => h.includes("debit") || h.includes("outgoing"));
  let creditIdx = cleanHeaders.findIndex(h => h.includes("credit") || h.includes("incoming"));
  let ghIdx = cleanHeaders.findIndex(h => h.includes("group"));
  let firmIdx = cleanHeaders.findIndex(h => h.includes("firm"));
  let reasonIdx = cleanHeaders.findIndex(h => h.includes("reason") || h.includes("desc"));
  let personIdx = cleanHeaders.findIndex(h => h.includes("person") || h.includes("given"));
  let photoIdx = cleanHeaders.findIndex(h => h.includes("photo") || h.includes("image"));
  let balIdx = cleanHeaders.findIndex(h => h.includes("balance") || h.includes("running"));
  let remarkIdx = cleanHeaders.findIndex(h => h.includes("remark"));
  let ptIdx = cleanHeaders.findIndex(h => h === "ptno");

  // Fallbacks if exact headers missing matching exact sheet order
  if (tsIdx === -1) tsIdx = 0;
  if (nameIdx === -1) nameIdx = 1;
  if (dateIdx === -1) dateIdx = 2;
  if (deptIdx === -1) deptIdx = 3;
  if (debitIdx === -1) debitIdx = 4;
  if (creditIdx === -1) creditIdx = 5;
  if (ghIdx === -1) ghIdx = 6;
  if (firmIdx === -1) firmIdx = 7;
  if (reasonIdx === -1) reasonIdx = 8;
  if (personIdx === -1) personIdx = 9;
  if (photoIdx === -1) photoIdx = 10;
  if (ptIdx === -1) ptIdx = cleanHeaders.includes('hodname') ? 21 : 20;

  const shifted = cleanHeaders.includes('hodname') ? 1 : 0;
  const workflowIndex = (name, fallback) => {
    const index = cleanHeaders.indexOf(name);
    return index >= 0 ? index : fallback;
  };
  const planned1Idx = workflowIndex('planned1', 11);
  const actual1Idx = workflowIndex('actual1', 12);
  const hodIdx = cleanHeaders.indexOf('hodname');
  const statusIdx = workflowIndex('status', 14 + shifted);
  const remark1Idx = workflowIndex('remark1', 15 + shifted);
  const planned2Idx = workflowIndex('planned2', 16 + shifted);
  const actual2Idx = workflowIndex('actual2', 17 + shifted);
  const remark2Idx = workflowIndex('remark2', 19 + shifted);
  const entries = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.some(val => val !== "" && val !== null && val !== undefined)) continue;

    entries.push({
      id: "PETE-" + (i + 1000),
      ptNo: row[ptIdx] ? row[ptIdx].toString().trim() : "",
      timestamp: row[tsIdx] ? row[tsIdx].toString() : "",
      name: row[nameIdx] ? row[nameIdx].toString() : "",
      date: formatDisplayDate(row[dateIdx]),
      department: row[deptIdx] ? row[deptIdx].toString() : "",
      debitAmount: parseFloat(row[debitIdx]) || 0,
      creditAmount: parseFloat(row[creditIdx]) || 0,
      groupHead: row[ghIdx] ? row[ghIdx].toString() : "",
      firmName: row[firmIdx] ? row[firmIdx].toString() : "",
      reason: row[reasonIdx] ? row[reasonIdx].toString() : "",
      personName: row[personIdx] ? row[personIdx].toString() : "",
      photoUrl: row[photoIdx] ? row[photoIdx].toString() : "",
      runningBalance: parseFloat(row[balIdx]) || 0,
      remarks: row[remarkIdx] ? row[remarkIdx].toString() : "",
      planned1: row[planned1Idx] ? row[planned1Idx].toString().trim() : "",
      actual1: row[actual1Idx] ? row[actual1Idx].toString() : "",
      status: row[statusIdx] ? row[statusIdx].toString() : (row[actual1Idx] ? "Approved" : "Pending"),
      hodName: hodIdx >= 0 ? String(row[hodIdx] || '') : '',
      remark1: row[remark1Idx] ? row[remark1Idx].toString() : "",
      planned2: row[planned2Idx] ? row[planned2Idx].toString().trim() : "",
      actual2: row[actual2Idx] ? row[actual2Idx].toString() : "",
      remark2: row[remark2Idx] ? row[remark2Idx].toString() : "",
      createdBy: row[nameIdx] ? row[nameIdx].toString() : "user@pete.com",
      _rowIndex: i + 1
    });
  }
  return entries;
}

function mapRowsToUsers(rows) {
  if (!rows || rows.length <= 1) return [];
  
  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 3); i++) {
    const rowStr = (rows[i] || []).join(" ").toLowerCase();
    if (rowStr.includes("name") || rowStr.includes("user") || rowStr.includes("role") || rowStr.includes("password")) {
      headerIdx = i;
      break;
    }
  }

  const cleanHeaders = rows[headerIdx].map(h => h ? h.toString().toLowerCase().replace(/[^a-z0-9]/g, "") : "");
  
  let nameIdx = cleanHeaders.findIndex(h => h === "name");
  let usernameIdx = cleanHeaders.findIndex(h => h.includes("user") && !h.includes("role"));
  let passIdx = cleanHeaders.findIndex(h => h.includes("pass"));
  let firmIdx = cleanHeaders.findIndex(h => h.includes("firm"));
  let roleIdx = cleanHeaders.findIndex(h => h.includes("role") || h.includes("assign"));
  const pageAccessIdx = cleanHeaders.findIndex(h => h.includes("page") && (h.includes("access") || h.includes("acess")));

  if (nameIdx === -1) nameIdx = 0;
  if (usernameIdx === -1) usernameIdx = 1;
  if (passIdx === -1) passIdx = 2;
  if (firmIdx === -1) firmIdx = 3;
  if (roleIdx === -1) roleIdx = 4;

  const users = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.some(val => val !== "" && val !== null && val !== undefined)) continue;

    const uName = row[usernameIdx] ? row[usernameIdx].toString().trim() : (row[nameIdx] ? row[nameIdx].toString().trim() : "");
    if (!uName && !row[nameIdx]) continue;

    users.push({
      name: row[nameIdx] ? row[nameIdx].toString().trim() : "",
      username: uName,
      email: uName,
      password: row[passIdx] ? row[passIdx].toString().trim() : "",
      firmName: row[firmIdx] ? row[firmIdx].toString().trim() : "",
      role: row[roleIdx] ? row[roleIdx].toString().trim() : "User",
      pageAccess: pageAccessIdx >= 0 ? String(row[pageAccessIdx] || "").trim() : "",
      status: "Active",
      createdAt: "",
      _rowIndex: i + 1
    });
  }
  return users;
}

function mapRowsToMaster(rows) {
  if (!rows || rows.length <= 1) return [];
  
  const rawHeaders = rows[0].map(h => h ? h.toString().toLowerCase().trim() : "");
  const cleanHeaders = rows[0].map(h => h ? h.toString().toLowerCase().replace(/[^a-z0-9]/g, "") : "");
  
  let deptIdx = cleanHeaders.findIndex(h => h.includes("department") || h.includes("dept"));
  let groupHeadIdx = cleanHeaders.findIndex(h => h.includes("grouphead") || (h.includes("group") && h.includes("head")));
  let firmNameIdx = cleanHeaders.findIndex(h => h.includes("firm") || h.includes("company"));

  // Fallbacks if clean matching didn't catch 0, 1, 2
  if (deptIdx === -1 && rows[0][0]) deptIdx = 0;
  if (groupHeadIdx === -1 && rows[0][1]) groupHeadIdx = 1;
  if (firmNameIdx === -1 && rows[0][2]) firmNameIdx = 2;

  const masterData = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    // Skip entirely empty rows
    if (!row.some(val => val)) continue;
    
    masterData.push({
      department: deptIdx >= 0 && row[deptIdx] ? row[deptIdx].toString().trim() : "",
      groupHead: groupHeadIdx >= 0 && row[groupHeadIdx] ? row[groupHeadIdx].toString().trim() : "",
      firmName: firmNameIdx >= 0 && row[firmNameIdx] ? row[firmNameIdx].toString().trim() : "",
      _rowIndex: i + 1
    });
  }
  return masterData;
}

function recalculateBalances(entries) {
  entries.sort((a, b) => new Date(a.timestamp || a.date) - new Date(b.timestamp || b.date));
  let balance = 0;
  entries.forEach(e => {
    if (e.status === "Approved" || !e.status) {
      balance = balance + (parseFloat(e.creditAmount) || 0) - (parseFloat(e.debitAmount) || 0);
      e.runningBalance = balance;
    } else {
      e.runningBalance = balance;
    }
  });
  return entries;
}

function formatDateForSubmit(dateInput) {
  const now = new Date();
  let dateObj = now;

  if (dateInput) {
    if (typeof dateInput === "string" && dateInput.includes("-")) {
      const parts = dateInput.split("-");
      if (parts.length === 3) {
        dateObj = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]), now.getHours(), now.getMinutes(), now.getSeconds());
      }
    } else if (dateInput instanceof Date) {
      dateObj = dateInput;
    }
  }

  const dd = String(dateObj.getDate()).padStart(2, "0");
  const mm = String(dateObj.getMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getFullYear();
  const hh = String(dateObj.getHours()).padStart(2, "0");
  const min = String(dateObj.getMinutes()).padStart(2, "0");
  const ss = String(dateObj.getSeconds()).padStart(2, "0");

  // MM-DD-YYYY: the sheet's locale reads dates month-first, so this is stored as a real date
  return `${mm}-${dd}-${yyyy} ${hh}:${min}:${ss}`;
}

function formatDisplayDate(val) {
  if (!val && val !== 0) return "-";
  let str = val.toString().replace(/^'/, "").trim();

  // Handle concatenated numeric format like 8102026113506 or 08102026113506
  if (/^\d{13,14}$/.test(str)) {
    if (str.length === 13) str = "0" + str;
    const mm = str.substring(0, 2);
    const dd = str.substring(2, 4);
    const yyyy = str.substring(4, 8);
    const hh = str.substring(8, 10);
    const min = str.substring(10, 12);
    const ss = str.substring(12, 14);
    return `${dd}-${mm}-${yyyy} ${hh}:${min}:${ss}`;
  }

  // Sheet Date cells arrive as UTC ISO timestamps; read them in local time so
  // an IST midnight date doesn't slip back to the previous day
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d)) {
      return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
    }
  }

  // Handle ISO date format YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const parts = str.split("T")[0].split("-");
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }

  return str;
}

/* ==========================================================================
   API EXPORT
   ========================================================================== */
function nextPtNoFromRows(rows) {
  const highest = mapRowsToEntries(rows).reduce((max, entry) => {
    const match = /^PT-(\d+)$/i.exec(entry.ptNo);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `PT-${String(highest + 1).padStart(4, '0')}`;
}

function queryEntries(entries, params) {
  if (params.status) {
    entries = entries.filter(e => e.status === params.status || (!e.status && params.status === "Approved"));
  }
  entries = filterByAccess(entries, params);
  if (params.startDate) entries = entries.filter(e => e.date >= params.startDate);
  if (params.endDate) entries = entries.filter(e => e.date <= params.endDate);
  if (params.department) entries = entries.filter(e => e.department.toLowerCase() === params.department.toLowerCase());
  if (params.groupHead) entries = entries.filter(e => e.groupHead.toLowerCase() === params.groupHead.toLowerCase());
  if (params.personName) entries = entries.filter(e => e.personName.toLowerCase().includes(params.personName.toLowerCase()));
  
  if (params.search) {
    const s = params.search.toLowerCase();
    entries = entries.filter(e =>
      (e.reason && e.reason.toLowerCase().includes(s)) ||
      (e.personName && e.personName.toLowerCase().includes(s)) ||
      (e.groupHead && e.groupHead.toLowerCase().includes(s)) ||
      (e.department && e.department.toLowerCase().includes(s)) ||
      (e.id && e.id.toLowerCase().includes(s)) ||
      (e.ptNo && e.ptNo.toLowerCase().includes(s))
    );
  }

  entries.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
  const page = parseInt(params.page) || 1;
  const limit = parseInt(params.limit) || 50;
  const startIndex = (page - 1) * limit;

  return {
    success: true,
    entries: entries.slice(startIndex, startIndex + limit),
    totalCount: entries.length,
    page,
    limit
  };
}

export const api = {

  getNextPtNumber: async () => {
    const rows = await fetchSheetDataFresh('FMS');
    if (!rows) return { success: false, error: 'Could not read PT numbers.' };
    return { success: true, ptNo: nextPtNoFromRows(rows) };
  },

  assignMissingPtNumbers: async () => {
    let assigned = 0;
    const rows = await fetchSheetDataFresh('FMS');
    if (!rows) return { success: false, error: 'Could not read sheet PT numbers.' };
    const missing = mapRowsToEntries(rows).filter(entry => !entry.ptNo && rows[entry._rowIndex - 1].slice(0, 11).some(value => value !== '' && value !== null && value !== undefined));
    for (const entry of missing) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const latestRows = await fetchSheetDataFresh('FMS');
        if (!latestRows) return { success: false, assigned, error: 'Could not refresh PT numbers. Please retry.' };
        const entries = mapRowsToEntries(latestRows);
        if (entries.find(item => item._rowIndex === entry._rowIndex)?.ptNo) break;
        const highest = entries.reduce((max, item) => {
          const match = /^PT-(\d+)$/i.exec(item.ptNo);
          return match ? Math.max(max, Number(match[1])) : max;
        }, 0);
        const ptNo = `PT-${String(highest + 1).padStart(4, '0')}`;
        const ptColumn = getFmsLayout(latestRows)?.column('PT No');
        if (!ptColumn) return { success: false, assigned, error: 'PT No header missing or duplicated.' };
        const result = await postGeneric('updateCell', 'FMS', { rowIndex: entry._rowIndex, columnIndex: ptColumn, value: ptNo });
        if (!result.success) {
          if (result.error?.includes('PT_NUMBER_CONFLICT') && attempt < 2) continue;
          return { success: false, assigned, error: result.error || 'Could not save PT number.' };
        }
        assigned++;
        break;
      }
    }
    return { success: true, assigned };
  },

  getMasterData: async () => {
    let data = [];
    if (APPSCRIPT_URL) {
      const rows = await fetchSheetData("Master");
      if (rows) {
        data = mapRowsToMaster(rows);
        setLocal(MOCK_STORAGE_KEY_MASTER, data);
      } else {
        data = getLocal(MOCK_STORAGE_KEY_MASTER);
      }
    } else {
      data = getLocal(MOCK_STORAGE_KEY_MASTER);
    }
    return { success: true, data };
  },

  checkUser: async (identifier, inputPassword = '') => {
    const res = await api.getUsers({ force: true });
    if (!res.success || !res.users) {
      return { success: false, error: "Failed to fetch users" };
    }
    const cleanId = (identifier || "").trim().toLowerCase();
    
    // Match by username, email, or name
    const user = res.users.find(u => 
      (u.username && u.username.trim().toLowerCase() === cleanId) ||
      (u.email && u.email.trim().toLowerCase() === cleanId) ||
      (u.name && u.name.trim().toLowerCase() === cleanId)
    );

    if (!user) {
      return { success: true, exists: false, message: "User not found" };
    }

    // Check password if set on user record
    if (user.password && inputPassword) {
      if (user.password.toString().trim() !== inputPassword.toString().trim()) {
        return { success: true, exists: true, invalidPassword: true, message: "Incorrect password" };
      }
    }

    return { success: true, exists: true, user };
  },

  getUsers: async ({ force = false } = {}) => {
    let users = [];
    if (APPSCRIPT_URL) {
      const rows = await fetchSheetData("Login", { force });
      if (rows) {
        users = mapRowsToUsers(rows);
        setLocal(MOCK_STORAGE_KEY_USERS, users);
      } else {
        if (force) return { success: false, error: "Could not refresh Login sheet access", users: [] };
        users = getLocal(MOCK_STORAGE_KEY_USERS);
      }
    } else {
      users = getLocal(MOCK_STORAGE_KEY_USERS);
    }
    return { success: true, users };
  },

  addUser: async (payload) => {
    const { name, username, password, firmName, role, pageAccess } = payload;
    const rowData = [
      (name || "").trim(),
      (username || "").trim(),
      (password || "").trim(),
      (firmName || "").trim(),
      role || "User",
      pageAccess || ""
    ];
    const result = await postGeneric("insert", "Login", { rowData: JSON.stringify(rowData) });
    if (!result.success) return result;
    const users = getLocal(MOCK_STORAGE_KEY_USERS);
    users.push({
      name: rowData[0],
      username: rowData[1],
      email: rowData[1],
      password: rowData[2],
      firmName: rowData[3],
      role: rowData[4],
      pageAccess: rowData[5],
      status: "Active",
      createdAt: new Date().toISOString()
    });
    setLocal(MOCK_STORAGE_KEY_USERS, users);
    return { success: true, message: "User added" };
  },

  updateUser: async (payload) => {
    const users = getLocal(MOCK_STORAGE_KEY_USERS);
    const existingUser = users.find(u => (payload.username && u.username === payload.username) || (payload.email && u.email === payload.email));
    const user = existingUser ? { ...existingUser } : null;
    if (!user) return { success: false, error: "User not found in local sync" };
    
    if (payload.name !== undefined) user.name = payload.name;
    if (payload.password !== undefined) user.password = payload.password;
    if (payload.firmName !== undefined) user.firmName = payload.firmName;
    if (payload.role !== undefined) user.role = payload.role;
    if (payload.pageAccess !== undefined) user.pageAccess = payload.pageAccess;
    if (payload.status !== undefined) user.status = payload.status;
    
    if (user._rowIndex) {
      // Write only the account columns owned by this action. Page Access is
      // independent of Assign Role and must survive credential/firm edits.
      const cells = [[1, user.name], [2, user.username], [3, user.password], [4, user.firmName], [5, user.role], [6, user.pageAccess || '']];
      for (const [columnIndex, value] of cells) {
        const result = await postGeneric('updateCell', 'Login', { rowIndex: user._rowIndex, columnIndex, value });
        if (!result.success) return result;
      }
    }
    setLocal(MOCK_STORAGE_KEY_USERS, users.map(item => item === existingUser ? user : item));
    return { success: true, message: "User updated" };
  },

  deleteUser: async (payload) => {
    const users = getLocal(MOCK_STORAGE_KEY_USERS);
    const targetKey = payload.username || payload.email;
    const user = users.find(u => u.username === targetKey || u.email === targetKey);
    if (user && user._rowIndex) {
      await postGeneric("delete", "Login", { rowIndex: user._rowIndex });
    }
    setLocal(MOCK_STORAGE_KEY_USERS, users.filter(u => u.username !== targetKey && u.email !== targetKey));
    return { success: true, message: "User deleted" };
  },

  getEntries: async (params = {}) => {
    let entries = [];
    if (APPSCRIPT_URL) {
      const rows = await fetchSheetData("FMS", { force: Boolean(params.force) });
      if (rows) {
        entries = mapRowsToEntries(rows);
        setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);
      } else {
        entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
      }
    } else {
      entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    }

    return queryEntries(entries, params);
  },

  // Last loaded copy, for showing a page at once while getEntries downloads.
  getCachedEntries: (params = {}) => {
    const entries = getLocal(MOCK_STORAGE_KEY_ENTRIES).filter(e => e._rowIndex);
    return entries.length ? queryEntries(entries, params) : null;
  },

  getSummary: async (params = {}) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES).filter(e => e.status === "Approved" || !e.status);
    entries = filterByAccess(entries, params);

    const todayStr = new Date().toISOString().split("T")[0];
    const monthStr = todayStr.substring(0, 7);

    if (params.timeframe === "today") {
      entries = entries.filter(e => e.date === todayStr);
    } else if (params.timeframe === "month") {
      entries = entries.filter(e => e.date && e.date.startsWith(monthStr));
    } else if (params.startDate || params.endDate) {
      if (params.startDate) entries = entries.filter(e => e.date >= params.startDate);
      if (params.endDate) entries = entries.filter(e => e.date <= params.endDate);
    }

    let totalCredit = 0;
    let totalDebit = 0;
    const ghMap = {};
    const firmMap = {};
    let hodApprovedCount = 0;
    let hodPendingCount = 0;
    let tallyVerifiedCount = 0;
    let tallyPendingCount = 0;

    entries.forEach(e => {
      const credit = parseFloat(e.creditAmount) || 0;
      const debit = parseFloat(e.debitAmount) || 0;
      totalCredit += credit;
      totalDebit += debit;

      const gh = e.groupHead || "Other";
      ghMap[gh] = (ghMap[gh] || 0) + debit;

      const firm = e.firmName || "Standard";
      if (!firmMap[firm]) firmMap[firm] = { name: firm, debit: 0, credit: 0 };
      firmMap[firm].debit += debit;
      firmMap[firm].credit += credit;

      const isHodApproved = e.status === 'Approved' || Boolean(e.actual1);
      if (isHodApproved) hodApprovedCount++;
      else hodPendingCount++;

      const isTallyVerified = Boolean(e.actual2) || e.remark2 === 'Verified';
      if (isTallyVerified) tallyVerifiedCount++;
      else if (isHodApproved) tallyPendingCount++;
    });

    const groupHeadBreakdown = Object.keys(ghMap).map(k => ({ name: k, value: ghMap[k] })).sort((a, b) => b.value - a.value);
    const firmBreakdown = Object.values(firmMap).sort((a, b) => (b.debit + b.credit) - (a.debit + a.credit));

    return {
      success: true,
      summary: {
        totalCredit,
        totalDebit,
        netBalance: totalCredit - totalDebit,
        entryCount: entries.length,
        groupHeadBreakdown,
        firmBreakdown,
        hodApprovedCount,
        hodPendingCount,
        tallyVerifiedCount,
        tallyPendingCount
      }
    };
  },

  uploadFile: async (base64Data, fileName = "receipt.jpg", mimeType = "image/jpeg", folderId = "") => {
    try {
      const cleanUrl = APPSCRIPT_URL.trim();
      const url = new URL(cleanUrl);
      url.searchParams.append("action", "uploadFile");
      url.searchParams.append("fileName", fileName);
      url.searchParams.append("mimeType", mimeType);
      url.searchParams.append("folderId", folderId || "1wyuYLkXUsNQQCLhX-WKCfs1yxU10EDv-");

      const formData = new URLSearchParams();
      formData.append("base64Data", base64Data);

      const response = await fetch(url.toString(), {
        method: "POST",
        body: formData
      });

      const text = await response.text();
      let res;
      try {
        res = JSON.parse(text);
      } catch (e) {
        console.error("Non-JSON response from uploadFile:", text);
      }
      if (res && res.success && res.fileUrl) {
        return res.fileUrl;
      } else {
        console.error("Drive upload returned error:", res);
      }
    } catch (err) {
      console.error("Drive upload error:", err);
    }
    return base64Data;
  },

  createEntry: async (payload) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    entries = recalculateBalances(entries);
    
    const numDebit = parseFloat(payload.debitAmount) || 0;
    const numCredit = parseFloat(payload.creditAmount) || 0;

    let lastBalance = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].status === "Approved" || !entries[i].status) {
        lastBalance = parseFloat(entries[i].runningBalance) || 0;
        break;
      }
    }
    
    const newRunningBalance = lastBalance + numCredit - numDebit;
    const id = "PETE-" + Date.now();
    
    // Format submitted date as MM-DD-YYYY HH:mm:ss
    const formattedDate = formatDateForSubmit(payload.date);
    
    // Upload photos/PDFs to Google Drive if base64 provided
    let photoUrls = [];
    if (Array.isArray(payload.photos) && payload.photos.length > 0) {
      // Upload all files at the same time; the results keep the selected order.
      const uploaded = await Promise.all(payload.photos.map(async (photoItem, i) => {
        if (typeof photoItem !== 'string' || !photoItem.startsWith('data:')) return photoItem;
        const mimeMatch = photoItem.match(/^data:(.*?);base64,/);
        const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const ext = mimeType.includes('pdf') ? 'pdf' : (mimeType.includes('png') ? 'png' : 'jpg');
        const driveLink = toViewUrl(await api.uploadFile(photoItem, `document_${Date.now()}_${i}.${ext}`, mimeType));
        return /^https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view(?:[?#]|$)/i.test(driveLink) ? driveLink : null;
      }));
      if (uploaded.includes(null)) {
        return { success: false, error: 'Photo ka direct Drive link nahi mila. Dobara try karein.' };
      }
      photoUrls = uploaded.filter((item) => typeof item === 'string');
    } else if (payload.photoUrl) {
      photoUrls.push(payload.photoUrl);
    }
    
    const photoLinks = photoUrls.flatMap((value) => value.split(',')).map(toViewUrl);
    if (photoLinks.some((link) => /^https?:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//i.test(link))) {
      return { success: false, error: 'Photo ka direct Drive link nahi mila. Dobara try karein.' };
    }
    const photoUrlStr = photoLinks.join(',');

    const submittedAt = formatDateForSubmit(new Date());

    // Exact Header Order for FMS sheet specified by user:
    // 0: Timestamp | 1: Name | 2: Date | 3: Department | 4: Debit Amount (Outgoing) | 5: Credit Amount (Incoming) | 6: Group Head | 7: Firm Name | 8: Reason | 9: Name Of The Person Amount Given | 10: Photo
    // Planned 1 (Col L) & Delay columns are left untouched so manual/sheet formulas remain safe.
    const rowData = [
      submittedAt,                                           // 0: Timestamp
      payload.name || "",                                    // 1: Name
      formattedDate,                                         // 2: Date (MM-DD-YYYY HH:mm:ss)
      payload.department || "",                              // 3: Department
      numDebit,                                              // 4: Debit Amount (Outgoing)
      numCredit,                                             // 5: Credit Amount (Incoming)
      payload.groupHead || "",                               // 6: Group Head
      payload.firmName || "",                                // 7: Firm Name
      payload.reason || "",                                  // 8: Reason
      payload.personName || "",                              // 9: Name Of The Person Amount Given
      photoUrlStr                                            // 10: Photo (Google Drive Link)
    ];

    // Generate from all sheet entries, including entries hidden by user filters.
    // Read again after a collision caused by another user's simultaneous submit.
    let ptNo;
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = await fetchSheetDataFresh('FMS');
      if (!rows) return { success: false, error: 'PT number generate karne ke liye sheet read nahi hui. Dobara try karein.' };
      ptNo = nextPtNoFromRows(rows);
      const ptColumn = getFmsLayout(rows)?.column('PT No');
      if (!ptColumn) return { success: false, error: 'PT No header missing or duplicated.' };
      rowData.length = 11;
      rowData[ptColumn - 1] = ptNo; // Resolve by header after any inserted columns.
      const result = await postGeneric('insert', 'FMS', { rowData: JSON.stringify(rowData) });
      if (!result.success) {
        if (result.error?.includes('PT_NUMBER_CONFLICT') && attempt < 2) continue;
        return { success: false, error: result.error || 'Entry save nahi hui.' };
      }
      if (result.ptNo && result.ptNo !== ptNo) {
        return { success: false, error: `Entry ${result.ptNo} save hui, lekin Apps Script ne app ka PT number badal diya. Apps Script deployment update karein; entry dobara submit na karein.` };
      }
      break;
    }

    const entry = {
      id,
      ptNo,
      timestamp: rowData[0],
      name: payload.name || '',
      firmName: payload.firmName || '',
      date: rowData[2],
      debitAmount: numDebit,
      creditAmount: numCredit,
      reason: payload.reason || '',
      groupHead: payload.groupHead || '',
      photoUrl: photoUrlStr,
      runningBalance: newRunningBalance,
      remarks: payload.remarks || '',
      status: "Pending",
      createdBy: payload.createdBy || "user@pete.com",
      department: payload.department || "Factory",
      personName: payload.personName || ""
    };

    entries.push(entry);
    setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);
    return { success: true, id, ptNo, balance: newRunningBalance, entry };
  },

  updateEntry: async (payload) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    const entry = entries.find(e => e.id.toString() === payload.id.toString());
    if (!entry) return { success: false, error: "Entry not found" };

    if (payload.date !== undefined) entry.date = payload.date;
    if (payload.department !== undefined) entry.department = payload.department;
    if (payload.debitAmount !== undefined) entry.debitAmount = parseFloat(payload.debitAmount) || 0;
    if (payload.creditAmount !== undefined) entry.creditAmount = parseFloat(payload.creditAmount) || 0;
    if (payload.groupHead !== undefined) entry.groupHead = payload.groupHead;
    if (payload.reason !== undefined) entry.reason = payload.reason;
    if (payload.personName !== undefined) entry.personName = payload.personName;
    if (payload.photos !== undefined) entry.photoUrl = Array.isArray(payload.photos) ? payload.photos.join(",") : payload.photos;

    entries = recalculateBalances(entries);
    setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);

    if (entry._rowIndex) {
      const rowData = [
        entry.id, entry.timestamp, entry.createdBy, entry.date, entry.department,
        entry.debitAmount, entry.creditAmount, entry.groupHead, entry.reason,
        entry.personName, entry.photoUrl, entry.runningBalance, entry.status
      ];
      await postGeneric("update", "Responses", { rowIndex: entry._rowIndex, rowData: JSON.stringify(rowData) });
    }
    
    return { success: true, message: "Entry updated" };
  },

  approveEntry: async (payload) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    const entry = entries.find(e => e.id === payload.id || e._rowIndex === payload.rowIndex);
    const status = payload.status || "Approved";
    const hodName = String(payload.hodName || '').trim();
    if (!hodName) {
      return { success: false, error: 'Select HOD Name before approving or rejecting this entry.' };
    }
    let remark1 = payload.remark || payload.remark1 || "";
    const actual1 = formatDateForSubmit(new Date());

    const cells = [];
    let amountField;
    let approvedAmount;
    if (status === 'Approved' && payload.approvedAmount !== undefined) {
      if (!entry) return { success: false, error: 'Entry not found. Refresh and try again.' };
      amountField = entry.debitAmount > 0 ? 'debitAmount' : 'creditAmount';
      const requestedAmount = Number(entry[amountField]);
      approvedAmount = Number(payload.approvedAmount);
      if (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > requestedAmount || Math.abs(approvedAmount * 100 - Math.round(approvedAmount * 100)) > 0.000001) {
        return { success: false, error: 'Enter an approved amount greater than zero, up to the requested amount, with at most 2 decimal places.' };
      }
      approvedAmount = Math.round(approvedAmount * 100) / 100;
      if (approvedAmount < requestedAmount) {
        const auditNote = `Requested: INR ${requestedAmount.toFixed(2)}; Approved: INR ${approvedAmount.toFixed(2)}; Unapproved amount closed: INR ${(requestedAmount - approvedAmount).toFixed(2)}.`;
        remark1 = remark1 ? `${remark1}\n${auditNote}` : auditNote;
      }
      cells.push([amountField === 'debitAmount' ? 'Debit Amount' : 'Credit Amount', approvedAmount]);
    }

    // Persist the approved amount before marking the whole entry approved.
    const result = await updateFmsCells(payload.rowIndex || entry?._rowIndex, [
      ...cells, ['HOD Name', hodName], ['Remark 1', remark1], ['Actual 1', actual1], ['Status', status]
    ]);
    if (!result.success) return result;

    if (entry) {
      if (amountField) entry[amountField] = approvedAmount;
      entry.status = status;
      entry.actual1 = actual1;
      entry.remark1 = remark1;
      entry.hodName = hodName;
      entries = recalculateBalances(entries);
      setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);
    }

    return { success: true, message: `Entry ${status}`, entry };
  },

  rejectEntry: async (payload) => {
    return api.approveEntry({ ...payload, status: "Rejected" });
  },

  verifyTallyEntry: async (payload) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    const entry = entries.find(e => e.id === payload.id || e._rowIndex === payload.rowIndex);
    const rowIndex = payload.rowIndex || entry?._rowIndex;
    // Recheck the sheet so a stale open screen cannot verify a rejected entry.
    const rows = await fetchSheetDataFresh('FMS');
    if (!rows) return { success: false, error: 'Could not confirm HOD approval. Refresh and try again.' };
    const currentEntry = mapRowsToEntries(rows).find(item => item._rowIndex === rowIndex);
    if (!currentEntry || currentEntry.status !== 'Approved') {
      return { success: false, error: 'Only HOD-approved entries can be verified in Tally. Refresh the list.' };
    }
    const remark2 = payload.remark2 || payload.remark || "Verified";
    const actual2 = formatDateForSubmit(new Date());

    const result = await updateFmsCells(rowIndex, [
      ['Actual 2', actual2], ['Remark 2', remark2]
    ], rows); // reuse the sheet read above instead of downloading it twice
    if (!result.success) return result;

    if (entry) {
      entry.actual2 = actual2;
      entry.remark2 = remark2;
      setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);
    }

    return { success: true, message: "Tally Entry verified successfully" };
  },

  deleteEntry: async (payload) => {
    let entries = getLocal(MOCK_STORAGE_KEY_ENTRIES);
    const entry = entries.find(e => e.id === payload.id);
    entries = entries.filter(e => e.id.toString() !== payload.id.toString());
    entries = recalculateBalances(entries);
    setLocal(MOCK_STORAGE_KEY_ENTRIES, entries);

    if (entry && entry._rowIndex) {
      await postGeneric("delete", "Responses", { rowIndex: entry._rowIndex });
    }
    return { success: true, message: "Entry deleted" };
  },

  getLatestBalance: async () => {
    const entries = getLocal(MOCK_STORAGE_KEY_ENTRIES).filter(e => e.status === "Approved" || !e.status);
    if (entries.length > 0) {
      return entries[entries.length - 1].runningBalance || 0;
    }
    return 0;
  }
};
