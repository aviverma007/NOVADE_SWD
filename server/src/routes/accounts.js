/* My Account · Switch Account · Manage Users (Novade account pages) */
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { q, qMain, qOn } from '../db.js';
import { audit, ROLES } from '../auth.js';
import { userAccounts, ensureAccountDb, dbNameFor, forgetUser } from '../accounts.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });
const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const pub = (a) => ({ id: a.id, code: a.code, name: a.name, email: a.email, role: a.role, is_main: !!a.is_main });
const isMainAdmin = async (user) => {
  const [x] = await qMain(`SELECT 1 AS ok FROM nv.user_accounts ua JOIN nv.accounts a ON a.id=ua.account_id
    WHERE ua.user_id=@u AND a.is_main=1 AND ua.role='admin' AND ua.is_active=1`, { u: user.id });
  return !!x;
};

r.get('/accounts', wrap(async (req, res) => {
  const accs = await userAccounts(req.user);
  res.json({ current: pub(req.account), accounts: accs.map(pub), me: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
    canAddAccount: await isMainAdmin(req.user) });
}));

/* every site this user can open with its projects: the project selector on Welcome To Quality and the 💼 menu */
r.get('/accounts/projects', wrap(async (req, res) => {
  const accs = await userAccounts(req.user);
  const out = [];
  for (const a of accs) {
    let projects = [];
    try {
      const [x] = await qMain('SELECT DB_ID(@d) AS id', { d: a.db_name });
      if (x.id) {
        projects = await qOn(a.db_name, `SELECT p.id AS project_id, p.name FROM nv.projects p
          WHERE EXISTS (SELECT 1 FROM nv.forms f WHERE f.project_id=p.id) OR EXISTS (SELECT 1 FROM nv.units u WHERE u.project_id=p.id)
          ORDER BY p.name`);
      }
    } catch { /* site not reachable: listed without projects */ }
    let allowed = null;
    try { const l = a.projects_json ? JSON.parse(a.projects_json) : null; if (Array.isArray(l)) allowed = new Set(l.map(String)); } catch { /* all */ }
    if (allowed) projects = projects.filter((p) => allowed.has(String(p.project_id)));
    out.push({ id: a.id, name: a.name, is_main: !!a.is_main, current: a.id === req.account.id, projects });
  }
  res.json(out);
}));

/* My Account: who I am, the current account, version and storage */
r.get('/accounts/me', wrap(async (req, res) => {
  const [size] = await q(`SELECT CAST(SUM(CAST(size AS BIGINT)) * 8 / 1024.0 AS DECIMAL(12,1)) AS mb FROM sys.database_files`);
  const [counts] = await q(`SELECT (SELECT COUNT(*) FROM nv.projects) AS projects, (SELECT COUNT(*) FROM nv.forms) AS forms,
    (SELECT COUNT(*) FROM nv.defects) AS defects, (SELECT COUNT(*) FROM nv.files) AS files`);
  const [u] = await qMain('SELECT email, name, last_login_at, created_at FROM nv.app_users WHERE id=@id', { id: req.user.id });
  res.json({ user: { ...u, role: req.user.role }, account: pub(req.account), version: pkg.version, storageMb: Number(size?.mb || 0), counts });
}));

/* add an account (main-account administrators) — creates its database */
r.post('/accounts', wrap(async (req, res) => {
  if (!(await isMainAdmin(req.user))) throw httpErr(403, 'Only administrators of the main account can add accounts');
  const name = String(req.body?.name || '').trim(); const email = String(req.body?.email || '').trim();
  const code = String(req.body?.code || name).trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
  if (!name || !code) throw httpErr(400, 'Enter the account name');
  const [dup] = await qMain('SELECT id FROM nv.accounts WHERE code=@c', { c: code });
  if (dup) throw httpErr(409, 'An account with this name already exists');
  const [{ rk }] = await qMain('SELECT ISNULL(MAX(rank_no),0)+1 AS rk FROM nv.accounts');
  const [a] = await qMain(`INSERT INTO nv.accounts(code, name, email, db_name, rank_no) OUTPUT INSERTED.* VALUES (@c, @n, @e, @d, @r)`,
    { c: code, n: name, e: email || null, d: dbNameFor(code), r: rk });
  await ensureAccountDb(a);
  forgetUser();
  await audit(req, 'account.create', 'account', a.id, { name, code });
  res.status(201).json({ id: a.id });
}));
r.put('/accounts/:id', wrap(async (req, res) => {
  if (!(await isMainAdmin(req.user))) throw httpErr(403, 'Only administrators of the main account can edit accounts');
  const { name, email, rank_no } = req.body || {};
  await qMain(`UPDATE nv.accounts SET name=COALESCE(@n, name), email=COALESCE(@e, email), rank_no=COALESCE(@r, rank_no) WHERE id=@id`,
    { id: Number(req.params.id), n: name || null, e: email ?? null, r: rank_no ?? null });
  forgetUser();
  res.json({ ok: true });
}));

/* Manage Users of the current account */
const needAdmin = (req) => { if (req.user.role !== 'admin') throw httpErr(403, 'Only administrators of this account can manage users'); };
r.get('/accounts/users', wrap(async (req, res) => {
  needAdmin(req);
  const acc = req.account;
  const rows = await qMain(`
    SELECT u.id, u.email, u.name, u.last_login_at, u.must_change_password, u.is_active AS login_active,
           ua.role, ua.company_id, ua.person_id, ISNULL(ua.is_active, 1) AS is_active, ua.projects_json, CASE WHEN ua.user_id IS NULL THEN 1 ELSE 0 END AS via_main_admin
      FROM nv.app_users u
      LEFT JOIN nv.user_accounts ua ON ua.user_id=u.id AND ua.account_id=@a
     WHERE ua.user_id IS NOT NULL OR (@main=0 AND EXISTS (SELECT 1 FROM nv.user_accounts m JOIN nv.accounts x ON x.id=m.account_id
           WHERE m.user_id=u.id AND x.is_main=1 AND m.role='admin' AND m.is_active=1))
     ORDER BY u.name`, { a: acc.id, main: acc.is_main ? 1 : 0 });
  const companies = await q('SELECT id, name FROM nv.companies ORDER BY name');
  const people = await q(`SELECT id, name, email, company_id FROM nv.people WHERE ISNULL(delisted,0)=0 ORDER BY name`);
  const projects = await q(`SELECT p.id, p.name FROM nv.projects p
    WHERE EXISTS (SELECT 1 FROM nv.forms f WHERE f.project_id=p.id) OR EXISTS (SELECT 1 FROM nv.units u WHERE u.project_id=p.id) ORDER BY p.name`);
  const cmap = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const plist = (j) => { try { const l = j ? JSON.parse(j) : null; return Array.isArray(l) ? l.map(String) : null; } catch { return null; } };
  res.json({ account: pub(acc), roles: ROLES, companies, people, projects,
    users: rows.map(({ projects_json: pj, ...u }) => ({ ...u, role: u.role || 'admin', company: cmap[u.company_id] || '', projects: plist(pj) })) });
}));
r.post('/accounts/users', wrap(async (req, res) => {
  needAdmin(req);
  const { email, name, password, role = 'viewer', company_id = null, projects = null } = req.body || {};
  if (!email) throw httpErr(400, 'Enter the e-mail');
  const pj = Array.isArray(projects) ? JSON.stringify(projects.map(String)) : null;
  if (!ROLES.includes(role)) throw httpErr(400, 'Invalid role');
  let [u] = await qMain('SELECT id FROM nv.app_users WHERE LOWER(email)=LOWER(@e)', { e: email });
  if (!u) {
    if (!name || !password || password.length < 8) throw httpErr(400, 'New user: enter the name and a password of 8+ characters');
    [u] = await qMain(`INSERT INTO nv.app_users(email, name, password_hash, role, must_change_password) OUTPUT INSERTED.id VALUES (@e, @n, @h, 'viewer', 1)`,
      { e: email.trim(), n: name.trim(), h: await bcrypt.hash(password, 10) });
  }
  const [person] = await q('SELECT TOP 1 id, company_id FROM nv.people WHERE LOWER(email)=LOWER(@e)', { e: email });
  await qMain(`MERGE nv.user_accounts AS t USING (SELECT @u AS user_id, @a AS account_id) AS s ON t.user_id=s.user_id AND t.account_id=s.account_id
    WHEN MATCHED THEN UPDATE SET role=@r, company_id=@c, person_id=@p, is_active=1, projects_json=@pj
    WHEN NOT MATCHED THEN INSERT(user_id, account_id, role, company_id, person_id, projects_json) VALUES (@u, @a, @r, @c, @p, @pj);`,
  { u: u.id, a: req.account.id, r: role, c: company_id || person?.company_id || null, p: person?.id || null, pj });
  forgetUser(u.id);
  await audit(req, 'account.user.add', 'app_user', u.id, { account: req.account.code, role });
  res.status(201).json({ id: u.id });
}));
r.put('/accounts/users/:uid', wrap(async (req, res) => {
  needAdmin(req);
  const uid = Number(req.params.uid); const { role, company_id, is_active, projects } = req.body || {};
  const pset = projects !== undefined ? 1 : 0;
  const pj = Array.isArray(projects) ? JSON.stringify(projects.map(String)) : null;
  if (role !== undefined && !ROLES.includes(role)) throw httpErr(400, 'Invalid role');
  await qMain(`MERGE nv.user_accounts AS t USING (SELECT @u AS user_id, @a AS account_id) AS s ON t.user_id=s.user_id AND t.account_id=s.account_id
    WHEN MATCHED THEN UPDATE SET role=COALESCE(@r, role), company_id=CASE WHEN @cset=1 THEN @c ELSE company_id END, is_active=COALESCE(@act, is_active),
      projects_json=CASE WHEN @pset=1 THEN @pj ELSE projects_json END
    WHEN NOT MATCHED THEN INSERT(user_id, account_id, role, company_id, is_active, projects_json) VALUES (@u, @a, COALESCE(@r,'viewer'), @c, COALESCE(@act,1), @pj);`,
  { u: uid, a: req.account.id, r: role ?? null, c: company_id || null, cset: company_id !== undefined ? 1 : 0, act: is_active === undefined ? null : (is_active ? 1 : 0), pset, pj });
  if (req.account.is_main && role) await qMain('UPDATE nv.app_users SET role=@r WHERE id=@u', { u: uid, r: role });
  forgetUser(uid);
  await audit(req, 'account.user.update', 'app_user', uid, { account: req.account.code, role, company_id, is_active, projects });
  res.json({ ok: true });
}));
r.delete('/accounts/users/:uid', wrap(async (req, res) => {
  needAdmin(req);
  const uid = Number(req.params.uid);
  if (uid === req.user.id) throw httpErr(400, 'You cannot remove yourself');
  await qMain('DELETE FROM nv.user_accounts WHERE user_id=@u AND account_id=@a', { u: uid, a: req.account.id });
  forgetUser(uid);
  await audit(req, 'account.user.remove', 'app_user', uid, { account: req.account.code });
  res.json({ ok: true });
}));

export default r;
