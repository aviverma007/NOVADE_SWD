/* Novade account pages: My Account · Switch Account · Manage Users */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../chrome.jsx';
import { useApi } from '../hooks.js';
import { api, switchAccount, fmtDate, n } from '../api.js';
import NvTable from '../components/NvTable.jsx';
import { NvWait } from '../components/ui.jsx';

const ROLE_LABEL = { admin: 'Administrator', engineer: 'Engineer (approve / confirm / close)', contractor: 'Contractor / Subcon', viewer: 'Read only' };

export function MyAccount() {
  const nav = useNavigate();
  const { data, error } = useApi('/accounts/me');
  usePageChrome({ back: false }, []);
  if (!data) return <NvWait error={error} />;
  return (
    <>
      <div className="nv-title">My Account</div>
      <table className="fv-table" style={{ maxWidth: 720 }}><tbody>
        <tr><td className="l">Name</td><td>{data.user.name}</td></tr>
        <tr><td className="l">Email</td><td>{data.user.email}</td></tr>
        <tr><td className="l">Role</td><td>{ROLE_LABEL[data.user.role] || data.user.role}</td></tr>
        <tr><td className="l">Last sign-in</td><td>{fmtDate(data.user.last_login_at, true)}</td></tr>
        <tr className="fv-sec"><td colSpan={2}>Current site</td></tr>
        <tr><td className="l">Site</td><td>{data.account.name}</td></tr>
        <tr><td className="l">Projects</td><td>{n(data.counts.projects)}</td></tr>
        <tr><td className="l">Forms</td><td>{n(data.counts.forms)}</td></tr>
        <tr><td className="l">Defects</td><td>{n(data.counts.defects)}</td></tr>
        <tr><td className="l">Files</td><td>{n(data.counts.files)}</td></tr>
        <tr><td className="l">Version</td><td>{data.version}</td></tr>
        <tr><td className="l">Storage</td><td>{data.storageMb.toLocaleString('en-IN')} MB</td></tr>
      </tbody></table>
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn" onClick={() => nav('/change-password')}>Change password</button>
      </div>
    </>
  );
}

export function SwitchAccount() {
  const [sp, setSp] = useSearchParams();
  const { data, error, reload } = useApi('/accounts');
  const [add, setAdd] = useState({ name: '', email: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  usePageChrome({ back: false, onAdd: data?.canAddAccount ? () => setSp({ add: 1 }) : null, addLabel: 'Add another account' }, [data]);
  if (!data) return <NvWait error={error} />;
  const others = data.accounts.filter((a) => a.id !== data.current.id);
  return (
    <>
      <div className="nv-title">Switch Account ({others.length})</div>
      <div className="acc-current">Signed in to <b>{data.current.name}</b> · {data.current.email}</div>
      <div className="acc-grid">
        {others.map((a) => (
          <button key={a.id} className="acc-card" onClick={() => switchAccount(a.id, '/')}>
            <span className="ico">👤</span>
            <span><b>{a.name}</b><br />{a.email}</span>
          </button>))}
        {!others.length && <div className="nv-empty">You have access to one account only.</div>}
      </div>
      {sp.get('add') && data.canAddAccount && (
        <div className="modal-back" onClick={() => setSp({})}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3 style={{ margin: 0 }}>Add another account</h3>
          <div className="muted">A new, empty account with its own projects, users and form types. Its Novade data is loaded with the importer.</div>
          {err && <div className="alert error">{err}</div>}
          <label className="field"><span>Account name</span><input autoFocus value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></label>
          <label className="field"><span>Account email</span><input value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} /></label>
          <div className="modal-actions"><button className="btn" onClick={() => setSp({})}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={async () => {
              setBusy(true); setErr('');
              try { await api('/accounts', { method: 'POST', body: add }); setSp({}); setAdd({ name: '', email: '' }); reload(); } catch (e) { setErr(e.message); }
              setBusy(false);
            }}>{busy ? 'Creating…' : 'Add'}</button></div>
        </div></div>)}
    </>
  );
}

/* which projects of the site a user may open: every project, or only the ticked ones */
function ProjectPicker({ projects, value, onChange }) {
  const all = value == null;
  const set = new Set(value || []);
  const toggle = (id) => { const n2 = new Set(set); if (n2.has(id)) n2.delete(id); else n2.add(id); onChange([...n2]); };
  return (
    <div className="proj-pick">
      <label className="pp-all"><input type="checkbox" checked={all} onChange={(e) => onChange(e.target.checked ? null : [])} /> All projects of this site (including new ones)</label>
      <div className={`pp-list${all ? ' off' : ''}`}>
        {projects.map((p) => (
          <label key={p.id}><input type="checkbox" disabled={all} checked={all || set.has(String(p.id))} onChange={() => toggle(String(p.id))} /> {p.name}</label>
        ))}
      </div>
      {!all && !set.size && <div className="pp-warn">No project ticked: this user will not see any project of this site.</div>}
    </div>
  );
}

const projLabel = (u, projects) => {
  if (u.via_main_admin || u.role === 'admin' || u.projects == null) return 'All projects';
  if (!u.projects.length) return 'No projects';
  const names = projects.filter((p) => u.projects.includes(String(p.id))).map((p) => p.name);
  return names.length === projects.length ? 'All projects' : names.join(', ');
};

export function ManageUsers() {
  const { data, error, reload } = useApi('/accounts/users');
  const sites = useApi('/accounts/projects').data;
  const [dlg, setDlg] = useState(null); const [msg, setMsg] = useState('');
  const [pdlg, setPdlg] = useState(null);
  usePageChrome({ back: false, onAdd: () => setDlg({ email: '', name: '', password: '', role: 'viewer', company_id: '', projects: null }), addLabel: 'Add user' }, []);
  if (!data) return <NvWait error={error} />;
  const save = async (u, patch) => { try { await api(`/accounts/users/${u.id}`, { method: 'PUT', body: patch }); reload(); } catch (e) { setMsg(e.message); } };
  return (
    <>
      <div className="home-head" style={{ marginBottom: 10 }}>
        <div>
          <div className="nv-cap">{data.account.name}</div>
          <div className="nv-title">Manage Users ({data.users.length})</div>
        </div>
        {sites && sites.length > 1 && (
          <label className="site-pick"><span>Site</span>
            <select value={data.account.id} onChange={(e) => { switchAccount(e.target.value); setTimeout(() => window.dispatchEvent(new Event('nv-refresh')), 0); }}>
              {sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>)}
      </div>
      <div className="muted" style={{ marginBottom: 10 }}>Role sets what a user can do; Projects sets which projects of {data.account.name} they can open. Administrators always see every project.</div>
      {msg && <div className="alert error">{msg}</div>}
      <NvTable rows={data.users} pager={false} defaultSort="name:asc" columns={[
        { key: 'name', label: 'Name' }, { key: 'email', label: 'Email' },
        { key: 'role', label: 'Role', render: (u) => (u.via_main_admin ? 'Administrator (all sites)' : (
          <select value={u.role} onClick={(e) => e.stopPropagation()} onChange={(e) => save(u, { role: e.target.value })}>
            {data.roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>)), csv: (u) => u.role },
        { key: 'company', label: 'Company', render: (u) => (u.via_main_admin ? '' : (
          <select value={u.company_id || ''} onClick={(e) => e.stopPropagation()} onChange={(e) => save(u, { company_id: e.target.value })} style={{ maxWidth: 240 }}>
            <option value="">—</option>{data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>)), csv: (u) => u.company },
        { key: 'projects', label: 'Projects', sortValue: (u) => projLabel(u, data.projects), csv: (u) => projLabel(u, data.projects),
          render: (u) => (u.via_main_admin || u.role === 'admin'
            ? <span className="muted">All projects</span>
            : <button className="pp-btn" onClick={(e) => { e.stopPropagation(); setPdlg({ u, projects: u.projects }); }} title="Choose projects">
                <span>{projLabel(u, data.projects)}</span><i>✎</i></button>) },
        { key: 'last_login_at', label: 'Last sign-in', render: (u) => fmtDate(u.last_login_at, true), sortValue: (u) => u.last_login_at || '' },
        { key: 'is_active', label: 'Active', render: (u) => (u.via_main_admin ? '✓' : <input type="checkbox" checked={!!u.is_active} onClick={(e) => e.stopPropagation()} onChange={(e) => save(u, { is_active: e.target.checked })} />) },
        { key: 'x', label: '', render: (u) => (!u.via_main_admin && <button className="lnk-x" title="Remove from this account" onClick={async (e) => {
          e.stopPropagation(); if (!window.confirm(`Remove ${u.name} from ${data.account.name}?`)) return;
          try { await api(`/accounts/users/${u.id}`, { method: 'DELETE' }); reload(); } catch (er) { setMsg(er.message); } }}>✕</button>) },
      ]} />
      {dlg && <div className="modal-back" onClick={() => setDlg(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: 0 }}>Add user to {data.account.name}</h3>
        <div className="muted">An existing user (same email) is added to this account. A new user signs in with the password below and must change it.</div>
        {dlg.err && <div className="alert error">{dlg.err}</div>}
        <label className="field"><span>Email</span><input autoFocus value={dlg.email} list="acc-people" onChange={(e) => {
          const p = data.people.find((x) => (x.email || '').toLowerCase() === e.target.value.toLowerCase());
          setDlg({ ...dlg, email: e.target.value, ...(p ? { name: p.name, company_id: p.company_id || '' } : {}) });
        }} /></label>
        <datalist id="acc-people">{data.people.filter((p) => p.email).map((p) => <option key={p.id} value={p.email}>{p.name}</option>)}</datalist>
        <label className="field"><span>Name (new user)</span><input value={dlg.name} onChange={(e) => setDlg({ ...dlg, name: e.target.value })} /></label>
        <label className="field"><span>Password (new user, 8+ characters)</span><input type="text" value={dlg.password} onChange={(e) => setDlg({ ...dlg, password: e.target.value })} /></label>
        <label className="field"><span>Role</span><select value={dlg.role} onChange={(e) => setDlg({ ...dlg, role: e.target.value })}>
          {data.roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        <label className="field"><span>Company</span><select value={dlg.company_id} onChange={(e) => setDlg({ ...dlg, company_id: e.target.value })}>
          <option value="">—</option>{data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {dlg.role !== 'admin' && <div className="field"><span>Projects</span>
          <ProjectPicker projects={data.projects} value={dlg.projects} onChange={(v) => setDlg({ ...dlg, projects: v })} /></div>}
        <div className="modal-actions"><button className="btn" onClick={() => setDlg(null)}>Cancel</button>
          <button className="btn primary" onClick={async () => {
            try { await api('/accounts/users', { method: 'POST', body: dlg }); setDlg(null); reload(); } catch (e) { setDlg({ ...dlg, err: e.message }); }
          }}>Add</button></div>
      </div></div>}
      {pdlg && <div className="modal-back" onClick={() => setPdlg(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: 0 }}>Projects for {pdlg.u.name}</h3>
        <div className="muted">{data.account.name} · {ROLE_LABEL[pdlg.u.role] || pdlg.u.role}</div>
        <ProjectPicker projects={data.projects} value={pdlg.projects} onChange={(v) => setPdlg({ ...pdlg, projects: v })} />
        <div className="modal-actions"><button className="btn" onClick={() => setPdlg(null)}>Cancel</button>
          <button className="btn primary" onClick={async () => { await save(pdlg.u, { projects: pdlg.projects }); setPdlg(null); }}>Save</button></div>
      </div></div>}
    </>
  );
}
