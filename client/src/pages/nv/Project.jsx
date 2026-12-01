/* Project level screens — same tabs, columns and toolbar buttons as Novade */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid, Legend, Line, LineChart } from 'recharts';
import { usePageChrome } from '../../chrome.jsx';
import { useApi, useDebounced } from '../../hooks.js';
import { api, n, qs } from '../../api.js';
import NvTable, { d8, d8t, exportCsv } from '../../components/NvTable.jsx';

const COLORS = ['#3d6fd6', '#e0a526', '#2f9e6f', '#d64545', '#8e6cd6', '#2bb3c0', '#9aa4b2', '#f07b3f'];
const useProject = (pid) => useApi(`/projects/${pid}`, [pid]).data?.project;
const Cap = ({ pid }) => { const p = useProject(pid); return <div className="nv-cap">{p?.name || ''}</div>; };
/* Novade's "+" on project screens: Defects | Form */
const addMenu = (nav, pid) => [
  { header: true, label: 'New' },
  { label: 'Defects', icon: '⊗', onClick: () => nav(`/p/${pid}/units?pick=defect`) },
  { label: 'Form', icon: '☰', onClick: () => nav(`/p/${pid}/units?pick=form`) },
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
  if (!data) return <div className="muted">Loading…</div>;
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
        onRow={(r) => nav(`/units/${r.id}${pickMode ? `?new=${pickMode}` : ''}`)} />
    </>
  );
}

/* ======================= Mismatch Time Alert ======================= */
export function Mismatch() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [pg, setPg] = useState(1);
  const [hidden, setHidden] = useState(false);
  const { data } = useApi(`/projects/${pid}/mismatch?page=${pg}`, [pid, pg]);
  const cols = [{ key: 'objects', label: 'Objects' }, { key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'action', label: 'Action' }, { key: 'user', label: 'User' }, { key: 'last_recorded', label: 'Last Recorded Time', render: (r) => d8t(r.last_recorded) }, { key: 'mismatched', label: 'Mismatched Time', render: (r) => d8t(r.mismatched) }];
  usePageChrome({ extra: [{ icon: '👁', title: 'Hide / show', onClick: () => setHidden((h) => !h) }], onExport: () => exportCsv('mismatch_time', cols, data?.rows || []) }, [data]);
  return (
    <>
      <div className="nv-title">Mismatch Time Errors</div>
      <div className="muted small" style={{ lineHeight: 1.6, marginBottom: 8 }}>
        The following users changed their device time before performing workflow actions, resulting in incorrect action logs.<br />
        <b>Last Recorded Time:</b> last correct date &amp; time that was recorded on the user's device before the action was performed.<br />
        <b>Mismatch Time:</b> the user's device date &amp; time when the action was performed. In the errors listed here, this date &amp; time is earlier than the last recorded date &amp; time recorded on the user's device, which is not possible unless manually changing the device time.
      </div>
      {!hidden && <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => r.form_id && nav(`/forms/${r.form_id}`)} />}
    </>
  );
}

/* ======================= DEFECTS: Dashboard (10 tabs) ======================= */
const DD_TABS = ['By Case', 'By Defect', 'By Plot', 'By Date', 'By User', 'By Type', 'By Cluster', 'By Response Time', 'Plot Status', 'By Assignee'];
export function DefectsDashboard() {
  const { pid } = useParams();
  const [tab, setTab] = useState('By Case');
  const { data } = useApi(`/projects/${pid}/defects-dashboard`, [pid]);
  usePageChrome({ switchProject: true, extra: [{ icon: '▢', title: 'Select units', onClick: () => {} }], onFilter: () => {}, tabs: DD_TABS.map((t) => ({ key: t, label: t })), tab, onTab: setTab }, [tab]);
  if (!data) return <div className="muted">Loading…</div>;
  return (
    <>
      <Cap pid={pid} />
      <div className="nv-title">{tab}</div>
      {tab === 'By Case' && <><div className="ar-label">ACTIONS</div><div className="ar-row"><div>Inconsistent Data<b className={data.inconsistent ? '' : 'zero'}>{data.inconsistent}</b></div></div>
        <div className="ar-label">PROJECT TRACKING</div><StatusBars rows={data.casesByStatus} /></>}
      {tab === 'By Defect' && <><div className="ar-label">ACTIONS</div><div className="ar-row"><div>High Priority Defects<b className={data.highPriority ? '' : 'zero'}>{data.highPriority}</b></div></div>
        <div className="ar-label">PROJECT TRACKING</div><StatusBars rows={data.defectsByStatus} /></>}
      {tab === 'By Plot' && <><div className="ar-label">STATUS</div><div className="ar-row">
        <div>With Open Defects<b className={data.plots.open ? '' : 'zero'}>{data.plots.open}</b></div><div>With All Defects Completed<b className="zero">{data.plots.completed}</b></div>
        <div>With All Defects Closed<b className="zero">{data.plots.closed}</b></div><div>Not Inspected<b>{data.plots.not_inspected}</b></div></div></>}
      {tab === 'By Date' && <ResponsiveContainer width="100%" height={300}><LineChart data={data.byMonth}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" /><YAxis /><Tooltip /><Legend />
        <Line dataKey="lodged" name="Lodged" stroke="#3d6fd6" /><Line dataKey="closed" name="Closed/Rejected" stroke="#2f9e6f" /></LineChart></ResponsiveContainer>}
      {tab === 'By User' && <div className="nv-cards"><div className="nv-card"><h3>Defects Activity In The Last 30 Days</h3><NvTable rows={data.userDefects} rowKey="name" columns={[{ key: 'name', label: 'User' }, { key: 'n', label: 'Defects', align: 'r' }]} /></div>
        <div className="nv-card"><h3>Cases Activity In The Last 30 Days</h3><NvTable rows={data.userCases} rowKey="name" columns={[{ key: 'name', label: 'User' }, { key: 'n', label: 'Cases', align: 'r' }]} /></div></div>}
      {tab === 'By Type' && <><h3>Number Of Defects Per Type</h3><NvTable rows={data.byType} rowKey="type" columns={[{ key: 'type', label: 'Type' }, { key: 'n', label: 'Defects', align: 'r' }, { key: 'median_days', label: 'Median Response Time (days)', align: 'r' }]} /></>}
      {tab === 'By Cluster' && <><div className="ar-row"><div>% Plot Done*<b>{data.clusterTotals.plot_done_pct}%</b></div><div>% Cases Signed Off<b>{data.clusterTotals.signed_pct}%</b></div></div>
        <NvTable rows={data.byCluster} rowKey="cluster" columns={[{ key: 'cluster', label: 'Cluster' }, { key: 'total_plot', label: 'Total Plot', align: 'r' }, { key: 'plot_done', label: 'Plot Done*', align: 'r' }, { key: 'plot_open', label: 'Plot With Open Cases', align: 'r' }, { key: 'total_cases', label: 'Total Cases', align: 'r' }, { key: 'open_cases', label: 'Open Cases', align: 'r' }, { key: 'closed_cases', label: 'Closed Cases', align: 'r' }, { key: 'signed_pct', label: '% Cases Signed Off', align: 'r', render: (r) => `${r.signed_pct}%` }]} /></>}
      {tab === 'By Response Time' && <><h3>Defects Average Response Time</h3><div className="ar-row"><div>Percentage Completed Within 15 Days<b>{data.within15}%</b></div><div>Average Days<b>{data.avgDays ?? '—'}</b></div></div><h3>Cases Average Response Time</h3><div className="ar-row"><div>Average Days<b>{data.caseAvgDays ?? '—'}</b></div></div></>}
      {tab === 'Plot Status' && <><div className="ar-row">{data.defectsByStatus.map((s) => <div key={s.name}>{s.name} ({s.n})<b>{s.pct}%</b></div>)}</div>
        {data.plotGrid.map((c) => <div key={c.cluster} className="nv-card" style={{ marginBottom: 10 }}><b>Cluster: {c.cluster}</b><div className="chips" style={{ marginTop: 8 }}>{c.units.map((u) => <span key={u.id} className="chip" style={{ background: u.open ? '#fdf3dc' : u.closed ? '#e3f4ec' : undefined }}>{u.name}</span>)}</div></div>)}</>}
      {tab === 'By Assignee' && <NvTable rows={data.byAssignee} rowKey="name" columns={[{ key: 'name', label: 'Assignee' }, { key: 'wip', label: 'WIP', align: 'r' }, { key: 'completed', label: 'Completed', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }]} />}
    </>
  );
}
function StatusBars({ rows }) {
  return rows?.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={rows}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip /><Bar dataKey="n" fill="#3d6fd6">{rows.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Bar></BarChart></ResponsiveContainer> : <div className="muted small">No data</div>;
}

/* ======================= DEFECTS: Defect by Units / Cases / Defects / Assignees ======================= */
const DBU_TABS = [['all', 'All'], ['open', 'With Open Defects'], ['new', 'With New Defects'], ['wip', 'With WIP Defects'], ['d7', '< 7 Days'], ['d14', '7 - 14 Days'], ['d22', '15 - 22 Days'], ['d30', '23 - 30 Days'], ['d31', '> 30 Days'], ['overdue', 'With Overdue Defects'], ['completed', 'With Completed Defects'], ['closed', 'With All Closed Defects'], ['notinspected', 'Not Inspected']];
export function DefectByUnits() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [tab, setTab] = useState('all');
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/defects-by-units?tab=${tab}&page=${pg}`, [pid, pg, tab]);
  const cols = [{ key: 'cluster', label: 'Cluster' }, { key: 'floor', label: 'Floor' }, { key: 'plot', label: 'Plot' }, { key: 'tags', label: 'Tags' }, { key: 'owner', label: 'Owner' }, { key: 'new_', label: 'New Defects', align: 'r' }, { key: 'wip', label: 'WIP Defects', align: 'r' }, { key: 'rectified', label: 'Rectified Defects', align: 'r' }, { key: 'completed', label: 'Completed Defects', align: 'r' }, { key: 'closed', label: 'Closed Defects', align: 'r' }];
  const label = (k, l) => (k === 'all' && data?.counts ? `${l} (${data.counts.all})` : k === 'notinspected' && data?.counts ? `${l} (${data.counts.notinspected})` : k === tab && data ? `${l} (${data.total})` : l);
  usePageChrome({ onFilter: () => {}, onExport: () => exportCsv('defects_by_plot', cols, data?.rows || []), tabs: DBU_TABS.map(([k, l]) => ({ key: k, label: label(k, l) })), tab, onTab: (t) => { setTab(t); setPg(1); } }, [data, tab]);
  const title = DBU_TABS.find(([k]) => k === tab)?.[1] || 'All';
  return <><Cap pid={pid} /><div className="nv-title">Defects by Plot: {title}</div>
    {data && !data.rows.length ? <div className="nv-empty">No Data</div> : <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => nav(`/units/${r.id}`)} />}</>;
}

const CASE_TABS = [['all', 'All'], ['0', 'New'], ['1', 'Pending Start'], ['2', 'WIP'], ['3', 'Completed'], ['7', 'Closed'], ['9', 'Reopen'], ['archived', 'Archived']];
export function Cases() {
  const { pid } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'all';
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/cases?status=${tab}&page=${pg}`, [pid, tab, pg]);
  const nav = useNavigate();
  const cols = [{ key: 'cluster', label: 'Cluster' }, { key: 'floor', label: 'Floor' }, { key: 'plot', label: 'Plot' }, { key: 'case_number', label: 'Case Number' }, { key: 'defects', label: 'Defects', align: 'r' }, { key: 'tag', label: 'Tag' }, { key: 'lodged_by', label: 'Lodged By' }, { key: 'lodge_date', label: 'Lodge Date', render: (r) => d8(r.lodge_date) }, { key: 'submitted_date', label: 'Submitted Date', render: (r) => d8(r.submitted_date) }, { key: 'target_date', label: 'Target/Compl. Date', render: (r) => d8(r.target_date) }];
  usePageChrome({ onFilter: () => {}, onExport: () => exportCsv('cases', cols, data?.rows || []), tabs: CASE_TABS.map(([k, l]) => ({ key: k, label: l })), tab, onTab: (t) => { setPg(1); setSp({ tab: t }); } }, [tab, data]);
  return <><Cap pid={pid} /><div className="nv-title">Cases</div>
    {data && !data.rows.length ? <div className="nv-empty">No Cases</div> : <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => nav(`/p/${pid}/defects?case=${r.id}`)} />}</>;
}

const DEF_TABS = [['all', 'All'], ['0', 'New'], ['2', 'WIP'], ['1', 'Pending Start'], ['3', 'Rectified'], ['4', 'Completed'], ['7', 'Closed'], ['8', 'Rejected'], ['9', 'Reopen'], ['high', 'High Priority'], ['unassigned', 'Non-Assigned']];
const DEF_STATUS = { 0: 'New', 1: 'Pending', 2: 'WIP', 3: 'Rectified', 4: 'Completed', 7: 'Closed', 8: 'Rejected' };
export function Defects() {
  const { pid } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'all';
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/defectlist?status=${tab}&page=${pg}`, [pid, tab, pg]);
  const nav = useNavigate();
  const cols = [{ key: 'cluster', label: 'Cluster' }, { key: 'floor', label: 'Floor' }, { key: 'plot', label: 'Plot' }, { key: 'location', label: 'Location' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' }, { key: 'assignee', label: 'Assignee' }, { key: 'status', label: 'Status', render: (r) => DEF_STATUS[r.status] || r.status }, { key: 'lodge_date', label: 'Lodge Date', render: (r) => d8(r.lodge_date) }];
  usePageChrome({ onFilter: () => {}, extra: [{ icon: '👤', title: 'Assign to', onClick: () => nav(`/p/${pid}/assignees`) }], onExport: () => exportCsv('defects', cols, data?.rows || []), tabs: DEF_TABS.map(([k, l]) => ({ key: k, label: l })), tab, onTab: (t) => { setPg(1); setSp({ tab: t }); } }, [tab, data]);
  return <><Cap pid={pid} /><div className="nv-title">Defects</div>
    {data && !data.rows.length ? <div className="nv-empty">No Defects</div> : <NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} />}</>;
}

export function Assignees() {
  const { pid } = useParams();
  const [tab, setTab] = useState('all');
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/assignees?tab=${tab}`, [pid, tab]);
  const all = useApi(`/projects/${pid}/assignees`, [pid]);
  const rt = (h) => (h == null ? '' : `${Math.floor(h / 24)} Days ${h % 24} Hours`);
  const cols = [{ key: 'assignee', label: 'Assignee' }, { key: 'wip', label: 'WIP Defects Count (Cc)', render: (r) => `${r.wip} (0)` }, { key: 'rectified', label: 'Rectified (Cc)', render: (r) => `${r.rectified} (0)` },
    { key: 'overdue', label: 'Overdue (Cc)', render: (r) => `${r.overdue} (0)` }, { key: 'completed', label: 'Completed Defects Count (Cc)', render: (r) => `${r.completed} (0)` },
    { key: 'total', label: 'Total (Cc)', render: (r) => `${r.total} (0)` }, { key: 'response_hours', label: 'Response Time', render: (r) => rt(r.response_hours), csv: (r) => rt(r.response_hours) }];
  usePageChrome({ onFilter: () => {}, onExport: () => exportCsv('assignees', cols, data || []),
    tabs: [{ key: 'all', label: `All (${all.data?.length ?? '…'})` }, { key: 'wip', label: 'With WIP Defects' }, { key: 'overdue', label: 'With Overdue Defects' }, { key: 'completed', label: 'With Completed Defects' }],
    tab, onTab: (t) => { setTab(t); setPg(1); } }, [tab, data, all.data]);
  return <><Cap pid={pid} /><div className="nv-title">Assignees</div><NvTable columns={cols} rows={data?.slice((pg - 1) * 100, pg * 100)} total={data?.length} page={pg} onPage={setPg} /></>;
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
  const [tab, setTab] = useState('By Action');
  const { data } = useApi(`/projects/${pid}/forms-dashboard`, [pid]);
  const tpls = useApi(`/templates?project=${pid}`, [pid]);
  usePageChrome({ switchProject: true, onAdd: templateMenu(nav, pid, tpls.data), onFilter: () => nav(`/p/${pid}/forms`), extra: [{ icon: '⇅', title: 'Sort by', onClick: () => {} }],
    tabs: FD_TABS.map((t) => ({ key: t, label: t })), tab, onTab: setTab }, [tab, tpls.data]);
  if (!data) return <><Cap pid={pid} /><div className="muted">Loading…</div></>;
  const pct = (v) => (data.plot.units ? `${Math.round((v / data.plot.units) * 10000) / 100}%` : '0%');
  return (
    <>
      <Cap pid={pid} /><div className="nv-title">{tab}</div>
      {tab === 'By Action' && <><div className="ar-label">ACTIVITIES</div><div className="ar-row">
        <div onClick={() => nav(`/p/${pid}/forms?state=draft`)}>Draft<b>{n(data.act.draft)}</b></div>
        <div onClick={() => nav(`/p/${pid}/forms?state=open`)}>In Progress<b>{n(data.act.in_progress)}</b></div>
        <div>Today<b>{n(data.act.today)}</b></div>
        <div onClick={() => nav(`/p/${pid}/forms?state=rejected`)}>Rejected<b>{n(data.act.rejected)}</b></div></div></>}
      {tab === 'By Plot' && <>
        <div className="ar-row">
          <div>No Form ({data.plot.noform})<b>{pct(data.plot.noform)}</b></div><div>WIP ({data.plot.wip})<b>{pct(data.plot.wip)}</b></div>
          <div>All Closed ({data.plot.closed})<b className="zero">{pct(data.plot.closed)}</b></div><div>Rejected ({data.plot.rejected})<b>{pct(data.plot.rejected)}</b></div>
          <div>Total Units<b>{n(data.plot.units)}</b></div>
        </div>
        <div className="chips" style={{ marginBottom: 10 }}>{Object.entries({ noform: 'No Form', wip: 'WIP', closed: 'All Closed', rejected: 'Rejected' }).map(([k, l]) => <span key={k} className="chip"><span style={{ display: 'inline-block', width: 10, height: 10, background: PLOT_COLORS[k], borderRadius: 2, marginRight: 6 }} />{l}</span>)}</div>
        {data.grid.map((c) => <div key={c.cluster} className="nv-card" style={{ marginBottom: 10 }}><b>Cluster: {c.cluster}</b>
          <div className="plot-grid">{c.units.map((u) => <span key={u.id} title={u.st} style={{ background: PLOT_COLORS[u.st] }} onClick={() => nav(`/units/${u.id}?tab=forms`)}>{u.plot}</span>)}</div></div>)}
      </>}
      {tab === 'By Type' && <NvTable rows={data.byType} rowKey="template_name" columns={[{ key: 'template_name', label: 'Template' }, { key: 'draft', label: 'Draft', align: 'r' }, { key: 'in_progress', label: 'In Progress', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'rejected', label: 'Rejected', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }]} />}
      {tab === 'By Date' && <ResponsiveContainer width="100%" height={320}><BarChart data={data.byDate.slice(-24)}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" tick={{ fontSize: 10 }} /><YAxis /><Tooltip /><Legend /><Bar dataKey="created" name="Created" fill="#3d6fd6" /><Bar dataKey="closed" name="Closed" fill="#2f9e6f" /></BarChart></ResponsiveContainer>}
      {tab === 'By User' && <><div className="muted small">Forms in Draft State are not included.</div>
        <NvTable rows={data.byUser} rowKey="name" columns={[{ key: 'name', label: 'User' }, { key: 'in_progress', label: 'In Progress', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'rejected', label: 'Rejected', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }]} /></>}
    </>
  );
}

const FBU_TABS = [['all', 'All'], ['noform', 'No Form'], ['wip', 'With WIP Forms'], ['closed', 'All Forms Closed'], ['rejected', 'Rejected']];
export function FormsByUnits() {
  const { pid } = useParams();
  const nav = useNavigate();
  const [tab, setTab] = useState('all');
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/projects/${pid}/forms-by-units?tab=${tab}&page=${pg}`, [pid, pg, tab]);
  const tpls = useApi(`/templates?project=${pid}`, [pid]);
  const cols = [{ key: 'cluster', label: 'Cluster' }, { key: 'floor', label: 'Floor' }, { key: 'plot', label: 'Plot' }, { key: 'draft', label: 'Draft', align: 'r' }, { key: 'in_progress', label: 'In Progress', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'rejected', label: 'Rejected', align: 'r' }];
  usePageChrome({ onFilter: () => {}, onAdd: templateMenu(nav, pid, tpls.data), onExport: () => exportCsv('forms_by_plot', cols, data?.rows || []),
    tabs: FBU_TABS.map(([k, l]) => ({ key: k, label: data?.counts ? `${l} (${data.counts[k]})` : l })), tab, onTab: (t) => { setTab(t); setPg(1); } }, [data, tab, tpls.data]);
  const title = FBU_TABS.find(([k]) => k === tab)[1];
  return <><Cap pid={pid} /><div className="nv-title">Forms by Plot: {title}</div><NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => nav(`/units/${r.id}?tab=forms`)} /></>;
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
    ...(state === '' ? [{ key: 'status', label: 'Status', render: (r) => r.status_name, csv: (r) => r.status_name }] : []),
    { key: 'created', label: 'Date Created', render: (r) => d8(r.created_at), csv: (r) => d8(r.created_at) }, { key: 'submitted', label: 'Date Submitted', render: (r) => d8(r.submitted_at), csv: (r) => d8(r.submitted_at) }];
  const c = counts.data || {};
  usePageChrome({ onFilter: () => setShowFilter((s) => !s), filterActive: showFilter || !!(flt.template || flt.company || flt.from || flt.to),
    onAdd: templateMenu(nav, pid, tpls.data), onExport: () => exportCsv('forms', cols, data?.rows || []),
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
  const { pid } = useParams();
  const nav = useNavigate();
  const [pg, setPg] = useState(1);
  const [search, setSearch] = useState('');
  const ds = useDebounced(search);
  const { data } = useApi(`/projects/${pid}/files${qs({ page: pg, search: ds })}`, [pid, pg, ds]);
  const cols = [{ key: 'name', label: 'Name' }, { key: 'form_no', label: 'Form' }, { key: 'unit_name', label: 'Plot' }, { key: 'owner', label: 'Owner' }, { key: 'created_at', label: 'Date', render: (r) => d8t(r.created_at) }, { key: 'size_bytes', label: 'Size', align: 'r', render: (r) => (r.size_bytes ? `${Math.round(r.size_bytes / 1024)} KB` : '') }, { key: 'is_local', label: 'Stored', render: (r) => (r.is_local ? 'Server' : 'Novade') }];
  usePageChrome({ search: { value: search, onChange: (v) => { setSearch(v); setPg(1); }, placeholder: 'Search files' }, onExport: () => exportCsv('files', cols, data?.rows || []) }, [data, search]);
  return <><Cap pid={pid} /><div className="nv-title">Files</div><NvTable columns={cols} rows={data?.rows} total={data?.total} page={pg} onPage={setPg} onRow={(r) => nav(`/forms/${r.form_id}?tab=files`)} /></>;
}

export { api };
