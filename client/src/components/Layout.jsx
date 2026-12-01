import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { api, session, can } from '../api.js';
import { useChromeState } from '../chrome.jsx';

/* Same placement as Novade:
   top bar  = [apps][logo] | ← back · project switch · ＋ · filter · export · ⋮ | search | account
   tab bar  = blue band of pill tabs under the top bar
   left     = QUALITY / DEFECTS / FORMS groups (project) or QUALITY (home) */

const LAST = 'swdq.project';

export function Popover({ anchor, items, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 0);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [onClose]);
  if (!anchor) return null;
  const r = anchor.getBoundingClientRect();
  return (
    <div ref={ref} className="popover" style={{ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 260)) }}>
      {items.map((it, i) => (it.header
        ? <div key={i} className="popover-head">{it.label}</div>
        : <button key={i} className="popover-item" onClick={() => { onClose(); it.onClick(); }}>{it.icon && <span className="pi">{it.icon}</span>}{it.label}</button>))}
    </div>
  );
}

export default function Layout() {
  const loc = useLocation();
  const nav = useNavigate();
  const user = session.user || {};
  const chrome = useChromeState();
  const [projects, setProjects] = useState([]);
  const [pending, setPending] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [pop, setPop] = useState(null);
  const [apiErr, setApiErr] = useState(null);
  useEffect(() => {
    const h = (e) => setApiErr(e.detail);
    window.addEventListener('api-error', h);
    return () => window.removeEventListener('api-error', h);
  }, []);
  useEffect(() => { setApiErr(null); }, [loc.pathname, loc.search]);
  const m = loc.pathname.match(/^\/p\/([^/]+)/);
  const [pid, setPid] = useState(m ? m[1] : '');

  useEffect(() => { api('/projects').then(setProjects).catch(() => {}); }, []);
  useEffect(() => {
    if (m) { setPid(m[1]); try { localStorage.setItem(LAST, m[1]); } catch { /* ignore */ } }
    else if (/^\/($|my-actions|dashboard|recycle-bin|support)/.test(loc.pathname)) setPid('');
  }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api(`/my-actions${pid ? `?project=${pid}` : ''}`).then((r) => setPending(r.length)).catch(() => {});
  }, [pid, loc.pathname]);

  const project = projects.find((p) => p.project_id === pid);
  const item = (to, label, icon, opts = {}) => (
    <NavLink to={to} end className={({ isActive }) => `nav-item${isActive ? ' active' : ''}${opts.alert ? ' alert-item' : ''}`}>
      <span className="nav-ico">{icon}</span><span className="nav-label">{label}</span>
      {opts.badge != null && <span className="nav-badge">{opts.badge}</span>}
    </NavLink>
  );
  const open = (e, items) => setPop({ anchor: e.currentTarget, items });

  const appsMenu = [
    { header: true, label: 'Apps' },
    { label: 'Quality', icon: '✔', onClick: () => nav(pid ? `/p/${pid}` : '/') },
    { label: 'People', icon: '☺', onClick: () => nav('/directory') },
    ...(can(user.role, 'admin') ? [{ label: 'Admin', icon: '⚙', onClick: () => nav('/admin') }] : []),
  ];
  const accountMenu = [
    { header: true, label: `${user.name || ''} · ${user.role || ''}` },
    { label: 'Change password', icon: '🔑', onClick: () => nav('/change-password') },
    { label: 'Sign out', icon: '⎋', onClick: () => { session.clear(); nav('/login'); } },
  ];
  const projectSwitch = [{ header: true, label: 'Switch project' },
    ...projects.map((p) => ({ label: p.name, onClick: () => nav(`/p/${p.project_id}`) }))];
  const moreMenu = [
    ...(chrome.more || []),
    { label: 'Print', icon: '🖶', onClick: () => window.print() },
    { label: 'Refresh', icon: '⟳', onClick: () => window.location.reload() },
  ];
  const showBack = chrome.back !== undefined ? !!chrome.back : !!pid;

  return (
    <div className={`nv-shell${collapsed ? ' collapsed' : ''}`}>
      <header className="nv-header">
        <div className="nv-brand">
          <button className="tb-btn" title="Apps" onClick={(e) => open(e, appsMenu)}>▦</button>
          <span className="brand-mark sm">◆</span>
          <span className="brand-name" onClick={() => nav('/')}>SWD Quality</span>
        </div>
        <div className="nv-toolbar">
          {showBack && <button className="tb-btn" title="Back" onClick={() => (typeof chrome.back === 'function' ? chrome.back() : nav(-1))}>←</button>}
          {pid && chrome.switchProject && <button className="tb-btn" title="Switch project" onClick={(e) => open(e, projectSwitch)}>💼</button>}
          {chrome.onAdd && <button className="tb-btn" title={chrome.addLabel || 'New'} onClick={(e) => (Array.isArray(chrome.onAdd) ? open(e, chrome.onAdd) : chrome.onAdd(e))}>＋</button>}
          {chrome.onFilter && <button className={`tb-btn${chrome.filterActive ? ' on' : ''}`} title="Filter" onClick={chrome.onFilter}>⏷</button>}
          {(chrome.extra || []).map((b, i) => <button key={i} className="tb-btn" title={b.title} onClick={(e) => (Array.isArray(b.onClick) ? open(e, b.onClick) : b.onClick(e))}>{b.icon}</button>)}
          {chrome.onExport && <button className="tb-btn" title="Export" onClick={(e) => (Array.isArray(chrome.onExport) ? open(e, chrome.onExport) : chrome.onExport(e))}>⇩</button>}
          <button className="tb-btn" title="More" onClick={(e) => open(e, moreMenu)}>⋮</button>
        </div>
        <div className="nv-search">
          <span>🔍</span>
          <input placeholder={chrome.search?.placeholder || 'Search'} value={chrome.search?.value ?? ''}
            onChange={(e) => chrome.search?.onChange?.(e.target.value)} disabled={!chrome.search} />
        </div>
        <div className="nv-right">
          <button className="tb-btn avatar-btn" title="Account" onClick={(e) => open(e, accountMenu)}>{(user.name || '?').slice(0, 1).toUpperCase()}</button>
        </div>
      </header>

      <aside className="nv-left">
        {pid ? (
          <>
            <div className="nv-group">QUALITY</div>
            {item(`/p/${pid}`, 'Overview', '▦')}
            {item(`/p/${pid}/my-actions`, 'My Actions', '▷', { badge: pending })}
            {item(`/p/${pid}/units`, 'Units', '▢')}
            {item(`/p/${pid}/common-areas`, 'Common Areas', '⌖')}
            {item(`/p/${pid}/mismatch`, 'Mismatch Time Alert', '⚠', { alert: true })}
            {project?.use_defects !== false && <>
              <div className="nv-group">DEFECTS</div>
              {item(`/p/${pid}/defects/dashboard`, 'Dashboard', '▤')}
              {item(`/p/${pid}/defects/units`, 'Defect by Units', '▢')}
              {item(`/p/${pid}/cases`, 'Cases', '▣')}
              {item(`/p/${pid}/defects`, 'Defects', '⊗')}
              {item(`/p/${pid}/assignees`, 'Assignees', '☺')}
            </>}
            <div className="nv-group">FORMS</div>
            {item(`/p/${pid}/forms/dashboard`, 'Dashboard', '▤')}
            {item(`/p/${pid}/forms/units`, 'Forms by Units', '☰')}
            {item(`/p/${pid}/forms`, 'Status', '◔')}
            {item(`/p/${pid}/forms/types`, 'Types', '⧉')}
            <div className="nv-sep" />
            {item(`/p/${pid}/files`, 'Files', '📎')}
            {item(`/p/${pid}/recycle-bin`, 'Recycle Bin', '🗑')}
            {item('/support', 'Support', '?')}
          </>
        ) : (
          <>
            <div className="nv-group">QUALITY</div>
            {item('/', 'Projects', '▭')}
            {item('/my-actions', 'My Actions', '☷')}
            {item('/dashboard', 'Dashboard', '▤')}
            {item('/recycle-bin', 'Recycle Bin', '🗑')}
            {item('/support', 'Support', '?')}
          </>
        )}
        <button className="nv-collapse" onClick={() => setCollapsed((c) => !c)} title="Collapse">{collapsed ? '›' : '‹'}</button>
      </aside>

      <main className="nv-main">
        {chrome.tabs && chrome.tabs.length > 0 && (
          <div className="nv-tabbar">
            {chrome.tabs.map((t) => (
              <button key={t.key} className={`nv-tab${chrome.tab === t.key ? ' on' : ''}`} onClick={() => chrome.onTab?.(t.key)}>{t.label}</button>
            ))}
          </div>
        )}
        <div className="nv-content">
          {apiErr && <div className="alert error" style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <span>Could not load data — {apiErr}</span>
            <button className="btn sm" onClick={() => window.location.reload()}>Retry</button></div>}
          <Outlet context={{ setProject: (id) => { if (id && id !== pid) setPid(id); } }} />
        </div>
      </main>
      {pop && <Popover anchor={pop.anchor} items={pop.items} onClose={() => setPop(null)} />}
    </div>
  );
}
