import assert from 'node:assert/strict';
import test from 'node:test';
import { filterByAccess, getEntryAccessParams, getOwnEntryParams } from './entryAccess.js';
const entries = [
  { id: 'rkl', createdBy: 'Employee A', firmName: 'RKL' },
  { id: 'purab', createdBy: 'Employee B', firmName: ' Purab ' },
  { id: 'refratech', createdBy: 'Employee C', firmName: 'Refratech' },
  { id: 'pmmpl', createdBy: 'Anjali prasad', firmName: 'Pmmpl' },
  { id: 'partial', firmName: 'Purab Other' },
  { id: 'blank', firmName: '' },
];
test('HOD sees all creators in assigned firms and excludes unassigned own entries', () => {
  const user = { name: 'Anjali prasad', role: 'HOD', firmName: 'RKL, Purab, Refratech' };
  assert.deepEqual(filterByAccess(entries, getEntryAccessParams(user)).map(e => e.id), ['rkl', 'purab', 'refratech']);
});
test('custom page roles and regular users use sheet firm assignments', () => {
  for (const role of ['User', 'Dashboard, Pete Record, Tally Entry']) {
    assert.deepEqual(filterByAccess(entries, getEntryAccessParams({ role, firmName: ' purab, REFRATECH ' })).map(e => e.id), ['purab', 'refratech']);
  }
});
test('All grants all firms for any assigned role', () => {
  for (const role of ['Admin', 'HOD', 'User']) {
    assert.deepEqual(filterByAccess(entries, getEntryAccessParams({ role, firmName: ' all ' })), entries);
  }
});
test('missing user or firm assignments grant no data', () => {
  for (const user of [null, {}, { role: 'Admin' }, { firmName: ' , ' }]) {
    assert.deepEqual(filterByAccess(entries, getEntryAccessParams(user)), []);
  }
});
test('explicit creator queries still require an exact identity', () => {
  assert.deepEqual(filterByAccess(entries, { createdBy: [] }), []);
  assert.deepEqual(filterByAccess(entries, { createdBy: 'Employee' }), []);
  assert.deepEqual(filterByAccess(entries, { createdBy: ' employee a ' }).map(e => e.id), ['rkl']);
});
test('record views: admin sees all, others only their own entries', () => {
  assert.deepEqual(filterByAccess(entries, getOwnEntryParams({ name: 'Employee A' }, true)), entries);
  assert.deepEqual(filterByAccess(entries, getOwnEntryParams({ name: 'Employee A', firmName: 'All' }, false)).map(e => e.id), ['rkl']);
  assert.deepEqual(filterByAccess(entries, getOwnEntryParams({}, false)), []);
});
