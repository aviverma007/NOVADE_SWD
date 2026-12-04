/* Email notifications (Novade sends these as push + email).
   Every message is stored in nv.email_outbox. When SMTP settings are present in .env it is sent with
   nodemailer; without them it stays "pending" and is sent automatically once SMTP is configured.

   .env keys:
     SMTP_HOST=smtp.office365.com   SMTP_PORT=587   SMTP_SECURE=false
     SMTP_USER=quality@company.com  SMTP_PASS="..." MAIL_FROM="SWD Quality <quality@company.com>"
     APP_URL=http://192.168.66.28:5055      (links in the emails)
     MAIL_ENABLED=true                       (set false to stop sending) */
import { qMain, q, dbKey } from './db.js';

let transport = null;
let transportTried = false;

export const mailConfigured = () => !!process.env.SMTP_HOST && process.env.MAIL_ENABLED !== 'false';

async function getTransport() {
  if (transport || transportTried) return transport;
  transportTried = true;
  try {
    const nodemailer = (await import('nodemailer')).default;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      tls: { rejectUnauthorized: process.env.SMTP_TLS_STRICT === 'true' },
    });
  } catch (e) {
    console.error('Email: nodemailer is not installed (run "npm install" in the server folder):', e.message);
  }
  return transport;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const appLink = (p) => `${(process.env.APP_URL || '').replace(/\/$/, '')}${p}`;

/** Novade-style notification body: title, message, details table and an "Open" button */
export function mailHtml(title, body, rows = [], link = '') {
  const tr = rows.filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#647E9B">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('');
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#333;max-width:620px">
    <div style="background:#2768AF;color:#fff;padding:12px 16px;font-size:16px;font-weight:600">SWD Quality</div>
    <div style="padding:16px;border:1px solid #e3e8ee;border-top:0">
      <div style="font-size:16px;font-weight:600;margin-bottom:8px">${esc(title)}</div>
      <div style="margin-bottom:12px">${esc(body)}</div>
      ${tr ? `<table style="border-collapse:collapse;margin-bottom:14px">${tr}</table>` : ''}
      ${link && process.env.APP_URL ? `<a href="${esc(appLink(link))}" style="display:inline-block;background:#2768AF;color:#fff;padding:8px 18px;border-radius:16px;text-decoration:none">Open</a>` : ''}
    </div>
    <div style="font-size:11px;color:#999;padding:8px 2px">This is an automatic message from SWD Quality.</div></div>`;
}

/** queue (and send when configured) one email to many recipients; never throws */
export async function queueEmail({ to, subject, html, kind, linkedId }) {
  try {
    const list = [...new Set((Array.isArray(to) ? to : String(to || '').split(/[;,]/))
      .map((x) => String(x || '').trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
    if (!list.length) return;
    const [row] = await qMain(`INSERT INTO nv.email_outbox(to_emails, subject, body_html, kind, linked_id, status)
      OUTPUT INSERTED.id VALUES (@to, @s, @h, @k, @l, 'pending')`,
    { to: list.join(';'), s: String(subject).slice(0, 400), h: html, k: kind || null, l: linkedId ? String(linkedId).slice(0, 60) : null });
    if (mailConfigured()) setImmediate(() => sendOne(row.id).catch(() => {}));
  } catch (e) { console.error('Email queue failed:', e.message); }
}

async function sendOne(id) {
  const t = await getTransport();
  if (!t) return;
  const [m] = await qMain(`SELECT id, to_emails, subject, body_html FROM nv.email_outbox WHERE id=@id AND status='pending'`, { id });
  if (!m) return;
  try {
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, bcc: m.to_emails.split(';'), subject: m.subject, html: m.body_html });
    await qMain(`UPDATE nv.email_outbox SET status='sent', sent_at=SYSUTCDATETIME(), error=NULL WHERE id=@id`, { id });
  } catch (e) {
    await qMain(`UPDATE nv.email_outbox SET status='failed', error=@e WHERE id=@id`, { id, e: String(e.message).slice(0, 1000) });
  }
}

/** send everything still pending (runs every 5 minutes while SMTP is configured) */
export async function flushOutbox() {
  if (!mailConfigured()) return;
  const rows = await qMain(`SELECT TOP 50 id FROM nv.email_outbox WHERE status='pending' OR (status='failed' AND created_at > DATEADD(day,-1,SYSUTCDATETIME())) ORDER BY id`);
  for (const r of rows) {
    await qMain(`UPDATE nv.email_outbox SET status='pending' WHERE id=@id`, { id: r.id });
    await sendOne(r.id);
  }
}

export function startMailer() {
  if (!mailConfigured()) { console.log('Email: SMTP not configured (emails are kept in nv.email_outbox until SMTP_HOST is set).'); return; }
  console.log(`Email: sending through ${process.env.SMTP_HOST}`);
  setTimeout(() => flushOutbox().catch(() => {}), 10000);
  setInterval(() => flushOutbox().catch(() => {}), 5 * 60000);
}

/* ---------- recipients: Novade assignee ids → e-mail addresses ---------- */
/** company id | p.<personId> | f.<flexGroupId>  →  emails of active people on the project */
export async function assigneeEmails(ids, projectId) {
  const list = [...new Set(String(Array.isArray(ids) ? ids.join('|') : ids || '').split('|').filter(Boolean))];
  if (!list.length) return [];
  const people = await peopleOnProject(projectId);
  const out = new Set();
  for (const id of list) {
    if (id.startsWith('p.')) people.filter((p) => p.id === id.slice(2)).forEach((p) => out.add(p.email));
    else if (id.startsWith('f.')) people.filter((p) => p.groups.includes(id.slice(2))).forEach((p) => out.add(p.email));
    else people.filter((p) => p.company === id).forEach((p) => out.add(p.email));
  }
  return [...out].filter(Boolean);
}

const peopleCache = new Map();
async function allPeople() {
  const hit = peopleCache.get(dbKey());
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.rows;
  const raw = await q(`SELECT data_json FROM nv.raw_records WHERE table_name='novaderesources.people'`);
  const rows = raw.map((r) => { try { return JSON.parse(r.data_json); } catch { return null; } }).filter(Boolean)
    .map((x) => ({ id: x.id, name: x.name, username: x.username || x.name, email: x.email || '', company: x.companyid || '',
      groups: String(x.flexgroupids || '').split('|').filter(Boolean), projects: String(x.projectids || '').split('|'),
      active: !Number(x.delisted || 0) && !!x.userid }));   // Novade notifies people who have a login
  peopleCache.set(dbKey(), { at: Date.now(), rows });
  return rows;
}
export async function peopleOnProject(projectId) {
  return (await allPeople()).filter((p) => p.active && p.email && (!projectId || p.projects.includes(projectId)));
}
/** e-mails of people by display/user name (Novade stores names in owner / lodgedby) */
export async function emailsByNames(names, projectId) {
  const set = new Set(String(Array.isArray(names) ? names.join('|') : names || '').split('|').map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (!set.size) return [];
  return (await peopleOnProject(projectId)).filter((p) => set.has(String(p.username).toLowerCase()) || set.has(String(p.name).toLowerCase())).map((p) => p.email);
}
