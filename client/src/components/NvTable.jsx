import { useLastApiError } from '../hooks.js';
/* Novade-style list: right-aligned "1-100 of N [page ▾] ›" + "⋯" table menu
   (Export Excel · Copy table · Change table width · Reset sorting · Unfreeze top row · Columns display). */
import { useEffect, useRef, useState } from 'react';

export function NvPager({ page = 1, total, size = 100, onPage, menu }) {
  if (total == null) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total ? (page - 1) * size + 1 : 0;
  const to = Math.min(total, page * size);
  return (
    <div className="nv-pager">
      <span className="count">{from}-{to} of {total}</span>
      {pages > 1 && onPage && <>
        {page > 1 && <button className="arrow" title="Previous" onClick={() => onPage(page - 1)}>‹</button>}
        <select value={page} onChange={(e) => onPage(Number(e.target.value))}>
          {Array.from({ length: pages }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
        {page < pages && <button className="arrow" title="Next" onClick={() => onPage(page + 1)}>›</button>}
      </>}
      {menu}
    </div>
  );
}

const cellText = (c, r) => {
  if (c.csv) return c.csv(r);
  const v = c.render ? c.render(r) : r[c.key];
  if (v == null || typeof v === 'boolean') return '';
  if (typeof v === 'object') return r[c.key] ?? '';
  return v;
};

function TableMenu({ columns, rows, hidden, setHidden, wide, setWide, frozen, setFrozen, onSort, title }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const vis = columns.filter((c) => !hidden.includes(c.key) && c.label);
  const exportExcel = () => {
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const html = `<html><head><meta charset="utf-8"></head><body><table border="1"><tr>${vis.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>${
      (rows || []).map((r) => `<tr>${vis.map((c) => `<td>${esc(cellText(c, r))}</td>`).join('')}</tr>`).join('')}</table></body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'application/vnd.ms-excel' }));
    a.download = `${title || 'export'}.xls`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setOpen(false);
  };
  const copy = () => {
    const tsv = [vis.map((c) => c.label).join('\t'), ...(rows || []).map((r) => vis.map((c) => cellText(c, r)).join('\t'))].join('\n');
    navigator.clipboard?.writeText(tsv);
    setOpen(false);
  };
  return (
    <span className="nv-tmenu" ref={ref}>
      <button className="dots" title="Table options" onClick={() => setOpen((o) => !o)}>⋯</button>
      {open && <div className="nv-tmenu-pop">
        <button onClick={exportExcel}><i>▦</i>Export Excel</button>
        <button onClick={copy}><i>⧉</i>Copy table</button>
        <button onClick={() => { setWide(!wide); setOpen(false); }}><i>⇔</i>Change table width</button>
        <button onClick={() => { onSort?.(null); setOpen(false); }}><i>⇅</i>Reset sorting</button>
        <button onClick={() => { setFrozen(!frozen); setOpen(false); }}><i> </i>{frozen ? 'Unfreeze top row' : 'Freeze top row'}</button>
        <div className="sub">Columns display</div>
        {columns.filter((c) => c.label && typeof c.label === 'string').map((c) => (
          <button key={c.key} className={hidden.includes(c.key) ? 'off' : 'col-on'}
            onClick={() => setHidden(hidden.includes(c.key) ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])}>{c.label}</button>
        ))}
      </div>}
    </span>
  );
}

export default function NvTable({ columns, rows, total, page = 1, onPage, onRow, sort, onSort, footer, empty = 'No Data', rowKey = 'id', error,
  select, selected = [], onSelect, rowColor, title, pager = true, defaultSort = null, extraCount = 0 }) {
  const lastErr = useLastApiError();
  const [hidden, setHidden] = useState([]);
  const [wide, setWide] = useState(true);
  const [frozen, setFrozen] = useState(true);
  const [localSort, setLocalSort] = useState(defaultSort);
  const cols = columns.filter((c) => !hidden.includes(c.key));
  // client-side sorting when the page gives no server sort handler
  const curSort = onSort ? sort : localSort;
  const doSort = onSort || setLocalSort;
  let shown = rows;
  if (!onSort && localSort && rows) {
    const [k, dir] = localSort.split(':');
    const c = columns.find((x) => x.key === k);
    shown = [...rows].sort((a, b) => {
      const va = c?.sortValue ? c.sortValue(a) : a[k]; const vb = c?.sortValue ? c.sortValue(b) : b[k];
      const r = (va ?? '') > (vb ?? '') ? 1 : (va ?? '') < (vb ?? '') ? -1 : 0;
      return dir === 'desc' ? -r : r;
    });
  }
  const allSel = select && rows?.length > 0 && rows.every((r) => selected.includes(r[rowKey]));
  const nCols = cols.length + (select ? 1 : 0) + (rowColor ? 1 : 0);
  return (
    <>
      {pager && <NvPager page={page} total={(total ?? rows?.length ?? 0) + extraCount} onPage={onPage}
        menu={<TableMenu columns={columns} rows={shown} hidden={hidden} setHidden={setHidden} wide={wide} setWide={setWide}
          frozen={frozen} setFrozen={setFrozen} onSort={doSort} title={title} />} />}
      <table className={`nv-table${wide ? '' : ' narrow'}${frozen ? ' frozen' : ''}`}>
        <thead>
          <tr>
            {rowColor && <th className="pri" />}
            {select && <th className="chk"><input type="checkbox" checked={!!allSel} onChange={() => onSelect?.(allSel ? [] : rows.map((r) => r[rowKey]))} /></th>}
            {cols.map((c) => {
              const s = curSort && curSort.split(':')[0] === c.key ? (curSort.endsWith(':desc') ? ' ▼' : ' ▲') : '';
              return (
                <th key={c.key} className={c.align === 'r' ? 'r' : ''} style={c.width ? { width: c.width } : undefined}
                  onClick={() => c.sort !== false && typeof c.label === 'string' && doSort(`${c.key}:${curSort === `${c.key}:asc` ? 'desc' : 'asc'}`)}>
                  {c.label}{s}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {(!shown || shown.length === 0) ? (
            <tr><td colSpan={nCols} className="nv-nodata">{shown ? empty : (error || lastErr) ? `Could not load — ${error || lastErr}` : 'Loading…'}</td></tr>
          ) : shown.map((r, i) => {
            if (r.__custom) return <tr key={r.__key || i} className="custom" onClick={r.onClick}>{rowColor && <td className="pri" />}{select && <td />}{r.__custom(cols)}</tr>;
            const k = r[rowKey] ?? i;
            const color = rowColor?.(r);
            return (
              <tr key={k} onClick={() => onRow && onRow(r)} style={onRow ? undefined : { cursor: 'default' }}>
                {rowColor && <td className="pri"><span className={color ? `pri-${color}` : ''} /></td>}
                {select && <td className="chk" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={selected.includes(k)} onChange={() => onSelect?.(selected.includes(k) ? selected.filter((x) => x !== k) : [...selected, k])} /></td>}
                {cols.map((c) => <td key={c.key} className={c.align === 'r' ? 'r' : ''}>{c.render ? c.render(r) : (r[c.key] ?? '')}</td>)}
              </tr>
            );
          })}
        </tbody>
        {footer && <tfoot><tr>{rowColor && <td />}{select && <td />}{footer.filter((_, i) => !hidden.includes(columns[i]?.key)).map((f, i) => <td key={i} className={cols[i]?.align === 'r' ? 'r' : ''}>{f}</td>)}</tr></tfoot>}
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
