/* Renders Novade page building blocks produced by the server (server/src/nv/core.js Page):
   title (+ Overview/Unit View toggle), section header bars, number boxes, donut / bar / line /
   stacked-bar charts, colour legends, unit grids, tables, check boxes, notes. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line } from 'recharts';
import { api } from '../api.js';

const toUrl = (l) => (l ? l.path + (l.qs && Object.keys(l.qs).length ? `?${new URLSearchParams(l.qs)}` : '') : null);
const PALETTE = ['#2768AF', '#EAA60F', '#7EC141', '#E54D39', '#7E53C6', '#009587', '#F47119', '#647E9B', '#AC725E', '#3E50B4'];

function Cover({ src, height }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u; fetch(src).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => u && URL.revokeObjectURL(u);
  }, [src]);
  return url ? <img className="nvb-image" src={url} alt="" style={{ height }} /> : null;
}

function Chart({ b, nav }) {
  if (b.kind === 'legend') return (
    <div className="nvb-legend">
      <table><tbody>
        <tr>{b.items.map(([l], i) => <td key={i} className="lx">{l}</td>)}</tr>
        <tr>{b.items.map(([, c], i) => <td key={i}><span style={{ background: c }} /></td>)}</tr>
      </tbody></table>
      {b.note && <div className="nvb-legend-note">{b.note}</div>}
    </div>);
  if (b.kind === 'donut') {
    return (
      <div className="nvb-chart">
        {b.title && <div className="nvb-chart-title">{b.title}</div>}
        {b.rows.length ? (
          <ResponsiveContainer width="100%" height={(b.height || 350) - 30}>
            <PieChart>
              <Pie data={b.rows} dataKey="value" nameKey="label" innerRadius="45%" outerRadius="80%" paddingAngle={0}
                label={({ percent }) => `${(percent * 100).toFixed(1)}%`} onClick={(d) => d?.link && nav(toUrl(d.link))} style={{ cursor: 'pointer' }}>
                {b.rows.map((r, i) => <Cell key={i} fill={r.color || PALETTE[i % PALETTE.length]} />)}
              </Pie>
              <Tooltip /><Legend layout="vertical" align="right" verticalAlign="middle" />
            </PieChart>
          </ResponsiveContainer>) : <div style={{ height: (b.height || 350) - 30 }} />}
      </div>);
  }
  // series charts: rows = [label, v1, v2, ...]
  const series = b.series || [];
  const data = (b.rows || []).map((r, i) => Object.fromEntries([['label', r[0]], ['__i', i], ...series.map((s, j) => [s || `v${j}`, r[j + 1]])]));
  const colors = b.colors || PALETTE;
  const click = (d) => { const l = b.links?.[d?.__i ?? d?.payload?.__i]; if (l) nav(toUrl(l)); };
  if (!data.length) return <div className="nvb-chart nvb-empty-chart" />;
  if (b.kind === 'line') return (
    <div className="nvb-chart"><ResponsiveContainer width="100%" height={b.height || 500}>
      <LineChart data={data}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" /><YAxis /><Tooltip /><Legend />
        {series.map((s, j) => <Line key={s} type="monotone" dataKey={s} stroke={colors[j % colors.length]} dot={false} strokeWidth={2} />)}
      </LineChart></ResponsiveContainer></div>);
  if (b.kind === 'column') return (
    <div className="nvb-chart"><ResponsiveContainer width="100%" height={b.height || 260}>
      <BarChart data={data}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" /><YAxis /><Tooltip /><Legend />
        {series.map((s, j) => <Bar key={s} dataKey={s} fill={colors[j % colors.length]} />)}
      </BarChart></ResponsiveContainer></div>);
  const stacked = b.kind === 'hstack';
  const h = b.height || Math.max(160, data.length * 34 + 60);
  return (
    <div className="nvb-chart"><ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ left: 20 }}>
        <CartesianGrid strokeDasharray="3 3" /><XAxis type="number" /><YAxis type="category" dataKey="label" width={320} tick={{ fontSize: 12 }} /><Tooltip />
        {series.length > 1 && <Legend />}
        {series.map((s, j) => <Bar key={s || j} dataKey={s || `v${j}`} stackId={stacked ? 'a' : undefined} fill={colors[j % colors.length]} onClick={click} style={{ cursor: b.links ? 'pointer' : 'default' }} />)}
      </BarChart></ResponsiveContainer></div>);
}

function UnitGrid({ b, nav }) {
  return b.sections.map((s) => (
    <div key={s.label} className="nvb-grid-section">
      <div className="nvb-header">{s.label}</div>
      <table className="nvb-grid"><tbody>
        {s.rows.map((r) => (
          <tr key={r.label}><th>{r.label}</th>
            {r.cells.map((c) => <td key={c.id} title={c.tip} style={{ background: c.color }} onClick={() => nav(toUrl(c.link))}>{c.label}</td>)}
          </tr>))}
      </tbody></table>
    </div>));
}

export function Blocks({ blocks, onToggle, onCheck, onSelect, checks = {} }) {
  const nav = useNavigate();
  const out = [];
  let boxes = [];
  const flush = (k) => { if (boxes.length) { out.push(<div key={`bx${k}`} className="nvb-boxes">{boxes}</div>); boxes = []; } };
  blocks.forEach((b, i) => {
    if (b.t === 'box') {
      const url = toUrl(b.link);
      boxes.push(
        <div key={i} className={`nvb-box${url ? ' link' : ''}`} onClick={() => url && nav(url)}>
          <div className="lbl">{b.label}</div>
          <div className="val" style={{ color: b.color === 'red' ? '#E54D39' : b.color || undefined }}>{b.value}</div>
        </div>);
      return;
    }
    flush(i);
    if (b.t === 'title') out.push(
      <div key={i} className="nvb-title">
        <div><div className="nvb-cap">{b.cap}</div><div className="nvb-h1">{b.title}</div></div>
        {b.toggle && <div className="nvb-toggle">{b.toggle.options.map(([v, l]) => (
          <button key={v} className={b.toggle.value === v ? 'on' : ''} onClick={() => onToggle?.(b.toggle.id, v)}>{l}</button>))}</div>}
      </div>);
    else if (b.t === 'toggle') out.push(
      <div key={i} className="nvb-toggle standalone">{b.options.map(([v, l]) => (
        <button key={v} className={b.value === v ? 'on' : ''} onClick={() => onToggle?.(b.id, v)}>{l}</button>))}</div>);
    else if (b.t === 'header') out.push(<div key={i} className="nvb-header">{b.text}</div>);
    else if (b.t === 'chart') out.push(<Chart key={i} b={b} nav={nav} />);
    else if (b.t === 'image') out.push(<Cover key={i} src={b.src} height={b.height} />);
    else if (b.t === 'note') out.push(<div key={i} className="nvb-note">{b.text}</div>);
    else if (b.t === 'text') out.push(<div key={i} className="nvb-text" dangerouslySetInnerHTML={{ __html: b.html }} />);
    else if (b.t === 'empty') out.push(<div key={i} className="nv-empty">{b.text}</div>);
    else if (b.t === 'checks') out.push(
      <div key={i} className="nvb-checks">{b.items.map(([k, l]) => (
        <label key={k}><input type="checkbox" checked={!!checks[k]} onChange={(e) => onCheck?.(k, e.target.checked)} />{l}</label>))}</div>);
    else if (b.t === 'cols') out.push(
      <div key={i} className="nvb-cols"><div><Blocks blocks={b.left} onToggle={onToggle} /></div><div><Blocks blocks={b.right} onToggle={onToggle} /></div></div>);
    else if (b.t === 'unitgrid') out.push(<UnitGrid key={i} b={b} nav={nav} />);
    else if (b.t === 'select') out.push(
      <label key={i} className="nvb-select"><span>{b.label}</span>
        {b.multi
          ? <select multiple size={6} value={b.value ? b.value.split('|') : []} onChange={(e) => onSelect?.(b.id, [...e.target.selectedOptions].map((o) => o.value).join('|'))}>
              {b.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          : <select value={b.value} onChange={(e) => onSelect?.(b.id, e.target.value)}>{b.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
      </label>);
    else if (b.t === 'table') out.push(
      <table key={i} className="nv-table nvb-table"><thead><tr>{b.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, j) => (
          <tr key={j} onClick={() => b.links?.[j] && nav(toUrl(b.links[j]))}>{r.map((v, k) => <td key={k}>{v}</td>)}</tr>))}</tbody></table>);
  });
  flush('end');
  return <>{out}</>;
}

/* fetch + render a server-built Novade screen */
export function useScreen(path) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let live = true;
    const load = () => api(path).then((d) => live && setState({ data: d, error: null })).catch((e) => live && setState({ data: null, error: e.message }));
    setState((s) => ({ ...s, error: null })); load();
    const h = () => load(); window.addEventListener('nv-refresh', h);
    return () => { live = false; window.removeEventListener('nv-refresh', h); };
  }, [path]);
  return state;
}
