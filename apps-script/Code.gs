const SPREADSHEET_ID = "17l2vozjG1YNJcIYt6VkyDZfyhk7isWmPXYRwKD6MFS4";

// Cache the spreadsheet object to avoid repeated openById calls
let cachedSpreadsheet = null;

function getSpreadsheet() {
    if (!cachedSpreadsheet) {
        cachedSpreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
    }
    return cachedSpreadsheet;
}

function doGet(e) {
    const sheetName = e.parameter.sheet || "Data";

    try {
        const ss = getSpreadsheet();
        const sheet = ss.getSheetByName(sheetName);
        if (!sheet) {
            return jsonError(`Sheet '${sheetName}' not found`);
        }

        // Serve the last read from CacheService when available; any write via
        // doPost clears it, so reads never go stale after an insert/update/delete.
        // Login permissions are maintained directly in the sheet. Read them
        // fresh so removing Page Access is reflected on the next app refresh.
        let json = sheetName === 'Login' ? null : readSheetCache(sheetName);
        if (!json) {
            const data = sheet.getDataRange().getValues();
            json = JSON.stringify({
                success: true,
                updated: new Date().toISOString(),
                rows: data.length,
                data: data
            });
            if (sheetName !== 'Login') writeSheetCache(sheetName, json);
        }

        return ContentService.createTextOutput(json)
            .setMimeType(ContentService.MimeType.JSON);

    } catch (err) {
        return jsonError(err.message || "Server error");
    }
}

// ---- Sheet read cache (CacheService values are limited to ~100KB, so chunk) ----
var SHEET_CACHE_SECONDS = 300;
var SHEET_CACHE_CHUNK = 90000;
var currentWriteSheet = null;

function sheetCacheKey(sheetName, suffix) {
    return "sheet:" + sheetName + ":" + suffix;
}

function readSheetCache(sheetName) {
    try {
        var cache = CacheService.getScriptCache();
        var count = parseInt(cache.get(sheetCacheKey(sheetName, "n")));
        if (!count) return null;

        var keys = [];
        for (var i = 0; i < count; i++) keys.push(sheetCacheKey(sheetName, i));
        var chunks = cache.getAll(keys);

        var parts = [];
        for (var j = 0; j < count; j++) {
            var part = chunks[sheetCacheKey(sheetName, j)];
            if (part === undefined || part === null) return null;
            parts.push(part);
        }
        return parts.join("");
    } catch (err) {
        return null;
    }
}

function writeSheetCache(sheetName, json) {
    try {
        var cache = CacheService.getScriptCache();
        var values = {};
        var count = Math.ceil(json.length / SHEET_CACHE_CHUNK);
        // Very large sheets are not worth caching (cache has a total size cap)
        if (count > 40) return;
        for (var i = 0; i < count; i++) {
            values[sheetCacheKey(sheetName, i)] = json.substring(i * SHEET_CACHE_CHUNK, (i + 1) * SHEET_CACHE_CHUNK);
        }
        values[sheetCacheKey(sheetName, "n")] = String(count);
        cache.putAll(values, SHEET_CACHE_SECONDS);
    } catch (err) {
        console.error("Sheet cache write failed:", err);
    }
}

function invalidateSheetCache(sheetName) {
    try {
        var cache = CacheService.getScriptCache();
        var count = parseInt(cache.get(sheetCacheKey(sheetName, "n"))) || 0;
        var keys = [sheetCacheKey(sheetName, "n")];
        for (var i = 0; i < count; i++) keys.push(sheetCacheKey(sheetName, i));
        cache.removeAll(keys);
    } catch (err) {
        console.error("Sheet cache invalidate failed:", err);
    }
}

function jsonError(msg) {
    return ContentService.createTextOutput(
        JSON.stringify({ success: false, error: msg })
    ).setMimeType(ContentService.MimeType.JSON);
}

function jsonSuccess(msg, additionalData) {
    // Writes finish here: drop the cached read again so the next GET is fresh
    if (currentWriteSheet) invalidateSheetCache(currentWriteSheet);
    const response = { success: true, message: msg, ...additionalData };
    return ContentService.createTextOutput(JSON.stringify(response))
        .setMimeType(ContentService.MimeType.JSON);
}

function fetchSheetData(sheetName) {
    try {
        var ss = getSpreadsheet();
        var sheet = ss.getSheetByName(sheetName);
        var data = sheet.getDataRange().getDisplayValues();

        return ContentService.createTextOutput(JSON.stringify({
            success: true,
            data: data
        })).setMimeType(ContentService.MimeType.JSON);
    } catch (error) {
        console.error("Error fetching sheet data:", error);
        return ContentService.createTextOutput(JSON.stringify({
            success: false,
            error: error.toString()
        })).setMimeType(ContentService.MimeType.JSON);
    }
}

// ---- App-supplied PT No (FMS column U) ----
var PT_DEFAULT_COL = 22; // 1-based: column V in the HOD Name layout

// Returns { headerRow (1-based), ptCol (1-based) } for the FMS sheet
function getFmsLayout(sheet) {
    var lastRow = sheet.getLastRow();
    var lastCol = Math.max(sheet.getLastColumn(), PT_DEFAULT_COL);
    var scanRows = Math.min(Math.max(lastRow, 1), 20);
    var topRows = sheet.getRange(1, 1, scanRows, lastCol).getDisplayValues();

    var headerRow = 1;
    for (var r = 0; r < topRows.length; r++) {
        var rowStr = topRows[r].join(" ").toLowerCase();
        if (rowStr.indexOf("date") !== -1 || rowStr.indexOf("firm") !== -1 || rowStr.indexOf("debit") !== -1 || rowStr.indexOf("reason") !== -1) {
            headerRow = r + 1;
            break;
        }
    }

    var ptCol = PT_DEFAULT_COL;
    var header = topRows[headerRow - 1];
    for (var c = 0; c < header.length; c++) {
        if (String(header[c]).toLowerCase().replace(/[^a-z0-9]/g, "") === "ptno") {
            ptCol = c + 1;
            break;
        }
    }
    return { headerRow: headerRow, ptCol: ptCol };
}

// Validate app-generated numbers under the insert lock before writing any cells.
function validatePtNumbers(sheet, layout, rows) {
    var count = sheet.getLastRow() - layout.headerRow;
    var existing = count > 0 ? sheet.getRange(layout.headerRow + 1, layout.ptCol, count, 1).getDisplayValues() : [];
    var seen = {};
    existing.forEach(function (row) { seen[String(row[0]).trim().toUpperCase()] = true; });
    return rows.map(function (row) {
        var ptNo = String(row[layout.ptCol - 1] || "").trim();
        if (!/^PT-\d{4,}$/.test(ptNo)) throw new Error("App-generated PT number is required");
        if (seen[ptNo]) throw new Error("PT_NUMBER_CONFLICT: " + ptNo);
        seen[ptNo] = true;
        return ptNo;
    });
}

// ---- One-time fix for old FMS dates ----
// The app used to send DD-MM-YYYY text; the sheet's locale reads month-first, so days 1-12
// were stored with day and month swapped and days 13-31 stayed as plain text.
// Step 1: run fixOldDatesDryRun() and read the execution log (nothing is written).
// Step 2: if the report looks right, run fixOldDatesApply().
var DATE_FIX_FORMAT = "MM-dd-yyyy HH:mm:ss";
var DATE_FIX_COLS = { Timestamp: 1, Date: 3, "Actual 1": 13, "Actual 2": 19 }; // Updated layout; resolved by header before use.

function fixOldDatesDryRun() { fixOldDates_(false); }
function fixOldDatesApply() { fixOldDates_(true); }

function swapDayMonth_(d) {
    if (d.getDate() > 12 || d.getDate() === d.getMonth() + 1) return null;
    return new Date(d.getFullYear(), d.getDate() - 1, d.getMonth() + 1, d.getHours(), d.getMinutes(), d.getSeconds());
}

// Old text written by the app: "28-11-2026 17:35:38" or "28/11/2026, 5:35:42 pm".
// Only day > 12 can be left as text by a month-first sheet, so anything else is not ours.
function parseOldDmyText_(value) {
    var m = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})[ ,]*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i.exec(String(value).trim());
    if (!m) return null;
    var day = parseInt(m[1], 10), month = parseInt(m[2], 10);
    if (day <= 12 || month < 1 || month > 12) return null;
    var hh = parseInt(m[4] || "0", 10);
    var ap = (m[7] || "").toLowerCase();
    if (ap === "pm" && hh < 12) hh += 12;
    if (ap === "am" && hh === 12) hh = 0;
    return new Date(parseInt(m[3], 10), month - 1, day, hh, parseInt(m[5] || "0", 10), parseInt(m[6] || "0", 10));
}

function fmtFix_(d) {
    return Utilities.formatDate(d, Session.getScriptTimeZone(), DATE_FIX_FORMAT);
}

function fixOldDates_(apply) {
    var ss = getSpreadsheet();
    // Compare offsets, not names: "Asia/Calcutta" and "Asia/Kolkata" are the same zone
    var now = new Date();
    if (Utilities.formatDate(now, Session.getScriptTimeZone(), "Z") !== Utilities.formatDate(now, ss.getSpreadsheetTimeZone(), "Z")) {
        throw new Error("Script time zone (" + Session.getScriptTimeZone() + ") differs from the sheet (" +
            ss.getSpreadsheetTimeZone() + "). Set Project Settings > Time zone to match, then run again.");
    }

    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
        var sheet = ss.getSheetByName("FMS");
        var layout = getFmsLayout(sheet);
        var lastRow = sheet.getLastRow();
        if (lastRow <= layout.headerRow) return;
        var rowCount = lastRow - layout.headerRow;
        var first = layout.headerRow + 1;

        var entryCells = sheet.getRange(first, 1, rowCount, 11).getDisplayValues();
        var ptNos = sheet.getRange(first, layout.ptCol, rowCount, 1).getDisplayValues();
        var dateHeaders = sheet.getRange(layout.headerRow, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
        var dateFixCols = {};
        for (var dateName in DATE_FIX_COLS) {
            var dateCol = dateHeaders.indexOf(dateName);
            if (dateCol < 0) throw new Error('Missing date header: ' + dateName);
            dateFixCols[dateName] = dateCol + 1;
        }
        var cols = {};
        for (var name in dateFixCols) {
            cols[name] = sheet.getRange(first, dateFixCols[name], rowCount, 1).getValues();
        }

        var changes = [];  // { row, col, name, from, to }
        var unclear = [];
        var DAY = 24 * 3600 * 1000, HOUR = 3600 * 1000;

        function label(i) { return "row " + (first + i) + (ptNos[i][0] ? " " + ptNos[i][0] : ""); }
        function record(i, name, from, to) {
            changes.push({ row: first + i, col: dateFixCols[name], name: name, from: from, to: to });
            console.log(label(i) + " | " + name + ": " + (from instanceof Date ? fmtFix_(from) : "'" + from + "'") + " -> " + fmtFix_(to));
        }

        // 1) Timestamps: row order is submit order, so a timestamp that jumps back in time
        //    and fits again once day/month are swapped is a swapped one
        var ts = [];
        var prev = null;
        for (var i = 0; i < rowCount; i++) {
            ts.push(null);
            if (!entryCells[i].some(function (v) { return String(v).trim() !== ""; })) continue;
            var raw = cols.Timestamp[i][0];
            var t = raw instanceof Date ? raw : (raw !== "" ? parseOldDmyText_(raw) : null);
            if (t && !(raw instanceof Date)) record(i, "Timestamp", raw, t);
            if (t && raw instanceof Date && prev && t.getTime() < prev.getTime() - DAY) {
                var st = swapDayMonth_(t);
                if (st && st.getTime() >= prev.getTime() - DAY) { record(i, "Timestamp", t, st); t = st; }
            }
            if (t) { ts[i] = t; prev = t; }
        }

        // 2) Date must be on/before the entry time and within 90 days of it.
        //    Actual 1 / Actual 2 must be after the entry time.
        for (var r = 0; r < rowCount; r++) {
            var tsr = ts[r];
            ["Date", "Actual 1", "Actual 2"].forEach(function (name) {
                var v = cols[name][r][0];
                if (v === "" || v === null) return;
                if (!(v instanceof Date)) {
                    var parsed = parseOldDmyText_(v);
                    if (parsed) record(r, name, v, parsed);
                    else unclear.push(label(r) + " | " + name + ": '" + v + "' (not a date the app wrote)");
                    return;
                }
                if (!tsr) return;
                var ok = name === "Date"
                    ? function (x) { return x.getTime() >= tsr.getTime() - 90 * DAY && x.getTime() <= tsr.getTime() + HOUR; }
                    : function (x) { return x.getTime() >= tsr.getTime() - HOUR; };
                if (ok(v)) return;
                var sw = swapDayMonth_(v);
                if (sw && ok(sw)) record(r, name, v, sw);
                else unclear.push(label(r) + " | " + name + ": " + fmtFix_(v) + " (entry made " + fmtFix_(tsr) + ") - left as is");
            });
        }

        console.log("---- " + changes.length + " cells to fix ----");
        if (unclear.length) {
            console.log("---- " + unclear.length + " unclear, NOT changed (check by hand) ----");
            unclear.forEach(function (u) { console.log(u); });
        }

        if (!apply) {
            console.log("DRY RUN: nothing was written. Run fixOldDatesApply() to apply.");
            return;
        }
        changes.forEach(function (c) {
            sheet.getRange(c.row, c.col).setValue(c.to).setNumberFormat(DATE_FIX_FORMAT);
        });
        SpreadsheetApp.flush();
        invalidateSheetCache("FMS");
        console.log("APPLIED: " + changes.length + " cells updated.");
    } finally {
        lock.releaseLock();
    }
}

// Identify 0-based column indices reserved for manual/sheet formulas (Planned / Delay)
// so inserts and updates never overwrite or collide with them.
function getProtectedFormulaColumns(sheet, sheetName, colCount) {
    var protectedCols = {};

    var lastRow = sheet.getLastRow();
    var lastCol = Math.max(colCount || 0, sheet.getLastColumn());
    if (lastRow > 0 && lastCol > 0) {
        var scanRows = Math.min(lastRow, 15);
        var topRows = sheet.getRange(1, 1, scanRows, lastCol).getValues();
        var headerRow = topRows[0];
        for (var r = 0; r < topRows.length; r++) {
            var rowStr = topRows[r].join(" ").toLowerCase();
            if (rowStr.indexOf("date") !== -1 || rowStr.indexOf("firm") !== -1 || rowStr.indexOf("debit") !== -1 || rowStr.indexOf("reason") !== -1) {
                headerRow = topRows[r];
                break;
            }
        }
        for (var c = 0; c < headerRow.length; c++) {
            var cellText = String(headerRow[c] || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            if (/^(planned|delay)/.test(cellText)) {
                protectedCols[c] = true;
            }
        }
    }

    // Only use the current layout fallback when no Planned/Delay header is
    // recognizable. Do not retain old fixed indexes after a column insertion.
    if (sheetName === 'FMS' && Object.keys(protectedCols).length === 0) {
        [11, 13, 17, 19].forEach(function (index) { protectedCols[index] = true; });
    }
    return protectedCols;
}

// Write only supplied input cells. Even a blank string written across an array
// formula's output range can block expansion, so never write whole FMS rows.
function writeInputCells(sheet, rowIndex, rowData, protectedCols) {
    var formulas = sheet.getRange(rowIndex, 1, 1, rowData.length).getFormulas()[0];
    for (var c = 0; c < rowData.length; c++) {
        var value = rowData[c];
        if (!protectedCols[c] && !formulas[c] && value !== '' && value !== null && value !== undefined) {
            sheet.getRange(rowIndex, c + 1).setValue(value);
        }
    }
}

function assertWritableCell(sheet, sheetName, rowIndex, columnIndex) {
    var protectedCols = getProtectedFormulaColumns(sheet, sheetName, columnIndex);
    if (protectedCols[columnIndex - 1] || sheet.getRange(rowIndex, columnIndex).getFormula()) {
        throw new Error("Cannot modify protected Planned/Delay or formula column");
    }
}

// Formula output can extend far below the last entry. Append after input data,
// rather than after the last calculated Planned/Delay result.
function nextInputRow(sheet, sheetName) {
    if (sheetName !== "FMS") return sheet.getLastRow() + 1;
    var headerRow = getFmsLayout(sheet).headerRow;
    var count = sheet.getLastRow() - headerRow;
    if (count > 0) {
        var inputs = sheet.getRange(headerRow + 1, 1, count, 11).getValues();
        for (var r = inputs.length - 1; r >= 0; r--) {
            if (inputs[r].some(function (v) { return v !== '' && v !== null; })) return headerRow + r + 2;
        }
    }
    return headerRow + 1;
}

function doPost(e) {
    try {
        var params = e.parameter || {};
        var postData = {};

        if (e.postData && e.postData.contents) {
            try {
                postData = JSON.parse(e.postData.contents);
            } catch (err) {}
        }

        var action = params.action || postData.action || 'insert';

        if (action === 'uploadFile') {
            return handleFileUpload(e, postData);
        }

        var sheetName = params.sheetName;
        var ss = getSpreadsheet();
        var sheet = ss.getSheetByName(sheetName);

        if (!sheet) {
            throw new Error("Sheet '" + sheetName + "' not found");
        }

        currentWriteSheet = sheetName;
        invalidateSheetCache(sheetName);

        // ============== OPTIMIZED INSERT ==============
        if (action === 'insert') {
            var rowData = JSON.parse(params.rowData);
            if (!Array.isArray(rowData) || rowData.length === 0) throw new Error("Invalid row data");

            // Serialize inserts so duplicate app-generated PT numbers are rejected safely
            var insertLock = null;
            var ptNo = null;
            if (sheetName === "FMS") {
                insertLock = LockService.getScriptLock();
                insertLock.waitLock(30000);
            }
            try {
                if (sheetName === "FMS") {
                    ptNo = validatePtNumbers(sheet, getFmsLayout(sheet), [rowData])[0];
                }
                var protectedCols = getProtectedFormulaColumns(sheet, sheetName, rowData.length);
                var insertedRow = nextInputRow(sheet, sheetName);
                writeInputCells(sheet, insertedRow, rowData, protectedCols);

                SpreadsheetApp.flush();
            } finally {
                if (insertLock) insertLock.releaseLock();
            }

            return jsonSuccess("Data inserted successfully", ptNo ? { ptNo: ptNo } : {});
        }

        // ============== UPDATE (formula-safe) ==============
        else if (action === 'update') {
            var rowIndex = parseInt(params.rowIndex);
            var rowData = JSON.parse(params.rowData);

            if (isNaN(rowIndex) || rowIndex < 2) {
                throw new Error("Invalid row index for update");
            }

            var protectedCols = getProtectedFormulaColumns(sheet, sheetName, rowData.length);
            writeInputCells(sheet, rowIndex, rowData, protectedCols);

            SpreadsheetApp.flush();

            return jsonSuccess("Data updated successfully");
        }

        // Save workflow inputs in one execution; never write row placeholders
        // across Planned/Delay output. Validate the complete request first.
        else if (action === 'updateCells' || action === 'updateCellsChecked') {
            var rowIndex = Number(params.rowIndex);
            var cells = JSON.parse(params.cells || 'null');
            if (sheetName !== 'FMS' || !Number.isInteger(rowIndex) ||
                !Array.isArray(cells) || cells.length === 0 || cells.length > 8) {
                throw new Error('Invalid workflow cell update');
            }
            var workflowLock = LockService.getScriptLock();
            workflowLock.waitLock(30000);
            try {
                var layout = getFmsLayout(sheet);
                if (rowIndex <= layout.headerRow || rowIndex > sheet.getLastRow()) {
                    throw new Error('Entry not found. Refresh and try again.');
                }
                var headers = sheet.getRange(layout.headerRow, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
                var normalized = headers.map(function (header) { return String(header).toLowerCase().replace(/[^a-z0-9]/g, ''); });
                var allowed = /^(debit(amount(outgoing)?)?|credit(amount(incoming)?)?|hodname|remark1|actual1|status|actual2|remark2)$/;
                var protectedCols = getProtectedFormulaColumns(sheet, sheetName, headers.length);
                var formulas = sheet.getRange(rowIndex, 1, 1, headers.length).getFormulas()[0];
                var seen = {};
                // The app skips its own pre-save download, so confirm the row and columns here.
                if (action === 'updateCellsChecked') {
                    var expectPt = String(params.expectPtNo || '').trim();
                    var actualPt = String(sheet.getRange(rowIndex, layout.ptCol).getDisplayValue()).trim();
                    var sameColumns = cells.every(function (cell) {
                        var wanted = String(cell.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                        var found = String(normalized[cell.columnIndex - 1] || '').replace(/(outgoing|incoming)$/, '');
                        return wanted !== '' && wanted === found;
                    });
                    if (!expectPt || expectPt !== actualPt || !sameColumns) {
                        throw new Error('The sheet has changed. Refresh and try again.');
                    }
                }
                cells.forEach(function (cell) {
                    var col = cell.columnIndex;
                    var name = normalized[col - 1];
                    if (!Number.isInteger(col) || !name || !allowed.test(name) || seen[col] ||
                        normalized.indexOf(name) !== normalized.lastIndexOf(name) ||
                        protectedCols[col - 1] || formulas[col - 1] ||
                        !['string', 'number', 'boolean'].includes(typeof cell.value)) {
                        throw new Error('Invalid or protected workflow column');
                    }
                    seen[col] = true;
                });
                cells.forEach(function (cell) {
                    sheet.getRange(rowIndex, cell.columnIndex).setValue(cell.value);
                });
                SpreadsheetApp.flush();
            } finally {
                workflowLock.releaseLock();
            }
            return jsonSuccess('Workflow cells updated successfully');
        }

        // ============== UPDATE CELL ==============
        else if (action === 'updateCell') {
            var rowIndex = parseInt(params.rowIndex);
            var columnIndex = parseInt(params.columnIndex);
            var value = params.value;

            if (isNaN(rowIndex) || rowIndex < 1 || isNaN(columnIndex) || columnIndex < 1) {
                throw new Error("Invalid row or column index for update");
            }

            assertWritableCell(sheet, sheetName, rowIndex, columnIndex);
            var targetCell = sheet.getRange(rowIndex, columnIndex);

            if (sheetName === 'FMS' && columnIndex === getFmsLayout(sheet).ptCol) {
                var ptLock = LockService.getScriptLock();
                ptLock.waitLock(30000);
                try {
                    var existingPt = String(targetCell.getDisplayValues()[0][0]).trim();
                    if (existingPt) return jsonSuccess('PT number already assigned', { ptNo: existingPt });
                    var layout = getFmsLayout(sheet);
                    if (rowIndex <= layout.headerRow) throw new Error('Invalid PT entry row');
                    var ptRow = [];
                    ptRow[layout.ptCol - 1] = value;
                    validatePtNumbers(sheet, layout, [ptRow]);
                    targetCell.setValue(value);
                    SpreadsheetApp.flush();
                } finally {
                    ptLock.releaseLock();
                }
            } else {
                targetCell.setValue(value);
                SpreadsheetApp.flush();
            }

            return jsonSuccess("Cell updated successfully");
        }

        // ============== DELETE ==============
        else if (action === 'delete') {
            var rowIndex = parseInt(params.rowIndex);

            if (isNaN(rowIndex) || rowIndex < 2) {
                throw new Error("Invalid row index for delete");
            }

            sheet.deleteRow(rowIndex);
            SpreadsheetApp.flush();

            return jsonSuccess("Row deleted successfully");
        }

        // ============== MARK DELETED ==============
        else if (action === 'markDeleted') {
            var rowIndex = parseInt(params.rowIndex);
            var columnIndex = parseInt(params.columnIndex);
            var value = params.value || 'Yes';

            if (isNaN(rowIndex) || rowIndex < 2) {
                throw new Error("Invalid row index for marking as deleted");
            }
            if (isNaN(columnIndex) || columnIndex < 1) {
                throw new Error("Invalid column index for marking as deleted");
            }

            assertWritableCell(sheet, sheetName, rowIndex, columnIndex);
            sheet.getRange(rowIndex, columnIndex).setValue(value);
            SpreadsheetApp.flush();

            return jsonSuccess("Row marked as deleted successfully");
        }

        // ============== BATCH INSERT (NEW - FOR MULTIPLE ROWS) ==============
        else if (action === 'batchInsert') {
            var rowsData = JSON.parse(params.rowsData);

            if (!Array.isArray(rowsData) || rowsData.length === 0 || !rowsData.every(function (row) { return Array.isArray(row) && row.length > 0; })) {
                throw new Error("Invalid rows data for batch insert");
            }

            var batchLock = LockService.getScriptLock();
            batchLock.waitLock(30000);
            try {
                var targetRow = nextInputRow(sheet, sheetName);
                var width = Math.max.apply(null, rowsData.map(function (row) { return row.length; }));
                var protectedCols = getProtectedFormulaColumns(sheet, sheetName, width);
                var layout = sheetName === "FMS" ? getFmsLayout(sheet) : null;
                if (layout) validatePtNumbers(sheet, layout, rowsData);
                for (var r = 0; r < rowsData.length; r++) {
                    writeInputCells(sheet, targetRow + r, rowsData[r], protectedCols);
                }
                SpreadsheetApp.flush();
            } finally {
                batchLock.releaseLock();
            }

            return jsonSuccess("Batch insert successful", { rowsInserted: rowsData.length });
        }

        else {
            throw new Error("Unknown action: " + action);
        }
    } catch (error) {
        console.error("Error in doPost:", error);
        return ContentService.createTextOutput(JSON.stringify({
            success: false,
            error: error.toString()
        })).setMimeType(ContentService.MimeType.JSON);
    }
}

function handleFileUpload(e, postData) {
    try {
        var params = e.parameter || {};
        postData = postData || {};

        var base64Data = postData.base64Data || params.base64Data;
        var fileName = postData.fileName || params.fileName || "document.pdf";
        var mimeType = postData.mimeType || params.mimeType || "application/pdf";
        var folderId = postData.folderId || params.folderId || "1wyuYLkXUsNQQCLhX-WKCfs1yxU10EDv-";

        if (!base64Data) {
            throw new Error("Missing base64Data for file upload");
        }

        var fileUrl = uploadFileToDrive(base64Data, fileName, mimeType, folderId);

        if (!fileUrl) {
            throw new Error("Failed to upload file to Google Drive");
        }

        return ContentService.createTextOutput(JSON.stringify({
            success: true,
            fileUrl: fileUrl,
            message: "File uploaded successfully"
        })).setMimeType(ContentService.MimeType.JSON);
    } catch (error) {
        console.error("Error in handleFileUpload:", error);
        return ContentService.createTextOutput(JSON.stringify({
            success: false,
            error: error.toString()
        })).setMimeType(ContentService.MimeType.JSON);
    }
}

function uploadFileToDrive(base64Data, fileName, mimeType, folderId) {
    try {
        let fileData = base64Data;
        if (base64Data.indexOf('base64,') !== -1) {
            fileData = base64Data.split('base64,')[1];
        }

        const decoded = Utilities.base64Decode(fileData);
        const blob = Utilities.newBlob(decoded, mimeType, fileName);
        const targetFolderId = folderId || "1wyuYLkXUsNQQCLhX-WKCfs1yxU10EDv-";
        const folder = DriveApp.getFolderById(targetFolderId);
        const file = folder.createFile(blob);

        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

        return "https://drive.google.com/file/d/" + file.getId() + "/view";
    } catch (error) {
        console.error("Error in uploadFileToDrive:", error);
        throw error;
    }
}

// ---- One-time speed fix: photos stored as base64 text inside FMS cells ----
// Run movePhotosToDrive() from the editor. Each such cell is saved as a file in Drive
// and replaced with its view link. A cell is only changed after its upload succeeds.
function movePhotosToDrive() {
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
        var sheet = getSpreadsheet().getSheetByName("FMS");
        var layout = getFmsLayout(sheet);
        var headers = sheet.getRange(layout.headerRow, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
        var photoCol = 0;
        for (var c = 0; c < headers.length; c++) {
            if (/photo|image/i.test(headers[c])) { photoCol = c + 1; break; }
        }
        if (!photoCol) throw new Error("Photo column not found");

        var rowCount = sheet.getLastRow() - layout.headerRow;
        if (rowCount < 1) return;
        var values = sheet.getRange(layout.headerRow + 1, photoCol, rowCount, 1).getValues();
        var moved = 0;

        for (var i = 0; i < rowCount; i++) {
            var cell = String(values[i][0]);
            if (cell.indexOf("data:") === -1) continue;
            var row = layout.headerRow + 1 + i;
            var links = cell.split(/,(?=data:|https?:)/).map(function (item, n) {
                var match = /^data:([^;]+);base64,/.exec(item);
                if (!match) return item;
                var ext = match[1].indexOf("pdf") !== -1 ? "pdf" : (match[1].indexOf("png") !== -1 ? "png" : "jpg");
                return uploadFileToDrive(item, "fms_row" + row + "_" + n + "." + ext, match[1]);
            });
            sheet.getRange(row, photoCol).setValue(links.join(","));
            console.log("row " + row + " -> " + links.join(","));
            moved++;
        }

        SpreadsheetApp.flush();
        invalidateSheetCache("FMS");
        console.log("Done. Cells moved: " + moved);
    } finally {
        lock.releaseLock();
    }
}
