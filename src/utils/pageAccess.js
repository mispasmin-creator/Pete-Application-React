export const PAGE_PATHS = ['/', '/create-entry', '/pete-record', '/hod-approval', '/tally-entry', '/user-management'];
export const PAGE_NAMES = ['Dashboard', 'Create Entry', 'Pete Record', 'HOD Approval', 'Tally Entry', 'User Management'];
const normalize = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Page Access grants pages only; it never assigns an organizational role.
export function hasPagePermission(pageAccess, path) {
  const index = PAGE_PATHS.indexOf(path);
  if (index < 0) return false;
  return String(pageAccess || '').split(',').some(value => {
    const token = normalize(value);
    return token === 'all' || token === normalize(PAGE_NAMES[index]);
  });
}

export function getDefaultPage(pageAccess) {
  return PAGE_PATHS.find(path => hasPagePermission(pageAccess, path));
}

export function isHodRole(role) {
  return normalize(role) === 'hod';
}

// Used only when migrating the old combined role/page column.
export function getLegacyPageAccess(role) {
  const presets = {
    admin: PAGE_NAMES,
    hod: PAGE_NAMES.slice(0, 4),
    user: PAGE_NAMES.slice(0, 3),
    'tally operator': ['Dashboard', 'Pete Record', 'Tally Entry'],
  };
  return (presets[normalize(role)] || PAGE_NAMES.filter((name, i) => hasPagePermission(role, PAGE_PATHS[i]))).join(', ');
}
