import assert from 'node:assert/strict';
import test from 'node:test';
import { filterByAccess, getEntryAccessParams } from './entryAccess.js';

const rajendra = { name: 'Rajendra Kumar', username: 'PMMPL-520', email: 'PMMPL-520', firmName: 'Pmmpl' };
const entries = [
  { id: 'arjun', createdBy: 'ARJUN SAHOO', firmName: 'Pmmpl', personName: 'Rajendra Kumar' },
  { id: 'rajendra-name', createdBy: ' RAJENDRA  KUMAR ', firmName: 'Pmmpl' },
  { id: 'rajendra-login', createdBy: 'pmmpl-520', firmName: 'Other' },
  { id: 'other', createdBy: 'Another User', firmName: 'Other' },
  { id: 'unknown', createdBy: '', firmName: 'Pmmpl' }
];
const ownIds = ['rajendra-name', 'rajendra-login'];

test('same firm and recipient name do not expose another user records', () => {
  const params = { ...getEntryAccessParams(rajendra), firmName: rajendra.firmName };
  assert.deepEqual(filterByAccess(entries, params).map(entry => entry.id), ownIds);
});

for (const firmName of ['All', ' all ', '', undefined]) {
  test(`firm assignment ${JSON.stringify(firmName)} does not grant full access`, () => {
    const params = getEntryAccessParams({ ...rajendra, firmName });
    assert.deepEqual(filterByAccess(entries, params).map(entry => entry.id), ownIds);
  });
}

test('admin retains all records', () => {
  assert.deepEqual(filterByAccess(entries, getEntryAccessParams(rajendra, true)), entries);
});

test('missing user or empty identity returns no records', () => {
  for (const user of [null, {}, { name: '  ', firmName: 'All' }]) {
    assert.deepEqual(filterByAccess(entries, getEntryAccessParams(user)), []);
  }
  assert.deepEqual(filterByAccess(entries, getEntryAccessParams(null, true)), []);
  assert.deepEqual(filterByAccess(entries, { createdBy: [], firmName: 'Pmmpl' }), []);
});

test('legacy entries can match the user name when creator is absent', () => {
  assert.deepEqual(filterByAccess([
    { name: 'Rajendra Kumar' }, { name: 'Arjun Sahoo' }
  ], getEntryAccessParams(rajendra)), [{ name: 'Rajendra Kumar' }]);
});

test('explicit creator takes priority over a different display name', () => {
  assert.deepEqual(filterByAccess([
    { createdBy: 'ARJUN SAHOO', name: 'Rajendra Kumar' }
  ], getEntryAccessParams(rajendra)), []);
});

test('single login identity matches exactly, not by substring', () => {
  assert.deepEqual(filterByAccess(entries, { createdBy: 'PMMPL-520' }).map(entry => entry.id), ['rajendra-login']);
  assert.deepEqual(filterByAccess(entries, { createdBy: 'Rajendra' }), []);
});
