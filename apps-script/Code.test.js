import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./Code.gs', import.meta.url), 'utf8');
const protectedColumns = [12, 14, 17, 19]; // 1-based L, N, Q, S

function backend(newLayout = false) {
  const values = Array.from({ length: 12 }, () => Array(21).fill(''));
  values[5] = ['Timestamp', 'Name', 'Date', 'Department', 'Debit', 'Credit', 'Group Head', 'Firm', 'Reason', 'Person', 'Photo', 'Planned1', 'Actual 1', 'Delay1', 'Status', 'Remark 1', 'Planned2', 'Actual 2', 'Delay2', 'Remark 2', 'PT No'];
  values[6][0] = 'existing entry';
  values[6][20] = 'PT-0001';
  // Calculated output extends beyond the last input row.
  const formulas = new Map(protectedColumns.map(col => [`7:${col}`, '=ARRAYFORMULA(A7:A)']));
  formulas.set('7:11', '=HYPERLINK("https://example.com", "Receipt")');
  if (newLayout) {
    values.forEach(row => row.splice(14, 0, ''));
    values[5][14] = 'HOD Name';
    for (const col of protectedColumns) formulas.delete(`7:${col}`);
    [12, 14, 18, 20].forEach(col => formulas.set(`7:${col}`, '=ARRAYFORMULA(A7:A)'));
  }
  const writes = [];
  const sheet = {
    getLastRow: () => values.length,
    getLastColumn: () => newLayout ? 22 : 21,
    getRange(row, col, height = 1, width = 1) {
      return {
        getValues: () => Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => values[row + r - 1]?.[col + c - 1] ?? '')),
        getDisplayValues() { return this.getValues(); },
        getFormulas: () => Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => formulas.get(`${row + r}:${col + c}`) || '')),
        getFormula: () => formulas.get(`${row}:${col}`) || '',
        setValue(value) {
          writes.push({ row, col, value });
          values[row - 1] ??= Array(21).fill('');
          values[row - 1][col - 1] = value;
        }
      };
    }
  };
  const properties = new Map();
  const context = vm.createContext({
    console: { error() {} },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), flush() {} },
    CacheService: { getScriptCache: () => ({ get: () => null, removeAll() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties.get(key), setProperty: (key, value) => properties.set(key, value) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) }
  });
  vm.runInContext(source, context);
  return {
    writes,
    call: (action, payload) => context.doPost({ parameter: { action, sheetName: 'FMS', ...payload } })
  };
}

test('row updates preserve Planned/Delay output cells and existing formulas', () => {
  const { call, writes } = backend();
  assert.equal(call('update', { rowIndex: 7, rowData: JSON.stringify(Array(21).fill('overwrite')) }).success, true);
  assert.ok(writes.some(write => write.col === 13));
  assert.ok(writes.every(write => ![...protectedColumns, 11].includes(write.col)));
});

test('workflow batch saves only supplied inputs including blank remarks', () => {
  const { call, writes } = backend(true);
  const cells = [
    { columnIndex: 5, value: 200 }, { columnIndex: 15, value: 'HOD' },
    { columnIndex: 17, value: '' }, { columnIndex: 13, value: '12/09/2026 10:00:00' },
    { columnIndex: 16, value: 'Approved' }
  ];
  assert.equal(call('updateCells', { rowIndex: 7, cells: JSON.stringify(cells) }).success, true);
  assert.deepEqual(writes, cells.map(cell => ({ row: 7, col: cell.columnIndex, value: cell.value })));
});

test('invalid workflow batches fail validation before any cell is written', () => {
  for (const invalid of [12, 14, 18, 20, 11, 22, 23, 0, 5.5, 15]) {
    const { call, writes } = backend(true);
    const cells = [{ columnIndex: 15, value: 'HOD' }, { columnIndex: invalid, value: 'overwrite' }];
    assert.equal(call('updateCells', { rowIndex: 7, cells: JSON.stringify(cells) }).success, false);
    assert.equal(writes.length, 0);
  }
  const { call, writes } = backend(true);
  for (const rowIndex of [1, 6, 13, 7.5]) {
    assert.equal(call('updateCells', { rowIndex, cells: JSON.stringify([{ columnIndex: 15, value: 'HOD' }]) }).success, false);
  }
  assert.equal(writes.length, 0);
});

for (const action of ['updateCell', 'markDeleted']) {
  test(`${action} rejects every Planned/Delay column and formula anchor`, () => {
    const { call, writes } = backend();
    for (const columnIndex of [...protectedColumns, 11]) {
      assert.equal(call(action, { rowIndex: 7, columnIndex, value: 'overwrite' }).success, false);
    }
    assert.equal(writes.length, 0);
  });
}

test('insert uses the next input row and leaves formula columns untouched', () => {
  const { call, writes } = backend();
  const result = call('insert', { rowData: JSON.stringify([...Array(20).fill('input'), 'PT-0253']) });
  assert.equal(result.success, true);
  assert.equal(result.ptNo, 'PT-0253');
  assert.ok(writes.every(write => write.row === 8 && !protectedColumns.includes(write.col)));
});

test('batch inserts skip formula columns and preserve app-generated PT numbers', () => {
  const { call, writes } = backend();
  assert.equal(call('batchInsert', { rowsData: JSON.stringify([[...Array(20).fill('first'), 'PT-0253'], [...Array(20).fill('second'), 'PT-0254']]) }).success, true);
  assert.ok(writes.every(write => !protectedColumns.includes(write.col)));
  assert.deepEqual(writes.filter(write => write.col === 21), [
    { row: 8, col: 21, value: 'PT-0253' },
    { row: 9, col: 21, value: 'PT-0254' }
  ]);
});

test('missing or duplicate app PT numbers are rejected before any row is written', () => {
  const { call, writes } = backend();
  assert.equal(call('insert', { rowData: JSON.stringify(Array(11).fill('input')) }).success, false);
  const duplicate = call('insert', { rowData: JSON.stringify([...Array(20).fill('input'), 'PT-0001']) });
  assert.match(duplicate.error, /PT_NUMBER_CONFLICT/);
  assert.equal(call('batchInsert', { rowsData: JSON.stringify([
    [...Array(20).fill('first'), 'PT-0253'], [...Array(20).fill('second'), 'PT-0253']
  ]) }).success, false);
  assert.equal(writes.length, 0);
});

test('missing PT cell can be filled by app and existing PT is preserved', () => {
  const { call, writes } = backend();
  assert.match(call('updateCell', { rowIndex: 8, columnIndex: 21, value: 'PT-0001' }).error, /PT_NUMBER_CONFLICT/);
  assert.equal(writes.length, 0);
  assert.equal(call('updateCell', { rowIndex: 8, columnIndex: 21, value: 'PT-0253' }).success, true);
  assert.equal(call('updateCell', { rowIndex: 8, columnIndex: 21, value: 'PT-0254' }).ptNo, 'PT-0253');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value, 'PT-0253');
});


test('Login reads bypass stale sheet cache when page access is removed manually', () => {
  let pageAccess = 'Dashboard, HOD Approval';
  let reads = 0;
  const context = vm.createContext({
    console: { error() {} },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({
      getDataRange: () => ({ getValues: () => { reads++; return [['Page Access'], [pageAccess]]; } })
    }) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) }
  });
  vm.runInContext(source, context);
  context.readSheetCache = () => { throw new Error('Login must not use stale permissions'); };
  context.writeSheetCache = () => { throw new Error('Login must not cache permissions'); };
  assert.equal(context.doGet({ parameter: { sheet: 'Login' } }).data[1][0], 'Dashboard, HOD Approval');
  pageAccess = '';
  assert.equal(context.doGet({ parameter: { sheet: 'Login' } }).data[1][0], '');
  assert.equal(reads, 2);
});


test('inserted HOD column keeps new Planned/Delay columns protected and workflow cells writable', () => {
  const { call, writes } = backend(true);
  for (const columnIndex of [12, 14, 18, 20]) {
    assert.equal(call('updateCell', { rowIndex: 8, columnIndex, value: 'overwrite' }).success, false);
  }
  assert.equal(writes.length, 0);
  for (const columnIndex of [13, 15, 16, 17, 19, 21]) {
    assert.equal(call('updateCell', { rowIndex: 8, columnIndex, value: 'workflow input' }).success, true);
  }
  assert.deepEqual(writes.map(write => write.col), [13, 15, 16, 17, 19, 21]);
  writes.length = 0;
  assert.equal(call('update', { rowIndex: 8, rowData: JSON.stringify(Array(22).fill('input')) }).success, true);
  assert.ok(writes.every(write => ![12, 14, 18, 20].includes(write.col)));
});
