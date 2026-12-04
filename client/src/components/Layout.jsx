import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { api, session, can } from '../api.js';
import { useChromeState, useGlobalSearch } from '../chrome.jsx';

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
  const [fpOpen, setFpOpen] = useState(false);
  useEffect(() => {
    const h = (e) => setApiErr(e.detail);
    window.addEventListener('api-error', h);
    return () => window.removeEventListener('api-error', h);
  }, []);
  const [gq, setGq] = useGlobalSearch();
  useEffect(() => { setApiErr(null); setFpOpen(false); }, [loc.pathname, loc.search]);
  useEffect(() => { setGq(''); }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // Novade switchProjectPopup: every project, then "All Projects" (home dashboard)
  const projectSwitch = [...projects.map((p) => ({ label: p.name, onClick: () => nav(`/p/${p.project_id}`) })),
    { header: true, label: '' }, { label: 'All Projects', onClick: () => nav('/dashboard') }];
  const moreMenu = [
    ...(chrome.more || []),
    { label: 'Print', icon: '🖶', onClick: () => window.print() },
    { label: 'Refresh', icon: '⟳', onClick: () => { setApiErr(null); window.dispatchEvent(new Event('nv-refresh')); } },
  ];
  const fp = chrome.filterPanel;
  const hasFilter = fp && Object.values(fp.value || {}).some((v) => v !== '' && v != null);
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
          {chrome.onSave ? <button className="save-fab" title="Save" onClick={chrome.onSave}>✓</button> : <>
          {(chrome.order || ['back', 'project', 'filter', 'sort', 'extra', 'add', 'edit', 'export']).map((k) => {
            if (k === 'back') return showBack && <button key={k} className="tb-btn" title="Back" onClick={() => (typeof chrome.back === 'function' ? chrome.back() : nav(-1))}>←</button>;
            if (k === 'project') return pid && chrome.switchProject && <button key={k} className="tb-btn" title="Projects" onClick={(e) => open(e, projectSwitch)}>💼</button>;
            if (k === 'filter') return (chrome.onFilter || chrome.filterPanel) && <button key={k} className={`tb-btn${chrome.filterActive || hasFilter ? ' on' : ''}`} title="Filter"
              onClick={() => (chrome.filterPanel ? setFpOpen((o) => !o) : chrome.onFilter())}>⏷</button>;
            if (k === 'sort') return chrome.sortMenu && <button key={k} className="tb-btn" title="Sort by" onClick={(e) => open(e, chrome.sortMenu)}>⇅</button>;
            if (k === 'extra') return (chrome.extra || []).map((b, i) => <button key={`x${i}`} className="tb-btn" title={b.title} onClick={(e) => (Array.isArray(b.onClick) ? open(e, b.onClick) : b.onClick(e))}>{b.icon}</button>);
            if (k === 'add') return chrome.onAdd && <button key={k} className="tb-btn" title={chrome.addLabel || 'Add'} onClick={(e) => (Array.isArray(chrome.onAdd) ? open(e, chrome.onAdd) : chrome.onAdd(e))}>＋</button>;
            if (k === 'edit') return chrome.onEdit && <button key={k} className="tb-btn" title="Edit" onClick={chrome.onEdit}>✎</button>;
            if (k === 'export') return chrome.onExport && <button key={k} className="tb-btn" title="Export Excel" onClick={(e) => (Array.isArray(chrome.onExport) ? open(e, chrome.onExport) : chrome.onExport(e))}>⇩</button>;
            return null;
          })}
          <button className="tb-btn" title="More" onClick={(e) => open(e, moreMenu)}>⋮</button>
          </>}
        </div>
        <div className="nv-search">
          <span>🔍</span>
          {chrome.search
            ? <input placeholder={chrome.search.placeholder || 'Search'} value={chrome.search.value ?? ''} onChange={(e) => chrome.search.onChange?.(e.target.value)} />
            : <input placeholder="Search" value={gq} onChange={(e) => setGq(e.target.value)} />}
          {(chrome.search ? chrome.search.value : gq) && <button className="srch-x" title="Clear" onClick={() => (chrome.search ? chrome.search.onChange?.('') : setGq(''))}>✕</button>}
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
        <div className="nv-content" style={{ position: 'relative' }}>
          {fp && fpOpen && <div className="filter-panel">
            <div className="fp-head"><button onClick={() => setFpOpen(false)}>✕</button>Filter by</div>
            <div className="fp-grid">{fp.fields.map((f) => (
              <label key={f.key}><span>{f.icon}</span>{f.label}
                {f.type === 'date'
                  ? <input type="date" value={fp.value?.[f.key] ? new Date(Number(fp.value[f.key])).toISOString().slice(0, 10) : ''}
                      onChange={(e) => fp.onChange({ ...fp.value, [f.key]: e.target.value ? String(new Date(e.target.value).getTime()) : '' })} />
                  : <select value={fp.value?.[f.key] ?? ''} onChange={(e) => fp.onChange({ ...fp.value, [f.key]: e.target.value })}>
                      <option value="">All</option>{(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>}</label>))}
              <div><button className="clear" onClick={() => fp.onChange({})}>Clear All Filters</button></div>
            </div></div>}
          {apiErr && <div className="alert error" style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <span>Could not load data — {apiErr}</span>
            <button className="btn sm" onClick={() => { setApiErr(null); window.dispatchEvent(new Event('nv-refresh')); }}>Retry</button></div>}
          <Outlet context={{ setProject: (id) => { if (id && id !== pid) setPid(id); } }} />
        </div>
      </main>
      {pop && <Popover anchor={pop.anchor} items={pop.items} onClose={() => setPop(null)} />}
    </div>
  );
}
