import { useLastApiError } from '../hooks.js';
/* Novade-style list: "1-100 of N" with page numbers, sortable header, clickable rows */
export function NvPager({ page, total, size = 100, onPage }) {
  if (total == null) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total ? (page - 1) * size + 1 : 0;
  const to = Math.min(total, page * size);
  const nums = [];
  const start = Math.max(1, Math.min(page - 20, pages - 44));
  for (let i = start; i <= Math.min(pages, start + 44); i++) nums.push(i);
  return (
    <div className="nv-pager">
      <span className="count">{from}-{to} of {total}</span>
      {pages > 1 && nums.map((n) => <button key={n} className={n === page ? 'on' : ''} onClick={() => onPage(n)}>{n}</button>)}
    </div>
  );
}

export default function NvTable({ columns, rows, total, page = 1, onPage, onRow, sort, onSort, footer, empty = 'No Data', rowKey = 'id', error }) {
  const lastErr = useLastApiError();
  return (
    <>
      {onPage && <NvPager page={page} total={total ?? rows?.length ?? 0} onPage={onPage} />}
      <table className="nv-table">
        <thead>
          <tr>
            {columns.map((c) => {
              const s = sort && sort.split(':')[0] === c.key ? (sort.endsWith(':desc') ? ' ▼' : ' ▲') : '';
              return (
                <th key={c.key} className={c.align === 'r' ? 'r' : ''} style={c.width ? { width: c.width } : undefined}
                  onClick={() => onSort && c.sort !== false && onSort(`${c.key}:${sort === `${c.key}:asc` ? 'desc' : 'asc'}`)}>
                  {c.label}{s}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {(!rows || rows.length === 0) ? (
            <tr><td colSpan={columns.length} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24, cursor: 'default' }}>{rows ? empty : (error || lastErr) ? `Could not load — ${error || lastErr}` : 'Loading…'}</td></tr>
          ) : rows.map((r, i) => (
            <tr key={r[rowKey] ?? i} onClick={() => onRow && onRow(r)} style={onRow ? undefined : { cursor: 'default' }}>
              {columns.map((c) => <td key={c.key} className={c.align === 'r' ? 'r' : ''}>{c.render ? c.render(r) : (r[c.key] ?? '')}</td>)}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot><tr>{footer.map((f, i) => <td key={i} className={columns[i]?.align === 'r' ? 'r' : ''}>{f}</td>)}</tr></tfoot>}
      </table>
    </>
  );
}

export const d8 = (v) => (v ? new Date(v).toLocaleDateString('en-GB') : '');
export const d8t = (v) => (v ? `${new Date(v).toLocaleDateString('en-GB')} ${new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '');

/* CSV download of the rows currently shown (Novade "Export") */
export function exportCsv(filename, columns, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const text = [columns.map((c) => esc(c.label)).join(','),
    ...rows.map((r) => columns.map((c) => esc(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
