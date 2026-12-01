import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q } from '../db.js';
import { sign, requireAuth } from '../auth.js';

const r = Router();

r.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const [u] = await q('SELECT * FROM nv.app_users WHERE email=@email AND is_active=1', { email });
    if (!u || !(await bcrypt.compare(password, u.password_hash)))
      return res.status(401).json({ error: 'Invalid email or password' });
    await q('UPDATE nv.app_users SET last_login_at=SYSUTCDATETIME() WHERE id=@id', { id: u.id });
    res.json({ token: sign(u), user: { id: u.id, email: u.email, name: u.name, role: u.role } });
  } catch (e) { next(e); }
});

r.get('/me', requireAuth, (req, res) => res.json(req.user));

r.post('/password', requireAuth, async (req, res, next) => {
  try {
    const { current, next: nw } = req.body || {};
    if (!nw || nw.length < 8) return res.status(400).json({ error: 'New password must be 8+ characters' });
    const [u] = await q('SELECT password_hash FROM nv.app_users WHERE id=@id', { id: req.user.id });
    if (!u || !(await bcrypt.compare(current || '', u.password_hash)))
      return res.status(400).json({ error: 'Current password is wrong' });
    await q('UPDATE nv.app_users SET password_hash=@h WHERE id=@id', { id: req.user.id, h: await bcrypt.hash(nw, 10) });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default r;
