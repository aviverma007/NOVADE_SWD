import { useState } from 'react';
import { useApi } from '../hooks.js';
import { api, fmtDate, n } from '../api.js';
import { PageHead, Loading, ErrorBox, Tabs } from '../components/ui.jsx';

const ROLES = ['viewer', 'contractor', 'engineer', 'admin'];

export default function Admin() {
  const [tab, setTab] = useState('users');
  const users = useApi('/admin/users');
  const companies = useApi('/companies');
  const audit = useApi(tab === 'audit' ? '/admin/audit' : null, [tab]);
  const imports = useApi(tab === 'import' ? '/admin/import-log' : null, [tab]);
  const email = useApi(tab === 'email' ? '/admin/email' : null, [tab]);
  const [testTo, setTestTo] = useState('');
  const [emailMsg, setEmailMsg] = useState('');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'engineer', company_id: '' });
  const [msg, setMsg] = useState({});
  const [q, setQ] = useState('');

  const create = async (e) => {
    e.preventDefault(); setMsg({});
    try {
      await api('/admin/users', { method: 'POST', body: form });
      setForm({ name: '', email: '', password: '', role: 'engineer', company_id: '' });
      setMsg({ type: 'ok', text: 'User created' }); users.reload();
    } catch (err) { setMsg({ type: 'error', text: err.message }); }
  };
  const update = async (id, body) => {
    try { await api(`/admin/users/${id}`, { method: 'PUT', body }); users.reload(); }
    catch (err) { setMsg({ type: 'error', text: err.message }); }
  };
  const resetPwd = (u) => {
    const p = window.prompt(`New password for ${u.email} (8+ characters)`);
    if (p) update(u.id, { password: p });
  };

  return (
    <>
      <PageHead title="Admin" sub="App users, roles, audit trail and data import status" />
      <Tabs value={tab} onChange={setTab} options={[{ value: 'users', label: 'Users' }, { value: 'audit', label: 'Audit log' }, { value: 'import', label: 'Data import' }, { value: 'email', label: 'E-mail' }]} />
      {msg.text && <div className={`alert ${msg.type}`}>{msg.text}</div>}

      {tab === 'users' && (
        <div className="grid-2 wide-left">
          <section className="card">
            <h2>Users</h2>
            {users.loading ? <Loading /> : (<>
              <div className="filters"><input placeholder="Search users…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <table className="tbl compact">
                <thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Approval groups</th><th>Role</th><th>Last login</th><th>Active</th><th /></tr></thead>
                <tbody>{users.data.filter((u) => `${u.name} ${u.email} ${u.company || ''} ${u.approval_groups || ''}`.toLowerCase().includes(q.toLowerCase())).map((u) => (
                  <tr key={u.id}>
                    <td><b>{u.name}</b>{u.must_change_password ? <div className="muted small">first password not changed</div> : null}</td>
                    <td className="small">{u.email}</td><td className="small">{u.company || '—'}</td>
                    <td className="small muted" style={{ maxWidth: 260 }}>{u.approval_groups || '—'}</td>
                    <td><select value={u.role} onChange={(e) => update(u.id, { role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></td>
                    <td className="small">{fmtDate(u.last_login_at, true)}</td>
                    <td><input type="checkbox" checked={!!u.is_active} onChange={(e) => update(u.id, { is_active: e.target.checked })} /></td>
                    <td><button className="btn ghost sm" onClick={() => resetPwd(u)}>Reset password</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </>)}
          </section>
          <section className="card">
            <h2>Add user</h2>
            <form onSubmit={create} className="stack">
              <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
              <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
              <label>Temporary password<input type="text" value={form.password} minLength={8} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
              <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
              {form.role === 'contractor' && (
                <label>Contractor company<select value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })}>
                  <option value="">—</option>{(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></label>
              )}
              <button className="btn primary">Create user</button>
            </form>
            <div className="muted small" style={{ marginTop: 12 }}>
              <b>viewer</b> reads everything · <b>contractor</b> raises and submits forms · <b>engineer</b> approves or sends back · <b>admin</b> manages users
            </div>
          </section>
        </div>
      )}

      {tab === 'audit' && (
        <section className="card">
          <ErrorBox error={audit.error} />
          {audit.loading || !audit.data ? <Loading /> : (
            <table className="tbl compact">
              <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead>
              <tbody>{audit.data.map((a) => <tr key={a.id}><td className="small">{fmtDate(a.created_at, true)}</td><td>{a.user_name}</td><td>{a.action}</td><td className="mono small">{a.entity_id}</td><td className="small muted">{a.detail}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      )}

      {tab === 'import' && (
        <section className="card">
          <p className="muted">Rows loaded by the last run of <span className="mono">importer/import_novade.py</span>.</p>
          {imports.loading || !imports.data ? <Loading /> : (
            <table className="tbl compact">
              <thead><tr><th>Table</th><th className="r">Rows</th><th>Loaded at</th></tr></thead>
              <tbody>{imports.data.map((r) => <tr key={r.id}><td className="mono">{r.table_name}</td><td className="r">{n(r.rows_loaded)}</td><td className="small">{fmtDate(r.finished_at, true)}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      )}
      {tab === 'email' && (
        <section className="card">
          {email.loading || !email.data ? <Loading /> : <>
            <p>{email.data.configured ? <>E-mails are sent through <b>{email.data.host}</b> as <b>{email.data.from}</b>.</>
              : <>SMTP is not set up yet. Notifications are kept here and sent once <span className="mono">SMTP_HOST</span>, <span className="mono">SMTP_PORT</span>, <span className="mono">SMTP_USER</span>, <span className="mono">SMTP_PASS</span>, <span className="mono">MAIL_FROM</span> and <span className="mono">APP_URL</span> are added to <span className="mono">server/.env</span> (then restart the server).</>}</p>
            <p className="muted">Pending {email.data.counts?.pending || 0} · Sent {email.data.counts?.sent || 0} · Failed {email.data.counts?.failed || 0}</p>
            <div style={{ display: 'flex', gap: 8, margin: '8px 0 14px' }}>
              <input placeholder="Send a test e-mail to…" value={testTo} onChange={(e) => setTestTo(e.target.value)} style={{ minWidth: 280 }} />
              <button className="btn" onClick={async () => { try { const r = await api('/admin/email/test', { method: 'POST', body: { to: testTo } }); setEmailMsg(r.configured ? 'Test e-mail sent.' : 'Queued — it will be sent once SMTP is set up.'); email.reload(); } catch (e) { setEmailMsg(e.message); } }}>Send test</button>
              <button className="btn" onClick={async () => { await api('/admin/email/flush', { method: 'POST' }); email.reload(); }}>Send pending now</button>
            </div>
            {emailMsg && <div className="alert info">{emailMsg}</div>}
            <table className="tbl compact">
              <thead><tr><th>When</th><th>Type</th><th>Subject</th><th>To</th><th>Status</th></tr></thead>
              <tbody>{email.data.rows.map((m) => <tr key={m.id}><td className="small">{fmtDate(m.created_at, true)}</td><td>{m.kind}</td><td>{m.subject}</td>
                <td className="small">{m.to_emails.split(';').length} recipient(s)</td><td title={m.error || ''}>{m.status}</td></tr>)}</tbody>
            </table>
          </>}
        </section>
      )}
    </>
  );
}
