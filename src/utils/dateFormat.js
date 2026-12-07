// Planned cells come directly from Sheets: text is already in sheet format.
// Convert ISO Date cells to local date/time without dropping the planned time.
export function formatPlannedDate(val) {
  if (!val) return '-';
  const str = String(val).replace(/^'/, '').trim();
  if (!str) return '-';
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const date = new Date(str);
    if (!Number.isNaN(date.getTime())) {
      const pad = value => String(value).padStart(2, '0');
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }
  }
  return str;
}

// Display any date the app holds as MM-DD-YYYY (keeping a time part if present).
// Entries store dates as DD-MM-YYYY [HH:mm:ss]; sheet Date cells may arrive as ISO strings.
export function formatMDY(val) {
  if (!val && val !== 0) return '-';
  const str = val.toString().replace(/^'/, '').trim();
  const pad = (n) => String(n).padStart(2, '0');

  // DD-MM-YYYY or DD/MM/YYYY, optional time
  const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(.*)$/);
  if (dmy) return `${pad(dmy[2])}-${pad(dmy[1])}-${dmy[3]}${dmy[4]}`;

  // YYYY-MM-DD (from date inputs)
  const ymd = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) return `${ymd[2]}-${ymd[3]}-${ymd[1]}`;

  // ISO timestamp: use local time so IST dates don't slip back a day
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d)) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${d.getFullYear()}`;
  }

  return str;
}
