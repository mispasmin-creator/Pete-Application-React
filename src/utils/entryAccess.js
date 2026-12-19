const normalize = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// Login sheet firm assignments apply to every data page, regardless of role.
export function getEntryAccessParams(user) {
  if (!user) return { firmName: '' };
  return { firmName: user.firmName || '' };
}

// Record views (Dashboard, Pete Record): admin sees every entry, everyone else
// only the entries made under their own name. HOD/Tally keep firm-based access.
export function getOwnEntryParams(user, isAdmin) {
  if (isAdmin) return {};
  return { createdBy: [user?.name, user?.username, user?.email].filter(Boolean) };
}

export function filterByAccess(entries, params = {}) {
  // An explicit empty identity must return no records, never unrestricted data.
  if (Object.hasOwn(params, 'createdBy')) {
    const creators = new Set([].concat(params.createdBy || []).map(normalize).filter(Boolean));
    return entries.filter(entry => creators.has(normalize(entry.createdBy || entry.name)));
  }

  if (!Object.hasOwn(params, 'firmName')) return entries;
  const firms = String(params.firmName || '').split(',').map(normalize).filter(Boolean);
  if (firms.includes('all')) return entries;
  return entries.filter(entry => firms.includes(normalize(entry.firmName)));
}
