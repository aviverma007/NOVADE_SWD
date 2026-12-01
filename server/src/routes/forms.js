import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q } from '../db.js';
import { requireRole, audit } from '../auth.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });

/* a field belongs to the step where it is filled: no state_ids = filled by the raiser (draft),
   otherwise only while the form sits in one of the listed states */
const IN_STEP = `((@stateId IS NULL AND f.state_ids IS NULL)
                 OR (@stateId IS NOT NULL AND '|' + f.state_ids + '|' LIKE '%|' + @stateId + '|%'))`;

async function currentStateId(form) {
  if (form.status_no <= 0) return null;
  const [s] = await q('SELECT TOP 1 id FROM nv.workflow_states WHERE template_id=@tpl AND status_no=@s',
    { tpl: form.template_id, s: form.status_no });
  return s?.id || null;
}

/* ---------- dynamic dropdowns ----------
   Novade builds some select lists with scripts. The two patterns in use are resolved here:
   - company list of the project (getAllCompanyOptions / novaderesources.companies)
   - users of the company chosen in another field (Forms.getValue("Fxx") + novaderesources.people) */
const isDynamic = (f) => /^\s*=/.test(f.select_options || '');

async function resolveDynamic(form, fields, values) {
  const out = {};
  for (const f of fields.filter(isDynamic)) {
    const src = f.select_options;
    if (/novaderesources\.people|System\.users/i.test(src)) {
      const ref = (src.match(/getValue\(\s*["'](F\d+)["']\s*\)/) || [])[1];
      const company = ref ? values[ref] : null;
      out[f.name] = company ? await q(`SELECT p.id AS value, p.name AS label FROM nv.people p
          WHERE p.company_id=@c AND p.delisted=0 ORDER BY p.name`, { c: company }) : [];
      out[f.name].dependsOn = ref || null;
    } else if (/compan/i.test(src)) {
      out[f.name] = await q(`SELECT c.id AS value, c.name AS label FROM nv.companies c
          WHERE EXISTS (SELECT 1 FROM nv.project_links l WHERE l.entity='company' AND l.entity_id=c.id AND l.project_id=@p)
          ORDER BY c.name`, { p: form.project_id || '' });
    } else out[f.name] = [];
  }
  // dependsOn is lost in JSON for arrays; send as separate map
  return { options: out, depends: Object.fromEntries(Object.entries(out).filter(([, v]) => v.dependsOn).map(([k, v]) => [k, v.dependsOn])) };
}

/* formula defaults used by templates: = form.name, =Date.today(), =Date.now(), =User.getName(), project name */
function evalDefault(expr, ctx) {
  const e = String(expr).replace(/^\s*=\s*/, '').trim();
  if (/^form\.name$/i.test(e)) return ctx.formNo;
  if (/^Date\.today\(\)$/i.test(e)) { const d = new Date(); d.setHours(0, 0, 0, 0); return String(d.getTime()); }
  if (/^Date\.now\(\)$/i.test(e)) return String(Date.now());
  if (/^User\.getName\(\)$/i.test(e)) return ctx.userName;
  if (/publicprojects/i.test(e)) return ctx.projectName;
  return null;
}

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');

/* ---------- list ---------- */
r.get('/forms', wrap(async (req, res) => {
  const { project = '', template = '', group = '', state = '', search = '', company = '',
          from = '', to = '', page = 1, size = 50 } = req.query;
  const p = { project, template, group, search: `%${search}%`, company, from: from || null, to: to || null,
              off: (Number(page) - 1) * Number(size), size: Math.min(500, Number(size)) };
  const stateSql = {
    draft: 'AND status_no = 0', open: 'AND status_no > 0 AND is_closed = 0', closed: 'AND is_closed = 1',
    rejected: 'AND status_no < 0',
  }[state] || '';
  const where = `(@project='' OR project_id=@project) AND (@template='' OR template_id=@template)
                 AND (@group='' OR template_group=@group) AND (@company='' OR owner_company=@company)
                 AND (@from IS NULL OR created_at >= @from) AND (@to IS NULL OR created_at < DATEADD(day,1,@to))
                 AND (form_no LIKE @search OR template_name LIKE @search OR unit_name LIKE @search
                      OR block LIKE @search OR owner_company LIKE @search OR owner_name LIKE @search) ${stateSql}`;
  const [rows, [{ total }]] = await q(`
    SELECT id, form_no, project_id, project_name, template_id, template_name, template_group, unit_id, unit_name,
           block, level, status_no, status_name, next_action, is_closed, owner_name, owner_company, created_at, updated_at
    FROM nv.v_forms WHERE ${where}
    ORDER BY created_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.v_forms WHERE ${where};`, p);
  res.json({ rows, total });
}));

/* ---------- detail ---------- */
async function loadForm(id) {
  const [form] = await q('SELECT v.*, f.values_json, f.is_frozen, f.counter, f.geo, f.address, f.priority FROM nv.forms f JOIN nv.v_forms v ON v.id=f.id WHERE f.id=@id', { id });
  if (!form) throw httpErr(404, 'Form not found');
  return form;
}

r.get('/forms/:id', wrap(async (req, res) => {
  const id = req.params.id;
  const form = await loadForm(id);
  delete form.values_json;
  const [fields, states, values, history, files] = await q(`
    SELECT id, name, label, field_type, select_options, default_value, rank_no, is_mandatory, is_hidden, state_ids
    FROM nv.template_fields WHERE template_id=@tpl ORDER BY rank_no;
    SELECT id, status_no, name, next_action, requires_signature, due_days
    FROM nv.workflow_states WHERE template_id=@tpl ORDER BY status_no;
    SELECT field_name, value FROM nv.form_values WHERE form_id=@id;
    SELECT id, seq, status_no, state_name, staff, acted_at, action, note,
           CASE WHEN signature_png IS NULL THEN 0 ELSE 1 END AS has_signature
    FROM nv.form_history WHERE form_id=@id ORDER BY seq;
    SELECT id, name, mime, size_bytes, created_at,
           CASE WHEN CHARINDEX(':', linked_id) > 0 THEN SUBSTRING(linked_id, CHARINDEX(':', linked_id) + 1, 20) END AS field,
           CASE WHEN local_path IS NULL THEN 0 ELSE 1 END AS is_local
    FROM nv.files WHERE linked_id=@id OR linked_id LIKE @id + ':%' ORDER BY created_at;`, { id, tpl: form.template_id });
  form.current_state_id = await currentStateId(form);
  const vals = Object.fromEntries(values.map((v) => [v.field_name, v.value]));
  const dyn = await resolveDynamic(form, fields, vals);
  res.json({ form, fields, states, values: vals, history, files, dynamic: dyn.options, dynamicDepends: dyn.depends,
             novadeFileUrl: process.env.NOVADE_FILE_URL || 'https://s1.novade.net/v2/downloadfile?id=' });
}));

/* re-resolve dynamic dropdowns for unsaved values (e.g. contractor changed -> its users) */
r.post('/forms/:id/options', wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  const fields = await q('SELECT name, select_options FROM nv.template_fields WHERE template_id=@tpl', { tpl: form.template_id });
  const dyn = await resolveDynamic(form, fields, req.body?.values || {});
  res.json(dyn.options);
}));

/* ---------- photos / attachments ---------- */
r.post('/forms/:id/files', requireRole('contractor'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.is_closed) throw httpErr(409, 'Form is closed');
  const { field, name = 'photo.jpg', mime = 'image/jpeg', data } = req.body || {};
  if (!field || !data) throw httpErr(400, 'field and data are required');
  const buf = Buffer.from(String(data).replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (buf.length > 8 * 1024 * 1024) throw httpErr(413, 'File too large (max 8 MB)');
  const id = crypto.randomBytes(16).toString('hex').toUpperCase();
  const dir = path.join(UPLOAD_DIR, form.id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(name) || '.jpg').slice(0, 8).replace(/[^.\w]/g, '');
  const file = path.join(dir, id + ext);
  fs.writeFileSync(file, buf);
  await q(`INSERT INTO nv.files(id, name, mime, linked_table, linked_id, owner, size_bytes, created_at, local_path)
           VALUES (@id, @name, @mime, 'Forms.forms', @link, @owner, @size, SYSUTCDATETIME(), @path)`,
    { id, name: String(name).slice(0, 300), mime: String(mime).slice(0, 100), link: `${form.id}:${field}`,
      owner: req.user.name, size: buf.length, path: file });
  await audit(req, 'file.upload', 'form', form.id, { field, id });
  res.status(201).json({ id });
}));

r.get('/files/:id', wrap(async (req, res) => {
  const [f] = await q('SELECT name, mime, local_path FROM nv.files WHERE id=@id', { id: req.params.id });
  if (!f) return res.status(404).end();
  if (f.local_path && fs.existsSync(f.local_path)) return res.type(f.mime || 'application/octet-stream').sendFile(f.local_path);
  res.status(404).json({ error: 'File is stored on Novade' });
}));

r.delete('/files/:id', requireRole('contractor'), wrap(async (req, res) => {
  const [f] = await q('SELECT local_path FROM nv.files WHERE id=@id AND local_path IS NOT NULL', { id: req.params.id });
  if (!f) return res.status(404).json({ error: 'Only files uploaded in this app can be removed' });
  await q('DELETE FROM nv.files WHERE id=@id', { id: req.params.id });
  try { fs.unlinkSync(f.local_path); } catch { /* already gone */ }
  await audit(req, 'file.delete', 'file', req.params.id);
  res.json({ ok: true });
}));

r.get('/forms/:id/history/:hid/signature', wrap(async (req, res) => {
  const [h] = await q('SELECT signature_png FROM nv.form_history WHERE form_id=@id AND id=@hid',
    { id: req.params.id, hid: Number(req.params.hid) });
  if (!h?.signature_png) return res.status(404).end();
  const b64 = h.signature_png.replace(/^data:image\/\w+;base64,/, '');
  res.type('png').send(Buffer.from(b64, 'base64'));
}));

/* ---------- create ---------- */
r.post('/forms', requireRole('contractor'), wrap(async (req, res) => {
  const { template_id, unit_id } = req.body || {};
  const [tpl] = await q('SELECT * FROM nv.templates WHERE id=@id AND is_active=1', { id: template_id || '' });
  if (!tpl) throw httpErr(400, 'Unknown template');
  const [unit] = await q('SELECT id, project_id FROM nv.units WHERE id=@id', { id: unit_id || '' });
  if (!unit) throw httpErr(400, 'Unknown unit');

  // next running number per template, e.g. WIR-CPC-0005
  const [{ counter }] = await q(`UPDATE nv.templates SET counter = counter + 1 OUTPUT inserted.counter WHERE id=@id`,
    { id: tpl.id });
  const formNo = `${tpl.prefix || 'F'}-${String(counter).padStart(4, '0')}`;
  const id = crypto.randomBytes(15).toString('hex').toUpperCase();
  const defaults = await q(`SELECT name, default_value FROM nv.template_fields
                            WHERE template_id=@tpl AND default_value IS NOT NULL`, { tpl: tpl.id });
  const [proj] = await q('SELECT name FROM nv.projects WHERE id=@id', { id: unit.project_id });
  const ctx = { formNo, userName: req.user.name, projectName: proj?.name };
  const values = {};
  for (const d of defaults) {
    const v = /^\s*=/.test(d.default_value) ? evalDefault(d.default_value, ctx) : d.default_value;
    if (v != null && v !== '') values[d.name] = v;
  }
  await q(`INSERT INTO nv.forms(id, project_id, template_id, unit_id, linked_table, name, status_no, created_at,
                                updated_at, owner_name, owner_company_id, counter, values_json, source)
           VALUES (@id, @project, @tpl, @unit, 'novadetrack.units', @no, 0, SYSUTCDATETIME(), SYSUTCDATETIME(),
                   @owner, @company, @counter, @vals, 'app')`,
    { id, project: unit.project_id, tpl: tpl.id, unit: unit.id, no: formNo, owner: req.user.name,
      company: req.user.company_id || null, counter: String(counter), vals: JSON.stringify(values) });
  for (const [k, v] of Object.entries(values))
    await q('INSERT INTO nv.form_values(form_id, field_name, value) VALUES (@id,@k,@v)', { id, k, v });
  await audit(req, 'form.create', 'form', id, { template: tpl.id, unit: unit.id });
  res.status(201).json({ id, form_no: formNo });
}));

/* ---------- save values ---------- */
r.put('/forms/:id/values', requireRole('contractor'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.is_frozen || form.is_closed) throw httpErr(409, 'Form is closed and cannot be edited');
  const incoming = req.body?.values || {};
  const fields = await q(`SELECT f.name FROM nv.template_fields f WHERE f.template_id=@tpl AND ${IN_STEP}`,
    { tpl: form.template_id, stateId: await currentStateId(form) });
  const allowed = new Set(fields.map((f) => f.name));
  const merged = { ...(JSON.parse(form.values_json || '{}')) };
  for (const [k, v] of Object.entries(incoming)) {
    if (!allowed.has(k)) continue;
    merged[k] = v;
    await q(`MERGE nv.form_values AS t USING (SELECT @id AS form_id, @k AS field_name) s
             ON t.form_id=s.form_id AND t.field_name=s.field_name
             WHEN MATCHED THEN UPDATE SET value=@v
             WHEN NOT MATCHED THEN INSERT(form_id, field_name, value) VALUES (@id,@k,@v);`,
      { id: form.id, k, v: v == null ? null : String(v) });
  }
  await q('UPDATE nv.forms SET values_json=@j, updated_at=SYSUTCDATETIME() WHERE id=@id',
    { id: form.id, j: JSON.stringify(merged) });
  await audit(req, 'form.save', 'form', form.id, Object.keys(incoming));
  res.json({ ok: true });
}));

/* ---------- workflow ---------- */
async function nextState(form) {
  const states = await q('SELECT * FROM nv.workflow_states WHERE template_id=@tpl ORDER BY status_no',
    { tpl: form.template_id });
  const [rule] = await q(`SELECT TOP 1 default_next_state_no FROM nv.workflow_rules
                          WHERE template_id=@tpl AND state_no=@s AND default_next_state_no IS NOT NULL`,
    { tpl: form.template_id, s: form.status_no });
  if (rule) return states.find((s) => s.status_no === rule.default_next_state_no) || null;
  return states.find((s) => s.status_no > Math.max(0, form.status_no)) || null;
}

async function missingMandatory(form) {
  return q(`SELECT f.label FROM nv.template_fields f
            LEFT JOIN nv.form_values v ON v.form_id=@id AND v.field_name=f.name
            WHERE f.template_id=@tpl AND f.is_mandatory=1 AND f.is_hidden=0 AND ${IN_STEP}
              AND f.field_type NOT IN ('header','label','button','photo','signature','formula')
              AND (v.value IS NULL OR LTRIM(RTRIM(v.value))='')`,
  { id: form.id, tpl: form.template_id, stateId: await currentStateId(form) });
}

async function addHistory(form, req, statusNo, stateName, action) {
  const [{ seq }] = await q('SELECT ISNULL(MAX(seq),0)+1 AS seq FROM nv.form_history WHERE form_id=@id', { id: form.id });
  await q(`INSERT INTO nv.form_history(form_id, seq, status_no, state_name, staff, acted_at, action, note, signature_png)
           VALUES (@id,@seq,@st,@name,@staff,SYSUTCDATETIME(),@action,@note,@sig)`,
    { id: form.id, seq, st: statusNo, name: stateName, staff: req.user.name, action,
      note: req.body?.note || null, sig: req.body?.signature || null });
}

// submit (from draft) or approve (move to the next state)
r.post('/forms/:id/advance', requireRole('contractor'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.is_closed) throw httpErr(409, 'Form is already closed');
  if (form.status_no > 0 && !['engineer', 'admin'].includes(req.user.role))
    throw httpErr(403, 'Only engineers can approve');
  const missing = await missingMandatory(form);
  if (missing.length) throw httpErr(400, `Fill mandatory fields: ${missing.map((m) => m.label).join(', ')}`);
  const next = await nextState(form);
  if (!next) throw httpErr(409, 'No further workflow state');
  if (next.requires_signature && !req.body?.signature) throw httpErr(400, 'Signature required for this step');
  await q('UPDATE nv.forms SET status_no=@s, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: form.id, s: next.status_no });
  await addHistory(form, req, next.status_no, next.name, form.status_no <= 0 ? 'submit' : 'approve');
  await audit(req, 'form.advance', 'form', form.id, { from: form.status_no, to: next.status_no });
  res.json({ ok: true, status_no: next.status_no, status_name: next.name });
}));

// reject: send back to draft so the contractor can correct and resubmit
r.post('/forms/:id/reject', requireRole('engineer'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.status_no <= 0) throw httpErr(409, 'Form is not under review');
  if (!req.body?.note) throw httpErr(400, 'A rejection comment is required');
  await q('UPDATE nv.forms SET status_no=0, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: form.id });
  await addHistory(form, req, 0, `Sent back from "${form.status_name}"`, 'reject');
  await audit(req, 'form.reject', 'form', form.id, { from: form.status_no });
  res.json({ ok: true });
}));

r.delete('/forms/:id', requireRole('admin'), wrap(async (req, res) => {
  await q('UPDATE nv.forms SET is_deleted=1, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: req.params.id });
  await audit(req, 'form.delete', 'form', req.params.id);
  res.json({ ok: true });
}));

export default r;
