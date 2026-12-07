import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { getEntryAccessParams } from '../utils/entryAccess.js';
import { isApprovedEntry } from '../utils/entryStatus.js';

test('sheet records include own pending entries while balances exclude unapproved amounts', async () => {
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: { entry: fileURLToPath(new URL('./api.js', import.meta.url)), formats: ['es'] },
      write: false,
      minify: false
    }
  });
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  };
  const headers = ['Timestamp', 'Name', 'Date', 'Department', 'Debit Amount', 'Credit Amount', 'Group Head', 'Firm Name', 'Reason', 'Name Of The Person Amount Given', 'Photo', 'Planned 1', 'Actual 1', 'Delay 1', 'Status'];
  const row = (name, status = '', debit = 100, credit = 0) => [
    '2026-11-01T12:00:00.000Z', name, '2026-11-01', 'Factory', debit, credit,
    'Fooding', 'Pmmpl', 'Expenses', 'Recipient', '', '', '', '', status
  ];
  let rows = [headers, ...Array.from({ length: 32 }, () => row('Rajendra Kumar')), row('Arjun Sahoo', 'Approved')];
  globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: true, data: rows }) });

  try {
    const output = Array.isArray(bundle) ? bundle[0].output : bundle.output;
    const { api } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
    const params = { ...getEntryAccessParams({ name: 'Rajendra Kumar', username: 'PMMPL-520' }), limit: 100000 };
    const pending = await api.getEntries(params);
    assert.equal(pending.entries.length, 32);
    assert.ok(pending.entries.every(entry => entry.name === 'Rajendra Kumar' && entry.status === 'Pending'));
    assert.equal((await api.getEntries({ ...params, status: 'Approved' })).entries.length, 0);
    assert.equal((await api.getSummary(params)).summary.netBalance, 0);

    rows = [headers, row('Rajendra Kumar', 'Approved', 0, 500), row('Rajendra Kumar', 'Pending', 200), row('Rajendra Kumar', 'Rejected', 300), row('Arjun Sahoo', 'Approved', 900)];
    rows[3][12] = '12/03/2026 16:31:00'; // Rejected entries also have an HOD action date.
    rows[3][17] = '12/04/2026 16:31:00'; // Even old tally history must exclude them.
    const mixed = await api.getEntries({ ...params, force: true });
    assert.equal(mixed.entries.length, 3);
    assert.equal(mixed.entries.filter(isApprovedEntry).length, 1);
    const approvedRecords = await api.getEntries({ ...params, status: 'Approved' });
    assert.equal(approvedRecords.totalCount, 1);
    assert.equal(approvedRecords.entries[0].name, 'Rajendra Kumar');
    assert.equal(approvedRecords.entries[0].creditAmount, 500);
    assert.equal((await api.getSummary(params)).summary.netBalance, 500);

    // Approval and tally must never send row-wide blank placeholders: legacy
    // deployments can overwrite Planned/Delay array formulas with those blanks.
    const writes = [];
    globalThis.fetch = async (input, options) => {
      if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: rows }) };
      const url = new URL(input);
      writes.push(url);
      return { text: async () => JSON.stringify({ success: true }) };
    };
    assert.equal((await api.approveEntry({ rowIndex: 7, remark: '' })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [16, 13, 15]);
    assert.ok(writes.every(url => url.searchParams.get('action') === 'updateCell' && url.searchParams.get('sheetName') === 'FMS'));
    assert.equal(writes[0].searchParams.get('value'), '');
    writes.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 2 })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [18, 20]);
    writes.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 3 })).success, false);
    assert.equal((await api.verifyTallyEntry({ rowIndex: 4 })).success, false);
    assert.equal(writes.length, 0);

    // Partial approval closes the same row at the approved amount; no remainder row.
    rows = [headers, row('Rajendra Kumar', 'Pending', 220), row('Rajendra Kumar', 'Pending', 0, 500)];
    const approvalWrites = [];
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (options.method === 'POST') {
        approvalWrites.push(url);
        rows[Number(url.searchParams.get('rowIndex')) - 1][Number(url.searchParams.get('columnIndex')) - 1] = url.searchParams.get('value');
      }
      return { text: async () => JSON.stringify(options.method === 'GET' ? { success: true, data: rows } : { success: true }) };
    };
    await api.getEntries({ force: true, limit: 100000 });
    for (const invalid of ['', 0, -1, 221, 'bad', 200.123]) {
      assert.equal((await api.approveEntry({ rowIndex: 2, approvedAmount: invalid })).success, false);
    }
    assert.equal(approvalWrites.length, 0);
    const partial = await api.approveEntry({ rowIndex: 2, approvedAmount: 200, remark: 'Bill checked' });
    assert.equal(partial.success, true);
    assert.equal(partial.entry.debitAmount, 200);
    assert.match(partial.entry.remark1, /Requested: INR 220.00; Approved: INR 200.00; Unapproved amount closed: INR 20.00/);
    assert.deepEqual(approvalWrites.map(url => Number(url.searchParams.get('columnIndex'))), [5, 16, 13, 15]);
    const approvedAfterReload = await api.getEntries({ force: true, status: 'Approved', limit: 100000 });
    assert.equal(approvedAfterReload.entries.length, 1);
    assert.equal(approvedAfterReload.entries[0].debitAmount, 200);
    assert.equal((await api.getEntries({ status: 'Pending', limit: 100000 })).entries.length, 1);
    assert.equal(rows.length, 3);
    assert.equal((await api.getSummary(params)).summary.totalDebit, 200);
    approvalWrites.length = 0;
    assert.equal((await api.approveEntry({ rowIndex: 3, approvedAmount: 400 })).success, true);
    assert.equal(approvalWrites[0].searchParams.get('columnIndex'), '6');
    assert.equal(approvalWrites[0].searchParams.get('value'), '400');
    await api.getEntries({ force: true, limit: 100000 });
    assert.equal((await api.getEntries({ status: 'Pending', limit: 100000 })).entries.length, 0);
    assert.equal((await api.getSummary(params)).summary.totalCredit, 400);

    // Generation uses the full fresh sheet, not cached/user-filtered records.
    const numbered = (ptNo) => [...row('Another User'), '', '', '', '', '', ptNo];
    let currentRows = [headers, numbered('PT-0252'), numbered('PT-0001'), row('No PT Yet')];
    currentRows[1][11] = '12/05/2026 15:44:00';
    currentRows[1][16] = '2026-12-07T07:09:00.000Z';
    const submittedRows = [];
    globalThis.fetch = async (input, options) => {
      if (options.method === 'GET') {
        return { text: async () => JSON.stringify({ success: true, data: currentRows }) };
      }
      const submitted = JSON.parse(options.body.get('rowData'));
      submittedRows.push(submitted);
      if (submittedRows.length === 1) {
        currentRows.push(numbered('PT-0253'));
        return { text: async () => JSON.stringify({ success: false, error: 'PT_NUMBER_CONFLICT: PT-0253' }) };
      }
      return { text: async () => JSON.stringify({ success: true, ptNo: submitted[20] }) };
    };
    assert.equal((await api.getNextPtNumber()).ptNo, 'PT-0253');
    assert.equal(submittedRows.length, 0);
    const created = await api.createEntry({ name: 'Rajendra Kumar', firmName: 'Pmmpl', date: '2026-12-07', debitAmount: 100 });
    assert.equal(created.success, true);
    assert.equal(created.ptNo, 'PT-0254');
    assert.deepEqual(submittedRows.map(row => row[20]), ['PT-0253', 'PT-0254']);
    assert.ok(submittedRows.every(row => row.slice(11, 20).every(cell => cell === null)));
    assert.equal(created.entry.firmName, 'Pmmpl');

    const repairWrites = [];
    // Persist the generated number so every UI reads the same identifier.
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: currentRows }) };
      repairWrites.push(url);
      const index = Number(url.searchParams.get('rowIndex')) - 1;
      currentRows[index][20] = url.searchParams.get('value');
      return { text: async () => JSON.stringify({ success: true }) };
    };
    assert.equal((await api.assignMissingPtNumbers()).assigned, 1);
    assert.equal(repairWrites[0].searchParams.get('value'), 'PT-0254');
    const repaired = await api.getEntries({ force: true, limit: 100000 });
    assert.equal(repaired.entries.find(entry => entry.name === 'No PT Yet').ptNo, 'PT-0254');
    assert.equal(repaired.entries.find(entry => entry.ptNo === 'PT-0252').planned1, '12/05/2026 15:44:00');
    assert.equal(repaired.entries.find(entry => entry.ptNo === 'PT-0252').planned2, '2026-12-07T07:09:00.000Z');
    assert.equal((await api.assignMissingPtNumbers()).assigned, 0);
    assert.equal(repairWrites.length, 1);

    const storedBeforeFailure = storage.get('pete_cash_entries');
    globalThis.fetch = async (input, options) => ({ text: async () => JSON.stringify(
      options.method === 'GET' ? { success: true, data: currentRows } : { success: false, error: 'Write denied' }
    ) });
    assert.equal((await api.createEntry({ date: '2026-12-07', debitAmount: 100 })).success, false);
    assert.equal(storage.get('pete_cash_entries'), storedBeforeFailure);

    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: false, error: 'Read denied' }) });
    assert.equal((await api.createEntry({ date: '2026-12-07', debitAmount: 100 })).success, false);

    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: false, error: 'Write denied' }) });
    assert.equal((await api.approveEntry({ rowIndex: 7 })).success, false);
    assert.equal((await api.verifyTallyEntry({ rowIndex: 7 })).success, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});
