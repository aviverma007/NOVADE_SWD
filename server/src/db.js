/* SQL Server access. Each Novade account (SmartWorldDevelopers, swd2 … swd6) has its own database, exactly like
   Novade keeps one database per account. The main database (DB_NAME) holds the sign-in users and the account list;
   q() runs on the database of the account chosen for the current request (see accountContext in index.js). */
import sql from 'mssql';
import { AsyncLocalStorage } from 'node:async_hooks';

export const MAIN_DB = process.env.DB_NAME || 'NOVADE_SWD';
const als = new AsyncLocalStorage();

const base = {
  server: process.env.DB_SERVER || 'localhost',
  port: Number(process.env.DB_PORT || 1433),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
  requestTimeout: 60000,
};

const pools = new Map();
export const currentDb = () => als.getStore()?.db || MAIN_DB;
/** run fn with every q() inside it going to database `db` */
export const withDb = (db, fn) => als.run({ db: db || MAIN_DB }, fn);

export function getPool(db = currentDb()) {
  if (!pools.has(db)) {
    const p = new sql.ConnectionPool({ ...base, database: db }).connect();
    p.catch(() => pools.delete(db));
    pools.set(db, p);
  }
  return pools.get(db);
}

async function run(db, text, params) {
  const pool = await getPool(db);
  const req = pool.request();
  for (const [k, v] of Object.entries(params || {})) req.input(k, v);
  const res = await req.query(text);
  return res.recordsets.length > 1 ? res.recordsets : res.recordset;
}
/** parameterised query on the current account's database: q('SELECT ... WHERE id=@id', { id }) */
export const q = (text, params = {}) => run(currentDb(), text, params);
/** query on the main database (users, accounts, e-mail outbox) */
export const qMain = (text, params = {}) => run(MAIN_DB, text, params);
/** query on a named database */
export const qOn = (db, text, params = {}) => run(db, text, params);
/** per-database cache key helper for module-level caches */
export const dbKey = () => currentDb();

export { sql };
