import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { getEntryAccessParams } from '../utils/entryAccess.js';
import { isApprovedEntry } from '../utils/entryStatus.js';

for (const batchEnabled of [false, true]) {
test(`sheet approval and balances with batch updates ${batchEnabled ? 'enabled' : 'disabled (default)'}`, async t => {
  t.mock.method(console, 'warn', () => {});
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'import.meta.env.VITE_FMS_BATCH_UPDATES': JSON.stringify(String(batchEnabled)) },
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
  const headers = ['Timestamp', 'Name', 'Date', 'Department', 'Debit Amount (Outgoing)', 'Credit Amount (Incoming)', 'Group Head', 'Firm Name', 'Reason', 'Name Of The Person Amount Given', 'Photo', 'Planned 1', 'Actual 1', 'Delay 1', 'HOD Name', 'Status', 'Remark 1', 'Planned 2', 'Actual 2', 'Delay 2', 'Remark 2', 'PT No'];
  const row = (name, status = '', debit = 100, credit = 0) => [
    '2026-11-01T12:00:00.000Z', name, '2026-11-01', 'Factory', debit, credit,
    'Fooding', 'Pmmpl', 'Expenses', 'Recipient', '', '', '', '', '', status, '', '', '', '', '', ''
  ];
  let rows = [headers, ...Array.from({ length: 32 }, () => row('Rajendra Kumar')), row('Arjun Sahoo', 'Approved')];
  globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: true, data: rows }) });

  try {
    const output = Array.isArray(bundle) ? bundle[0].output : bundle.output;
    const { api } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
    const loginHeaders = ['Name', 'User name', 'Password', 'Firm name', 'Assign Role', 'Page Acess'];
    let loginRows = [loginHeaders, ['Anjali prasad', 'PMMPL-46', 'example-password', 'RKL, Purab, Refratech', 'HOD', 'Dashboard, HOD Approval']];
    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: true, data: loginRows }) });
    assert.equal((await api.getUsers({ force: true })).users[0].role, 'HOD');
    loginRows = [loginHeaders, ['Anjali prasad', 'PMMPL-46', 'example-password', 'Purab', 'User', 'Pete Record']];
    const refreshedUser = (await api.getUsers({ force: true })).users[0];
    assert.equal(refreshedUser.role, 'User');
    assert.equal(refreshedUser.pageAccess, 'Pete Record');
    assert.equal(refreshedUser.firmName, 'Purab');
    loginRows[1][5] = '';
    assert.equal((await api.getUsers({ force: true })).users[0].pageAccess, '');
    const loginWrites = [];
    globalThis.fetch = async (input, options) => {
      if (options.method === 'POST') {
        loginWrites.push(new URL(input));
        return { text: async () => JSON.stringify({ success: true }) };
      }
      return { text: async () => JSON.stringify({ success: true, data: loginRows }) };
    };
    assert.equal((await api.updateUser({ username: 'PMMPL-46', pageAccess: 'HOD Approval' })).success, true);
    assert.deepEqual(loginWrites.map(url => [Number(url.searchParams.get('columnIndex')), url.searchParams.get('value')]).slice(-2), [[5, 'User'], [6, 'HOD Approval']]);
    assert.equal((await api.getUsers()).users[0].role, 'User');

    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: false, error: 'Read denied' }) });
    assert.equal((await api.getUsers({ force: true })).success, false);
    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: true, data: rows }) });
    const params = { createdBy: ['Rajendra Kumar', 'PMMPL-520'], limit: 100000 };
    const firmParams = getEntryAccessParams({ name: 'Anjali prasad', role: 'HOD', firmName: ' RKL, Purab, Refratech ' });
    const originalRows = rows;
    rows = [headers, row('Employee A', 'Approved', 100), row('Employee B', 'Approved', 200), row('Employee C', 'Pending', 300)];
    rows[1][7] = 'RKL';
    rows[2][7] = 'Purab';
    rows[3][7] = 'Pmmpl';
    const firmEntries = await api.getEntries({ ...firmParams, force: true });
    assert.deepEqual(firmEntries.entries.map(e => e.name), ['Employee A', 'Employee B']);
    assert.equal((await api.getSummary(firmParams)).summary.netBalance, -300);
    assert.equal((await api.getEntries({ ...getEntryAccessParams({ firmName: 'All' }), limit: 100000 })).entries.length, 3);
    rows = originalRows;
    const pending = await api.getEntries({ ...params, force: true });
    assert.equal(pending.entries.length, 32);
    assert.ok(pending.entries.every(entry => entry.name === 'Rajendra Kumar' && entry.status === 'Pending'));
    assert.equal((await api.getEntries({ ...params, status: 'Approved' })).entries.length, 0);
    assert.equal((await api.getSummary(params)).summary.netBalance, 0);

    rows = [headers, row('Rajendra Kumar', 'Approved', 0, 500), row('Rajendra Kumar', 'Pending', 200), row('Rajendra Kumar', 'Rejected', 300), row('Arjun Sahoo', 'Approved', 900)];
    rows[3][12] = '12/03/2026 16:31:00'; // Rejected entries also have an HOD action date.
    rows[3][18] = '12/04/2026 16:31:00'; // Even old tally history must exclude them.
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
    let unsupportedActionError = 'Error: Unknown action: updateCells';
    globalThis.fetch = async (input, options) => {
      if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: rows }) };
      const url = new URL(input);
      if (url.searchParams.get('action') === 'updateCells') {
        return { text: async () => JSON.stringify({ success: false, error: unsupportedActionError }) };
      }
      writes.push(url);
      return { text: async () => JSON.stringify({ success: true }) };
    };
    assert.equal((await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 2, remark: '' })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [15, 17, 13, 16]);
    assert.ok(writes.every(url => url.searchParams.get('action') === 'updateCell' && url.searchParams.get('sheetName') === 'FMS'));
    assert.equal(writes[0].searchParams.get('value'), 'Anjali prasad');
    for (const message of ['Unknown action: updateCells', ' Error: Unknown action: updateCells\n']) {
      unsupportedActionError = message;
      writes.length = 0;
      assert.equal((await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 2 })).success, true);
      assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [15, 17, 13, 16]);
    }
    writes.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 2 })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [19, 21]);
    writes.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 3 })).success, false);
    assert.equal((await api.verifyTallyEntry({ rowIndex: 4 })).success, false);
    assert.equal(writes.length, 0);

    // Partial approval closes the same row at the approved amount; no remainder row.
    rows = [headers, row('Rajendra Kumar', 'Pending', 220), row('Rajendra Kumar', 'Pending', 0, 500)];
    for (const item of rows.slice(1)) {
      for (const index of [11, 13, 17, 19]) item[index] = `protected-${index}`;
    }
    const protectedBefore = rows.slice(1).map(item => [11, 13, 17, 19].map(index => item[index]));
    const approvalWrites = [];
    const batchRequests = [];
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (options.method === 'POST') {
        assert.equal(url.searchParams.get('action'), batchEnabled ? 'updateCells' : 'updateCell');
        const cells = batchEnabled ? JSON.parse(options.body.get('cells')) : [{
          columnIndex: Number(url.searchParams.get('columnIndex')), value: url.searchParams.get('value')
        }];
        batchRequests.push(cells);
        for (const cell of cells) {
          const cellUrl = new URL(url);
          cellUrl.searchParams.set('columnIndex', cell.columnIndex);
          cellUrl.searchParams.set('value', cell.value);
          approvalWrites.push(cellUrl);
          rows[Number(url.searchParams.get('rowIndex')) - 1][cell.columnIndex - 1] = String(cell.value);
        }
      }
      return { text: async () => JSON.stringify(options.method === 'GET' ? { success: true, data: rows } : { success: true }) };
    };
    await api.getEntries({ force: true, limit: 100000 });
    for (const invalid of ['', 0, -1, 221, 'bad', 200.123]) {
      assert.equal((await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 2, approvedAmount: invalid })).success, false);
    }
    assert.equal(approvalWrites.length, 0);
    for (const hodName of [undefined, '', '   ']) {
      const result = await api.approveEntry({ rowIndex: 2, approvedAmount: 200, hodName });
      assert.equal(result.success, false);
      assert.match(result.error, /Select HOD Name/);
    }
    assert.equal(approvalWrites.length, 0);
    const partial = await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 2, approvedAmount: 200, remark: 'Bill checked' });
    assert.equal(partial.success, true);
    assert.equal(batchRequests.length, batchEnabled ? 1 : 5);
    assert.equal(batchRequests[0].length, batchEnabled ? 5 : 1);
    assert.equal(partial.entry.debitAmount, 200);
    assert.equal(partial.entry.hodName, 'Anjali prasad');
    assert.match(partial.entry.remark1, /^Bill checked/);
    assert.match(partial.entry.remark1, /Requested: INR 220.00; Approved: INR 200.00; Unapproved amount closed: INR 20.00/);
    assert.deepEqual(approvalWrites.map(url => Number(url.searchParams.get('columnIndex'))), [5, 15, 17, 13, 16]);
    const approvedAfterReload = await api.getEntries({ force: true, status: 'Approved', limit: 100000 });
    assert.equal(approvedAfterReload.entries.length, 1);
    assert.equal(approvedAfterReload.entries[0].debitAmount, 200);
    assert.equal(approvedAfterReload.entries[0].hodName, 'Anjali prasad');
    assert.equal((await api.getEntries({ status: 'Pending', limit: 100000 })).entries.length, 1);
    assert.equal(rows.length, 3);
    assert.equal((await api.getSummary(params)).summary.totalDebit, 200);
    approvalWrites.length = 0;
    assert.equal((await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 3, approvedAmount: 400 })).success, true);
    assert.equal(approvalWrites[0].searchParams.get('columnIndex'), '6');
    assert.equal(approvalWrites[0].searchParams.get('value'), '400');
    await api.getEntries({ force: true, limit: 100000 });
    assert.equal((await api.getEntries({ status: 'Pending', limit: 100000 })).entries.length, 0);
    assert.equal((await api.getSummary(params)).summary.totalCredit, 400);
    assert.deepEqual(rows.slice(1).map(item => [11, 13, 17, 19].map(index => item[index])), protectedBefore);
    approvalWrites.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 2 })).success, true);
    assert.deepEqual(approvalWrites.map(url => Number(url.searchParams.get('columnIndex'))), [19, 21]);
    assert.equal(rows[1][14], 'Anjali prasad');
    assert.deepEqual(rows.slice(1).map(item => [11, 13, 17, 19].map(index => item[index])), protectedBefore);
    approvalWrites.length = 0;
    assert.equal((await api.rejectEntry({ rowIndex: 3 })).success, false);
    assert.equal(approvalWrites.length, 0);
    assert.equal((await api.rejectEntry({ rowIndex: 3, hodName: 'Second HOD', remark: 'Rejected after review' })).success, true);
    assert.equal(rows[2][14], 'Second HOD');
    assert.equal(rows[2][15], 'Rejected');
    assert.deepEqual(approvalWrites.map(url => Number(url.searchParams.get('columnIndex'))), [15, 17, 13, 16]);
    assert.deepEqual(rows.slice(1).map(item => [11, 13, 17, 19].map(index => item[index])), protectedBefore);
    approvalWrites.length = 0;
    rows[0] = [...headers];
    rows[0][14] = 'Missing HOD header';
    assert.equal((await api.approveEntry({ rowIndex: 2, hodName: 'Anjali prasad' })).success, false);
    assert.equal(approvalWrites.length, 0);
    rows[0] = headers;

    // An unconfirmed save must fail visibly and never trigger fallback writes.
    for (const response of ['<html>Sign in</html>', JSON.stringify({ success: false, error: 'Write denied' }), '{}']) {
      let posts = 0;
      globalThis.fetch = async (input, options) => {
        if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: rows }) };
        posts++;
        return { text: async () => response };
      };
      const before = storage.get('pete_cash_entries');
      assert.equal((await api.approveEntry({ rowIndex: 2, hodName: 'Anjali prasad' })).success, false);
      assert.equal(posts, 1);
      assert.equal(storage.get('pete_cash_entries'), before);
    }


    // A lost POST response must be reconciled against the entire saved action,
    // without resubmitting. A partial save must remain an error.
    for (const saveStatus of [true, false]) {
      rows = [headers, row('Rajendra Kumar', 'Pending', 205)];
      rows[1][21] = 'PT-0412';
      let posts = 0;
      globalThis.fetch = async (input, options) => {
        if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: rows }) };
        const url = new URL(input);
        const cells = batchEnabled ? JSON.parse(options.body.get('cells')) : [{
          columnIndex: Number(url.searchParams.get('columnIndex')), value: url.searchParams.get('value')
        }];
        posts++;
        for (const { columnIndex, value } of cells) {
          if (columnIndex === 16 && !saveStatus) continue;
          rows[1][columnIndex - 1] = columnIndex === 13 ? new Date(value).toISOString() : value;
        }
        if (batchEnabled || cells.some(cell => cell.columnIndex === 16)) {
          throw new DOMException('Response was lost after save', 'AbortError');
        }
        return { text: async () => JSON.stringify({ success: true }) };
      };
      await api.getEntries({ force: true, limit: 100000 });
      const before = storage.get('pete_cash_entries');
      const result = await api.approveEntry({ rowIndex: 2, hodName: 'Anjali prasad', approvedAmount: 205, remark: 'Checked' });
      assert.equal(result.success, saveStatus);
      assert.equal(posts, batchEnabled ? 1 : 4); // unchanged full amount needs no legacy write
      if (!saveStatus) assert.equal(storage.get('pete_cash_entries'), before);
    }

    // Generation uses the full fresh sheet, not cached/user-filtered records.
    const numbered = (ptNo) => { const item = row('Another User'); item[21] = ptNo; return item; };
    let currentRows = [headers, numbered('PT-0252'), numbered('PT-0001'), row('No PT Yet')];
    currentRows[1][11] = '12/05/2026 15:44:00';
    currentRows[1][17] = '2026-12-07T07:09:00.000Z';
    const submittedRows = [];
    const photoId = 'test-photo-file-id-123456';
    let uploadedPhotoUrl = `https://drive.google.com/drive/folders/test-folder?lfhs=2${photoId}`;
    globalThis.fetch = async (input, options) => {
      if (options.method === 'GET') {
        return { text: async () => JSON.stringify({ success: true, data: currentRows }) };
      }
      if (new URL(input).searchParams.get('action') === 'uploadFile') {
        return { text: async () => JSON.stringify({ success: true, fileUrl: uploadedPhotoUrl }) };
      }
      const submitted = JSON.parse(options.body.get('rowData'));
      submittedRows.push(submitted);
      if (submittedRows.length === 1) {
        currentRows.push(numbered('PT-0253'));
        return { text: async () => JSON.stringify({ success: false, error: 'PT_NUMBER_CONFLICT: PT-0253' }) };
      }
      return { text: async () => JSON.stringify({ success: true, ptNo: submitted[21] }) };
    };
    assert.equal((await api.getNextPtNumber()).ptNo, 'PT-0253');
    assert.equal(submittedRows.length, 0);
    const entryPayload = { name: 'Rajendra Kumar', firmName: 'Pmmpl', date: '2026-12-07', debitAmount: 100, photos: ['data:image/jpeg;base64,YQ=='] };
    const created = await api.createEntry(entryPayload);
    assert.equal(created.success, true);
    assert.equal(created.ptNo, 'PT-0254');
    assert.deepEqual(submittedRows.map(row => row[21]), ['PT-0253', 'PT-0254']);
    assert.ok(submittedRows.every(row => row.slice(11, 21).every(cell => cell === null)));
    assert.equal(created.entry.firmName, 'Pmmpl');
    assert.ok(submittedRows.every(row => row[10] === `https://drive.google.com/file/d/${photoId}/view`));

    uploadedPhotoUrl = 'https://drive.google.com/drive/folders/test-folder?lfhs=2';
    assert.equal((await api.createEntry(entryPayload)).success, false);
    assert.equal(submittedRows.length, 2);

    const repairWrites = [];
    // Persist the generated number so every UI reads the same identifier.
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (options.method === 'GET') return { text: async () => JSON.stringify({ success: true, data: currentRows }) };
      repairWrites.push(url);
      const index = Number(url.searchParams.get('rowIndex')) - 1;
      currentRows[index][21] = url.searchParams.get('value');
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
    assert.equal((await api.approveEntry({ hodName: 'Anjali prasad', rowIndex: 7 })).success, false);
    assert.equal((await api.verifyTallyEntry({ rowIndex: 7 })).success, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});
}
