import assert from 'node:assert/strict';
import test from 'node:test';
import { PAGE_PATHS, hasPagePermission, getDefaultPage, isHodRole, getLegacyPageAccess } from './pageAccess.js';
const allowed = role => PAGE_PATHS.filter(path => hasPagePermission(role, path));
test('only Page Access grants pages; role labels grant no pages', () => {
  for (const role of ['Admin', 'HOD', 'User']) assert.deepEqual(allowed(role), []);
  assert.deepEqual(allowed('All'), PAGE_PATHS);
  assert.deepEqual(allowed('Dashboard, Pete Record, Tally Entry'), ['/', '/pete-record', '/tally-entry']);
  assert.deepEqual(allowed(''), []);
});
test('page access never turns Takesh into an HOD', () => {
  const takesh = { role: 'User', pageAccess: 'Dashboard, Pete Record, Tally Entry, HOD Approval' };
  assert.equal(hasPagePermission(takesh.pageAccess, '/hod-approval'), true);
  assert.equal(isHodRole(takesh.role), false);
  assert.equal(isHodRole(' HOD '), true);
  assert.equal(isHodRole('HOD Approval'), false);
});
test('legacy defaults are available only for explicit migration', () => {
  assert.equal(getLegacyPageAccess('HOD'), 'Dashboard, Create Entry, Pete Record, HOD Approval');
  assert.equal(getLegacyPageAccess('Dashboard, Pete Record, Tally Entry'), 'Dashboard, Pete Record, Tally Entry');
});
test('exact page matching prevents Entry and Admin substring escalation', () => {
  assert.deepEqual(allowed('Tally Entry'), ['/tally-entry']);
  assert.deepEqual(allowed('User Management'), ['/user-management']);
  assert.deepEqual(allowed('NotAdmin'), []);
  assert.deepEqual(allowed(' dashboard , PETE   RECORD '), ['/', '/pete-record']);
  assert.deepEqual(allowed(''), []);
});
test('users without Dashboard land on their first assigned page', () => {
  assert.equal(getDefaultPage('Tally Entry'), '/tally-entry');
  assert.equal(getDefaultPage('Unknown'), undefined);
});
