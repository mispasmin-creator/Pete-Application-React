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
    const mixed = await api.getEntries({ ...params, force: true });
    assert.equal(mixed.entries.length, 3);
    assert.equal(mixed.entries.filter(isApprovedEntry).length, 1);
    assert.equal((await api.getSummary(params)).summary.netBalance, 500);

    // Approval and tally must never send row-wide blank placeholders: legacy
    // deployments can overwrite Planned/Delay array formulas with those blanks.
    const writes = [];
    globalThis.fetch = async input => {
      const url = new URL(input);
      writes.push(url);
      return { text: async () => JSON.stringify({ success: true }) };
    };
    assert.equal((await api.approveEntry({ rowIndex: 7, remark: '' })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [13, 15, 16]);
    assert.ok(writes.every(url => url.searchParams.get('action') === 'updateCell' && url.searchParams.get('sheetName') === 'FMS'));
    assert.equal(writes[2].searchParams.get('value'), '');
    writes.length = 0;
    assert.equal((await api.verifyTallyEntry({ rowIndex: 7 })).success, true);
    assert.deepEqual(writes.map(url => Number(url.searchParams.get('columnIndex'))), [18, 20]);

    globalThis.fetch = async () => ({ text: async () => JSON.stringify({ success: false, error: 'Write denied' }) });
    assert.equal((await api.approveEntry({ rowIndex: 7 })).success, false);
    assert.equal((await api.verifyTallyEntry({ rowIndex: 7 })).success, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});
