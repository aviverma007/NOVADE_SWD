import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q, qMain } from '../db.js';
import { forgetUser } from '../accounts.js';
import { requireRole, audit, ROLES } from '../auth.js';
import { queueEmail, mailHtml, mailConfigured, flushOutbox } from '../mail.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
r.use(requireRole('admin'));

r.get('/users', wrap(async (_req, res) => {
  res.json(await qMain(`SELECT u.id, u.email, u.name, u.role, u.is_active, u.last_login_at, u.created_at, u.must_change_password,
                           c.name AS company, p.name AS person_name,
                           STUFF((SELECT ', ' + g.name FROM nv.group_members gm JOIN nv.flex_groups g ON g.id=gm.group_id
                                  WHERE gm.person_id=u.person_id FOR XML PATH('')),1,2,'') AS approval_groups
                    FROM nv.app_users u LEFT JOIN nv.companies c ON c.id=u.company_id
                    LEFT JOIN nv.people p ON p.id=u.person_id ORDER BY u.name`));
}));

r.post('/users', wrap(async (req, res) => {
  const { email, name, password, role = 'viewer', company_id = null, person_id = null } = req.body || {};
  if (!email || !name || !password || password.length < 8)
    return res.status(400).json({ error: 'Name, email and a password of 8+ characters are required' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  const [exists] = await qMain('SELECT id FROM nv.app_users WHERE email=@email', { email });
  if (exists) return res.status(409).json({ error: 'Email already exists' });
  // link to the Novade person with the same email so approval groups apply
  const [person] = person_id ? [{ id: person_id }] : await qMain('SELECT TOP 1 id FROM nv.people WHERE LOWER(email)=LOWER(@email)', { email });
  const [u] = await qMain(`INSERT INTO nv.app_users(email, name, password_hash, role, company_id, person_id, must_change_password)
                       OUTPUT inserted.id VALUES (@email,@name,@h,@role,@company,@person,1)`,
    { email, name, h: await bcrypt.hash(password, 10), role, company: company_id || null, person: person?.id || null });
  await qMain(`INSERT INTO nv.user_accounts(user_id, account_id, role, company_id, person_id) SELECT @u, id, @role, @c, @p FROM nv.accounts WHERE is_main=1`,
    { u: u.id, role, c: company_id || null, p: person?.id || null });
  await audit(req, 'user.create', 'app_user', u.id, { email, role });
  res.status(201).json({ id: u.id });
}));

r.put('/users/:id', wrap(async (req, res) => {
  const { role, is_active, password, company_id } = req.body || {};
  const id = Number(req.params.id);
  if (role !== undefined) {
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
    await qMain('UPDATE nv.app_users SET role=@role WHERE id=@id', { id, role });
    await qMain('UPDATE nv.user_accounts SET role=@role WHERE user_id=@id AND account_id=(SELECT id FROM nv.accounts WHERE is_main=1)', { id, role });
  }
  if (is_active !== undefined) await qMain('UPDATE nv.app_users SET is_active=@a WHERE id=@id', { id, a: is_active ? 1 : 0 });
  if (company_id !== undefined) {
    await qMain('UPDATE nv.app_users SET company_id=@c WHERE id=@id', { id, c: company_id || null });
    await qMain('UPDATE nv.user_accounts SET company_id=@c WHERE user_id=@id AND account_id=(SELECT id FROM nv.accounts WHERE is_main=1)', { id, c: company_id || null });
  }
  if (password) {
    if (password.length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' });
    await qMain('UPDATE nv.app_users SET password_hash=@h, must_change_password=1 WHERE id=@id', { id, h: await bcrypt.hash(password, 10) });
  }
  forgetUser(id);
  await audit(req, 'user.update', 'app_user', id, { role, is_active, company_id, password: !!password });
  res.json({ ok: true });
}));

r.get('/audit', wrap(async (_req, res) => {
  res.json(await q(`SELECT TOP 300 a.*, COALESCE(a.user_name, u.name) AS user_name FROM nv.audit_log a
                    LEFT JOIN nv.app_users u ON u.id=a.app_user_id ORDER BY a.id DESC`));
}));

r.get('/import-log', wrap(async (_req, res) => {
  res.json(await q('SELECT * FROM nv.import_log ORDER BY id'));
}));

/* e-mail notifications: outbox, test message, resend */
r.get('/email', wrap(async (_req, res) => {
  const rows = await qMain(`SELECT TOP 300 id, to_emails, subject, kind, status, error, created_at, sent_at FROM nv.email_outbox ORDER BY id DESC`);
  const [counts] = await qMain(`SELECT SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) AS sent,
    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed FROM nv.email_outbox`);
  res.json({ configured: mailConfigured(), host: process.env.SMTP_HOST || '', from: process.env.MAIL_FROM || process.env.SMTP_USER || '', counts, rows });
}));
r.post('/email/test', wrap(async (req, res) => {
  const to = String(req.body?.to || req.user.email || '').trim();
  await queueEmail({ to, subject: 'SWD Quality test email', kind: 'test', html: mailHtml('Test email', 'If you can read this, e-mail notifications are working.') });
  res.json({ ok: true, configured: mailConfigured() });
}));
r.post('/email/flush', wrap(async (_req, res) => { await flushOutbox(); res.json({ ok: true }); }));

export default r;
