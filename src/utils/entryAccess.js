const normalize = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// Firm assignments control entry options, not access to other users' records.
export function getEntryAccessParams(user, isAdmin = false) {
  if (user && isAdmin) return {};
  return { createdBy: [user?.email, user?.username, user?.name].filter(Boolean) };
}

export function filterByAccess(entries, params = {}) {
  // An explicit empty identity must return no records, never unrestricted data.
  if (Object.hasOwn(params, 'createdBy')) {
    const creators = new Set([].concat(params.createdBy || []).map(normalize).filter(Boolean));
    return entries.filter(entry => creators.has(normalize(entry.createdBy || entry.name)));
  }

  const firms = String(params.firmName || '').split(',').map(normalize).filter(Boolean);
  return firms.length ? entries.filter(entry => firms.includes(normalize(entry.firmName))) : entries;
}
