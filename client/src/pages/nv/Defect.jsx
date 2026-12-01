/* Defect & Case screens — same as Novade viewDefect / viewCase / editDefect / editCase / showCloseCase:
   title box with status chip, action buttons, label/value rows, drawing on the right, comments table,
   photo sections (Before / After Rectification / At Completion / At Closure), Logs tab. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../../chrome.jsx';
import { useApi } from '../../hooks.js';
import { api } from '../../api.js';
import NvTable, { d8, d8t, exportCsv } from '../../components/NvTable.jsx';
import { NvWait } from '../../components/ui.jsx';
import SignaturePad from '../../components/SignaturePad.jsx';
import { LocalImg } from './Unit.jsx';

export const CHIP = { orange: '#F47119', bluegray: '#647E9B', yellow: '#EAA60F', chartreuse: '#C0C900', green: '#7EC141', darkgray: '#636363', bordeaux: '#C73826', red: '#E54D39', gray: '#8D8D8D' };
export const Chip = ({ color, children }) => <span className="nv-chip" style={{ background: CHIP[color] || color || '#8D8D8D' }}>{children}</span>;
const fileToB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

/* shrink big camera photos before upload (Novade keeps ~1600px) */
async function compress(file) {
  if (!/^image\/(jpeg|png|webp)/.test(file.type) || file.size < 600000) return { name: file.name, mime: file.type, data: await fileToB64(file) };
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return { name: file.name.replace(/\.\w+$/, '.jpg'), mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85) };
}
export async function pickFiles(accept = 'image/*', multiple = true) {
  return new Promise((resolve) => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
    inp.onchange = async () => resolve(await Promise.all([...inp.files].map(compress))); inp.click();
  });
}
const openFile = (id) => api(`/files/${id}`, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => b && window.open(URL.createObjectURL(b), '_blank'));

/* label / value rows (List.addItemLabel) */
function InfoRows({ info, nav }) {
  return (
    <table className="fv-table dv-info"><tbody>
      {info.map((x, i) => {
        const v = x.at ? `${d8t(x.at)}${x.by ? ` by ${x.by}` : ''}` : x.date ? d8(x.date) : x.value;
        return (
          <tr key={i}><td className="l">{x.label}</td>
            <td>{x.tag ? <Chip color={x.tag}>{v}</Chip> : x.link ? <span className="lnk" onClick={() => nav(x.link)}>{v}</span> : v}
              {x.signature && <div style={{ marginTop: 6 }}><SignatureImg url={x.sigUrl} /></div>}</td></tr>);
      })}
    </tbody></table>
  );
}
function SignatureImg({ url }) {
  const [src, setSrc] = useState(null);
  useEffect(() => { if (!url) return; let u; api(url, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { u = URL.createObjectURL(b); setSrc(u); } }); return () => u && URL.revokeObjectURL(u); }, [url]);
  return src ? <img src={src} alt="signature" style={{ maxHeight: 90, border: '1px solid #ddd', background: '#fff' }} /> : null;
}

function Drawing({ unit }) {
  const [z, setZ] = useState(1);
  if (!unit?.plan_file_id) return null;
  return (
    <div className="unit-plan-wrap">
      <div className="zoom"><button className="zbtn" onClick={() => setZ((v) => Math.min(4, v + 0.25))}>+</button>
        <button className="zbtn" onClick={() => setZ((v) => Math.max(0.5, v - 0.25))}>−</button></div>
      <div className="unit-plan"><div className="cap">{unit.unit_type}</div>
        <div className="img" style={{ transform: `scale(${z})` }}>{unit.plan_local ? <LocalImg id={unit.plan_file_id} /> : <div className="ph">Drawing not downloaded yet</div>}</div></div>
    </div>
  );
}

/* comments table: Comment · Date · Author */
function Comments({ rows, onDelete }) {
  if (!rows?.length) return null;
  return (
    <div style={{ marginTop: 18 }}>
      <NvTable pager={false} rows={rows} columns={[
        { key: 'comment', label: 'Comment', width: '70%', render: (r) => <span style={{ whiteSpace: 'pre-wrap' }}>{r.comment}</span> },
        { key: 'date', label: 'Date', width: '15%', render: (r) => d8(r.date), sortValue: (r) => r.date },
        { key: 'author', label: 'Author', width: '15%', render: (r) => <>{r.author}{onDelete && <button className="lnk-x" title="Delete" onClick={(e) => { e.stopPropagation(); onDelete(r); }}>✕</button>}</> }]}
        defaultSort="date:asc" />
    </div>
  );
}
function PhotoSections({ sections }) {
  return sections.map((s, i) => (
    <div key={i} style={{ marginTop: 18 }}>
      <div className="dv-sec">{s.title} ({s.photos.length})</div>
      <div className="photo-grid">{s.photos.map((p) => (
        <div key={p.id} className="photo-cell"><div className="im" onClick={() => p.is_local && openFile(p.id)}>{p.is_local ? <LocalImg id={p.id} /> : 'Stored on Novade'}</div>
          <label>{p.name}{p.owner ? ` · ${p.owner}` : ''}</label></div>))}</div>
    </div>));
}

/* small dialogs: reason (reject / reopen), comment, confirm */
export function Dialog({ title, children, onOk, onClose, okLabel = 'OK', busy }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {title && <h3 style={{ margin: 0 }}>{title}</h3>}
        {children}
        <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button>
          {onOk && <button className="btn primary" disabled={busy} onClick={onOk}>{busy ? '…' : okLabel}</button>}</div>
      </div>
    </div>
  );
}
function TextDialog({ title, label, onSave, onClose, extra }) {
  const [v, setV] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [chk, setChk] = useState(false);
  const ok = async () => { if (!v.trim()) { setErr(`${label} can not be empty`); return; } setBusy(true);
    try { await onSave(v, chk); } catch (e) { setErr(e.message); setBusy(false); } };
  return (
    <Dialog title={title} onClose={onClose} onOk={ok} okLabel="Save" busy={busy}>
      {err && <div className="alert error">{err}</div>}
      {extra && <label className="nvb-checks"><input type="checkbox" checked={chk} onChange={(e) => setChk(e.target.checked)} />{extra}</label>}
      <textarea autoFocus rows={5} className="nv-textarea" placeholder={label} value={v} onChange={(e) => setV(e.target.value)} />
    </Dialog>
  );
}

/* ======================= viewDefect ======================= */
export function DefectView() {
  const { id } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'details';
  const outlet = useOutletContext();
  const { data, error, reload } = useApi(`/defects/${id}`, [id]);
  const logs = useApi(tab === 'logs' ? `/defects/${id}/logs` : null, [id, tab]);
  const [dlg, setDlg] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data?.project) outlet?.setProject(data.project.id); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPhotos = async () => {
    const files = await pickFiles(); if (!files.length) return;
    setMsg('Uploading…');
    try { for (const f of files) await api(`/defects/${id}/photos`, { method: 'POST', body: f }); setMsg(''); reload(); } catch (e) { setMsg(e.message); }
  };
  const d = data?.defect;
  const tabs = [{ key: 'details', label: 'Details' }, ...(data?.unit?.plan_file_id ? [{ key: 'drawing', label: 'Drawing' }] : []), { key: 'logs', label: 'Logs' }];
  const extra = [];
  if (data?.canAddPhoto) extra.push({ icon: '📷', title: 'Add Photo', onClick: addPhotos });
  if (data?.canComment) extra.push({ icon: '💬', title: 'Add Comment', onClick: () => setDlg({ kind: 'comment' }) });
  const more = [{ label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) }];
  if (data?.canDelete) more.push({ label: 'Delete', icon: '🗑', onClick: () => setDlg({ kind: 'delete' }) });
  if (data?.case) more.push({ label: 'Open case', icon: '📁', onClick: () => nav(`/cases/${data.case.id}`) });
  if (sp.get('lodged') && data?.unit) more.unshift({ label: 'Lodge Another Defect', icon: '＋', onClick: () => nav(`/units/${data.unit.id}/new-defect`) });
  usePageChrome({
    back: true, tabs, tab, onTab: (t) => setSp({ tab: t }), order: ['back', 'extra', 'add', 'edit', 'export'],
    extra, onEdit: data?.canEdit ? () => nav(`/defects/${id}/edit`) : null,
    onAdd: sp.get('lodged') && data?.unit ? () => nav(`/units/${data.unit.id}/new-defect`) : null, addLabel: 'Lodge Another Defect',
    onExport: [{ label: 'PDF report', icon: '🗎', onClick: () => window.open(`/report/defect/${id}`, '_blank') },
      { label: 'Excel', icon: '▦', onClick: () => exportCsv(`defect_${d?.number || id}`, [{ key: 'label', label: 'Field' }, { key: 'v', label: 'Value' }],
        (data?.info || []).map((x) => ({ label: x.label, v: x.at ? `${d8t(x.at)}${x.by ? ` by ${x.by}` : ''}` : x.date ? d8(x.date) : x.value }))) }],
    more,
  }, [data, tab, sp.toString()]);

  const act = async (b, comment) => {
    setBusy(true); setMsg('');
    try {
      const r = await api(`/defects/${id}/action`, { method: 'POST', body: { action: b.action, comment } });
      setDlg(null); await reload();
      if (r.next && window.confirm(r.next.ask)) nav(r.next.go);
    } catch (e) { setMsg(e.message); setDlg(null); }
    setBusy(false);
  };
  if (!data) return <NvWait error={error} />;
  if (tab === 'logs') return <LogsTable rows={logs.data} error={logs.error} />;
  if (tab === 'drawing') return <Drawing unit={data.unit} />;
  return (
    <>
      {msg && <div className="alert info">{msg}</div>}
      <div className={data.unit?.plan_file_id ? 'unit-top' : 'unit-top solo'}>
        <div>
          <div className="nv-cap">{data.project.name}</div>
          <div className="fv-title">{data.title} <Chip color={data.statusColor}>{data.statusLabel}</Chip>{data.tags.map((t) => <Chip key={t} color="gray">{t}</Chip>)}</div>
          {data.buttons.length > 0 && <div className="fv-actions" style={{ marginLeft: 0 }}>{data.buttons.map((b) => (
            <button key={b.action} disabled={busy} className="nv-btn" style={b.color ? { background: CHIP[b.color] } : undefined}
              onClick={() => (b.reason ? setDlg({ kind: 'reason', b }) : act(b))}>{b.label}</button>))}</div>}
          <InfoRows info={data.info} nav={nav} />
        </div>
        <Drawing unit={data.unit} />
      </div>
      <Comments rows={data.comments} />
      <PhotoSections sections={data.photoSections} />
      {dlg?.kind === 'reason' && <TextDialog title={dlg.b.label} label="Reason" onClose={() => setDlg(null)} onSave={(v) => act(dlg.b, v)} />}
      {dlg?.kind === 'comment' && <TextDialog title="Add Comment" label="Comment" extra={d?.contractorid ? 'Let assignee see' : null} onClose={() => setDlg(null)}
        onSave={async (v, see) => { await api(`/defects/${id}/comments`, { method: 'POST', body: { comment: v, letAssigneeSee: see } }); setDlg(null); reload(); }} />}
      {dlg?.kind === 'delete' && <Dialog title="Delete defect?" okLabel="Delete" onClose={() => setDlg(null)}
        onOk={async () => { try { const r = await api(`/defects/${id}`, { method: 'DELETE' }); nav(`/units/${r.unitId}`, { replace: true }); } catch (e) { setMsg(e.message); setDlg(null); } }}>
        <div>This defect, its photos and comments will be removed.</div></Dialog>}
    </>
  );
}

export function LogsTable({ rows, error }) {
  return (<>
    <div className="nv-title">History Log</div>
    <NvTable rows={rows} error={error} pager={false} columns={[
      { key: 'date', label: 'Date', width: 150, render: (r) => d8t(r.date), sortValue: (r) => r.date },
      { key: 'owner', label: 'Owner', width: 150 }, { key: 'field', label: 'Field', width: 150 },
      { key: 'new', label: 'New', render: (r) => (r.isDate ? d8t(r.new) : r.new) }, { key: 'old', label: 'Old', render: (r) => (r.isDate ? d8t(r.old) : r.old) }]} />
  </>);
}

/* ======================= new defect (newUnitDefect + editDefect core) ======================= */
function DefectFields({ lib, v, set, mode = { core: true, assignee: true, priority: true } }) {
  const loc = lib.locations.find((l) => l.name === v.location);
  const typeOptions = (loc?.types?.length ? lib.types.filter((t) => loc.types.includes(t.type)) : lib.types);
  const t = lib.types.find((x) => x.type === v.type);
  const subtypes = t?.subtypes || [];
  const descs = t ? (t.descriptions[v.subtype || ''] || []) : [];
  const [freeDesc, setFreeDesc] = useState(false);
  const descCombo = descs.length > 0 && !freeDesc && (!v.description || descs.includes(v.description));
  const applyDefault = (patch) => {
    const n = { ...v, ...patch };
    const rules = lib.rules.filter((x) => x.type === n.type);
    let hit = null;
    if (n.subtype || n.description) hit = rules.find((x) => (n.subtype && n.description ? x.subtype === n.subtype && x.description === n.description : n.subtype ? x.subtype === n.subtype : x.description === n.description));
    const gen = rules.find((x) => !x.subtype && !x.description);
    const id = hit?.contractorid || gen?.contractorid || '';
    const cc = hit?.ccids || gen?.ccids || '';
    if (id && id !== n.contractorid && (!n.contractorid || window.confirm(`Do you want to assign the defect to ${lib.assignees.find((a) => a.id === id)?.name || id}?`))) n.contractorid = id;
    if (cc && cc !== n.ccids && !n.ccids) n.ccids = cc;
    set(n);
  };
  const ccSel = String(v.ccids || '').split('|').filter(Boolean);
  return (
    <table className="fv-table dv-edit"><tbody>
      {mode.core && <>
        <tr><td className="l">Location</td><td>{lib.locations.length ? (
          <select value={lib.locations.some((l) => l.name === v.location) || !v.location ? v.location : '__other'} onChange={(e) => {
            if (e.target.value === '__other') { const x = window.prompt('Location'); if (x) set({ ...v, location: x }); } else set({ ...v, location: e.target.value });
          }}>
            <option value="">Other</option>
            {lib.locations.map((l) => <option key={l.name} value={l.name}>{l.name}</option>)}
            {v.location && !lib.locations.some((l) => l.name === v.location) && <option value="__other">{v.location}</option>}
            <option value="__other">＋ New location…</option>
          </select>) : <input value={v.location} onChange={(e) => set({ ...v, location: e.target.value })} />}</td></tr>
        <tr><td className="l">Type</td><td><select value={v.type} onChange={(e) => applyDefault({ type: e.target.value, subtype: '', description: '' })}>
          <option value="">Other</option>{typeOptions.map((x) => <option key={x.type} value={x.type}>{x.type}</option>)}</select></td></tr>
        {subtypes.length > 0 && <tr><td className="l">Subtype</td><td><select value={v.subtype} onChange={(e) => applyDefault({ subtype: e.target.value, description: '' })}>
          {subtypes.map((x) => <option key={x} value={x}>{x}</option>)}<option value="">Other</option></select></td></tr>}
        <tr><td className="l">Description</td><td>{descCombo ? (
          <select value={v.description} onChange={(e) => { if (e.target.value === '__other') { setFreeDesc(true); set({ ...v, description: '' }); } else applyDefault({ description: e.target.value }); }}>
            <option value="" />{descs.map((x) => <option key={x} value={x}>{x}</option>)}<option value="__other">Other</option></select>)
          : <textarea rows={3} className="nv-textarea" value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} />}</td></tr>
      </>}
      {mode.priority && <tr><td className="l">High Priority</td><td><input type="checkbox" checked={!!v.priority} onChange={(e) => set({ ...v, priority: e.target.checked ? 1 : 0 })} /></td></tr>}
      {mode.assignee && <>
        <tr><td className="l">Assignee</td><td><select value={v.contractorid} onChange={(e) => set({ ...v, contractorid: e.target.value })}>
          <option value="">None</option>{lib.assignees.map((a) => <option key={a.id} value={a.id}>{a.name}{a.type === 'person' ? ' (person)' : a.type === 'group' ? ' (group)' : ''}</option>)}</select></td></tr>
        <tr><td className="l">CC</td><td><CcPicker all={lib.assignees} value={ccSel} onChange={(arr) => set({ ...v, ccids: arr.join('|') })} /></td></tr>
      </>}
    </tbody></table>
  );
}
function CcPicker({ all, value, onChange }) {
  const [f, setF] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => { const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const name = (id) => all.find((a) => a.id === id)?.name || id;
  return (
    <div className="cc-pick" ref={ref}>
      <div className="cc-chips" onClick={() => setOpen(true)}>{value.length ? value.map((id) => <span key={id} className="cc-chip">{name(id)}<b onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== id)); }}>×</b></span>) : <span className="muted">None</span>}</div>
      {open && <div className="cc-list"><input autoFocus placeholder="Filter" value={f} onChange={(e) => setF(e.target.value)} />
        {all.filter((a) => a.name.toLowerCase().includes(f.toLowerCase())).slice(0, 200).map((a) => (
          <label key={a.id}><input type="checkbox" checked={value.includes(a.id)} onChange={() => onChange(value.includes(a.id) ? value.filter((x) => x !== a.id) : [...value, a.id])} />{a.name}</label>))}</div>}
    </div>
  );
}

export function NewDefect() {
  const { id } = useParams();
  const nav = useNavigate();
  const outlet = useOutletContext();
  const { data, error } = useApi(`/units/${id}/new-defect`, [id]);
  const [v, setV] = useState({ location: '', type: '', subtype: '', description: '', priority: 0, contractorid: '', ccids: '' });
  const [photos, setPhotos] = useState([]);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data?.project) outlet?.setProject(data.project.id); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (busy) return;
    if (!v.description.trim() && !v.type) { setErr('Enter a type or a description'); return; }
    setBusy(true); setErr('');
    try { const r = await api(`/units/${id}/defects`, { method: 'POST', body: { ...v, photos } }); nav(`/defects/${r.id}?lodged=1`, { replace: true }); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  usePageChrome({ back: true, onSave: save, order: ['back', 'extra'], extra: [{ icon: '📷', title: 'Add Photo', onClick: async () => setPhotos([...photos, ...(await pickFiles())]) }] }, [v, photos, busy]);
  if (!data) return <NvWait error={error} />;
  return (
    <>
      <div className="nv-cap">{data.project.name}</div>
      <div className="fv-title">New Defect</div>
      {err && <div className="alert error">{err}</div>}
      <table className="fv-table"><tbody><tr><td className="l">{data.project.zone3}</td><td>{data.unit.full}</td></tr></tbody></table>
      <DefectFields lib={data} v={v} set={setV} />
      <div className="dv-sec" style={{ marginTop: 14 }}>Photos ({photos.length})</div>
      <div className="photo-grid">{photos.map((p, i) => (
        <div key={i} className="photo-cell"><div className="im"><img src={p.data} alt="" /></div>
          <label>{p.name} <button className="lnk-x" onClick={() => setPhotos(photos.filter((_, k) => k !== i))}>✕</button></label></div>))}
        <div className="photo-cell add" onClick={async () => setPhotos([...photos, ...(await pickFiles())])}><div className="im">📷 Add Photo</div></div></div>
      <div style={{ marginTop: 18 }}><button className="nv-btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div>
    </>
  );
}

/* ======================= editDefect ======================= */
const toDay = (t) => { if (!t) return ''; const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const toDT = (t) => (t ? `${toDay(t)}T${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}` : '');
const fromIn = (s) => (s ? new Date(s).getTime() : null);

export function DefectEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error } = useApi(`/defects/${id}/edit`, [id]);
  const [v, setV] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (data) setV({ ...data.defect }); }, [data]);
  const save = async () => {
    try {
      const body = {}; const d0 = data.defect;
      Object.keys(v).forEach((k) => { if (String(v[k] ?? '') !== String(d0[k] ?? '')) body[k] = v[k]; });
      await api(`/defects/${id}`, { method: 'PUT', body }); nav(`/defects/${id}`, { replace: true });
    } catch (e) { setErr(e.message); }
  };
  const del = async () => { if (!window.confirm('Delete this defect?')) return; try { const r = await api(`/defects/${id}`, { method: 'DELETE' }); nav(`/units/${r.unitId}`, { replace: true }); } catch (e) { setErr(e.message); } };
  usePageChrome({ back: true, onSave: save, order: ['back', 'extra'], extra: data?.canDelete ? [{ icon: '🗑', title: 'Delete', onClick: del }] : [] }, [v, data]);
  if (!data || !v) return <NvWait error={error} />;
  const m = data.mode;
  const dateRow = (k, label, dt = true) => <tr key={k}><td className="l">{label}</td><td>
    <input type={dt ? 'datetime-local' : 'date'} value={dt ? toDT(v[k]) : toDay(v[k])} onChange={(e) => setV({ ...v, [k]: fromIn(e.target.value) })} /></td></tr>;
  const textRow = (k, label) => <tr key={k}><td className="l">{label}</td><td><input value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></td></tr>;
  return (
    <>
      <div className="nv-cap">{data.project.name}</div>
      <div className="fv-title">{data.defect.location || 'Defect'}</div>
      {err && <div className="alert error">{err}</div>}
      {m.admin && <>
        <div className="dv-sec">Edit</div>
        <table className="fv-table dv-edit"><tbody>
          <tr><td className="l">Status</td><td><select value={v.status} onChange={(e) => setV({ ...v, status: Number(e.target.value) })}>
            {data.statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></td></tr>
          {data.project.useCases && <tr><td className="l">Case</td><td><select value={v.caseid} onChange={(e) => setV({ ...v, caseid: e.target.value })}>
            {data.caseOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td></tr>}
          {textRow('number', 'Defect ID')}
        </tbody></table>
      </>}
      <DefectFields lib={data} v={v} set={setV} mode={{ core: m.core, assignee: m.assignee, priority: m.priority }} />
      {(m.admin || m.dates) && <table className="fv-table dv-edit"><tbody>
        {m.admin && <>{dateRow('date', 'Lodged Date')}{textRow('lodgedby', 'Lodged By')}</>}
        {(m.admin || v.status !== 1) && <>{dateRow('confirmationdate', 'Confirmation Date')}{m.admin && textRow('confirmedby', 'Confirmed By')}{dateRow('interventiondate', 'Intervention Date')}</>}
        {dateRow('targetdate', 'Target Completion Date', false)}
        {m.admin && v.status === 8 && <>{dateRow('rejecteddate', 'Rejected Date')}{textRow('rejectedby', 'Rejected By')}</>}
        {m.admin && v.status !== 8 && <>{dateRow('completiondate', 'Completion Date')}{textRow('completedby', 'Completed By')}
          {data.project.closeEnabled && <>{dateRow('closingdate', 'Closing Date')}{textRow('closedby', 'Closed By')}</>}</>}
      </tbody></table>}
      <div style={{ marginTop: 18 }}><button className="nv-btn" onClick={save}>Save</button></div>
    </>
  );
}

/* ======================= viewCase ======================= */
const CASE_TABS = [['', 'Defects', 'all'], ['photos', 'Photos', 'photos'], ['drawing', 'Drawing', null], ['comments', 'Comments', 'comments'],
  ['new', 'New', 'new'], ['wip', 'WIP', 'wip'], ['pending', 'Pending', 'pending'], ['rectified', 'Rectified', 'rectified'], ['completed', 'Completed', 'completed'],
  ['closed', 'Closed', 'closed'], ['rejected', 'Rejected', 'rejected'], ['logs', 'Logs', null]];
const TAB_STATUS = { new: 1, wip: 2, pending: 9, rectified: 4, completed: 5, closed: 7, rejected: 8 };
const ALWAYS = new Set(['', 'comments', 'logs']);

export function CaseView() {
  const { id } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || '';
  const outlet = useOutletContext();
  const { data, error, reload } = useApi(`/cases/${id}`, [id]);
  const logs = useApi(tab === 'logs' ? `/cases/${id}/logs` : null, [id, tab]);
  const [sel, setSel] = useState([]);
  const [msg, setMsg] = useState('');
  const [dlg, setDlg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState('');
  useEffect(() => { if (data?.project) outlet?.setProject(data.project.id); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSel([]); }, [tab]);
  const tabs = data ? CASE_TABS.filter(([k, , c]) => ALWAYS.has(k) || (k === 'drawing' ? !!data.unit?.plan_file_id : data.counts[c] > 0))
    .map(([k, l, c]) => ({ key: k || 'defects', label: c ? `${l} (${data.counts[c]})` : l })) : [];
  const rows = useMemo(() => {
    if (!data) return [];
    let r = TAB_STATUS[tab] ? data.rows.filter((x) => x.status === TAB_STATUS[tab]) : data.rows;
    if (sort === 'date DESC') r = [...r].sort((a, b) => b.date - a.date);
    else if (sort === 'status') r = [...r].sort((a, b) => a.statusLabel.localeCompare(b.statusLabel));
    else if (sort) r = [...r].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])));
    return r;
  }, [data, tab, sort]);
  const more = [{ label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) }];
  if (data?.canCloseDefects) more.push({ label: 'Close', icon: '✔', onClick: () => doAction({ action: 'close-defects', ids: sel }) });
  if (data?.canArchive) more.push({ label: 'Archive Case', icon: '🗄', onClick: async () => {
    try {
      let r = await api(`/projects/${data.project.id}/cases/archive`, { method: 'POST', body: { ids: [id] } });
      if (r.confirm) { if (!window.confirm(r.confirm)) return; r = await api(`/projects/${data.project.id}/cases/archive`, { method: 'POST', body: { ids: [id], confirmed: true } }); }
      reload();
    } catch (e) { setMsg(e.message); } } });
  if (data?.canAddDefect) more.push({ label: 'Lodge defect', icon: '＋', onClick: () => nav(`/units/${data.unit.id}/new-defect`) });
  usePageChrome({
    back: true, tabs, tab: tab || 'defects', onTab: (t) => setSp(t === 'defects' ? {} : { tab: t }), order: ['back', 'extra', 'sort', 'edit', 'export'],
    onEdit: data?.canEdit ? () => nav(`/cases/${id}/edit`) : null,
    extra: data?.canComment ? [{ icon: '💬', title: 'Add Comment', onClick: () => setDlg({ kind: 'comment' }) }] : [],
    sortMenu: [['date', 'Date (Oldest on top)'], ['date DESC', 'Date (Newest on top)'], ['status', 'Status'], ['location', 'Location'], ['type', 'Type']]
      .map(([k, l]) => ({ label: `${(sort || 'date') === k ? '✓ ' : ''}${l}`, onClick: () => setSort(k === 'date' ? '' : k) })),
    onExport: [{ label: 'PDF report', icon: '🗎', onClick: () => window.open(`/report/case/${id}`, '_blank') },
      { label: 'Excel', icon: '▦', onClick: () => exportCsv(`case_${data?.case?.name || id}`, CASE_COLS.map((c) => ({ ...c, csv: c.csv })), rows) }],
    more,
  }, [data, tab, sel, sort]);

  const doAction = async (body) => {
    setBusy(true); setMsg('');
    try {
      let r = await api(`/cases/${id}/action`, { method: 'POST', body });
      if (r.confirm) { if (!window.confirm(r.confirm)) { setBusy(false); return; } r = await api(`/cases/${id}/action`, { method: 'POST', body: { ...body, confirmed: true } }); }
      setDlg(null); setSel([]);
      if (r.go) nav(r.go); else await reload();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  if (!data) return <NvWait error={error} />;
  if (tab === 'logs') return <LogsTable rows={logs.data} error={logs.error} />;
  if (tab === 'drawing') return <Drawing unit={data.unit} />;
  const info = data.info.map((x) => (x.signature ? { ...x, sigUrl: `/cases/${id}/signature` } : x));
  return (
    <>
      {msg && <div className="alert error">{msg}</div>}
      <div className={data.unit?.plan_file_id ? 'unit-top' : 'unit-top solo'}>
        <div>
          <div className="nv-cap">{data.project.name}</div>
          <div className="fv-title">{data.title} <Chip color={data.statusColor}>{data.statusLabel}</Chip>
            {data.tags.map((t) => <Chip key={t} color={t === 'All defects completed' ? 'green' : 'gray'}>{t}</Chip>)}
            {data.case.ref && <span className="muted" style={{ fontSize: 14 }}>Ref: {data.case.ref}</span>}</div>
          {data.buttons.length > 0 && <div className="fv-actions" style={{ marginLeft: 0 }}>{data.buttons.map((b) => (
            <button key={b.action} className="nv-btn" disabled={busy}
              onClick={() => (b.action === 'close' ? setDlg({ kind: 'close', b }) : doAction({ action: b.action }))}>{b.label}</button>))}</div>}
          <InfoRows info={info} nav={nav} />
        </div>
        <Drawing unit={data.unit} />
      </div>
      {tab === 'comments' ? <Comments rows={data.comments} /> : tab === 'photos' ? (
        <div className="photo-grid" style={{ marginTop: 14 }}>{data.photos.map((p) => (
          <div key={p.id} className="photo-cell"><div className="im" onClick={() => p.is_local && openFile(p.id)}>{p.is_local ? <LocalImg id={p.id} /> : 'Stored on Novade'}</div>
            <label>{p.defect} · {p.name}</label></div>))}</div>
      ) : (
        <div style={{ marginTop: 14 }}>
          <NvTable rows={rows} columns={CASE_COLS} select selected={sel} onSelect={setSel} rowColor={(r) => (r.priority ? 'red' : null)}
            title={`case_${data.case.name}`} onRow={(r) => nav(`/defects/${r.id}`)} />
        </div>)}
      {dlg?.kind === 'comment' && <TextDialog title="Add Comment" label="Comment" onClose={() => setDlg(null)}
        onSave={async (v) => { await api(`/cases/${id}/comments`, { method: 'POST', body: { comment: v } }); setDlg(null); reload(); }} />}
      {dlg?.kind === 'close' && <CloseCaseDialog required={dlg.b.signature === 'required'} name={data.case.name} busy={busy}
        onClose={() => setDlg(null)} onOk={(signedby, signature) => doAction({ action: 'close', signedby, signature })} />}
    </>
  );
}
const CASE_COLS = [
  { key: 'sn', label: 'S/N', width: 40 }, { key: 'defectid', label: 'Defect ID', width: 80 }, { key: 'location', label: 'Location' },
  { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' },
  { key: 'statusLabel', label: 'Status' }, { key: 'tag', label: 'Tag' }, { key: 'assignee', label: 'Assignee' },
  { key: 'startdate', label: 'Start Date', width: 100, render: (r) => d8(r.startdate), csv: (r) => d8(r.startdate), sortValue: (r) => r.startdate },
  { key: 'targetdate', label: 'Target/Compl. Date', width: 140, render: (r) => d8(r.targetdate), csv: (r) => d8(r.targetdate), sortValue: (r) => r.targetdate }];

/* showCloseCase: name of the person who signed + signature */
function CloseCaseDialog({ required, name, onOk, onClose, busy }) {
  const [who, setWho] = useState(''); const [sig, setSig] = useState(null); const [err, setErr] = useState('');
  const [k, setK] = useState(0);
  return (
    <Dialog title={`Close Case ${name}`} onClose={onClose} okLabel="Done" busy={busy}
      onOk={() => { if (required && (!who.trim() || !sig)) { setErr('Enter the name of the person who signed and the signature'); return; } onOk(who.trim(), sig); }}>
      {err && <div className="alert error">{err}</div>}
      <label className="field"><span>Name of the person who signed</span><input value={who} onChange={(e) => setWho(e.target.value)} /></label>
      <div className="field"><span>Signature</span><SignaturePad key={k} onChange={setSig} /></div>
      {sig && <button className="btn sm" onClick={() => { setSig(null); setK(k + 1); }}>Remove Signature</button>}
    </Dialog>
  );
}

/* ======================= editCase ======================= */
export function CaseEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error } = useApi(`/cases/${id}/edit`, [id]);
  const [v, setV] = useState(null);
  const [all, setAll] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (data) setV({ ...data.case }); }, [data]);
  const save = async () => {
    try {
      const body = { updateAll: all }; Object.keys(v).forEach((k) => { if (String(v[k] ?? '') !== String(data.case[k] ?? '')) body[k] = v[k]; });
      await api(`/cases/${id}`, { method: 'PUT', body }); nav(`/cases/${id}`, { replace: true });
    } catch (e) { setErr(e.message); }
  };
  const del = async () => { if (!window.confirm('Delete this case and all its defects?')) return;
    try { const r = await api(`/cases/${id}`, { method: 'DELETE' }); nav(`/units/${r.unitId}?tab=cases`, { replace: true }); } catch (e) { setErr(e.message); } };
  usePageChrome({ back: true, onSave: save, order: ['back', 'extra'], extra: data?.canDelete ? [{ icon: '🗑', title: 'Delete Case', onClick: del }] : [] }, [v, all, data]);
  if (!data || !v) return <NvWait error={error} />;
  const st = v.status;
  const dt = (k, label, time = true) => <tr key={k}><td className="l">{label}</td><td><input type={time ? 'datetime-local' : 'date'} value={time ? toDT(v[k]) : toDay(v[k])} onChange={(e) => setV({ ...v, [k]: fromIn(e.target.value) })} /></td></tr>;
  const tx = (k, label) => <tr key={k}><td className="l">{label}</td><td><input value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></td></tr>;
  const R = data.rights;
  return (
    <>
      <div className="nv-cap">{data.project.name}</div>
      <div className="fv-title">Case #{data.case.name}</div>
      {err && <div className="alert error">{err}</div>}
      <table className="fv-table dv-edit"><tbody>
        {data.admin ? <>
          <tr className="fv-sec"><td colSpan={2}>Admin</td></tr>
          <tr><td className="l">Update linked defects</td><td><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /></td></tr>
          {tx('name', 'Case Number')}{dt('date', 'Lodged Date')}
          <tr><td className="l">Status</td><td><select value={st} onChange={(e) => setV({ ...v, status: Number(e.target.value) })}>{data.statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></td></tr>
          {tx('ref', 'Ref No.')}
          <tr className="fv-sec"><td colSpan={2}>Confirmed</td></tr>{dt('confirmationdate', 'Scheduled Confirmation Date')}{tx('confirmedby', 'Confirmed By')}{dt('interventiondate', 'Intervention Date')}
          <tr className="fv-sec"><td colSpan={2}>Start</td></tr>{dt('startdate', 'Work Start Date')}{dt('targetdate', 'Target Completion Date', false)}
          <tr className="fv-sec"><td colSpan={2}>Completed</td></tr>{dt('completiondate', 'Completion Date')}{tx('completedby', 'Completed By')}
          {data.project.closeEnabled && <><tr className="fv-sec"><td colSpan={2}>Closed</td></tr>{dt('closingdate', 'Scheduled Closing Date')}{tx('closedby', 'Closed By')}</>}
        </> : <>
          {R.confirm && st === 1 && <>{dt('confirmationdate', 'Scheduled Confirmation Date')}{dt('interventiondate', 'Intervention Date')}</>}
          {[2, 9].includes(st) && (R.completeCase ? <>{dt('startdate', 'Work Start Date', false)}{dt('interventiondate', 'Intervention Date')}{dt('targetdate', 'Target Completion Date', false)}</>
            : R.confirm ? dt('targetdate', 'Target Completion Date', false) : null)}
          {data.project.closeEnabled && R.close && st === 5 && dt('closingdate', 'Scheduled Closing Date')}
          {tx('ref', 'Ref No.')}
        </>}
      </tbody></table>
      <div style={{ marginTop: 18 }}><button className="nv-btn" onClick={save}>Save</button></div>
    </>
  );
}
