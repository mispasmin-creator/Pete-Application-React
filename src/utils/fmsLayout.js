const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function getFmsLayout(rows) {
  const headerIndex = (rows || []).slice(0, 20).findIndex(row => {
    const headers = (row || []).map(normalize);
    return headers.includes('timestamp') && headers.includes('date');
  });
  if (headerIndex < 0) return null;
  const headers = rows[headerIndex].map(normalize);
  const column = name => {
    const aliases = {
      debitamount: ['debitamount', 'debitamountoutgoing'],
      creditamount: ['creditamount', 'creditamountincoming'],
    };
    const accepted = aliases[normalize(name)] || [normalize(name)];
    const matches = headers.map((header, index) => accepted.includes(header) ? index + 1 : 0).filter(Boolean);
    return matches.length === 1 ? matches[0] : 0;
  };
  return { headerIndex, column };
}
