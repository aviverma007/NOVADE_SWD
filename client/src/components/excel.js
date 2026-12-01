/* Real .xlsx files (Novade exports Excel): bold header row, column widths, frozen header, autofilter.
   SheetJS is loaded only when an export / import happens. */
const load = () => import('xlsx');

/** sheets: [{ name, rows: [[...header], [...], ...], title? }] */
export async function downloadXlsx(filename, sheets) {
  const XLSX = await load();
  const wb = XLSX.utils.book_new();
  const used = new Set();
  sheets.forEach((s, i) => {
    const rows = s.title ? [[s.title], [], ...s.rows] : s.rows;
    const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : v))));
    const hr = s.title ? 2 : 0;
    const width = Math.max(...s.rows.map((r) => r.length), 1);
    ws['!cols'] = Array.from({ length: width }, (_, c) => ({ wch: Math.min(60, Math.max(8, ...s.rows.slice(0, 500).map((r) => String(r[c] ?? '').length + 2))) }));
    if (s.rows.length > 1) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ r: hr, c: 0 }, { r: hr + s.rows.length - 1, c: width - 1 }) };
    ws['!freeze'] = { xSplit: 0, ySplit: hr + 1 };
    ws['!views'] = [{ state: 'frozen', ySplit: hr + 1 }];
    let name = String(s.name || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${i + 1}`;
    while (used.has(name)) name = `${name.slice(0, 28)}_${i}`;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, ws, name);
  });
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`, { compression: true });
}

/** read the first sheet of an .xlsx / .xls / .csv file → array of rows (dates as numbers/strings as shown) */
export async function readSheet(file) {
  const XLSX = await load();
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
}

export function pickSheet() {
  return new Promise((resolve) => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv';
    inp.onchange = async () => resolve(inp.files[0] ? await readSheet(inp.files[0]) : null); inp.click();
  });
}
