import { NvWait } from '../../components/ui.jsx';
/* Unit view — Novade layout: tabs Defects · Cases · Forms · Info · Drawing · Archive · Photos */
import { useEffect, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../../chrome.jsx';
import { useApi } from '../../hooks.js';
import { api, can, session } from '../../api.js';
import NvTable, { d8, d8t, exportCsv } from '../../components/NvTable.jsx';

const DS = { 0: 'New', 1: 'Pending', 2: 'WIP', 3: 'Rectified', 4: 'Completed', 7: 'Closed', 8: 'Rejected' };
const CS = { 0: 'New', 1: 'Pending Start', 2: 'WIP', 3: 'Completed', 7: 'Closed', 9: 'Reopen' };

function LocalImg({ id }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u;
    api(`/files/${id}`, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => u && URL.revokeObjectURL(u);
  }, [id]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a> : <div className="thumb-ph">…</div>;
}

export default function UnitView() {
  const { id } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const outlet = useOutletContext();
  const tab = sp.get('tab') || (sp.get('new') === 'form' ? 'forms' : 'defects');
  const head = useApi(`/units/${id}`, [id]);
  const data = useApi(`/units/${id}/tab/${tab}`, [id, tab]);
  const photos = useApi(`/units/${id}/tab/photos`, [id]);
  const forms = useApi(`/units/${id}/tab/forms`, [id]);
  const [msg, setMsg] = useState('');
  const role = session.user?.role;
  const u = head.data?.unit;
  useEffect(() => { if (u) outlet?.setProject(u.project_id); }, [u]); // eslint-disable-line react-hooks/exhaustive-deps

  const createForm = async (templateId) => {
    setMsg('');
    try { const r = await api('/forms', { method: 'POST', body: { template_id: templateId, unit_id: id } }); nav(`/forms/${r.id}`); }
    catch (e) { setMsg(e.message); }
  };
  const nForms = (forms.data?.rows || []).filter((x) => x.id).length;
  const tabs = [
    { key: 'defects', label: 'Defects' }, { key: 'cases', label: 'Cases' }, { key: 'forms', label: `Forms (${nForms})` },
    { key: 'info', label: 'Info' }, { key: 'drawing', label: 'Drawing (1)' }, { key: 'archive', label: 'Archive' },
    { key: 'photos', label: `Photos (${photos.data?.length ?? 0})` },
  ];
  const addMenu = [
    { header: true, label: 'New' },
    { label: 'Defects', icon: '⊗', onClick: () => setMsg('New defects are recorded with a form (NCR / QNCR) on this unit.') },
    { label: 'Files/Photos', icon: '📷', onClick: () => setSp({ tab: 'forms' }) },
    { label: 'Form', icon: '☰', onClick: () => setSp({ tab: 'forms' }) },
    { label: 'Comment', icon: '💬', onClick: () => setMsg('Add comments inside the form you are working on.') },
  ];
  usePageChrome({
    onFilter: () => {}, extra: [{ icon: '⇅', title: 'Sort', onClick: () => {} }],
    onAdd: can(role, 'contractor') ? addMenu : null,
    onExport: () => exportCsv(`unit_${u?.name || id}_${tab}`, Object.keys((data.data?.rows || data.data || [])[0] || {}).map((k) => ({ key: k, label: k })), data.data?.rows || data.data || []),
    more: [{ label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) }],
    tabs, tab, onTab: (t) => setSp({ tab: t }),
  }, [tab, u, nForms, photos.data, role]);

  if (head.loading) return <NvWait />;
  if (!u) return <div className="alert error">Unit not found</div>;
  const rows = data.data?.rows || data.data;
  return (
    <>
      <div className="nv-cap">Cluster {u.block}, Floor {u.level}</div>
      <div className="nv-title">{u.name}</div>
      {tab !== 'info' && tab !== 'archive' && tab !== 'photos' && <div className="muted small" style={{ marginBottom: 6 }}>Project {u.project_name}<br />{u.unit_type}</div>}
      {msg && <div className="alert info">{msg}</div>}

      {tab === 'defects' && <NvTable onPage={() => {}} rows={rows} total={rows?.length}
        columns={[{ key: 'location', label: 'Location' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' }, { key: 'status', label: 'Status', render: (r) => DS[r.status] || r.status }, { key: 'created_at', label: 'Lodge Date', render: (r) => d8(r.created_at) }]} />}
      {tab === 'cases' && <NvTable onPage={() => {}} rows={rows} total={rows?.length}
        columns={[{ key: 'case_number', label: 'Case Number' }, { key: 'status', label: 'Status', render: (r) => CS[r.status] || r.status }, { key: 'lodged_by', label: 'Lodged By' }, { key: 'created_at', label: 'Lodge Date', render: (r) => d8(r.created_at) }]} />}
      {tab === 'forms' && <>
        <div className="muted" style={{ margin: '4px 0 8px' }}>Progress {data.data?.progress ?? 0}%</div>
        <NvTable onPage={() => {}} rows={data.data?.rows} total={data.data?.rows?.length} rowKey="template_id"
          onRow={(r) => r.id && nav(`/forms/${r.id}`)}
          columns={[
            { key: 'template_name', label: 'Mandatory Forms', render: (r) => <>{r.n > 1 ? <b>{r.n} </b> : null}{r.template_name} {r.form_no ? <span className="muted">{r.form_no}</span> : null}</> },
            { key: 'status_name', label: 'Status', render: (r) => (r.id ? r.status_name : <span className="muted">Not created</span>) },
            { key: 'created_at', label: 'Creation Date', render: (r) => d8t(r.created_at) },
            { key: 'creator', label: 'Creator' },
            { key: 'c', label: 'Create Form', render: (r) => (can(role, 'contractor') ? <button className="btn sm" onClick={(e) => { e.stopPropagation(); createForm(r.template_id); }}>＋ Create</button> : null) },
          ]} />
      </>}
      {tab === 'info' && <>
        <NvTable onPage={() => {}} rows={[]} total={0} columns={[{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'mobile', label: 'Mobile' }, { key: 'role', label: 'Role' }]} />
        <div className="nv-card" style={{ marginTop: 12 }}>
          <dl className="dl"><dt>Cluster</dt><dd>{u.block}</dd><dt>Floor</dt><dd>{u.level}</dd><dt>Plot</dt><dd>{u.name}</dd><dt>Type</dt><dd>{u.unit_type}</dd><dt>Reference</dt><dd>{u.ref || '—'}</dd><dt>Handover</dt><dd>{d8(u.handover_date) || '—'}</dd></dl>
        </div>
      </>}
      {tab === 'drawing' && <div className="nv-card"><b>{u.unit_type}</b>
        {rows?.[0]?.local_path ? <div style={{ marginTop: 10 }}><LocalImg id={rows[0].plan_file_id} /></div>
          : <div className="muted small" style={{ marginTop: 8 }}>Drawing {rows?.[0]?.file_name || ''} is stored on Novade.</div>}</div>}
      {tab === 'archive' && <><h3>Forms</h3>
        <NvTable rows={rows} rowKey="template_name" columns={[{ key: 'template_name', label: 'Template' }, { key: 'n', label: 'Archived forms', align: 'r' }]}
          onRow={(r) => nav(`/p/${u.project_id}/forms?archived=1&search=${encodeURIComponent(u.name)}`)} /></>}
      {tab === 'photos' && <><h3>Photos</h3>
        <div className="photos">{(rows || []).map((p) => (
          <div key={p.id} className="thumb" title={`${p.name} · ${d8t(p.created_at)}`}>{p.is_local ? <LocalImg id={p.id} /> : <div className="thumb-ph small">{p.name}</div>}</div>
        ))}</div></>}
    </>
  );
}
