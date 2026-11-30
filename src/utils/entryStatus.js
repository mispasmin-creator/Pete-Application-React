export function isApprovedEntry(entry) {
  return !entry.status || entry.status === 'Approved';
}
