import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, session, can , account, switchAccount } from '../api.js';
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
  useLayoutEffect(() => {   // keep the menu inside the window
    const el = ref.current; if (!el || !anchor) return;
    const w = el.offsetWidth; const r = anchor.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  });
  if (!anchor) return null;
  const r = anchor.getBoundingClientRect();
  return (
    <div ref={ref} className="popover" style={{ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 260)), maxWidth: 'min(420px, calc(100vw - 16px))' }}>
      {items.map((it, i) => (it.header
        ? <div key={i} className="popover-head">{it.label}</div>
        : <button key={i} className="popover-item" onClick={() => { onClose(); it.onClick(); }}>{it.icon && <span className="pi">{it.icon}</span>}{it.label}</button>))}
    </div>
  );
}

const APP_VERSION = '1.1';

/* thin bar at the very top while the server is answering (shows after 120 ms so quick answers don't flicker) */
function TopProgress() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t = null;
    const h = (e) => {
      clearTimeout(t);
      if (e.detail > 0) t = setTimeout(() => setOn(true), 120);
      else t = setTimeout(() => setOn(false), 180);
    };
    window.addEventListener('api-busy', h);
    return () => { clearTimeout(t); window.removeEventListener('api-busy', h); };
  }, []);
  return <div className={`nv-progress${on ? ' on' : ''}`} aria-hidden="true"><i /></div>;
}

/* tab band with a pill that glides to the chosen tab */
function TabBar({ tabs, tab, onTab }) {
  const box = useRef(null);
  const [pill, setPill] = useState(null);
  useLayoutEffect(() => {
    const el = box.current?.querySelector('.nv-tab.on');
    if (!el) { setPill(null); return; }
    setPill({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
  }, [tab, tabs]);
  return (
    <div className="nv-tabbar" ref={box}>
      {pill && <span className="nv-tab-pill" style={{ transform: `translate(${pill.left}px, ${pill.top}px)`, width: pill.width, height: pill.height }} />}
      {tabs.map((t) => (
        <button key={t.key} className={`nv-tab${tab === t.key ? ' on' : ''}`} onClick={() => onTab?.(t.key)}>{t.label}</button>
      ))}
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
  const contentRef = useRef(null);
  // switching a tab inside a page: the content softly morphs into the new tab (the page keeps its state)
  const lastTab = useRef(chrome.tab);
  useEffect(() => {
    if (lastTab.current === chrome.tab) return;
    lastTab.current = chrome.tab;
    const el = contentRef.current?.querySelector('.nv-page');
    if (!el?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate([{ opacity: 0.35, transform: 'translateY(6px) scale(.995)', filter: 'blur(2px)' },
                { opacity: 1, transform: 'none', filter: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }, [chrome.tab]);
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

  const [accs, setAccs] = useState(null);
  const [sites, setSites] = useState([]);   // every site with its projects (💼 menu)
  const [siteTick, setSiteTick] = useState(0);
  useEffect(() => {
    api('/projects').then(setProjects).catch(() => {});
    api('/accounts/projects').then(setSites).catch(() => {});
    api('/accounts').then((d) => {
      setAccs(d);
      // remember the site actually opened and the role in it (screens use it for buttons)
      if (d.current && String(d.current.id) !== account.id) account.set(d.current.id);
      if (d.me && (d.me.role !== user.role)) session.set(session.token, { ...user, role: d.me.role });
    }).catch(() => {});
  }, [siteTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onSite = () => setSiteTick((t) => t + 1);
    const onGo = (e) => nav(e.detail);
    window.addEventListener('nv-site', onSite);
    window.addEventListener('nv-go', onGo);
    return () => { window.removeEventListener('nv-site', onSite); window.removeEventListener('nv-go', onGo); };
  }, [nav]);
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
  // account menu: just me — sites are chosen with the project selector
  const accountMenu = [
    { header: true, label: `${user.name || ''}${user.email ? ` · ${user.email}` : ''}` },
    { label: 'My Account', icon: '👤', onClick: () => nav('/account') },
    ...(user.role === 'admin' ? [{ label: 'Manage Users', icon: '👥', onClick: () => nav('/account/users') }] : []),
    { label: 'Change password', icon: '🔑', onClick: () => nav('/change-password') },
    { label: 'Signout', icon: '⎋', onClick: () => { session.clear(); account.set(''); nav('/login'); } },
  ];
  // Novade switchProjectPopup: every project, then "All Projects" (home dashboard)
  // every project of every site, grouped by site; a project of another site opens that site
  const projectSwitch = sites.length > 1
    ? [...sites.flatMap((st) => (st.projects.length ? [{ header: true, label: st.name },
        ...st.projects.map((p) => ({ label: p.name, onClick: () => (st.current ? nav(`/p/${p.project_id}`) : switchAccount(st.id, `/p/${p.project_id}`)) }))] : [])),
       { header: true, label: '' }, { label: 'All Projects', onClick: () => nav('/') }]
    : [...projects.map((p) => ({ label: p.name, onClick: () => nav(`/p/${p.project_id}`) })),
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
      <TopProgress />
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
        {loc.pathname.startsWith('/account') ? (
          <>
            {item('/account', 'My Account', '👤', { exact: true })}
            {user.role === 'admin' && item('/account/users', 'Manage Users', '👥')}
            <div className="nv-sep" />
            <div className="nv-group">VERSION {APP_VERSION}</div>
            {accs?.current && <div className="nv-group" style={{ textTransform: 'none' }}>Site: {accs.current.name}</div>}
          </>
        ) : pid ? (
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
        {chrome.tabs && chrome.tabs.length > 0 && <TabBar tabs={chrome.tabs} tab={chrome.tab} onTab={chrome.onTab} />}
        <div className="nv-content" style={{ position: 'relative' }} ref={contentRef}>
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
          <div className="nv-page" key={loc.pathname}>
            <Outlet context={{ setProject: (id) => { if (id && id !== pid) setPid(id); } }} />
          </div>
        </div>
      </main>
      {pop && <Popover anchor={pop.anchor} items={pop.items} onClose={() => setPop(null)} />}
    </div>
  );
}
