/* Dashboard Designer boards (FormDashboardDesigner.writeWebSection): per section —
   title, filters (multi-select / date range), indicator boxes, charts, table with workflow colour bar. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '../../hooks.js';
import { useGlobalSearch, matchesQ } from '../../chrome.jsx';
import NvTable, { d8, d8t } from '../../components/NvTable.jsx';
import { NvWait } from '../../components/ui.jsx';
import { downloadXlsx } from '../../components/excel.js';
import { LocalImg } from './Unit.jsx';

const isDate = (f) => ['date', 'datetime', 'calendardate'].includes(f);
const fmt = (v, format, dec) => {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  if (format === 'date' || format === 'calendardate') return d8(Number(v));
  if (format === 'datetime') return d8t(Number(v));
  if (format === 'number') { const n = parseFloat(v); if (Number.isNaN(n)) return ''; return dec !== undefined && dec !== '' ? n.toFixed(Number(dec)).replace(/\.0+$/, '') : String(Math.round(n * 100) / 100); }
  return String(v);
};
const textKey = (v, format) => (isDate(format) ? (v ? d8(Number(v)) : '') : fmt(v, format));

function MultiSelect({ label, options, value, onChange }) {
  const [open, setOpen] = useState(false); const [f, setF] = useState('');
  const ref = useRef(null);
  useEffect(() => { const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const shown = options.filter((o) => o.toLowerCase().includes(f.toLowerCase()));
  return (
    <div className="dd-filter" ref={ref}>
      <span className="lb">{label}</span>
      <button className="dd-btn" onClick={() => setOpen(!open)}>{value.length ? `${value.length} selected` : 'All'} ▾</button>
      {open && <div className="cc-list">
        <input placeholder="Filter" value={f} onChange={(e) => setF(e.target.value)} />
        <label><input type="checkbox" checked={!value.length} onChange={() => onChange([])} />Select all</label>
        {shown.slice(0, 500).map((o) => <label key={o}><input type="checkbox" checked={value.includes(o)} onChange={() => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o])} />{o || '(Empty)'}</label>)}
      </div>}
    </div>
  );
}

function Section({ s, nav }) {
  const [flt, setFlt] = useState({});
  const [pg, setPg] = useState(1);
  const [ind, setInd] = useState(null);
  const [gq] = useGlobalSearch();
  const filterVal = (r, x) => (x.pattern === 'linkedfield' ? r.v[x.index] : r.cust?.[x.i]);
  const filterFormat = (x) => (x.pattern === 'linkedfield' ? s.fields[x.index]?.format : 'text');
  const options = useMemo(() => Object.fromEntries(s.filters.filter((x) => !x.range).map((x) => {
    const set = new Set();
    s.rows.forEach((r) => { const v = textKey(filterVal(r, x), filterFormat(x)); (x.multi ? v.split(', ') : [v]).forEach((y) => set.add(y)); });
    return [x.i, [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))];
  })), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => s.rows.filter((r) => s.filters.every((x) => {
    const f = flt[x.i]; if (!f) return true;
    const v = filterVal(r, x);
    if (x.range) { const t = Number(v) || 0; if (f.from && (!t || t < new Date(f.from).getTime())) return false; if (f.to && (!t || t >= new Date(f.to).getTime() + 86400000)) return false; return true; }
    if (!f.length) return true;
    const k = textKey(v, filterFormat(x)); return x.multi ? k.split(', ').some((y) => f.includes(y)) : f.includes(k);
  }) && (ind === null || s.indicators[ind].pattern === 'nbrows' || parseFloat(r.ind[ind])) && matchesQ(gq, ...r.v.map((v, i) => fmt(v, s.fields[i]?.format)))), [s, flt, ind, gq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPg(1); }, [flt, ind, gq]);
  const indVal = (x, i) => {
    let tot = 0; let n = 0;
    rows.forEach((r) => { const v = parseFloat(r.ind[i]); if (!Number.isNaN(v)) { tot += v; n++; } });
    const val = x.type === 'average' ? (n ? tot / n : '') : tot;
    return fmt(val, x.format || 'number', x.decimals);
  };
  const cols = [];
  s.fields.forEach((f, i) => {
    if (f.hidden) return;
    cols.push({ key: `c${i}`, label: f.label, sortValue: (r) => (typeof r.v[i] === 'number' ? r.v[i] : String(r.v[i] ?? '')),
      csv: (r) => fmt(r.v[i], f.format, f.decimals),
      render: (r) => {
        const v = r.v[i];
        if (f.format === 'image') return v?.image ? (v.local ? <span className="dd-img"><LocalImg id={v.image} /></span> : '📷') : v?.archived ? 'ⓘ' : '';
        return fmt(v, f.format, f.decimals);
      } });
  });
  const total = s.displayTotalRow ? cols.map((c, k) => {
    const i = Number(c.key.slice(1)); const f = s.fields[i];
    if (f.format !== 'number') return k === 0 ? 'Total' : '';
    return fmt(rows.reduce((a, r) => a + (parseFloat(r.v[i]) || 0), 0), 'number', f.decimals);
  }) : null;
  return (
    <div className="dd-section">
      {s.displayLabel && <div className="nv-title" dangerouslySetInnerHTML={{ __html: s.label.replace(/<(?!br\s*\/?)[^>]+>/gi, '') }} />}
      {s.filters.length > 0 && <div className="dd-filters">{s.filters.map((x) => (x.range
        ? <div key={x.i} className="dd-filter"><span className="lb">{x.label}</span>
            <input type="date" value={flt[x.i]?.from || ''} onChange={(e) => setFlt({ ...flt, [x.i]: { ...(flt[x.i] || {}), from: e.target.value } })} />
            <input type="date" value={flt[x.i]?.to || ''} onChange={(e) => setFlt({ ...flt, [x.i]: { ...(flt[x.i] || {}), to: e.target.value } })} /></div>
        : <MultiSelect key={x.i} label={x.label} options={options[x.i] || []} value={flt[x.i] || []} onChange={(v) => setFlt({ ...flt, [x.i]: v })} />))}
        {Object.values(flt).some((v) => (Array.isArray(v) ? v.length : v && (v.from || v.to))) && <button className="btn sm" onClick={() => setFlt({})}>Clear filters</button>}
      </div>}
      {s.indicators.length > 0 && <div className="dd-inds">{s.indicators.map((x, i) => (
        <div key={i} className={`dd-ind${ind === i ? ' on' : ''}`} onClick={() => setInd(ind === i ? null : i)} style={x.color && ind !== i ? { color: x.color } : undefined}>
          <div className="t">{x.label}</div><b>{indVal(x, i)}</b></div>))}</div>}
      {s.charts.map((c, ci) => <BoardChart key={ci} c={c} s={s} rows={rows} />)}
      {!s.hideTable && <NvTable columns={cols} rows={rows.slice((pg - 1) * 100, pg * 100)} total={rows.length} page={pg} onPage={setPg}
        globalSearch={false} rowColor={(r) => (r.color ? 'custom' : null)} customColor={(r) => r.color} footer={total} empty="No Data"
        onRow={(r) => (r.archived ? window.alert('This form is archived.') : nav(`/forms/${r.id}`))} title={s.label} />}
    </div>
  );
}

function BoardChart({ c, s, rows }) {
  const data = useMemo(() => {
    const m = {};
    rows.forEach((r) => {
      const xf = c.x != null ? s.fields[c.x]?.format : 'text';
      const x = c.x != null ? textKey(r.v[c.x], xf) || '(Empty)' : c.label;
      m[x] = m[x] || { name: x };
      c.y.forEach((y, k) => { m[x][`y${k}`] = (m[x][`y${k}`] || 0) + (y.pattern === 'nbrows' ? 1 : parseFloat(r.v[y.index]) || 0); });
    });
    return Object.values(m).sort((a, b) => (b.y0 || 0) - (a.y0 || 0));
  }, [c, s, rows]);
  const horizontal = /horizontal/.test(c.type || '');
  const h = horizontal ? Math.max(220, data.length * 26 + 40) : 320;
  return (
    <div className="nv-card" style={{ margin: '10px 0' }}>
      <div className="ar-label">{c.label}</div>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ left: horizontal ? 140 : 10, right: 20 }}>
          <CartesianGrid strokeDasharray="3 3" />
          {horizontal ? <><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11 }} /></>
            : <><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /></>}
          <Tooltip />
          {c.y.map((y, k) => <Bar key={k} dataKey={`y${k}`} name={y.label} fill={['#2768AF', '#7EC141', '#EAA60F', '#F47119', '#E54D39'][k % 5]} stackId={c.stacked ? 'a' : undefined} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Board({ pid, bid }) {
  const nav = useNavigate();
  const { data, error } = useApi(`/projects/${pid}/boards/${bid}`, [pid, bid]);
  if (!data) return <NvWait error={error} />;
  const exportAll = () => downloadXlsx(data.board.name, data.sections.map((s, i) => ({
    name: s.label.replace(/<[^>]+>/g, '').trim() || `Section ${i + 1}`,
    rows: [s.fields.filter((f) => !f.hidden && f.format !== 'image').map((f) => f.label),
      ...s.rows.map((r) => s.fields.map((f, k) => (f.hidden || f.format === 'image' ? null : fmt(r.v[k], f.format, f.decimals))).filter((x) => x !== null))] })));
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="nv-title">{data.title}</div>
        <button className="btn sm" onClick={exportAll}>⇩ Export Excel</button>
      </div>
      {data.legend.length > 0 && <div className="dd-legend">{data.legend.map((l) => <span key={l.label}><i style={{ background: l.color }} />{l.label}</span>)}</div>}
      {data.sections.map((s, i) => <Section key={`${bid}${i}`} s={s} nav={nav} />)}
    </>
  );
}
