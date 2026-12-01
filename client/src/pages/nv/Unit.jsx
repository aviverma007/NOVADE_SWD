/* Unit view — identical to Novade viewUnit:
   tabs Defects · Cases · Forms (n) · Info · Drawing (1) · Archive · Photos (n)
   toolbar per tab (← filter sort ＋ ✎ export ⋮), unit header with plan + zoom, Mandatory Forms table. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../../chrome.jsx';
import { useApi } from '../../hooks.js';
import { api, can, session } from '../../api.js';
import NvTable, { d8t, exportCsv } from '../../components/NvTable.jsx';
import { NvWait } from '../../components/ui.jsx';
import { pickFiles, Dialog } from './Defect.jsx';

const DS = { 1: 'New', 2: 'WIP', 3: 'Reopen', 4: 'Rectified', 5: 'Completed', 7: 'Closed', 8: 'Rejected', 9: 'Pending Start' };
const CS = DS;
const SORTS = [['new', 'Date (Newest on top)'], ['old', 'Date (Oldest on top)'], ['group', 'Group'], ['priority', 'Priority']];

export function LocalImg({ id, alt = '' }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u;
    api(`/files/${id}`, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => u && URL.revokeObjectURL(u);
  }, [id]);
  return url ? <img src={url} alt={alt} /> : null;
}

/* left: caption, name, Project / Progress — right: drawing with + / − zoom */
function UnitHeader({ u, plan, progress, showPlan = true, showProject = true }) {
  const [z, setZ] = useState(1);
  return (
    <div className={`unit-top${showPlan ? '' : ' solo'}`}>
      <div>
        <div className="unit-cap">Cluster {u.block}, Floor {u.level}</div>
        <div className="unit-name">{u.name}</div>
        {showProject && <table className="unit-kv"><tbody>
          <tr><td>Project</td><td>{u.project_name}</td></tr>
          {progress && <tr><td>Progress</td><td><span className={`prog-tag ${progress.color}`}>{progress.value}%</span></td></tr>}
        </tbody></table>}
      </div>
      {showPlan && <div className="unit-plan-wrap">
        <div className="zoom">
          <button className="zbtn" title="Zoom in" onClick={() => setZ((v) => Math.min(4, v + 0.25))}>+</button>
          <button className="zbtn" title="Zoom out" onClick={() => setZ((v) => Math.max(0.5, v - 0.25))}>−</button>
        </div>
        <div className="unit-plan">
          <div className="cap">{plan?.name || u.unit_type}</div>
          <div className="img" style={{ transform: `scale(${z})` }}>
            {plan?.local_path ? <LocalImg id={plan.plan_file_id} alt={plan.name} />
              : <div className="ph">{plan?.plan_file_id ? `Drawing ${plan.file_name || ''} not downloaded yet` : 'No drawing'}</div>}
          </div>
        </div>
      </div>}
    </div>
  );
}

/* "Create Form" → filterable template list (Novade popupNewGroup) */
function TemplatePicker({ templates, onPick, onClose }) {
  const [f, setF] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  const list = templates.filter((t) => t.name.toLowerCase().includes(f.toLowerCase()));
  return (
    <div className="tpl-pick" ref={ref} style={{ left: 60, top: 110 }}>
      <input autoFocus placeholder="Filter" value={f} onChange={(e) => setF(e.target.value)} />
      <div className="list">{list.map((t) => <button key={t.id} onClick={() => onPick(t.id)}><span>🗎</span>{t.name}</button>)}</div>
    </div>
  );
}

function AddContact({ unitId, onDone, onClose }) {
  const [c, setC] = useState({ name: '', email: '', mobile: '', role: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try { await api(`/units/${unitId}/contacts`, { method: 'POST', body: c }); onDone(); } catch (e) { setErr(e.message); }
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add A Contact</h3>
        {err && <div className="alert error">{err}</div>}
        {['name', 'email', 'mobile', 'role'].map((k) => (
          <label key={k} className="field"><span style={{ textTransform: 'capitalize' }}>{k}</span>
            <input value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></label>))}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}

function UnitComment({ unitId, onClose, onDone }) {
  const [v, setV] = useState(''); const [err, setErr] = useState('');
  return (
    <Dialog title="Add Comment" okLabel="Save" onClose={onClose} onOk={async () => {
      if (!v.trim()) { setErr('Comment can not be empty'); return; }
      try { await api(`/units/${unitId}/comments`, { method: 'POST', body: { comment: v } }); onDone(); } catch (e) { setErr(e.message); } }}>
      {err && <div className="alert error">{err}</div>}
      <textarea autoFocus rows={5} className="nv-textarea" value={v} onChange={(e) => setV(e.target.value)} />
    </Dialog>
  );
}

export default function UnitView() {
  const { id } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const outlet = useOutletContext();
  const tab = sp.get('tab') || (sp.get('new') === 'form' ? 'forms' : 'defects');
  const [sort, setSort] = useState(null);
  const [filt, setFilt] = useState({});
  const [sel, setSel] = useState([]);
  const [pg, setPg] = useState(1);
  const [pick, setPick] = useState(false);
  const [contact, setContact] = useState(false);
  const [comment, setComment] = useState(false);
  const comments = useApi(`/units/${id}/comments`, [id]);
  const [msg, setMsg] = useState('');
  const role = session.user?.role;

  const head = useApi(`/units/${id}`, [id]);
  const forms = useApi(`/units/${id}/tab/forms`, [id]);
  const photos = useApi(`/units/${id}/tab/photos`, [id]);
  const drawing = useApi(`/units/${id}/tab/drawing`, [id]);
  const defQs = tab === 'defects' ? `?sort=${sort || 'new'}${filt.status ? `&status=${filt.status}` : ''}${filt.type ? `&type=${encodeURIComponent(filt.type)}` : ''}` : '';
  const other = useApi(['defects', 'cases', 'info', 'archive'].includes(tab) ? `/units/${id}/tab/${tab}${defQs}` : null, [id, tab, defQs]);
  const u = head.data?.unit;
  const plan = drawing.data?.[0];
  useEffect(() => { if (u) outlet?.setProject(u.project_id); }, [u]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSel([]); setPg(1); setFilt({}); setMsg(''); }, [tab]);

  const fd = forms.data;
  const nLive = fd?.count ?? 0;
  const tabs = [
    { key: 'defects', label: 'Defects' }, { key: 'cases', label: 'Cases' }, { key: 'forms', label: `Forms (${nLive})` },
    { key: 'info', label: 'Info' }, { key: 'drawing', label: `Drawing (${plan?.plan_file_id ? 1 : 0})` }, { key: 'archive', label: 'Archive' },
    { key: 'photos', label: `Photos (${photos.data?.length ?? 0})` },
  ];

  const createForm = async (templateId) => {
    setMsg(''); setPick(false);
    try { const r = await api('/forms', { method: 'POST', body: { template_id: templateId, unit_id: id } }); nav(`/forms/${r.id}`); }
    catch (e) { setMsg(e.message); }
  };

  /* Forms tab rows: filter + sort applied to the Mandatory group like Novade */
  const formGroups = useMemo(() => {
    if (!fd) return null;
    return fd.groups.map((g) => {
      let items = g.items;
      if (filt.template) items = items.filter((x) => x.template_id === filt.template);
      if (filt.status) items = items.filter((x) => x.status === filt.status);
      if (sort === 'new' || sort === 'old') {
        const dir = sort === 'new' ? -1 : 1;
        const live = items.filter((x) => x.created_at).sort((a, b) => dir * (new Date(a.created_at) - new Date(b.created_at)));
        items = [...live, ...items.filter((x) => !x.created_at)];
      } else if (sort === 'priority') {
        const rank = { red: 0, orange: 1, yellow: 2, green: 3 };
        items = [...items].sort((a, b) => (rank[a.color] ?? 9) - (rank[b.color] ?? 9));
      }
      return { ...g, items };
    });
  }, [fd, filt, sort]);

  const canAdd = can(role, 'contractor');
  const addMenu = [
    { label: 'Defects', icon: '⊗', onClick: () => nav(`/units/${id}/new-defect`) },
    { label: 'Files/Photos', icon: '📎', onClick: async () => {
      const files = await pickFiles('image/*,application/pdf');
      if (!files.length) return;
      setMsg('Uploading…');
      try { for (const f of files) await api(`/units/${id}/files`, { method: 'POST', body: f }); setMsg(''); setSp({ tab: 'photos' }); photos.reload(); } catch (e) { setMsg(e.message); }
    } },
    { label: 'Form', icon: '🗎', onClick: () => { setSp({ tab: 'forms' }); setPick(true); } },
    { label: 'Comment', icon: '💬', onClick: () => setComment(true) },
  ];
  const more = [{ label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) }];
  const sortMenu = SORTS.map(([k, l]) => ({ label: `${(sort || 'group') === k ? '✓ ' : ''}${l}`, onClick: () => setSort(k) }));
  const statusOpts = (vals) => [...new Set(vals)].filter(Boolean).sort().map((v) => ({ value: v, label: v }));
  const exportRows = (name, cols, rows) => exportCsv(`${u?.name || id}_${name}`, cols, rows || []);

  const cfg = { back: true, tabs, tab, onTab: (t) => setSp({ tab: t }), onAdd: canAdd ? addMenu : null, onEdit: canAdd ? () => nav(`/units/${id}/edit`) : null, more };
  if (tab === 'defects') {
    Object.assign(cfg, {
      sortMenu,
      filterPanel: { value: filt, onChange: setFilt, fields: [
        { key: 'type', label: 'Type', icon: '▰', options: statusOpts((other.data || []).map((d) => d.type)) },
        { key: 'status', label: 'Status', icon: '◔', options: Object.entries(DS).map(([v, l]) => ({ value: v, label: l })) }] },
      onExport: () => exportRows('defects', [{ key: 'location', label: 'Location' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' }, { key: 'status', label: 'Status', csv: (r) => DS[r.status] }, { key: 'created_at', label: 'Lodge Date', csv: (r) => d8t(r.created_at) }], other.data),
    });
  } else if (tab === 'cases') {
    cfg.onExport = () => exportRows('cases', [{ key: 'case_number', label: 'Case Number' }, { key: 'status', label: 'Status', csv: (r) => CS[r.status] }, { key: 'lodged_by', label: 'Lodged By' }, { key: 'created_at', label: 'Lodge Date', csv: (r) => d8t(r.created_at) }], other.data);
  } else if (tab === 'forms') {
    const all = (fd?.groups || []).flatMap((g) => g.items);
    Object.assign(cfg, {
      sortMenu,
      filterPanel: { value: filt, onChange: setFilt, fields: [
        { key: 'template', label: 'Type', icon: '▰', options: (fd?.templates || []).map((t) => ({ value: t.id, label: t.name })) },
        { key: 'status', label: 'Status', icon: '◔', options: statusOpts(all.map((x) => x.status)) }] },
      onExport: [{ label: 'Forms', icon: '🗎', onClick: () => exportRows('forms', [{ key: 'name', label: 'Form' }, { key: 'status', label: 'Status' }, { key: 'created_at', label: 'Creation Date', csv: (r) => d8t(r.created_at) }, { key: 'creator', label: 'Creator' }], all) }],
    });
  } else if (tab === 'photos') {
    cfg.onExport = async () => {
      const list = (photos.data || []).filter((p) => (sel.length ? sel.includes(p.id) : true) && p.is_local);
      if (!list.length) { setMsg('Select photos that are stored on this server to download them.'); return; }
      for (const p of list) {
        const r = await api(`/files/${p.id}`, { raw: true }); if (!r.ok) continue;
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `${p.name}.jpg`; a.click();
      }
    };
  }
  usePageChrome(cfg, [tab, u, nLive, photos.data, drawing.data, role, sort, filt, other.data, fd, sel]);

  if (head.loading) return <NvWait />;
  if (head.error) return <NvWait error={head.error} />;
  if (!u) return <div className="alert error">Unit not found</div>;
  const rows = other.data;
  const withPlan = ['defects', 'cases', 'forms'].includes(tab);

  return (
    <>
      {tab !== 'archive' && tab !== 'photos' && (
        <UnitHeader u={u} plan={plan} showPlan={withPlan} showProject={withPlan}
          progress={tab === 'forms' && fd ? { value: fd.progress, color: fd.color } : null} />)}
      {(tab === 'archive' || tab === 'photos') && <><div className="unit-cap">Cluster {u.block}, Floor {u.level}</div>
        {tab === 'photos' && <div className="unit-name">Photos</div>}</>}
      {msg && <div className="alert info">{msg}</div>}
      {comment && <UnitComment unitId={id} onClose={() => setComment(false)} onDone={() => { setComment(false); comments.reload(); }} />}

      {tab === 'defects' && <NvTable defaultSort="location:asc" rows={rows} error={other.error} select selected={sel} onSelect={setSel} title={`${u.name}_defects`}
        onRow={(r) => nav(`/defects/${r.id}`)} rowColor={(r) => (r.priority ? 'red' : null)}
        columns={[{ key: 'location', label: 'Location' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' },
          { key: 'status', label: 'Status', render: (r) => DS[r.status] ?? r.status }, { key: 'created_at', label: 'Lodge Date', render: (r) => d8t(r.created_at), sortValue: (r) => r.created_at }]} />}

      {tab === 'cases' && <NvTable defaultSort="case_number:asc" rows={rows} error={other.error} select selected={sel} onSelect={setSel} title={`${u.name}_cases`}
        onRow={(r) => nav(`/cases/${r.id}`)}
        columns={[{ key: 'case_number', label: 'Case Number' }, { key: 'status', label: 'Status', render: (r) => CS[r.status] ?? r.status },
          { key: 'lodged_by', label: 'Lodged By' }, { key: 'created_at', label: 'Lodge Date', render: (r) => d8t(r.created_at), sortValue: (r) => r.created_at }]} />}

      {tab === 'forms' && (!formGroups ? <NvWait error={forms.error} /> : formGroups.map((g, gi) => {
        const create = { __custom: (cols) => <>{cols.map((c, i) => <td key={c.key}>{i === 0 ? <span style={{ fontSize: 18, fontStyle: 'normal' }}>＋</span> : i === 1 ? 'Create Form' : ''}</td>)}</>,
          __key: 'create', onClick: () => (g.key === 'mandatory' ? setPick(true) : createForm(g.template_id)) };
        const items = gi === 0 ? g.items.slice((pg - 1) * 100, pg * 100) : g.items;
        return (
          <div key={g.key} style={{ marginTop: gi ? 18 : 6, position: 'relative' }}>
            <NvTable rows={canAdd && (gi > 0 || pg === 1) ? [create, ...items] : items} total={g.items.length} extraCount={canAdd ? 1 : 0} page={gi === 0 ? pg : 1} onPage={gi === 0 ? setPg : undefined}
              rowKey="__rk" rowColor={(r) => r.color} title={`${u.name}_${g.name}`}
              onRow={(r) => (r.id ? nav(`/forms/${r.id}`) : r.create && canAdd ? createForm(r.template_id) : null)}
              columns={[
                { key: 'pin', label: <span title="Forms">🗒</span>, width: 60, render: () => '' },
                { key: 'name', label: <b>{g.name}</b>, sort: false },
                { key: 'status', label: 'Status', width: 190 },
                { key: 'created_at', label: 'Creation Date', width: 170, render: (r) => d8t(r.created_at) },
                { key: 'creator', label: 'Creator', width: 190 },
              ]} />
            {pick && gi === 0 && <TemplatePicker templates={fd.templates} onPick={createForm} onClose={() => setPick(false)} />}
          </div>
        );
      }))}

      {tab === 'info' && comments.data?.length > 0 && <div style={{ marginBottom: 16 }}>
        <div className="dv-sec">Comments ({comments.data.length})</div>
        <NvTable pager={false} rows={comments.data} defaultSort="date:asc" columns={[
          { key: 'comment', label: 'Comment', width: '70%', render: (r) => <span style={{ whiteSpace: 'pre-wrap' }}>{r.comment}</span> },
          { key: 'date', label: 'Date', render: (r) => d8t(r.date), sortValue: (r) => r.date }, { key: 'author', label: 'Author' }]} /></div>}
      {tab === 'info' && <>
        <NvTable defaultSort="name:asc" rows={rows} error={other.error} title={`${u.name}_contacts`}
          columns={[{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'mobile', label: 'Mobile' }, { key: 'role', label: 'Role' }]} />
        {canAdd && <button className="pill-btn" style={{ margin: '12px 0 0 60px' }} onClick={() => setContact(true)}>Add A Contact</button>}
        {contact && <AddContact unitId={id} onClose={() => setContact(false)} onDone={() => { setContact(false); other.reload(); }} />}
      </>}

      {tab === 'drawing' && (plan?.plan_file_id
        ? <div className="drawing-card" onClick={() => plan.local_path && api(`/files/${plan.plan_file_id}`, { raw: true }).then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank'))}>
            <div className="im">{plan.local_path ? <LocalImg id={plan.plan_file_id} /> : 'Not downloaded yet'}</div>
            <div className="nm">{plan.name}</div></div>
        : <div className="nv-empty">No Drawing</div>)}

      {tab === 'archive' && <>
        <div className="arch-head">Forms</div>
        {!rows ? <NvWait error={other.error} /> : !rows.length ? <div className="nv-empty">No Data</div> : (
          <div className="arch-grid">{rows.map((a) => (
            <div key={a.template_id} className="arch-tile" onClick={() => nav(`/p/${u.project_id}/forms?archived=1&template=${a.template_id}&search=${encodeURIComponent(u.name)}`)}>
              <span className="ic">🗒</span><span className="nm">{a.template_name}</span><span className="ct">{a.n}</span>
            </div>))}</div>)}
      </>}

      {tab === 'photos' && <>
        <div className="photo-bar"><label><input type="checkbox" checked={!!photos.data?.length && sel.length === photos.data.length}
          onChange={() => setSel(sel.length === (photos.data || []).length ? [] : (photos.data || []).map((p) => p.id))} /> Select All</label></div>
        {!photos.data ? <NvWait error={photos.error} /> : (
          <div className="photo-grid">{photos.data.map((p) => (
            <div key={p.id} className="photo-cell">
              <div className="im" onClick={() => p.is_local && api(`/files/${p.id}`, { raw: true }).then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank'))}>
                {p.is_local ? <LocalImg id={p.id} /> : 'Stored on Novade'}</div>
              <label><input type="checkbox" checked={sel.includes(p.id)} onChange={() => setSel(sel.includes(p.id) ? sel.filter((x) => x !== p.id) : [...sel, p.id])} />{p.name}</label>
            </div>))}</div>)}
      </>}
    </>
  );
}

/* ✎ Edit unit — Final Inspection Date (Included) + Target Completion Date per mandatory template; ✓ saves */
export function UnitEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error } = useApi(`/units/${id}/edit`, [id]);
  const outlet = useOutletContext();
  useEffect(() => { if (data?.unit?.project_id) outlet?.setProject(data.unit.project_id); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [fin, setFin] = useState('');
  const [tg, setTg] = useState({});
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!data) return;
    setFin(data.unit.final_inspection_date ? data.unit.final_inspection_date.slice(0, 10) : '');
    setTg(Object.fromEntries(data.targets.map((t) => [t.template_id, t.target_date ? t.target_date.slice(0, 10) : ''])));
  }, [data]);
  const save = async () => {
    try { await api(`/units/${id}/edit`, { method: 'PUT', body: { final_inspection_date: fin || null, targets: tg } }); nav(`/units/${id}?tab=forms`); }
    catch (e) { setErr(e.message); }
  };
  usePageChrome({ onSave: save }, [fin, tg]);
  if (!data) return <NvWait error={error} />;
  return (
    <div className="edit-unit">
      {err && <div className="alert error">{err}</div>}
      <div className="row"><label>Final Inspection Date (Included)</label><input type="date" value={fin} onChange={(e) => setFin(e.target.value)} /></div>
      <div className="sec">Target Completion Date</div>
      {data.targets.map((t) => (
        <div key={t.template_id} className="row"><label>{t.name}</label>
          <input type="date" value={tg[t.template_id] || ''} onChange={(e) => setTg({ ...tg, [t.template_id]: e.target.value })} /></div>))}
    </div>
  );
}
