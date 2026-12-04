/* Novade accounts (My Account · Switch Account · Manage Users).
   nv.accounts and nv.user_accounts live in the main database. Each account has its own database with the full
   Novade schema; the main account uses the main database itself. */
import { qMain, MAIN_DB, withDb } from './db.js';
import { migrateDb } from './migrate.js';

const SEED = [   // the accounts in SmartWorldDevelopers' Novade (Switch Account)
  { code: 'swd', name: 'Gems', email: null, main: 1 },
  { code: 'swd2', name: 'One DXP', email: null },
  { code: 'swd3', name: 'The Edition', email: null },
  { code: 'swd4', name: 'Orchard', email: null },
  { code: 'swd5', name: 'Sky Arc', email: null },
  { code: 'swd6', name: 'Trump Tower', email: null },
];
export const dbNameFor = (code) => `${MAIN_DB}_${String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')}`;

export async function setupAccounts() {
  await qMain(`
    IF OBJECT_ID('nv.accounts') IS NULL CREATE TABLE nv.accounts (
      id INT IDENTITY(1,1) PRIMARY KEY, code NVARCHAR(40) NOT NULL UNIQUE, name NVARCHAR(200) NOT NULL, email NVARCHAR(200) NULL,
      db_name NVARCHAR(128) NOT NULL, is_main BIT NOT NULL DEFAULT 0, rank_no INT NOT NULL DEFAULT 0, is_active BIT NOT NULL DEFAULT 1,
      created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
    IF OBJECT_ID('nv.user_accounts') IS NULL CREATE TABLE nv.user_accounts (
      user_id INT NOT NULL, account_id INT NOT NULL, role NVARCHAR(20) NOT NULL DEFAULT 'viewer', company_id NVARCHAR(40) NULL,
      person_id NVARCHAR(40) NULL, is_active BIT NOT NULL DEFAULT 1, created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      PRIMARY KEY (user_id, account_id));
    IF COL_LENGTH('nv.user_accounts', 'projects_json') IS NULL ALTER TABLE nv.user_accounts ADD projects_json NVARCHAR(MAX) NULL;`);
  const [{ n }] = await qMain('SELECT COUNT(*) AS n FROM nv.accounts');
  if (!n) {
    let rank = 0;
    for (const a of SEED) {
      await qMain('INSERT INTO nv.accounts(code, name, email, db_name, is_main, rank_no) VALUES (@c, @n, @e, @d, @m, @r)',
        { c: a.code, n: a.name, e: a.email, d: a.main ? MAIN_DB : dbNameFor(a.code), m: a.main ? 1 : 0, r: rank++ });
    }
    // the users that exist today belong to the main account with their current role
    await qMain(`INSERT INTO nv.user_accounts(user_id, account_id, role, company_id, person_id, is_active)
      SELECT u.id, a.id, u.role, u.company_id, u.person_id, u.is_active FROM nv.app_users u CROSS JOIN nv.accounts a
      WHERE a.is_main=1 AND NOT EXISTS (SELECT 1 FROM nv.user_accounts x WHERE x.user_id=u.id AND x.account_id=a.id)`);
    console.log('Sites created: Gems (current data), One DXP, The Edition, Orchard, Sky Arc, Trump Tower');
  }
  // sites are named after their projects (they were first created with Novade's login names swd2 … swd6)
  for (const a of SEED) {
    await qMain(`UPDATE nv.accounts SET name=@n, email=NULL WHERE code=@c AND (name=code OR name='SmartWorldDevelopers' OR email LIKE '%ranjit.sarkar%')`,
      { c: a.code, n: a.name });
  }
  // upgrade every account database that already exists
  const accs = await qMain(`SELECT * FROM nv.accounts WHERE is_main=0 AND is_active=1`);
  for (const a of accs) {
    const [x] = await qMain('SELECT DB_ID(@d) AS id', { d: a.db_name });
    if (x.id) await migrateDb(a.db_name, { quiet: true }).catch((e) => console.error(`Upgrade of ${a.db_name} failed:`, e.message));
  }
}

const ready = new Set([MAIN_DB]);
/** create the account's database with the full schema the first time it is opened */
export async function ensureAccountDb(acc) {
  if (ready.has(acc.db_name)) return;
  const [x] = await qMain('SELECT DB_ID(@d) AS id', { d: acc.db_name });
  if (!x.id) {
    if (!/^[A-Za-z0-9_]+$/.test(acc.db_name)) throw new Error('Invalid database name');
    try {
      await qMain(`CREATE DATABASE [${acc.db_name}]`);
    } catch (e) {
      if (/permission denied/i.test(e.message)) {
        throw new Error(`The SQL login cannot create the database for ${acc.name}. A SQL Server admin must run: ALTER SERVER ROLE dbcreator ADD MEMBER [${process.env.DB_USER || 'novade_app'}]; then reopen the account (or Switch Account back to SmartWorldDevelopers).`);
      }
      throw e;
    }
    await migrateDb(acc.db_name, { fresh: true, quiet: true });
    console.log(`Account database ${acc.db_name} created for ${acc.name}`);
  }
  ready.add(acc.db_name);
}

/** accounts this user may open, with their role in each (main-account admins can open every account as admin) */
const memo = new Map();
export async function userAccounts(user) {
  const k = user.id; const hit = memo.get(k);
  if (hit && Date.now() - hit.at < 20000) return hit.rows;
  const rows = await qMain(`
    SELECT a.id, a.code, a.name, a.email, a.db_name, a.is_main, a.rank_no,
           COALESCE(ua.role, CASE WHEN sa.role='admin' THEN 'admin' END) AS role,
           COALESCE(ua.company_id, CASE WHEN a.is_main=1 THEN u.company_id END) AS company_id,
           COALESCE(ua.person_id, CASE WHEN a.is_main=1 THEN u.person_id END) AS person_id,
           CASE WHEN sa.user_id IS NOT NULL OR ua.role='admin' THEN NULL ELSE ua.projects_json END AS projects_json
      FROM nv.accounts a
      JOIN nv.app_users u ON u.id=@uid
      LEFT JOIN nv.user_accounts ua ON ua.account_id=a.id AND ua.user_id=u.id AND ua.is_active=1
      LEFT JOIN nv.user_accounts sa ON sa.user_id=u.id AND sa.role='admin' AND sa.is_active=1
           AND sa.account_id=(SELECT id FROM nv.accounts WHERE is_main=1)
     WHERE a.is_active=1 AND (ua.user_id IS NOT NULL OR sa.user_id IS NOT NULL)
     ORDER BY a.rank_no, a.id`, { uid: user.id });
  memo.set(k, { at: Date.now(), rows });
  return rows;
}
export const forgetUser = (id) => (id ? memo.delete(id) : memo.clear());

/** Express middleware: picks the account from the X-Account header and runs the request on its database */
export async function accountContext(req, res, next) {
  try {
    const accs = await userAccounts(req.user);
    const want = String(req.headers['x-account'] || req.query._acc || '');
    const acc = accs.find((a) => String(a.id) === want) || accs.find((a) => a.is_main) || accs[0];
    if (!acc) return res.status(403).json({ error: 'Your user has no access to any account' });
    await ensureAccountDb(acc);
    req.account = acc;
    // project rights: NULL = every project of the site; otherwise only the listed projects
    let allowed = null;
    try { const l = acc.projects_json ? JSON.parse(acc.projects_json) : null; if (Array.isArray(l)) allowed = new Set(l.map(String)); } catch { allowed = null; }
    req.allowedProjects = allowed;
    req.user = { ...req.user, role: acc.role, company_id: acc.company_id || null, person_id: acc.person_id || null };
    withDb(acc.db_name, next);
  } catch (e) { next(e); }
}

/* Express middleware: a user limited to some projects cannot open the others (URLs with a project or a record of one) */
const RECORD = { units: 'nv.units', forms: 'nv.forms', defects: 'nv.defects', cases: 'nv.cases' };
export async function projectGuard(req, res, next) {
  const allowed = req.allowedProjects;
  if (!allowed) return next();
  try {
    const deny = () => res.status(403).json({ error: 'You do not have access to this project' });
    let pid = null;
    const m = req.path.match(/^\/projects\/([^/?]+)/);
    if (m) pid = decodeURIComponent(m[1]);
    else if (req.query.project) pid = String(req.query.project);
    else {
      const r = req.path.match(/^\/(units|forms|defects|cases)\/([^/?]+)/);
      if (r && r[2] !== 'new') {
        const { q } = await import('./db.js');
        const [row] = await q(`SELECT project_id FROM ${RECORD[r[1]]} WHERE id=@id`, { id: decodeURIComponent(r[2]) });
        if (row) pid = row.project_id;
      }
    }
    if (pid && !allowed.has(String(pid))) return deny();
    next();
  } catch (e) { next(e); }
}
