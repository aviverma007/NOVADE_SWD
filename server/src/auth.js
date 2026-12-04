import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { q, qMain } from './db.js';

const SECRET = process.env.JWT_SECRET || 'change-me';
export const ROLES = ['viewer', 'contractor', 'engineer', 'admin'];

export function sign(user) {
  return jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role, company_id: user.company_id,
    person_id: user.person_id, mcp: user.must_change_password ? 1 : 0 }, SECRET, { expiresIn: '12h' });
}

export function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  try {
    req.user = jwt.verify(token, SECRET);
    // first login with the shared password: only allow changing it
    if (req.user.mcp && !['/api/auth/password', '/api/auth/me'].includes(req.originalUrl.split('?')[0]))
      return res.status(403).json({ error: 'Please change your password first', mustChangePassword: true });
    next();
  } catch {
    res.status(401).json({ error: 'Session expired' });
  }
}

/** allow roles at or above the given level */
export const requireRole = (min) => (req, res, next) =>
  ROLES.indexOf(req.user?.role) >= ROLES.indexOf(min) ? next() : res.status(403).json({ error: 'Not allowed' });

/** create the first admin from env on an empty app_users table */
export async function seedAdmin() {
  const [{ n }] = await qMain('SELECT COUNT(*) AS n FROM nv.app_users');
  if (n > 0) return;
  const email = process.env.ADMIN_EMAIL, pwd = process.env.ADMIN_PASSWORD;
  if (!email || !pwd) {
    console.warn('No app users yet: set ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin.');
    return;
  }
  await qMain(`INSERT INTO nv.app_users(email, name, password_hash, role) VALUES (@email, @name, @hash, 'admin')`,
    { email, name: process.env.ADMIN_NAME || 'Administrator', hash: await bcrypt.hash(pwd, 10) });
  console.log(`Created admin user ${email}`);
}

export async function audit(req, action, entity, entityId, detail) {
  try {
    await q(`INSERT INTO nv.audit_log(app_user_id, user_name, action, entity, entity_id, detail) VALUES (@u,@n,@a,@e,@i,@d)`,
      { u: req.user?.id ?? null, n: req.user?.name ?? null, a: action, e: entity, i: entityId == null ? null : String(entityId),
        d: detail == null ? null : JSON.stringify(detail) });
  } catch (e) { console.error('audit failed', e.message); }
}
