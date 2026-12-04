import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q } from '../db.js';
import { requireRole, audit } from '../auth.js';
import { queueEmail, mailHtml } from '../mail.js';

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

/* ---------- who may act (Novade rules) ----------
   While a form sits in a workflow state, Novade allows only that state's "staff" for the form's project:
   members of the listed approval groups, the named people, or the initiator (whoever raised the form).
   Drafts can be worked on by the initiator. Admins can always act. If Novade defined nobody for this
   project/state, we fall back to roles (engineers approve, contractors submit). */
const ACTOR_SQL = `
  EXISTS (SELECT 1 FROM nv.step_approvers a WHERE a.state_id = ws.id AND a.project_id = f.project_id AND (
       (a.kind = 'group' AND EXISTS (SELECT 1 FROM nv.group_members gm WHERE gm.group_id = a.value AND gm.person_id = @pid))
    OR (a.kind = 'person' AND (a.value = @pname OR a.value = @uname))
    OR (a.kind = 'initiator' AND ${'' /* raised by me or my company */}(f.owner_company_id = @cid OR '|' + f.owner_raw + '|' LIKE '%|' + @pname + '|%' OR f.owner_name = @uname))))`;
const INITIATOR_SQL = `(f.owner_company_id = @cid OR f.owner_name = @uname OR '|' + ISNULL(f.owner_raw,'') + '|' LIKE '%|' + @pname + '|%')`;

async function actorParams(user) {
  const [p] = user.person_id ? await q('SELECT name, username FROM nv.people WHERE id=@id', { id: user.person_id }) : [];
  return { pid: user.person_id || '#', pname: p?.name || user.name || '#', uname: user.name || '#', cid: user.company_id || '#' };
}

/** returns { allowed, reason } for acting on the form in its current state */
async function canAct(form, user) {
  if (user.role === 'admin') return { allowed: true, reason: 'admin' };
  if (form.is_closed) return { allowed: false, reason: 'closed' };
  const p = await actorParams(user);
  if (form.status_no <= 0) {
    const [own] = await q(`SELECT 1 AS ok FROM nv.forms f WHERE f.id=@id AND ${INITIATOR_SQL}`, { id: form.id, ...p });
    if (own || user.role === 'engineer') return { allowed: true, reason: own ? 'initiator' : 'role' };
    return { allowed: false, reason: 'Only the contractor who raised this form can submit it' };
  }
  const [defined] = await q(`SELECT COUNT(*) AS n FROM nv.workflow_states ws JOIN nv.step_approvers a ON a.state_id=ws.id
                             WHERE ws.template_id=@tpl AND ws.status_no=@s AND a.project_id=@proj`,
    { tpl: form.template_id, s: form.status_no, proj: form.project_id || '' });
  if (!defined.n) return user.role === 'engineer' ? { allowed: true, reason: 'role' } : { allowed: false, reason: 'Only engineers can act on this step' };
  const [ok] = await q(`SELECT 1 AS ok FROM nv.forms f JOIN nv.workflow_states ws ON ws.template_id=f.template_id AND ws.status_no=f.status_no
                        WHERE f.id=@id AND ${ACTOR_SQL}`, { id: form.id, ...p });
  return ok ? { allowed: true, reason: 'approver' } : { allowed: false, reason: `Waiting for: ${form.next_action || 'the assigned approvers'}` };
}

/* who is expected to act now (for display) */
async function currentApprovers(form) {
  if (form.status_no <= 0 || form.is_closed) return [];
  return q(`SELECT a.kind, a.value, COALESCE(g.name, a.value) AS label,
                   (SELECT COUNT(*) FROM nv.group_members gm WHERE gm.group_id=a.value) AS members
            FROM nv.workflow_states ws JOIN nv.step_approvers a ON a.state_id=ws.id AND a.project_id=@proj
            LEFT JOIN nv.flex_groups g ON a.kind='group' AND g.id=a.value
            WHERE ws.template_id=@tpl AND ws.status_no=@s`,
  { tpl: form.template_id, s: form.status_no, proj: form.project_id || '' });
}

/* ---------- my actions: forms waiting for me ---------- */
r.get('/my-actions', wrap(async (req, res) => {
  const p = await actorParams(req.user);
  const { project = '' } = req.query;
  const rows = await q(`
    SELECT TOP 1000 v.id, v.form_no, v.project_id, v.project_name, v.template_name, v.template_group, v.unit_id, v.unit_name,
           v.block, v.level, v.status_no, v.status_name, v.next_action, v.is_closed, v.owner_company, v.owner_name,
           v.created_at, v.updated_at, CASE WHEN v.status_no <= 0 THEN 'draft' ELSE 'approve' END AS kind
    FROM nv.v_forms v JOIN nv.forms f ON f.id = v.id
    LEFT JOIN nv.workflow_states ws ON ws.template_id = f.template_id AND ws.status_no = f.status_no
    WHERE v.is_closed = 0 AND (@project = '' OR v.project_id = @project)
      AND ( (f.status_no > 0 AND ${ACTOR_SQL})
         OR (f.status_no <= 0 AND f.source = 'app' AND ${INITIATOR_SQL}) )
    ORDER BY v.updated_at DESC`, { ...p, project });
  res.json(rows);
}));

/* ---------- list ---------- */
r.get('/forms', wrap(async (req, res) => {
  const { project = '', template = '', group = '', state = '', search = '', company = '',
          from = '', to = '', page = 1, size = 50, archived = '0', sort = '' } = req.query;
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
                      OR block LIKE @search OR owner_company LIKE @search OR owner_name LIKE @search) ${stateSql}
                 AND is_archived = ${archived === '1' ? 1 : 0}`;
  const order = { name: 'form_no', cluster: 'block', floor: 'level', plot: 'unit_name', template: 'template_name', status: 'status_name', created: 'created_at', submitted: 'updated_at' };
  if (req.query.ids === '1') return res.json((await q(`SELECT TOP 20000 id FROM nv.v_forms WHERE ${where} ORDER BY created_at DESC`, p)).map((x) => x.id));
  const [sc, sd] = String(sort).split(':');
  const orderBy = order[sc] ? `${order[sc]} ${sd === 'desc' ? 'DESC' : 'ASC'}` : 'created_at DESC';
  const [rows, [{ total }]] = await q(`
    SELECT id, form_no, project_id, project_name, template_id, template_name, template_group, unit_id, unit_name,
           block, level, status_no, status_name, next_action, is_closed, owner_name, owner_company, created_at, updated_at,
           (SELECT MIN(h.acted_at) FROM nv.form_history h WHERE h.form_id = v_forms.id AND (h.action IS NULL OR h.action='submit')) AS submitted_at
    FROM nv.v_forms WHERE ${where}
    ORDER BY ${orderBy} OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.v_forms WHERE ${where};`, p);
  res.json({ rows, total });
}));

/* ---------- detail ---------- */
async function loadForm(id) {
  const [form] = await q('SELECT v.*, f.values_json, f.is_frozen, f.counter, f.geo, f.address, f.priority, f.owner_company_id, f.owner_raw FROM nv.forms f JOIN nv.v_forms v ON v.id=f.id WHERE f.id=@id', { id });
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
    SELECT h.id, h.seq, h.status_no, h.state_name, h.staff, h.acted_at, h.action, h.note,
           CASE WHEN h.signature_png IS NULL AND h.signature_path IS NULL THEN 0 ELSE 1 END AS has_signature,
           (SELECT TOP 1 c.name FROM nv.people pe JOIN nv.companies c ON c.id=pe.company_id WHERE pe.name=h.staff OR pe.username=h.staff) AS staff_company
    FROM nv.form_history h WHERE h.form_id=@id ORDER BY h.seq;
    SELECT id, name, mime, size_bytes, created_at, owner,
           CASE WHEN CHARINDEX(':', linked_id) > 0 THEN SUBSTRING(linked_id, CHARINDEX(':', linked_id) + 1, 20) END AS field,
           CASE WHEN local_path IS NULL THEN 0 ELSE 1 END AS is_local
    FROM nv.files WHERE form_ref=@id ORDER BY created_at;`, { id, tpl: form.template_id });
  form.current_state_id = await currentStateId(form);
  const permission = await canAct(form, req.user);
  const approvers = await currentApprovers(form);
  const vals = Object.fromEntries(values.map((v) => [v.field_name, v.value]));
  const dyn = await resolveDynamic(form, fields, vals);
  // Novade History "Next Steps": each remaining action with the people who can do it
  const nextSteps = [];
  if (!form.is_closed) {
    const cur = Math.max(form.status_no, 0);
    const steps = await q(`SELECT ws.id, ws.status_no, ws.next_action FROM nv.workflow_states ws
      WHERE ws.template_id=@tpl AND ws.status_no >= @cur AND ISNULL(ws.next_action,'') <> '' ORDER BY ws.status_no`, { tpl: form.template_id, cur });
    for (const s of steps) {
      const ppl = await q(`
        SELECT DISTINCT COALESCE(pe.name, a.value) AS name, a.kind, pe.id AS pid, ISNULL(pe.user_id,'') AS uid FROM nv.step_approvers a
        LEFT JOIN nv.group_members gm ON a.kind='group' AND gm.group_id=a.value
        LEFT JOIN nv.people pe ON pe.id = CASE WHEN a.kind='group' THEN gm.person_id WHEN a.kind='person' THEN a.value END
        WHERE a.state_id=@sid AND a.project_id=@proj`, { sid: s.id, proj: form.project_id || '' });
      const names = ppl.filter((x) => x.kind === 'initiator' || !x.pid || x.uid !== '')  // group members with a login (Novade: people.userid != '')
        .map((x) => (x.kind === 'initiator' ? form.owner_company || form.owner_name : x.name)).filter(Boolean);
      nextSteps.push({ action: s.next_action, people: [...new Set(names)].join(', ') || (s.status_no === 0 || cur === s.status_no && form.status_no <= 0 ? form.owner_company || form.owner_name : '') });
    }
  }
  res.json({ form, permission, approvers, fields, states, values: vals, history, files, dynamic: dyn.options, dynamicDepends: dyn.depends, nextSteps,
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
  const perm = await canAct(form, req.user);
  if (!perm.allowed) throw httpErr(403, perm.reason);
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
  const [h] = await q('SELECT signature_png, signature_path FROM nv.form_history WHERE form_id=@id AND id=@hid',
    { id: req.params.id, hid: Number(req.params.hid) });
  if (h?.signature_path && fs.existsSync(h.signature_path)) return res.type('png').sendFile(h.signature_path);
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
  const perm = await canAct(form, req.user);
  if (!perm.allowed) throw httpErr(403, perm.reason);
  const incoming = req.body?.values || {};
  const fields = await q(`SELECT f.name FROM nv.template_fields f WHERE f.template_id=@tpl AND ${IN_STEP}`,
    { tpl: form.template_id, stateId: await currentStateId(form) });
  const allowed = new Set(fields.map((f) => f.name));
  const merged = { ...(JSON.parse(form.values_json || '{}')) };
  for (const [k, v] of Object.entries(incoming)) {
    if (!allowed.has(k)) continue;
    const old = merged[k];
    if (String(old ?? '') !== String(v ?? '')) await audit(req, 'form.field', 'form', form.id, { field: k, old: old ?? null, new: v ?? null });
    merged[k] = v;
    await q(`MERGE nv.form_values AS t USING (SELECT @id AS form_id, @k AS field_name) s
             ON t.form_id=s.form_id AND t.field_name=s.field_name
             WHEN MATCHED THEN UPDATE SET value=@v
             WHEN NOT MATCHED THEN INSERT(form_id, field_name, value) VALUES (@id,@k,@v);`,
      { id: form.id, k, v: v == null ? null : String(v) });
  }
  await q('UPDATE nv.forms SET values_json=@j, updated_at=SYSUTCDATETIME() WHERE id=@id',
    { id: form.id, j: JSON.stringify(merged) });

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


/* e-mail the people who must act on a workflow step (Novade notifies the next approvers) */
async function stepEmails(form, statusNo) {
  const rows = await q(`
    SELECT DISTINCT pe.email, a.kind FROM nv.workflow_states ws JOIN nv.step_approvers a ON a.state_id=ws.id AND a.project_id=@proj
    LEFT JOIN nv.group_members gm ON a.kind='group' AND gm.group_id=a.value
    LEFT JOIN nv.people pe ON pe.id = CASE WHEN a.kind='group' THEN gm.person_id WHEN a.kind='person' THEN a.value END
      AND ISNULL(pe.user_id,'')<>'' AND ISNULL(pe.delisted,0)=0
    WHERE ws.template_id=@tpl AND ws.status_no=@s`, { tpl: form.template_id, s: statusNo, proj: form.project_id || '' });
  const out = new Set(rows.map((x) => x.email).filter(Boolean));
  if (rows.some((x) => x.kind === 'initiator')) (await initiatorEmails(form)).forEach((e) => out.add(e));
  return [...out];
}
async function initiatorEmails(form) {
  const rows = await q(`SELECT DISTINCT email FROM nv.people WHERE ISNULL(email,'')<>'' AND ISNULL(delisted,0)=0 AND (name=@n OR username=@n
    OR (company_id=@c AND ISNULL(user_id,'')<>'' AND @c<>''))`, { n: form.owner_name || '#', c: form.owner_company_id || '' });
  return rows.map((x) => x.email);
}
async function notifyForm(form, to, title, body) {
  if (!to.length) return;
  await queueEmail({ to, subject: `${title}: ${form.form_no || ''} - ${form.template_name || ''}`, kind: 'form', linkedId: form.id,
    html: mailHtml(title, body, [['Project', form.project_name], ['Form', form.form_no], ['Type', form.template_name], ['Unit', [form.block, form.level, form.unit_name].filter(Boolean).join(' / ')],
      ['Status', form.status_name]], `/forms/${form.id}`) });
}

// submit (from draft) or approve (move to the next state)
r.post('/forms/:id/advance', requireRole('contractor'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.is_closed) throw httpErr(409, 'Form is already closed');
  const perm = await canAct(form, req.user);
  if (!perm.allowed) throw httpErr(403, perm.reason);
  const missing = await missingMandatory(form);
  if (missing.length) throw httpErr(400, `Fill mandatory fields: ${missing.map((m) => m.label).join(', ')}`);
  const next = await nextState(form);
  if (!next) throw httpErr(409, 'No further workflow state');
  if (next.requires_signature && !req.body?.signature) throw httpErr(400, 'Signature required for this step');
  await q('UPDATE nv.forms SET status_no=@s, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: form.id, s: next.status_no });
  await addHistory(form, req, next.status_no, next.name, form.status_no <= 0 ? 'submit' : 'approve');
  await audit(req, 'form.advance', 'form', form.id, { from: form.status_no, to: next.status_no });
  const after = await loadForm(form.id);
  if (!after.is_closed && after.next_action) await notifyForm(after, await stepEmails(after, next.status_no), after.next_action, `${req.user.name} moved this form to "${next.name}". It is waiting for: ${after.next_action}.`);
  else if (after.is_closed) await notifyForm(after, await initiatorEmails(after), 'Form closed', `${req.user.name} completed the last step of this form.`);
  res.json({ ok: true, status_no: next.status_no, status_name: next.name });
}));


/* Export Excel (LibNovadeExcelUtils.getTemplateFormsRows): one sheet per template, one row per form —
   Form ID · zones · Type · Status · Archived · Creator · Creation Date · every field · "<step> by / date" per workflow step */
const fmtVal = (f, v) => {
  if (v === undefined || v === null || v === '') return '';
  if (['date', 'datetime', 'time'].includes(f.field_type) && /^\d{9,}$/.test(String(v))) {
    const d = new Date(Number(v)); return f.field_type === 'date' ? d.toLocaleDateString('en-GB') : d.toLocaleString('en-GB');
  }
  if (['toggle', 'checkbox'].includes(f.field_type)) return { 1: 'Yes', 0: 'No', 2: 'N/A' }[String(v)] ?? v;
  if (f.select_options && /select|combo|radio/i.test(f.field_type || '')) {
    const m = Object.fromEntries(String(f.select_options).split('|').map((o) => { const i = o.indexOf(':'); return i > 0 ? [o.slice(0, i), o.slice(i + 1)] : [o, o]; }));
    return String(v).split('|').map((x) => m[x] ?? x).join(', ');
  }
  return v;
};
r.post('/forms/export', wrap(async (req, res) => {
  const ids = [...new Set((req.body?.ids || []).map(String))].slice(0, 20000);
  if (!ids.length) throw httpErr(400, 'No form to export');
  const J = JSON.stringify(ids);
  const [forms, values, hist] = await q(`
    SELECT v.id, v.form_no, v.project_id, v.template_id, v.template_name, v.block, v.level, v.unit_name, v.status_name, v.is_archived, v.owner_name, v.owner_company, v.created_at
      FROM nv.v_forms v WHERE v.id IN (SELECT value FROM OPENJSON(@ids));
    SELECT form_id, field_name, value FROM nv.form_values WHERE form_id IN (SELECT value FROM OPENJSON(@ids));
    SELECT form_id, status_no, state_name, staff, acted_at FROM nv.form_history WHERE form_id IN (SELECT value FROM OPENJSON(@ids)) ORDER BY seq;`, { ids: J });
  const tplIds = [...new Set(forms.map((f) => f.template_id))];
  const [fields, states] = await q(`
    SELECT template_id, name, label, field_type, select_options FROM nv.template_fields WHERE template_id IN (SELECT value FROM OPENJSON(@t))
      AND field_type NOT IN ('header','Header','label','button') ORDER BY template_id, rank_no;
    SELECT template_id, status_no, name FROM nv.workflow_states WHERE template_id IN (SELECT value FROM OPENJSON(@t)) AND status_no > 0 ORDER BY template_id, status_no;`, { t: JSON.stringify(tplIds) });
  const [proj] = forms.length ? await q('SELECT options_json FROM nv.projects WHERE id=@p', { p: forms[0].project_id }) : [];
  let o = {}; try { o = JSON.parse(proj?.options_json || '{}'); } catch { /* ignore */ }
  const z1 = o.zone1 || 'Block'; const z2 = o.zone2 || 'Level'; const z3 = o.zone3 || 'Unit';
  const valMap = {}; values.forEach((x) => { (valMap[x.form_id] = valMap[x.form_id] || {})[x.field_name] = x.value; });
  const histMap = {}; hist.forEach((h) => { (histMap[h.form_id] = histMap[h.form_id] || {})[h.status_no] = h; });
  const sheets = tplIds.map((t) => {
    const tf = fields.filter((f) => f.template_id === t); const ts = states.filter((s) => s.template_id === t);
    const list = forms.filter((f) => f.template_id === t).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const header = ['Form ID', z1, z2, z3, 'Type', 'Status', 'Archived', 'Creator', 'Creation Date', ...tf.map((f) => f.label || f.name),
      ...ts.flatMap((s) => [`${s.name} by`, `${s.name} date`])];
    const rows = list.map((f) => {
      const v = valMap[f.id] || {}; const h = histMap[f.id] || {};
      return [f.form_no, f.block || '', f.level || '', f.unit_name || '', (f.template_name || '').trim(), f.status_name, f.is_archived ? 'Y' : 'N',
        f.owner_company || f.owner_name || '', f.created_at ? new Date(f.created_at).toLocaleString('en-GB') : '', ...tf.map((x) => fmtVal(x, v[x.name])),
        ...ts.flatMap((s) => (h[s.status_no] ? [h[s.status_no].staff || '', h[s.status_no].acted_at ? new Date(h[s.status_no].acted_at).toLocaleString('en-GB') : ''] : ['', '']))];
    });
    return { name: (list[0]?.template_name || 'Forms').trim(), rows: [header, ...rows] };
  });
  res.json({ sheets });
}));

/* Logs tab: field changes (Date, Username, Field, Old Value, New Value) */
r.get('/forms/:id/logs', wrap(async (req, res) => {
  const rows = await q(`SELECT a.id, a.created_at, COALESCE(a.user_name, u.name) AS username, a.detail FROM nv.audit_log a LEFT JOIN nv.app_users u ON u.id=a.app_user_id
                        WHERE a.entity='form' AND a.entity_id=@id AND a.action='form.field' ORDER BY a.id DESC`, { id: req.params.id });
  const labels = Object.fromEntries((await q(`SELECT tf.name, tf.label FROM nv.template_fields tf JOIN nv.forms f ON f.template_id=tf.template_id WHERE f.id=@id`, { id: req.params.id })).map((x) => [x.name, x.label]));
  res.json(rows.map((r) => { const d = JSON.parse(r.detail || '{}'); return { id: r.id, created_at: r.created_at, username: r.username, field: labels[d.field] || d.field, old_value: d.old, new_value: d.new }; }));
}));

/* duplicate: new draft of the same checklist on the same unit, with the same answers */
r.post('/forms/:id/duplicate', requireRole('contractor'), wrap(async (req, res) => {
  const src = await loadForm(req.params.id);
  const [tpl] = await q('SELECT * FROM nv.templates WHERE id=@id', { id: src.template_id });
  const [{ counter }] = await q('UPDATE nv.templates SET counter = counter + 1 OUTPUT inserted.counter WHERE id=@id', { id: tpl.id });
  const formNo = `${tpl.prefix || 'F'}-${String(counter).padStart(4, '0')}`;
  const id = crypto.randomBytes(15).toString('hex').toUpperCase();
  await q(`INSERT INTO nv.forms(id, project_id, template_id, unit_id, linked_table, name, status_no, created_at, updated_at, owner_name,
                                owner_company_id, counter, values_json, source)
           SELECT @id, project_id, template_id, unit_id, linked_table, @no, 0, SYSUTCDATETIME(), SYSUTCDATETIME(), @owner, @company, @counter, values_json, 'app'
           FROM nv.forms WHERE id=@src`,
    { id, src: src.id, no: formNo, owner: req.user.name, company: req.user.company_id || null, counter: String(counter) });
  await q('INSERT INTO nv.form_values(form_id, field_name, value) SELECT @id, field_name, value FROM nv.form_values WHERE form_id=@src', { id, src: src.id });
  await audit(req, 'form.duplicate', 'form', id, { from: src.id });
  res.status(201).json({ id, form_no: formNo });
}));

/* ⋮ Assign users in charge */
r.put('/forms/:id/meta', requireRole('engineer'), wrap(async (req, res) => {
  const { users_in_charge } = req.body || {};
  await q('UPDATE nv.forms SET users_in_charge=@u, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: req.params.id, u: users_in_charge ?? null });
  await audit(req, 'form.meta', 'form', req.params.id, { users_in_charge });
  res.json({ ok: true });
}));

// reject: send back to draft so the contractor can correct and resubmit
r.post('/forms/:id/reject', requireRole('contractor'), wrap(async (req, res) => {
  const form = await loadForm(req.params.id);
  if (form.status_no <= 0) throw httpErr(409, 'Form is not under review');
  const perm = await canAct(form, req.user);
  if (!perm.allowed) throw httpErr(403, perm.reason);
  if (!req.body?.note) throw httpErr(400, 'A rejection comment is required');
  await q('UPDATE nv.forms SET status_no=0, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: form.id });
  await addHistory(form, req, 0, `Sent back from "${form.status_name}"`, 'reject');
  await audit(req, 'form.reject', 'form', form.id, { from: form.status_no });
  await notifyForm(await loadForm(form.id), await initiatorEmails(form), 'Form rejected', `${req.user.name} rejected this form: ${req.body.note}`);
  res.json({ ok: true });
}));

r.delete('/forms/:id', requireRole('admin'), wrap(async (req, res) => {
  await q('UPDATE nv.forms SET is_deleted=1, updated_at=SYSUTCDATETIME() WHERE id=@id', { id: req.params.id });
  await audit(req, 'form.delete', 'form', req.params.id);
  res.json({ ok: true });
}));

export default r;
