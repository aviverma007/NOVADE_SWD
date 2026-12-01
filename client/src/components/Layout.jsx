import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { api, session, can } from '../api.js';

const LAST = 'swdq.project';
const getLast = () => { try { return localStorage.getItem(LAST) || ''; } catch { return ''; } };

export default function Layout() {
  const loc = useLocation();
  const nav = useNavigate();
  const user = session.user || {};
  const [projects, setProjects] = useState([]);
  const m = loc.pathname.match(/^\/p\/([^/]+)/);
  const [pid, setPid] = useState(m ? m[1] : getLast());

  const [pending, setPending] = useState(null);
  useEffect(() => { api('/projects').then(setProjects).catch(() => {}); }, []);
  useEffect(() => { api('/my-actions').then((r) => setPending(r.filter((x) => x.kind === 'approve').length)).catch(() => {}); }, [loc.pathname]);
  useEffect(() => {
    if (m && m[1] !== pid) setPid(m[1]);
    if (m) { try { localStorage.setItem(LAST, m[1]); } catch { /* ignore */ } }
  }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  const project = projects.find((p) => p.project_id === pid);
  const link = (to, label, icon) => (
    <NavLink to={to} end className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
      <span className="nav-ico">{icon}</span>{label}
    </NavLink>
  );

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand" onClick={() => nav('/')}>
          <span className="brand-mark">◆</span>
          <div>
            <div className="brand-name">SWD Quality</div>
            <div className="brand-sub">Smart World Developers</div>
          </div>
        </div>

        <div className="side-label">Project</div>
        <select className="project-select" value={pid} onChange={(e) => { setPid(e.target.value); nav(`/p/${e.target.value}`); }}>
          <option value="">Select a project…</option>
          {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}
        </select>

        {pid && (
          <nav className="nav">
            {link(`/p/${pid}`, 'Overview', '▦')}
            {link(`/p/${pid}/units`, 'Units', '▢')}
            {link(`/p/${pid}/forms`, 'Forms', '☰')}
            {project?.use_defects !== false && link(`/p/${pid}/defects`, 'Defects', '⚠')}
            {link(`/p/${pid}/templates`, 'Templates', '⧉')}
            {link(`/p/${pid}/alerts`, 'Time alerts', '⏱')}
          </nav>
        )}

        <div className="side-label">General</div>
        <nav className="nav">
          <NavLink to="/my-actions" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
            <span className="nav-ico">✓</span>My actions{pending ? <span className="badge">{pending}</span> : null}
          </NavLink>
          {link('/', 'All projects', '⌂')}
          {link('/directory', 'Companies & people', '☺')}
          {can(user.role, 'admin') && link('/admin', 'Admin', '⚙')}
        </nav>

        <div className="side-foot">
          <div className="me">
            <div className="avatar">{(user.name || '?').slice(0, 1).toUpperCase()}</div>
            <div>
              <div className="me-name">{user.name}</div>
              <div className="me-role">{user.role}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn ghost sm" onClick={() => nav('/change-password')}>Password</button>
            <button className="btn ghost sm" onClick={() => { session.clear(); nav('/login'); }}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="main">
        <Outlet context={{ setProject: (id) => { if (id && id !== pid) { setPid(id); try { localStorage.setItem(LAST, id); } catch { /* ignore */ } } } }} />
      </main>
    </div>
  );
}
