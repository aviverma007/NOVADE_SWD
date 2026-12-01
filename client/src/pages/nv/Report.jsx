/* Printable PDF reports (Novade "Export → PDF"): opens in a new tab and calls the browser's
   Save-as-PDF / Print dialog. Layout follows NovadePdfQuality: project header, details table,
   defects table (case), comments and photos with their section headers. */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { d8, d8t } from '../../components/NvTable.jsx';

function Img({ id, h = 180 }) {
  const [u, setU] = useState(null);
  useEffect(() => { let x; api(`/files/${id}`, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { x = URL.createObjectURL(b); setU(x); } }).catch(() => {}); return () => x && URL.revokeObjectURL(x); }, [id]);
  return u ? <img src={u} alt="" style={{ maxHeight: h, maxWidth: '100%' }} /> : <div style={{ height: 40, color: '#999' }}>…</div>;
}
const val = (x) => (x.at ? `${d8t(x.at)}${x.by ? ` by ${x.by}` : ''}` : x.date ? d8(x.date) : x.value);
const css = `
  .rp { font-family: Segoe UI, Arial, sans-serif; color: #222; font-size: 12px; max-width: 900px; margin: 0 auto; padding: 18px; }
  .rp h1 { font-size: 20px; margin: 4px 0 2px; } .rp .cap { color: #647E9B; text-transform: uppercase; font-size: 11px; }
  .rp .band { background: #2768AF; color: #fff; padding: 8px 12px; font-weight: 600; display: flex; justify-content: space-between; }
  .rp table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; }
  .rp td, .rp th { border: 1px solid #d5dbe3; padding: 5px 7px; text-align: left; vertical-align: top; }
  .rp th { background: #eef2f7; } .rp td.l { width: 30%; font-weight: 600; background: #f8fafc; }
  .rp .sec { background: #e7ebf1; padding: 6px 10px; font-weight: 600; margin-top: 12px; }
  .rp .chip { color: #fff; padding: 2px 8px; border-radius: 3px; font-size: 11px; }
  .rp .ph { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 8px 0; }
  .rp .ph div { border: 1px solid #ddd; padding: 4px; text-align: center; font-size: 10px; break-inside: avoid; }
  .rp .noprint { margin-bottom: 10px; } @media print { .rp .noprint { display: none; } .rp { padding: 0; } }`;
const COLORS = { orange: '#F47119', bluegray: '#647E9B', yellow: '#EAA60F', chartreuse: '#C0C900', green: '#7EC141', darkgray: '#636363', bordeaux: '#C73826' };

function Shell({ data, kind, children }) {
  useEffect(() => { if (data) { document.title = `${kind} ${data.title}`; const t = setTimeout(() => window.print(), 1500); return () => clearTimeout(t); } return undefined; }, [data, kind]);
  if (!data) return <div style={{ padding: 30 }}>Preparing report…</div>;
  return (
    <div className="rp"><style>{css}</style>
      <div className="noprint"><button onClick={() => window.print()}>Print / Save as PDF</button></div>
      <div className="band"><span>SWD Quality · {data.project.name}</span><span>{new Date().toLocaleString('en-GB')}</span></div>
      <div className="cap" style={{ marginTop: 10 }}>{kind}</div>
      <h1>{data.title} <span className="chip" style={{ background: COLORS[data.statusColor] || '#888' }}>{data.statusLabel}</span></h1>
      {children}
    </div>
  );
}
const Info = ({ info }) => <table><tbody>{info.map((x, i) => <tr key={i}><td className="l">{x.label}</td><td>{val(x)}</td></tr>)}</tbody></table>;
const Comments = ({ rows }) => (rows?.length ? <><div className="sec">Comments ({rows.length})</div>
  <table><thead><tr><th style={{ width: '65%' }}>Comment</th><th>Date</th><th>Author</th></tr></thead>
    <tbody>{rows.map((c) => <tr key={c.id}><td style={{ whiteSpace: 'pre-wrap' }}>{c.comment}</td><td>{d8t(c.date)}</td><td>{c.author}</td></tr>)}</tbody></table></> : null);

export function DefectReport() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  useEffect(() => { api(`/defects/${id}`).then(setD).catch((e) => setD({ error: e.message })); }, [id]);
  if (d?.error) return <div style={{ padding: 30 }}>{d.error}</div>;
  return (
    <Shell data={d} kind="Defect">
      {d && <><Info info={d.info} /><Comments rows={d.comments} />
        {d.photoSections.map((s, i) => <div key={i}><div className="sec">{s.title} ({s.photos.length})</div>
          <div className="ph">{s.photos.map((p) => <div key={p.id}>{p.is_local ? <Img id={p.id} /> : 'Stored on Novade'}<div>{p.name} · {d8t(p.date)}</div></div>)}</div></div>)}</>}
    </Shell>
  );
}

export function CaseReport() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  useEffect(() => { api(`/cases/${id}`).then(setD).catch((e) => setD({ error: e.message })); }, [id]);
  if (d?.error) return <div style={{ padding: 30 }}>{d.error}</div>;
  const byDefect = {};
  (d?.photos || []).forEach((p) => { (byDefect[p.defect] = byDefect[p.defect] || []).push(p); });
  return (
    <Shell data={d} kind="Case">
      {d && <><Info info={d.info} />
        <div className="sec">Defects ({d.rows.length})</div>
        <table><thead><tr>{['S/N', 'Defect ID', 'Location', 'Type', 'Description', 'Status', 'Assignee', 'Target/Compl. Date'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{d.rows.map((r) => <tr key={r.id}><td>{r.sn}</td><td>{r.defectid}</td><td>{r.location}</td><td>{r.type}</td><td>{r.description}</td>
            <td>{r.statusLabel}</td><td>{r.assignee}</td><td>{d8(r.targetdate)}</td></tr>)}</tbody></table>
        <Comments rows={d.comments} />
        {Object.entries(byDefect).map(([k, list]) => <div key={k}><div className="sec">Photos · {k} ({list.length})</div>
          <div className="ph">{list.map((p) => <div key={p.id}>{p.is_local ? <Img id={p.id} /> : 'Stored on Novade'}<div>{p.name}</div></div>)}</div></div>)}</>}
    </Shell>
  );
}
