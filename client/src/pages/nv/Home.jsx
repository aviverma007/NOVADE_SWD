/* Home level: Projects · My Actions · Dashboard · Recycle Bin · Support (same tabs/columns as Novade) */
import { account, switchAccount } from '../../api.js';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePageChrome , useGlobalSearch, matchesQ } from '../../chrome.jsx';
import { useApi } from '../../hooks.js';
import NvTable, { d8t, exportCsv } from '../../components/NvTable.jsx';

export function HomeProjects() {
  const sites = useApi('/accounts/projects').data;
  const [site, setSite] = useState(account.id);
  usePageChrome({ back: false }, []);
  useEffect(() => {   // the 💼 menu can open another site too
    const h = (e) => setSite(e.detail);
    window.addEventListener('nv-site', h);
    return () => window.removeEventListener('nv-site', h);
  }, []);
  const cur = sites?.find((x) => String(x.id) === String(site)) || sites?.find((x) => x.current);
  const pick = (id) => { if (String(id) === String(cur?.id)) return; setSite(String(id)); switchAccount(id); };
  return (
    <>
      <div className="home-head">
        <div>
          <div className="nv-title" style={{ fontSize: 28 }}>Welcome To Quality</div>
          <div className="muted">Select a Project to Access Information</div>
        </div>
        {sites && sites.length > 1 && (
          <label className="site-pick">
            <span>Projects of</span>
            <select value={cur?.id || ''} onChange={(e) => pick(e.target.value)}>
              {sites.map((x) => <option key={x.id} value={x.id}>{x.name}{x.projects?.length ? ` (${x.projects.length})` : ''}</option>)}
            </select>
          </label>
        )}
      </div>
      <ProjectTiles key={site || 'main'} />
    </>
  );
}

function ProjectTiles() {
  const nav = useNavigate();
  const { data } = useApi('/projects');
  return (
    <>
      {!data && <div className="proj-tiles">{[0, 1, 2].map((k) => <div key={k} className="proj-tile skel-tile"><div className="proj-img skel" /><div className="proj-name"><span className="skel" style={{ width: '60%' }} /></div></div>)}</div>}
      {data && !data.length && <div className="nv-empty">No projects on this site yet. Its Novade data is loaded with the importer (see README → Accounts).</div>}
      <div className="proj-tiles">
        {(data?.some((p) => p.forms_total > 0) ? data.filter((p) => p.forms_total > 0) : data || []).map((p, i) => (
          <div key={p.project_id} className="proj-tile" style={{ animationDelay: `${i * 60}ms` }} onClick={() => nav(`/p/${p.project_id}`)}>
            <div className="proj-img"><img src={`/api/public/project-cover/${p.project_id}${account.id ? `?acc=${account.id}` : ''}`} alt="" loading="lazy" decoding="async"
              onLoad={(e) => e.target.classList.add('in')} onError={(e) => { e.target.style.display = 'none'; }} /><span>{(p.code || p.name).slice(0, 3)}</span></div>
            <div className="proj-name">{p.name}</div>
          </div>
        ))}
      </div>
    </>
  );
}

export function HomeMyActions() {
  const [tab, setTab] = useState('defects');
  const { data } = useApi('/home/my-actions');
  const nav = useNavigate();
  usePageChrome({ back: false, tabs: [{ key: 'defects', label: 'Defects' }, { key: 'forms', label: 'Forms' }], tab, onTab: setTab }, [tab]);
  return (
    <>
      <div className="nv-title">My Actions</div>
      <div className="nv-cap" style={{ marginBottom: 6 }}>{tab === 'defects' ? 'Defects' : 'Forms'}</div>
      {tab === 'defects'
        ? <NvTable onPage={() => {}} rows={data?.defects} total={data?.defects?.length} rowKey="project_id"
            onRow={(r) => nav(`/p/${r.project_id}/defects`)}
            columns={[{ key: 'project', label: 'Project' }, { key: 'to_complete', label: 'To Complete', align: 'r' }, { key: 'to_assign', label: 'To Assign', align: 'r' }]} />
        : <NvTable onPage={() => {}} rows={data?.forms} total={data?.forms?.length} rowKey="project_id"
            onRow={(r) => nav(`/p/${r.project_id}/my-actions`)}
            columns={[{ key: 'project', label: 'Project ▲' }, { key: 'drafts', label: 'Drafts To Submit', align: 'r' }, { key: 'action_required', label: 'Action Required', align: 'r' }, { key: 'cc', label: 'Cc', align: 'r' }]} />}
    </>
  );
}

const DASH_TABS = [
  { key: 'cases', label: 'By Cases' }, { key: 'defects', label: 'By Defects' }, { key: 'assignee', label: 'By Assignee' },
  { key: 'user', label: 'By User' }, { key: 'type', label: 'By Type' }, { key: 'date', label: 'By Date' }, { key: 'forms', label: 'By Forms' },
];
export function HomeDashboard() {
  const [tab, setTab] = useState('cases');
  const [pg, setPg] = useState(1);
  const { data } = useApi(`/home/dashboard/${tab}`, [tab]);
  const nav = useNavigate();
  const cols = {
    cases: [{ key: 'project', label: 'Project' }, { key: 'units', label: 'Unit', align: 'r' }, { key: 'new_', label: 'New', align: 'r' }, { key: 'pending', label: 'Pending', align: 'r' }, { key: 'wip', label: 'WIP', align: 'r' }, { key: 'completed', label: 'Completed', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }],
    defects: [{ key: 'project', label: 'Project' }, { key: 'units', label: 'Unit', align: 'r' }, { key: 'new_', label: 'New', align: 'r' }, { key: 'pending', label: 'Pending', align: 'r' }, { key: 'wip', label: 'WIP', align: 'r' }, { key: 'rectified', label: 'Rectified', align: 'r' }, { key: 'completed', label: 'Completed', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }],
    assignee: [{ key: 'assignee', label: 'Assignee' }, { key: 'wip', label: 'WIP Defects', align: 'r' }, { key: 'rectified', label: 'Rectified Defects', align: 'r' }, { key: 'completed', label: 'Completed Defects', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }, { key: 'response_days', label: 'Response Time', align: 'r', render: (r) => (r.response_days != null ? `${r.response_days} d` : '') }],
    forms: [{ key: 'project', label: 'Project' }, { key: 'units', label: 'Units', align: 'r' }, { key: 'units_no_form', label: 'Units With No Form', align: 'r' },
      { key: 'units_in_progress', label: <span style={{ color: '#EAA60F' }}>Units In Progress</span>, align: 'r' }, { key: 'units_all_closed', label: <span style={{ color: '#7EC141' }}>Units With All Forms Closed</span>, align: 'r' },
      { key: 'units_rejected', label: <span style={{ color: '#647E9B' }}>Units With Rejected Forms</span>, align: 'r' }, { key: 'draft', label: <span style={{ color: '#F47119' }}>Total Draft</span>, align: 'r' },
      { key: 'in_progress', label: <span style={{ color: '#EAA60F' }}>Total In Progress</span>, align: 'r' }, { key: 'closed', label: <span style={{ color: '#7EC141' }}>Total Closed</span>, align: 'r' },
      { key: 'rejected', label: <span style={{ color: '#647E9B' }}>Total Rejected</span>, align: 'r' }, { key: 'total', label: 'Total Forms', align: 'r' }],
  };
  const titles = { cases: 'Cases', defects: 'Defects', assignee: 'Assignees', user: 'Defects By Users', type: 'Defects by Type', date: 'Activity', forms: 'All Forms' };
  usePageChrome({ back: false, tabs: DASH_TABS, tab, onTab: (t) => { setTab(t); setPg(1); },
    onExport: cols[tab] && data?.rows ? () => exportCsv(`dashboard_${tab}`, cols[tab], data.rows) : null }, [tab, data]);
  const [gq] = useGlobalSearch();
  const rows = data?.rows?.filter((r) => matchesQ(gq, ...Object.values(r)));
  return (
    <>
      <div className="nv-title">{titles[tab]}</div>
      {cols[tab] && <NvTable columns={cols[tab]} rows={tab === 'assignee' ? rows?.slice((pg - 1) * 100, pg * 100) : rows} total={rows?.length} page={pg} onPage={setPg} globalSearch={false}
        rowKey={tab === 'assignee' ? 'assignee' : 'project_id'} onRow={tab === 'assignee' ? null : (r) => nav(`/p/${r.project_id}`)}
        footer={tab === 'forms' ? ['', '', '', '', '', '', '', '', '', 'Total', data?.total ?? ''] : tab === 'cases' || tab === 'defects' ? [`Total nb of ${tab}`, '', '', '', '', '', '', tab === 'defects' ? '' : (rows || []).reduce((s, x) => s + x.total, 0), ...(tab === 'defects' ? [(rows || []).reduce((s, x) => s + x.total, 0)] : [])] : null} />}
      {tab === 'forms' && data?.mandatory?.length > 0 && <>
        <div className="nv-title" style={{ marginTop: 22 }}>Mandatory Forms</div>
        <NvTable rows={data.mandatory} rowKey="project_id" onRow={(r) => nav(`/p/${r.project_id}`)} columns={[{ key: 'project', label: 'Project' },
          { key: 'units_requiring', label: 'Units Requiring Forms', align: 'r' }, { key: 'no_form', label: 'No Form', align: 'r' },
          { key: 'wip', label: <span style={{ color: '#EAA60F' }}>WIP</span>, align: 'r' }, { key: 'behind', label: <span style={{ color: '#E54D39' }}>Behind Schedule</span>, align: 'r' },
          { key: 'closed_on_time', label: <span style={{ color: '#7EC141' }}>Closed On Time</span>, align: 'r' }, { key: 'closed_late', label: <span style={{ color: '#2768AF' }}>Closed Late</span>, align: 'r' }]} /></>}
      {(tab === 'cases' || tab === 'defects') && <><h3>Aging Of WIP Items</h3>
        {data?.aging?.length ? <NvTable rows={data.aging} rowKey="months" columns={[{ key: 'months', label: 'Months in WIP' }, { key: 'n', label: 'Items', align: 'r' }]} /> : <div className="nv-empty">No WIP items</div>}</>}
      {tab === 'user' && <div className="nv-cards">
        <div className="nv-card"><h3>Defects Activity In The Last 30 Days</h3><NvTable rows={data?.defects} rowKey="name" columns={[{ key: 'name', label: 'User' }, { key: 'n', label: 'Defects', align: 'r' }]} /></div>
        <div className="nv-card"><h3>Cases Activity In The Last 30 Days</h3><NvTable rows={data?.cases} rowKey="name" columns={[{ key: 'name', label: 'User' }, { key: 'n', label: 'Cases', align: 'r' }]} /></div>
      </div>}
      {tab === 'type' && <NvTable rows={rows} rowKey="subtype" columns={[{ key: 'type', label: 'Type' }, { key: 'subtype', label: 'Sub Type' }, { key: 'n', label: 'Defects', align: 'r' }]} />}
      {tab === 'date' && <><h3>Defects</h3><NvTable rows={rows} rowKey="month" columns={[{ key: 'month', label: 'Month' }, { key: 'lodged', label: 'Lodged', align: 'r' }, { key: 'closed', label: 'Closed', align: 'r' }]} /></>}
    </>
  );
}

export function RecycleBin({ project }) {
  const { data } = useApi(`/recycle-bin${project ? `?project=${project}` : ''}`, [project]);
  const items = useApi(`/recycle-bin/items${project ? `?project=${project}` : ''}`, [project]);
  const cols = [{ key: 'objects', label: 'Objects' }, { key: 'count', label: 'Count', align: 'r' }, { key: 'latest', label: 'Date Of Latest Deletion', render: (r) => d8t(r.latest) }];
  usePageChrome({ back: !!project, tabs: [{ key: 'log', label: 'Recycle Bin Log' }], tab: 'log',
    onExport: () => exportCsv('recycle_bin', [{ key: 'form_no', label: 'Form' }, { key: 'template_name', label: 'Template' }, { key: 'unit_name', label: 'Unit' }, { key: 'updated_at', label: 'Deleted' }], items.data || []) }, [items.data]);
  return (
    <>
      <div className="nv-cap">{project ? '' : 'ALL PROJECTS'}</div>
      <div className="nv-title">Deleted Items Log</div>
      <div className="muted small" style={{ margin: '4px 0 10px', lineHeight: 1.6 }}>
        Please note that this table displays only the logs for the past 7 days<br />
        You can only see the logs for items that you deleted or created.<br />Select a row to see more about this object
      </div>
      <NvTable columns={cols} rows={data} total={data?.length} onPage={() => {}} rowKey="objects" />
      {items.data?.length > 0 && <><h3>Deleted forms</h3>
        <NvTable rows={items.data} columns={[{ key: 'form_no', label: 'Form' }, { key: 'template_name', label: 'Template' }, { key: 'unit_name', label: 'Unit' }, { key: 'updated_at', label: 'Deleted On', render: (r) => d8t(r.updated_at) }]} /></>}
    </>
  );
}

export function Support() {
  usePageChrome({ back: true }, []);
  return (
    <>
      <div className="nv-title">Support</div>
      <div className="nv-card" style={{ maxWidth: 640 }}>
        <p>For help with SWD Quality (logins, forms, approvals, data), contact the IT team:</p>
        <p><b>IT – Smart World Developers</b><br />anirudh.verma@smartworlddevelopers.com</p>
        <p className="muted small">Tip: use the ⋮ menu on any screen to Print or Refresh, and the ⇩ button to export lists to Excel (CSV).</p>
      </div>
    </>
  );
}
