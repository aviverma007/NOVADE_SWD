import { NvWait } from '../../components/ui.jsx';
/* Project level screens — same tabs, columns and toolbar buttons as Novade */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid, Legend, Line, LineChart } from 'recharts';
import { usePageChrome } from '../../chrome.jsx';
import { useApi, useDebounced } from '../../hooks.js';
import { api, n, qs, session, can } from '../../api.js';
import { downloadXlsx, pickSheet } from '../../components/excel.js';
import NvTable, { d8, d8t, exportCsv } from '../../components/NvTable.jsx';
import { Blocks, useScreen } from '../../components/NvBlocks.jsx';

const COLORS = ['#3d6fd6', '#e0a526', '#2f9e6f', '#d64545', '#8e6cd6', '#2bb3c0', '#9aa4b2', '#f07b3f'];
const useProject = (pid) => useApi(`/projects/${pid}`, [pid]).data?.project;
const Cap = ({ pid }) => { const p = useProject(pid); return <div className="nv-cap">{p?.name || ''}</div>; };
/* Novade's "+" on project screens: Defects | Form */
// Novade newItemPopup: Defects (unit selection) and Form (template then unit)
const addMenu = (nav, pid) => [
  { label: 'Defects', icon: '⊗', onClick: () => nav(`/p/${pid}/units?pick=defect`) },
  { label: 'Form', icon: '🗎', onClick: () => nav(`/p/${pid}/units?pick=form`) },
];

/* ======================= Overview (+ project dashboards as tabs) ======================= */
export function Overview() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'overview';
  const { data } = useApi(`/projects/${pid}/overview`, [pid]);
  const project = useProject(pid);
  const tabs = [{ key: 'overview', label: project?.name || 'Overview' }, ...(data?.boards || []).map((b) => ({ key: b.id, label: b.name }))];
  usePageChrome({ switchProject: true, onAdd: addMenu(nav, pid), onFilter: () => nav(`/p/${pid}/defects/dashboard`), tabs, tab, onTab: (t) => setSp(t === 'overview' ? {} : { tab: t }) }, [pid, tab, data, project]);
  if (tab !== 'overview') return <Board pid={pid} bid={tab} />;
  if (!data) return <NvWait />;
  const st = (m, list) => list.map((x) => ({ name: m[x.status] || `Status ${x.status}`, value: x.n }));
  const N = (v) => <b className={!v ? 'zero' : ''}>{v || 0}</b>;
  return (
    <div className="nv-cards">
      <div className="nv-card">
        <h2>Cases - {data.cases.total}</h2>
        <div className="ar-label">ACTION REQUIRED</div>
        <div className="ar-row">
          <div onClick={() => nav(`/p/${pid}/cases?tab=0`)}>To Confirm{N(data.cases.to_confirm)}</div>
          <div onClick={() => nav(`/p/${pid}/cases?tab=2`)}>To Complete{N(data.cases.to_complete)}</div>
          <div onClick={() => nav(`/p/${pid}/cases?tab=3`)}>Ready To Complete{N(data.cases.ready_to_complete)}</div>
          <div onClick={() => nav(`/p/${pid}/cases?tab=4`)}>To Close{N(data.cases.to_close)}</div>
        </div>
        <div className="ar-label">CASES BY STATUS</div>
        <Donut data={st(data.caseStatus, data.casesBy)} />
      </div>
      <div className="nv-card">
        <h2>Defects - {data.defects.total}</h2>
        <div className="ar-label">ACTION REQUIRED</div>
        <div className="ar-row">
          <div onClick={() => nav(`/p/${pid}/defects`)}>To Complete{N(data.defects.to_complete)}</div>
          <div onClick={() => nav(`/p/${pid}/defects`)}>To Close{N(data.defects.to_close)}</div>
          <div onClick={() => nav(`/p/${pid}/defects`)}>To Assign{N(data.defects.to_assign)}</div>
        </div>
        <div className="ar-label">DEFECTS BY STATUS</div>
        <Donut data={st(data.defectStatus, data.defectsBy)} />
      </div>
      <Expandable title="Defect Types - Top 5" rows={data.types} k="type" />
      <Expandable title="Assignees - Top 5" rows={data.assignees} k="name" />
      <div className="nv-card" style={{ gridColumn: '1 / -1' }}>
        <h2>Forms - {data.forms.total}</h2>
        <div className="ar-label">ACTION REQUIRED</div>
        <div className="ar-row"><div onClick={() => nav(`/p/${pid}/forms?state=open`)}>Action Required{N(data.forms.action_required)}</div></div>
        <Expandable title="FORMS BY TYPE" rows={data.formsBy} k="template_name" inner />
      </div>
    </div>
  );
}
function Donut({ data }) {
  if (!data.length) return <div className="muted small">No data</div>;
  return (
    <ResponsiveContainer width="100%" height={190}>
      <PieChart><Pie data={data} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75}>{data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /><Legend /></PieChart>
    </ResponsiveContainer>
  );
}
function Expandable({ title, rows, k, inner }) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <div className="ar-label">{title}</div>
      <span className="expand-link" onClick={() => setOpen((o) => !o)}>{open ? 'Click here to collapse' : 'Click here to expand'}</span>
      {open && (rows?.length ? (
        <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 26)}>
          <BarChart data={rows} layout="vertical" margin={{ left: 10 }}><XAxis type="number" /><YAxis type="category" dataKey={k} width={260} tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="n" fill="#3d6fd6" /></BarChart>
        </ResponsiveContainer>) : <div className="muted small">No data</div>)}
    </>
  );
  return inner ? body : <div className="nv-card">{body}</div>;
}

/* project dashboards (Finishes Tracker, Task Progress, QNCR, Finishes/MEP/MIR dashboards) */
function Board({ pid, bid }) {
  const nav = useNavigate();
  const [f, setF] = useState({});
  const [pg, setPg] = useState(1);
  const df = useDebounced(f, 400);
  const { data } = useApi(`/projects/${pid}/boards/${bid}${qs({ ...df, page: pg })}`, [pid, bid, df, pg]);
  const kind = data?.kind;
  const ncrMap = useMemo(() => {
    const m = {};
    (data?.ncr || []).forEach((x) => { (m[x.form_id] = m[x.form_id] || {})[x.label] = x.value; });
    return m;
  }, [data]);
  const pick = (id, re) => { const o = ncrMap[id] || {}; const k = Object.keys(o).find((l) => re.test(l)); return k ? o[k] : ''; };
  const set = (k) => (e) => { setPg(1); setF((x) => ({ ...x, [k]: e.target.value })); };
  const cols = kind === 'progress'
    ? [{ key: 'template_name', label: 'Template' }, { key: 'latest_approval', label: 'Latest Approval Date', render: (r) => d8t(r.latest_approval) }, { key: 'creator', label: 'Creator' }, { key: 'created_at', label: 'Creation Date', render: (r) => d8(r.created_at) }, { key: 'status_name', label: 'Status' }, { key: 'form_no', label: 'Form Number' }]
    : kind === 'ncr'
      ? [{ key: 'block', label: 'Block' }, { key: 'level', label: 'Level' }, { key: 'unit_name', label: 'Unit' }, { key: 'template_name', label: 'Form Name' }, { key: 'form_no', label: 'Form Number' }, { key: 'created_at', label: 'Creation Date', render: (r) => d8(r.created_at) }, { key: 'creator', label: 'Creator' },
         { key: 'desc', label: 'Description Of NC', render: (r) => pick(r.id, /Description/i) }, { key: 'rep', label: 'Repetition', render: (r) => pick(r.id, /Repetition/i) }, { key: 'con', label: 'Contractor Name', render: (r) => pick(r.id, /Contractor/i) }, { key: 'eng', label: 'SWD Engineer Name', render: (r) => pick(r.id, /Engineer/i) }, { key: 'risk', label: 'Risk Category', render: (r) => pick(r.id, /Risk/i) }, { key: 'status_name', label: 'Status' }, { key: 'clos', label: 'NCR Closure Date', render: (r) => pick(r.id, /Closure/i) }]
      : [{ key: 'project_name', label: 'Project' }, { key: 'block', label: 'Block' }, { key: 'level', label: 'Level' }, { key: 'unit_name', label: 'Unit' }, { key: 'template_name', label: 'Form Name' }, { key: 'form_no', label: 'Form Number' }, { key: 'status_name', label: 'Status' }, { key: 'creator', label: 'Creator' }, { key: 'created_at', label: 'Creation Date', render: (r) => d8(r.created_at) }];
  useEffect(() => { setPg(1); setF({}); }, [bid]);
  return (
    <>
      <div className="kv-filter">
        {kind !== 'progress' && <label>Block<select value={f.block || ''} onChange={set('block')}><option value="" />{(data?.blocks || []).map((b) => <option key={b}>{b}</option>)}</select></label>}
        {kind !== 'progress' && <label>Level<select value={f.level || ''} onChange={set('level')}><option value="" />{(data?.levels || []).map((b) => <option key={b}>{b}</option>)}</select></label>}
        {kind !== 'progress' && <label>Unit<input value={f.unit || ''} onChange={set('unit')} /></label>}
        <label>{kind === 'progress' ? 'Template' : 'Form Name'}<input value={f.template || ''} onChange={set('template')} /></label>
        <label>Form Number<input value={f.number || ''} onChange={set('number')} /></label>
        <label>Status<select value={f.status || ''} onChange={set('status')}><option value="" />{(data?.statuses || []).map((b) => <option key={b}>{b}</option>)}</select></label>
        <label>{kind === 'list' ? 'Contractor' : 'Creator'}<input value={f.creator || ''} onChange={set('creator')} /></label>
        <label>Creation Date (From)<input type="date" value={f.from || ''} onChange={set('from')} /></label>
        <label>Creation Date (To)<input type="date" value={f.to || ''} onChange={set('to')} /></label>
      </div>
      <div className="big-total">{kind === 'ncr' ? 'Number Of NCRs' : kind === 'list' ? 'Total No. Of Forms' : 'Total Number'}<b>{data ? n(data.total) : '…'}</b></div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => exportCsv(data?.board?.name || 'dashboard', cols, data?.rows || [])}>⇩ Export page</button></div>
      <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => nav(`/forms/${r.id}`)} />
    </>
  );
}

/* ======================= My Actions (All | Cases | Defects | Forms) ======================= */
export function ProjMyActions() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [tab, setTab] = useState('all');
  const { data } = useApi(`/my-actions?project=${pid}`, [pid]);
  usePageChrome({ tabs: [{ key: 'all', label: 'All' }, { key: 'cases', label: 'Cases' }, { key: 'defects', label: 'Defects' }, { key: 'forms', label: 'Forms' }], tab, onTab: setTab }, [tab]);
  const drafts = (data || []).filter((r) => r.kind === 'draft').length;
  const action = (data || []).filter((r) => r.kind === 'approve').length;
  return (
    <>
      <Cap pid={pid} />
      {tab === 'all' && <>
        <div className="nv-title">My Actions</div>
        <div className="ar-label">CASES</div><div className="ar-row"><div>To Confirm<b className="zero">0</b></div><div>To Complete<b className="zero">0</b></div><div>To Close<b className="zero">0</b></div></div>
        <div className="ar-label">DEFECTS</div><div className="ar-row"><div>To Complete<b className="zero">0</b></div><div>To Close<b className="zero">0</b></div><div>To Assign<b className="zero">0</b></div></div>
        <div className="ar-label">FORMS</div><div className="ar-row"><div onClick={() => setTab('forms')}>Drafts To Submit<b className={drafts ? '' : 'zero'}>{drafts}</b></div><div onClick={() => setTab('forms')}>Action Required<b className={action ? '' : 'zero'}>{action}</b></div></div>
      </>}
      {tab === 'cases' && <><div className="nv-title">Cases (All)</div><div className="nv-empty">No Cases</div></>}
      {tab === 'defects' && <><div className="nv-title">Defects (All)</div><div className="nv-empty">No Defects</div></>}
      {tab === 'forms' && <><div className="nv-title">Forms (All)</div>
        <NvTable rows={data} total={data?.length} onPage={() => {}} onRow={(r) => nav(`/forms/${r.id}`)}
          columns={[{ key: 'form_no', label: 'Name' }, { key: 'block', label: 'Cluster' }, { key: 'level', label: 'Floor' }, { key: 'unit_name', label: 'Plot' }, { key: 'template_name', label: 'Template Name' }, { key: 'status_name', label: 'Status' }, { key: 'created_at', label: 'Creation Date', render: (r) => d8(r.created_at) }]} /></>}
    </>
  );
}

/* ======================= Units / Common Areas ======================= */
export function UnitList({ common }) {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const pickMode = sp.get('pick');
  const [pg, setPg] = useState(1);
  const [sort, setSort] = useState('');
  const [search, setSearch] = useState('');
  const [showFilter, setShowFilter] = useState(false);
  const [flt, setFlt] = useState({ block: '', level: '' });
  const ds = useDebounced(search);
  const head = useApi(`/projects/${pid}`, [pid]);
  const { data } = useApi(`/projects/${pid}/unitlist${qs({ common: common ? 1 : '', page: pg, sort, search: ds, ...flt })}`, [pid, pg, sort, ds, flt, common]);
  const cols = [{ key: 'cluster', label: 'Cluster' }, { key: 'floor', label: 'Floor' }, { key: 'plot', label: 'Plot' }, { key: 'tags', label: 'Tags' }, { key: 'cases', label: 'Cases', align: 'r' }, { key: 'defects', label: 'Defects', align: 'r' }, { key: 'forms', label: 'Forms', align: 'r' }, { key: 'inspections', label: 'Inspections', align: 'r' }, { key: 'requests', label: 'Requests', align: 'r' }];
  usePageChrome({ tabs: [{ key: 'all', label: `All (${data?.total ?? '…'})` }], tab: 'all', onTab: () => {},
    onFilter: () => setShowFilter((s) => !s), filterActive: showFilter || !!flt.block || !!flt.level,
    search: { value: search, onChange: (v) => { setSearch(v); setPg(1); }, placeholder: `Search ${common ? 'common areas' : 'units'}` },
    onExport: () => exportCsv(common ? 'common_areas' : 'units', cols, data?.rows || []) }, [data, search, showFilter, flt]);
  return (
    <>
      <Cap pid={pid} />
      <div className="nv-title">{pickMode ? `Select a plot to create a new ${pickMode}` : common ? 'All Common Areas' : 'All Plot'}</div>
      {showFilter && <div className="filter-panel">
        <label>Cluster<select value={flt.block} onChange={(e) => { setPg(1); setFlt({ ...flt, block: e.target.value }); }}><option value="" />{(head.data?.blocks || []).map((b) => <option key={b.block}>{b.block}</option>)}</select></label>
        <label>Floor<input value={flt.level} onChange={(e) => { setPg(1); setFlt({ ...flt, level: e.target.value }); }} /></label>
        <div className="filter-actions"><button className="btn sm" onClick={() => setFlt({ block: '', level: '' })}>Clear</button></div>
      </div>}
      <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} sort={sort} onSort={setSort}
        onRow={(r) => nav(pickMode === 'defect' ? `/units/${r.id}/new-defect` : `/units/${r.id}${pickMode ? `?new=${pickMode}` : ''}`)} />
    </>
  );
}

/* ======================= Mismatch Time Alert ======================= */
export function Mismatch() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [pg, setPg] = useState(1);
  const [sel, setSel] = useState([]);
  const { data, error, reload } = useApi(`/projects/${pid}/mismatch?page=${pg}`, [pid, pg]);
  const cols = [{ key: 'objects', label: 'Objects' }, { key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'action', label: 'Action' }, { key: 'user', label: 'User' },
    { key: 'last_recorded', label: 'Last Recorded Time', render: (r) => d8t(r.last_recorded), sortValue: (r) => r.last_recorded },
    { key: 'mismatched', label: 'Mismatched Time', render: (r) => d8t(r.mismatched), sortValue: (r) => r.mismatched }];
  const markRead = async () => { await api(`/projects/${pid}/mismatch/read`, { method: 'POST', body: { ids: sel } }); setSel([]); reload(); };
  usePageChrome({ order: ['back', 'extra'], back: true, extra: [{ icon: '✔', title: sel.length ? `Mark as read (${sel.length})` : 'Mark as read (all)', onClick: markRead }] }, [data, sel]);
  return (
    <>
      <div className="nv-title">Mismatch Time Errors</div>
      <div className="muted small" style={{ lineHeight: 1.6, marginBottom: 8 }}>
        The following users changed their device time before performing workflow actions, resulting in incorrect action logs.<br />
        <b>Last Recorded Time:</b> last correct date &amp; time that was recorded on the user's device before the action was performed.<br />
        <b>Mismatch Time:</b> the user's device date &amp; time when the action was performed. In the errors listed here, this date &amp; time is earlier than the last recorded date &amp; time recorded on the user's device, which is not possible unless manually changing the device time.
      </div>
      <NvTable columns={cols} rows={data?.rows} error={error} total={data?.total} page={pg} onPage={setPg} select selected={sel} onSelect={setSel}
        defaultSort="last_recorded:desc" onRow={(r) => r.form_id && nav(`/forms/${r.form_id}`)} />
    </>
  );
}

/* ======================= DEFECTS: Dashboard (10 tabs) ======================= */
const DD_TABS = ['By Case', 'By Defect', 'By Plot', 'By Date', 'By User', 'By Type', 'By Cluster', 'By Response Time', 'Plot Status', 'By Assignee'];
export function DefectsDashboard() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'bycase';
  const keys = ['view', 'block', 'level', 'ut', 'start', 'end', 'lodged', 'wiporrectified', 'completed', 'closedorrejected', 'cumulative'];
  const params = Object.fromEntries(keys.filter((k) => sp.get(k)).map((k) => [k, sp.get(k)]));
  const { data, error } = useScreen(`/projects/${pid}/nv/defects-dashboard/${tab}${qs(params)}`);
  const set = (patch) => { const o = Object.fromEntries(sp.entries()); Object.entries(patch).forEach(([k, v]) => { if (v === '' || v == null) delete o[k]; else o[k] = v; }); setSp(o); };
  const filterValue = Object.fromEntries(['block', 'level', 'ut', 'start', 'end'].map((k) => [k, sp.get(k) || '']));
  const checks = { lodged: true, wiporrectified: false, completed: false, closedorrejected: true, cumulative: true,
    ...Object.fromEntries(['lodged', 'wiporrectified', 'completed', 'closedorrejected', 'cumulative'].filter((k) => sp.get(k)).map((k) => [k, sp.get(k) === '1'])) };
  usePageChrome({
    order: ['back', 'project', 'add', 'filter', 'export'],
    switchProject: true,
    onAdd: () => nav(`/p/${pid}/units`),
    addLabel: 'Create defect',
    filterPanel: data?.toolbar?.filter ? { value: filterValue, onChange: (v) => set({ block: v.block, level: v.level, ut: v.ut, start: v.start, end: v.end }),
      fields: (data.filters || []).map((f) => ({ ...f, icon: f.key === 'ut' ? '▢' : f.type === 'date' ? '📅' : '▢' })) } : null,
    onExport: data?.toolbar?.export ? () => exportBlocks(`${pid}_${tab}`, data.blocks) : null,
    tabs: (data?.tabs || []).map((x) => ({ key: x.key, label: x.label })), tab,
    onTab: (k) => setSp({ tab: k }),
  }, [pid, tab, data, sp.toString()]);
  if (!data) return <NvWait error={error} />;
  return <Blocks blocks={data.blocks} checks={checks}
    onToggle={(id, v) => set({ view: v === 'overview' ? '' : v })}
    onCheck={(k, v) => set({ [k]: v ? '1' : '0' })} />;
}

/* Export Excel of the tables / chart data shown on a dashboard */
function exportBlocks(name, blocks) {
  const flat = []; const walk = (bs) => bs.forEach((b) => (b.t === 'cols' ? (walk(b.left), walk(b.right)) : flat.push(b)));
  walk(blocks);
  const rows = [];
  flat.forEach((b) => {
    if (b.t === 'header') rows.push({ a: b.text });
    if (b.t === 'box') rows.push({ a: b.label, b: b.value });
    if (b.t === 'table') { rows.push(Object.fromEntries(b.columns.map((c, i) => [String.fromCharCode(97 + i), c]))); b.rows.forEach((r) => rows.push(Object.fromEntries(r.map((v, i) => [String.fromCharCode(97 + i), v])))); }
    if (b.t === 'chart' && b.kind === 'donut') b.rows.forEach((r) => rows.push({ a: r.label, b: r.value }));
    if (b.t === 'chart' && b.rows && b.kind !== 'donut' && b.kind !== 'legend') { rows.push(Object.fromEntries(['', ...(b.series || [])].map((c, i) => [String.fromCharCode(97 + i), c]))); b.rows.forEach((r) => rows.push(Object.fromEntries(r.map((v, i) => [String.fromCharCode(97 + i), v])))); }
  });
  exportCsv(name, 'abcdefghij'.split('').map((k) => ({ key: k, label: '' })), rows);
}

/* ======================= DEFECTS: Defect by Units / Cases / Defects / Assignees ======================= */
const DBU_TABS = [['all', 'All'], ['open', 'With Open Defects'], ['new', 'With New Defects'], ['wip', 'With WIP Defects'], ['d7', '< 7 Days'], ['d14', '7 - 14 Days'], ['d22', '15 - 22 Days'], ['d30', '23 - 30 Days'], ['d31', '> 30 Days'], ['overdue', 'With Overdue Defects'], ['completed', 'With Completed Defects'], ['closed', 'With All Closed Defects'], ['notinspected', 'Not Inspected']];
/* Generic Novade list screen: blue tabs with counts, caption + title, pager + ⋯ menu, sortable table */
function NvListScreen({ endpoint, defaultTab, columns, rowLink, toolbar, title, select = false, actions }) {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || defaultTab;
  const pg = Number(sp.get('page') || 1);
  const [search, setSearch] = useState('');
  const dsearch = useDebounced(search);
  const [sel, setSel] = useState([]);
  const keys = ['block', 'level', 'ut', 'start', 'end', 'type', 'location', 'assignee', 'atype', 'allcompleted'];
  const params = { ...Object.fromEntries(keys.filter((k) => sp.get(k)).map((k) => [k, sp.get(k)])), page: pg, search: dsearch };
  const { data, error } = useScreen(`/projects/${pid}/nv/${endpoint}/${tab}${qs(params)}`);
  const set = (patch) => { const o = Object.fromEntries(sp.entries()); Object.entries(patch).forEach(([k, v]) => { if (v === '' || v == null) delete o[k]; else o[k] = v; }); setSp(o); };
  const cols = typeof columns === 'function' ? columns(data || {}) : columns;
  const [msg, setMsg] = useState(null);
  const [modal, setModal] = useState(null);
  const act = actions ? actions({ pid, tab, sel, data, setMsg, setModal, setSel, refresh: () => window.dispatchEvent(new Event('nv-refresh')) }) : {};
  usePageChrome({
    order: ['back', 'filter', 'extra', 'export'],
    extra: act.extra || [], more: act.more || [],
    back: true,
    filterPanel: toolbar?.filter === false || (toolbar?.noFilterOn || []).includes(tab) ? null : {
      value: Object.fromEntries(keys.map((k) => [k, sp.get(k) || ''])),
      onChange: (v) => set({ ...v, page: '' }),
      fields: (toolbar?.filters || [{ key: 'ut', label: 'Type', options: [{ value: 'units', label: 'Units' }, { value: 'common', label: 'Common Areas' }] }]),
    },
    onExport: [{ header: true, label: 'Export' },
      { label: 'Export Excel', icon: '▦', onClick: () => exportCsv(`${pid}_${endpoint}_${tab}`, cols.filter((c) => typeof c.label === 'string'), data?.rows || []) },
      { label: 'Export PDF', icon: '🖶', onClick: () => window.print() },
      ...(act.exportMore || [])],
    search: { value: search, onChange: (v) => { setSearch(v); set({ page: '' }); } },
    tabs: (data?.tabs || []).map((x) => ({ key: x.key, label: x.label })), tab, onTab: (k) => { setSel([]); setSp({ tab: k }); },
  }, [pid, tab, data, sp.toString(), search, sel]);
  if (!data) return <NvWait error={error} />;
  return (
    <>
      {msg && <div className={`alert ${msg.error ? 'error' : 'ok'}`} style={{ whiteSpace: 'pre-wrap' }}>{msg.text}<button className="lnk-x" onClick={() => setMsg(null)}>✕</button></div>}
      {modal}
      <div className="nv-cap">{data.cap}</div>
      <div className="nv-title">{title ? title(data) : data.title}</div>
      {data.showAllCompleted && <label className="nvb-checks"><input type="checkbox" checked={sp.get('allcompleted') === '1'} onChange={(e) => set({ allcompleted: e.target.checked ? '1' : '' })} />All Completed</label>}
      {!data.total && !search ? <div className="nv-empty-line">{data.empty ?? 'No Data'}</div> : (
        <NvTable columns={cols} rows={data.rows} total={data.total} page={pg} onPage={(n) => set({ page: n })}
          rowColor={(r) => (r.priority ? 'red' : r.color ? 'custom' : null)} select={select} selected={sel} onSelect={setSel}
          title={`${pid}_${endpoint}_${tab}`} onRow={(r) => { const l = rowLink && rowLink(r, data, pid); if (l) nav(l); }} />)}
    </>
  );
}

const zoneCols = (d) => [{ key: 'cluster', label: d.zones?.zone1 || 'Cluster', sortValue: (r) => r.cluster },
  { key: 'floor', label: d.zones?.zone2 || 'Floor' },
  { key: 'plot', label: d.zones?.zone3 || 'Plot', render: (r) => <>{r.plot}{r.plot_ref ? <span className="muted"> {r.plot_ref}</span> : null}</> }];

export function DefectByUnits() {
  return <NvListScreen endpoint="defects-by-units" defaultTab="all"
    rowLink={(r) => `/units/${r.id}`}
    columns={(d) => [...zoneCols({ zones: { zone1: d.columns?.zone1, zone2: d.columns?.zone2, zone3: d.columns?.zone3 } }),
      { key: 'tags', label: 'Tags' }, { key: 'owner', label: 'Owner' },
      { key: 'new_', label: 'New Defects' }, { key: 'wip', label: 'WIP Defects' },
      ...(d.columns?.useRectified ? [{ key: 'rectified', label: 'Rectified Defects' }] : []),
      { key: 'completed', label: 'Completed Defects' },
      ...(d.columns?.canClose ? [{ key: 'closed', label: 'Closed Defects' }] : []),
      ...(d.columns?.handover ? [{ key: 'handover', label: 'Date Handed Over', render: (r) => d8(r.handover) }] : [])]} />;
}

export function Cases() {
  return <NvListScreen endpoint="cases" defaultTab="all" select toolbar={{ noFilterOn: ['archived'] }} rowLink={(r) => `/cases/${r.id}`} actions={caseActions}
    columns={(d) => [...zoneCols(d),
      { key: 'case_number', label: 'Case Number', render: (r) => <>{r.case_number}{r.ref ? <span className="muted"> {r.ref}</span> : null}</> },
      { key: 'defects', label: 'Defects' },
      ...(d.showStatus ? [{ key: 'status', label: 'Status' }] : []),
      ...(d.showTag ? [{ key: 'tag', label: 'Tag' }] : []),
      { key: 'lodged_by', label: 'Lodged by' },
      { key: 'lodge_date', label: 'Lodge Date', render: (r) => d8(r.lodge_date), sortValue: (r) => r.lodge_date },
      { key: 'submitted_date', label: 'Submitted Date', render: (r) => d8(r.submitted_date), sortValue: (r) => r.submitted_date },
      { key: 'last_date', label: d.lastLabel || 'Target/Compl. Date', render: (r) => d8(r.last_date), sortValue: (r) => r.last_date }]} />;
}

/* writeDefectListToolbarButtons: Assign To · Import (admin) · Update target dates (admin) · Archive (admin) */
async function postConfirm(path, body) {
  let r = await api(path, { method: 'POST', body });
  if (r.confirm) { if (!window.confirm(r.confirm)) return null; r = await api(path, { method: 'POST', body: { ...body, confirmed: true } }); }
  return r;
}
function targetDateItems({ pid, setMsg, refresh }, table) {
  return [
    { label: `Update target dates — download current (${table})`, icon: '⇩', onClick: async () => {
      try { const r = await api(`/projects/${pid}/target-dates?table=${table}`); await downloadXlsx('Target Dates', [{ name: 'Sheet1', rows: r.rows }]); } catch (e) { setMsg({ error: true, text: e.message }); } } },
    { label: `Update target dates — import new dates (${table})`, icon: '⇧', onClick: async () => {
      const lines = await pickSheet(); if (!lines) return;
      try { const r = await postConfirm(`/projects/${pid}/target-dates`, { table, lines }); if (r) { setMsg({ text: `${r.updated} target dates updated` }); refresh(); } } catch (e) { setMsg({ error: true, text: e.message }); } } },
  ];
}
function defectActions(ctx) {
  const { pid, sel, setMsg, setModal, refresh, setSel, data } = ctx;
  const role = session.user?.role; const admin = role === 'admin';
  const extra = [];
  if (can(role, 'contractor')) extra.push({ icon: '👤', title: 'Assign To', onClick: () => {
    if (!sel.length) { setMsg({ error: true, text: 'Please select at least one item from the list' }); return; }
    setModal(<AssignPane pid={pid} ids={sel} onClose={() => setModal(null)} onDone={(n) => { setModal(null); setSel([]); setMsg({ text: `${n} defects assigned` }); refresh(); }} />);
  } });
  const more = [];
  if (admin) {
    more.push({ label: 'Import defects (Excel)', icon: '⇧', onClick: () => setModal(<ImportPane pid={pid} onClose={() => setModal(null)} onDone={(t) => { setModal(null); setMsg({ text: t }); refresh(); }} />) });
    more.push(...targetDateItems(ctx, 'defects'));
    if (data?.useCases === false) more.push({ label: 'Archive defects', icon: '🗄', onClick: async () => {
      try { const r = await postConfirm(`/projects/${pid}/defects/archive`, { ids: sel }); if (r) { setSel([]); setMsg({ text: `${r.archived} defects archived` }); refresh(); } } catch (e) { setMsg({ error: true, text: e.message }); } } });
  }
  return { extra, more };
}
function caseActions(ctx) {
  const { pid, sel, setMsg, refresh, setSel } = ctx;
  const role = session.user?.role;
  const more = [];
  if (can(role, 'engineer')) more.push({ label: 'Archive cases', icon: '🗄', onClick: async () => {
    if (!sel.length) { setMsg({ error: true, text: 'Please select at least one item from the list' }); return; }
    try { const r = await postConfirm(`/projects/${pid}/cases/archive`, { ids: sel }); if (r) { setSel([]); setMsg({ text: `${r.archived} cases archived` }); refresh(); } } catch (e) { setMsg({ error: true, text: e.message }); } } });
  if (role === 'admin') more.push(...targetDateItems(ctx, 'cases'));
  const exportMore = [{ label: 'Export Logs', icon: '▦', onClick: async () => {
    try { const r = await api(`/projects/${pid}/case-logs${sel.length ? '' : ''}`, { method: 'POST', body: { ids: sel } }); await downloadXlsx(`${pid}_cases_logs`, [{ name: 'Logs', rows: r.rows }]); }
    catch (e) { setMsg({ error: true, text: e.message }); } } }];
  return { more, exportMore };
}
function AssignPane({ pid, ids, onClose, onDone }) {
  const { data } = useApi(`/projects/${pid}/assignee-options`, [pid]);
  const [type, setType] = useState('company'); const [v, setV] = useState(''); const [err, setErr] = useState('');
  const list = (data || []).filter((a) => a.type === type);
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
      <h3 style={{ margin: 0 }}>Assign To</h3>
      {err && <div className="alert error">{err}</div>}
      <label className="field"><span>Assignee Type</span><select value={type} onChange={(e) => { setType(e.target.value); setV(''); }}>
        <option value="company">Company</option><option value="group">Group</option><option value="person">Person</option></select></label>
      <label className="field"><span>Assignee</span><select value={v} onChange={(e) => setV(e.target.value)}><option value="" />
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={async () => { try { const r = await api(`/projects/${pid}/defects/assign`, { method: 'POST', body: { ids, assignee: v } }); onDone(r.updated); } catch (e) { setErr(e.message); } }}>Assign</button></div>
    </div></div>
  );
}
function ImportPane({ pid, onClose, onDone }) {
  const [errs, setErrs] = useState(null); const [busy, setBusy] = useState(false);
  const sample = async () => { const r = await api(`/projects/${pid}/defects/import-header`); await downloadXlsx('Import Defect Sample', [{ name: 'Sheet1', rows: [r.header] }]); };
  const run = async () => {
    const lines = await pickSheet(); if (!lines) return;
    setBusy(true); setErrs(null);
    try {
      const r = await postConfirm(`/projects/${pid}/defects/import`, { lines });
      if (r?.errors) setErrs(r.errors); else if (r) onDone(`${r.defects} defects and ${r.cases} cases imported`);
    } catch (e) { setErrs([{ line: '', msg: e.message }]); }
    setBusy(false);
  };
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
      <h3 style={{ margin: 0 }}>Import Defects</h3>
      <div className="muted">The Excel file to import has to follow the ‘Import Defect Sample’ template: same column names defined in the same order.<br />Note: the export Excel file generated in this page does not match the import template.</div>
      <div style={{ display: 'flex', gap: 8 }}><button className="btn" onClick={sample}>Import Defect Sample.xlsx</button>
        <button className="btn primary" disabled={busy} onClick={run}>{busy ? 'Importing…' : 'Import Excel'}</button></div>
      {errs && <div className="alert error" style={{ maxHeight: 220, overflow: 'auto' }}>{errs.map((e, i) => <div key={i}>{e.line ? `Line ${e.line}: ` : ''}{e.msg}</div>)}</div>}
      <div className="modal-actions"><button className="btn" onClick={onClose}>Close</button></div>
    </div></div>
  );
}

export function Defects() {
  return <NvListScreen endpoint="defects" defaultTab="all" select rowLink={(r) => `/defects/${r.id}`} actions={defectActions}
    columns={(d) => [...zoneCols(d),
      ...(d.showId ? [{ key: 'defect_id', label: 'Defect ID' }] : []),
      { key: 'location', label: 'Location' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' },
      { key: 'lodged_date', label: 'Lodged Date', render: (r) => d8(r.lodged_date), sortValue: (r) => r.lodged_date },
      { key: 'status', label: 'Status', render: (r) => <>{r.status}{r.tag ? <span className="muted"> {r.tag}</span> : null}</> },
      { key: 'lodged_by', label: 'Lodged by' }, { key: 'assignee', label: 'Assignee' }, { key: 'days', label: d.daysHeader || 'Nb. Days Open' }]} />;
}

export function Assignees() {
  return <NvListScreen endpoint="assignees" defaultTab="all"
    toolbar={{ filters: [{ key: 'atype', label: 'Assignee Type', options: [{ value: 'company', label: 'Companies' }, { value: 'group', label: 'Groups' }, { value: 'person', label: 'People' }] }] }}
    rowLink={(r, d, pid) => `/p/${pid}/defects?tab=all&assignee=${encodeURIComponent(r.id)}`}
    columns={(d) => [{ key: 'name', label: 'Assignee' }, { key: 'wip', label: 'WIP Defects Count (Cc)' },
      ...(d.useRectified ? [{ key: 'rectified', label: 'Rectified (Cc)' }] : []),
      { key: 'overdue', label: 'Overdue (Cc)' }, { key: 'completed', label: 'Completed Defects Count (Cc)' },
      { key: 'total', label: 'Total (Cc)' }, { key: 'response', label: 'Response Time' }]} />;
}

/* ======================= FORMS: Dashboard / by Units / Types / Files ======================= */
const FD_TABS = ['By Action', 'By Plot', 'By Type', 'By Date', 'By User'];
const PLOT_COLORS = { noform: '#9aa4b2', wip: '#e0a526', closed: '#2f9e6f', rejected: '#d64545' };
/* Novade "+" on forms screens: choose a checklist, then a plot */
const templateMenu = (nav, pid, templates) => [{ header: true, label: 'Select a template' },
  ...(templates || []).filter((t) => !t.disable_new).slice(0, 60).map((t) => ({ label: t.name, onClick: () => nav(`/p/${pid}/units?pick=form&template=${t.id}`) }))];
export function FormsDashboard() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'byaction';
  const params = Object.fromEntries(['block', 'level', 'template', 'templates'].filter((k) => sp.get(k)).map((k) => [k, sp.get(k)]));
  const { data, error } = useScreen(`/projects/${pid}/nv/forms-dashboard/${tab}${qs(params)}`);
  const tpls = useApi(`/templates?project=${pid}`, [pid]);
  const set = (patch) => { const o = Object.fromEntries(sp.entries()); Object.entries(patch).forEach(([k, v]) => { if (v === '' || v == null) delete o[k]; else o[k] = v; }); setSp(o); };
  usePageChrome({
    order: ['back', 'project', 'add', 'filter', 'sort', 'export'],
    switchProject: true,
    onAdd: templateMenu(nav, pid, tpls.data), addLabel: 'New',
    filterPanel: { value: { block: sp.get('block') || '', level: sp.get('level') || '' }, onChange: (v) => set({ block: v.block, level: v.level }),
      fields: (data?.filters || []).map((f) => ({ ...f, icon: '▢' })) },
    sortMenu: tab === 'byunit' ? [{ label: 'Sort by name', onClick: () => {} }, { label: 'Sort by rank', onClick: () => {} }] : null,
    onExport: data?.toolbar?.export ? () => exportBlocks(`${pid}_forms_${tab}`, data.blocks) : null,
    tabs: (data?.tabs || []).map((x) => ({ key: x.key, label: x.label })), tab, onTab: (k) => setSp({ tab: k }),
  }, [pid, tab, data, tpls.data, sp.toString()]);
  if (!data) return <NvWait error={error} />;
  return <Blocks blocks={data.blocks} onSelect={(id, v) => set({ [id]: v })} />;
}

export function FormsByUnits() {
  return <NvListScreen endpoint="forms-by-units" defaultTab="all"
    rowLink={(r) => `/units/${r.id}?tab=forms`}
    columns={(d) => [...zoneCols(d), { key: 'draft', label: 'Draft' }, { key: 'in_progress', label: 'In Progress' },
      { key: 'closed', label: 'Closed' }, { key: 'rejected', label: 'Rejected' }]} />;
}

const ST_TABS = [['', 'All', 'all'], ['draft', 'Draft', 'draft'], ['open', 'In Progress', 'open'], ['closed', 'Closed', 'closed'], ['rejected', 'Rejected', 'rejected']];
export function FormsStatus() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const state = sp.get('state') || '';
  const archived = sp.get('archived') === '1';
  const [pg, setPg] = useState(1);
  const [sort, setSort] = useState('name:asc');
  const [search, setSearch] = useState(sp.get('search') || '');
  const [showFilter, setShowFilter] = useState(false);
  const [flt, setFlt] = useState({ template: sp.get('template') || '', company: sp.get('company') || '', from: '', to: '' });
  const ds = useDebounced(search);
  const counts = useApi(`/projects/${pid}/form-counts`, [pid]);
  const tpls = useApi(`/templates?project=${pid}`, [pid]);
  const { data } = useApi(`/forms${qs({ project: pid, state, page: pg, size: 100, search: ds, sort, archived: archived ? 1 : '', ...flt })}`, [pid, state, pg, ds, sort, flt, archived]);
  const cols = [{ key: 'name', label: 'Name', render: (r) => r.form_no, csv: (r) => r.form_no }, { key: 'cluster', label: 'Cluster', render: (r) => r.block, csv: (r) => r.block }, { key: 'floor', label: 'Floor', render: (r) => r.level, csv: (r) => r.level },
    { key: 'plot', label: 'Plot', render: (r) => r.unit_name, csv: (r) => r.unit_name }, { key: 'template', label: 'Template Name', render: (r) => r.template_name, csv: (r) => r.template_name },
    ...(state === '' || state === 'open' ? [{ key: 'status', label: 'Status', render: (r) => r.status_name, csv: (r) => r.status_name }] : []),
    { key: 'created', label: 'Date Created', render: (r) => d8(r.created_at), csv: (r) => d8(r.created_at) }, { key: 'submitted', label: 'Date Submitted', render: (r) => d8(r.submitted_at), csv: (r) => d8(r.submitted_at) }];
  const c = counts.data || {};
  usePageChrome({ onFilter: () => setShowFilter((s) => !s), filterActive: showFilter || !!(flt.template || flt.company || flt.from || flt.to),
    onAdd: templateMenu(nav, pid, tpls.data), onExport: [{ header: true, label: 'Export' },
      { label: 'Export Excel (list)', icon: '▦', onClick: () => exportCsv('forms', cols, data?.rows || []) },
      { label: 'Export Excel (all fields, one sheet per type)', icon: '▦', onClick: async () => {
        const ids = await api(`/forms${qs({ project: pid, state, search: ds, archived: archived ? 1 : '', ...flt, ids: 1 })}`);
        const r = await api('/forms/export', { method: 'POST', body: { ids } }); await downloadXlsx(`${pid}_forms`, r.sheets); } }],
    search: { value: search, onChange: (v) => { setSearch(v); setPg(1); }, placeholder: 'Search forms' },
    tabs: ST_TABS.map(([k, l, ck]) => ({ key: k, label: c.all != null ? `${l} (${c[ck]})` : l })), tab: archived ? null : state,
    onTab: (k) => { setPg(1); setSp(k ? { state: k } : {}); } }, [state, c, data, search, showFilter, flt, tpls.data, archived]);
  return (
    <>
      <Cap pid={pid} /><div className="nv-title">{archived ? 'Archived Forms' : 'Forms'}</div>
      {showFilter && <div className="filter-panel">
        <label>Template<select value={flt.template} onChange={(e) => { setPg(1); setFlt({ ...flt, template: e.target.value }); }}><option value="" />{(tpls.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label>Contractor<input value={flt.company} onChange={(e) => { setPg(1); setFlt({ ...flt, company: e.target.value }); }} /></label>
        <label>Created from<input type="date" value={flt.from} onChange={(e) => { setPg(1); setFlt({ ...flt, from: e.target.value }); }} /></label>
        <label>Created to<input type="date" value={flt.to} onChange={(e) => { setPg(1); setFlt({ ...flt, to: e.target.value }); }} /></label>
        <div className="filter-actions"><button className="btn sm" onClick={() => setFlt({ template: '', company: '', from: '', to: '' })}>Clear</button></div>
      </div>}
      <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} sort={sort} onSort={setSort} onRow={(r) => nav(`/forms/${r.id}`)} />
    </>
  );
}

export function FormTypes() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/form-types`, [pid]);
  const cols = [{ key: 'type', label: 'Type' }, { key: 'draft', label: 'Draft', align: 'r' }, { key: 'in_progress', label: 'In Progress', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'rejected', label: 'Rejected', align: 'r' }];
  usePageChrome({ onExport: () => exportCsv('form_types', cols, data || []) }, [data]);
  return <><Cap pid={pid} /><div className="nv-title">Form Types</div><NvTable columns={cols} rows={data?.slice((pg - 1) * 100, pg * 100)} total={data?.length} page={pg} onPage={setPg} onRow={(r) => nav(`/p/${pid}/forms?template=${r.id}`)} /></>;
}

export function Files() {
  const size = (b) => (b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
  const open = (r) => { if (r.is_local) api(`/files/${r.id}`, { raw: true }).then((x) => x.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank')); };
  return <NvListScreen endpoint="files" defaultTab="files" toolbar={{ filter: false }}
    rowLink={(r) => { open(r); return null; }}
    columns={(d) => [{ key: 'name', label: 'Name' },
      ...(d.tab === 'drawings' ? [{ key: 'units', label: d.zones?.zone3Plural || 'Plots', render: (r) => (r.units || []).map((u, i) => <div key={i}>{u}</div>), csv: (r) => (r.units || []).join(', ') }] : []),
      { key: 'description', label: 'Description' }, { key: 'date', label: 'Date', render: (r) => d8(r.date), sortValue: (r) => r.date },
      { key: 'owner', label: 'Owner' }, { key: 'size', label: 'Size', render: (r) => size(r.size), sortValue: (r) => r.size }]} />;
}
