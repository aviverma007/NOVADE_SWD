/* Short-lived cache of GET responses, per account database and user.
   Screens open instantly when you go back to them; any change (POST/PUT/DELETE) in an account clears that
   account's cache, and entries expire after TTL so data imported from Novade shows up within a minute. */
import { currentDb } from './db.js';

const TTL = Number(process.env.API_CACHE_MS || 60000);
const MAX = 400;
const store = new Map();                       // key -> { at, body }
const SKIP = /^\/(accounts|auth|public|files|uploads)|download|export|photo|signature|\/file\b/i;

const clearDb = (db) => { for (const k of store.keys()) if (k.startsWith(`${db}|`)) store.delete(k); };
export const clearApiCache = (db) => (db ? clearDb(db) : store.clear());

export function apiCache(req, res, next) {
  const db = currentDb();
  if (req.method !== 'GET') {
    res.on('finish', () => { if (res.statusCode < 400) clearDb(db); });
    return next();
  }
  if (TTL <= 0 || SKIP.test(req.path) || req.headers['cache-control'] === 'no-cache') return next();
  const key = `${db}|${req.user?.id || ''}|${req.originalUrl}`;
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < TTL) {
    res.set('X-Cache', 'HIT');
    return res.json(hit.body);
  }
  const json = res.json.bind(res);
  res.json = (body) => {
    const big = Array.isArray(body) ? body.length > 20000 : Array.isArray(body?.rows) && body.rows.length > 20000;
    if (res.statusCode === 200 && !big) {
      if (store.size >= MAX) store.delete(store.keys().next().value);
      store.set(key, { at: Date.now(), body });
    }
    return json(body);
  };
  return next();
}
