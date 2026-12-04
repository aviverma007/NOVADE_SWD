/* Defects & cases — same screens, buttons and rules as Novade Quality (viewDefect, viewCase,
   newUnitDefect/editDefect, confirm / reject / rectify / complete / close / reopen, comments, photos, logs).
   Status codes, photo folders, case naming and defect numbering follow Novade's own code. */
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q, dbKey } from '../db.js';
import { audit } from '../auth.js';
import { ST, STATUS_LABEL, natural, loadProject } from '../nv/core.js';
import { projectAssignees } from '../nv/lists.js';
import { queueEmail, mailHtml, assigneeEmails, emailsByNames } from '../mail.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });
const newId = () => crypto.randomBytes(15).toString('hex').toUpperCase();
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
const ms = (d) => (d ? new Date(d).getTime() : 0);
const mv = (s) => String(s || '').split('|').filter(Boolean);
const DEFAULT_TARGET_DAYS = 14;
export const FOLDER = { before: '', after: 'after', complete: 'complete', close: 'close' };
const DEFECTS = 'novadetrack.defects'; const CASES = 'novadetrack.cases'; const UNITS = 'novadetrack.units';

/* QualityRights for our four roles */
export function rights(user = {}) {
  const role = user.role;
  const admin = role === 'admin'; const eng = role === 'engineer'; const sub = role === 'contractor';
  return { readOnly: !(admin || eng || sub), isSubcon: sub, isAdmin: admin, isPower: admin,
    canCreate: admin || eng || sub, canConfirm: admin || eng, canComplete: admin || eng || sub, canClose: admin || eng, canCompleteCase: admin || eng };
}
const isAssignee = (d, user) => !!d.contractorid && (d.contractorid === user.company_id || d.contractorid === `p.${user.person_id}`);

export const defectStatusLabel = (s, startdate) => (s === ST.WIP && startdate > Date.now() ? 'Pending Start' : STATUS_LABEL[s] || 'Error');
export function statusColor(s, startdate) {
  if (s === ST.NEW) return 'orange';
  if (s === ST.PENDINGSTART) return 'bluegray';
  if (s === ST.WIP) return startdate > Date.now() ? 'bluegray' : 'yellow';
  if (s === ST.RECTIFIED) return 'chartreuse';
  if (s === ST.COMPLETED) return 'green';
  if (s === ST.CLOSED) return 'darkgray';
  if (s === ST.REJECTED) return 'bordeaux';
  return '';
}

/* ---------------- loading ---------------- */
async function projectInfo(pid) {
  const p = await loadProject(pid);
  if (!p) throw httpErr(404, 'Project not found');
  const [row] = await q('SELECT code FROM nv.projects WHERE id=@pid', { pid });
  return { ...p, code: row?.code || '', closeEnabled: p.canClose, mandatoryPhoto: (k) => p.opt(k, '0') === '1' };
}

function mapDefect(d) {
  let e = {}; try { e = JSON.parse(d.extra_json || '{}'); } catch { /* ignore */ }
  return { id: d.id, projectid: d.project_id, unitid: d.unit_id, caseid: d.case_id || '', number: d.number || '', name: d.name || '',
    status: d.status, priority: d.priority || 0, location: d.location || '', type: d.type || '', subtype: d.subtype || '',
    description: d.description || '', contractorid: d.contractor_id || '', ccids: d.cc_ids || '', owner: d.owner || '', lodgedby: d.lodged_by || '',
    date: ms(d.created_at), confirmationdate: ms(d.confirmed_at), confirmedby: d.confirmed_by || '', targetdate: ms(d.target_date),
    rectifieddate: ms(d.rectified_at), rectifiedby: d.rectified_by || '', completiondate: ms(d.completed_at), completedby: d.completed_by || '',
    closingdate: ms(d.closed_at), closedby: d.closed_by || '', rejecteddate: ms(d.rejected_at), rejectedby: d.rejected_by || '',
    interventiondate: ms(d.intervention_date), additionalinfo: d.additional_info || '', delay: d.tags || e.delay || '',
    formid: d.form_id || '', estimatedCost: Number(d.estimated_cost || 0), actualCost: Number(d.actual_cost || 0), archived: !!d.is_archived };
}
function mapCase(c) {
  let e = {}; try { e = JSON.parse(c.extra_json || '{}'); } catch { /* ignore */ }
  return { id: c.id, projectid: c.project_id, unitid: c.unit_id, name: c.name || '', ref: c.ref || '', status: c.status, owner: c.owner || '',
    date: ms(c.created_at), confirmationdate: ms(c.confirmed_at), confirmedby: c.confirmed_by || '', startdate: ms(c.start_date),
    targetdate: ms(c.target_date), completiondate: ms(c.completed_at), completedby: c.completed_by || '', closingdate: ms(c.closed_at),
    closedby: c.closed_by || '', signeddate: ms(c.signed_at), signedby: c.signed_by || '', requestdate: ms(c.requested_at),
    requestedby: c.requested_by || '', interventiondate: ms(c.intervention_date), delay: c.tags || e.delay || '', hasSignature: !!e.signature,
    archived: !!c.is_archived };
}
export async function getDefect(id) {
  const [d] = await q('SELECT * FROM nv.defects WHERE id=@id', { id });
  if (!d) throw httpErr(404, 'Defect not found');
  return mapDefect(d);
}
export async function getCase(id) {
  if (!id) return null;
  const [c] = await q('SELECT * FROM nv.cases WHERE id=@id', { id });
  return c ? mapCase(c) : null;
}
async function getUnit(id) {
  const [u] = await q(`SELECT u.id, u.project_id, u.name, u.block, u.level, u.unit_type_id, u.final_inspection_date, ut.name AS unit_type,
      ut.plan_file_id, fi.local_path AS plan_local FROM nv.units u LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id
      LEFT JOIN nv.files fi ON fi.id=ut.plan_file_id WHERE u.id=@id`, { id });
  return u || null;
}
const unitFull = (p, u) => (u ? [p.zone1 && u.block ? `${p.zone1} ${u.block}` : u.block, p.zone2 && u.level ? `${p.zone2} ${u.level}` : u.level, `${p.zone3} ${u.name}`].filter(Boolean).join(', ') : '');

const nameCache = new Map();
async function directory() {
  const hit = nameCache.get(dbKey());
  if (hit && Date.now() - hit.at < 5 * 60000) return hit;
  const raw = await q(`SELECT table_name, data_json FROM nv.raw_records WHERE table_name IN ('novaderesources.companies','novaderesources.people','novaderesources.flexgroups')`);
  const companies = {}; const people = []; const groups = {};
  raw.forEach((x) => { let o; try { o = JSON.parse(x.data_json); } catch { return; }
    if (x.table_name === 'novaderesources.companies') companies[o.id] = o.name;
    else if (x.table_name === 'novaderesources.people') people.push({ id: o.id, name: o.name, username: o.username || o.name, companyid: o.companyid || '' });
    else groups[o.id] = o.name; });
  const v = { at: Date.now(), companies, people, groups };
  nameCache.set(dbKey(), v);
  return v;
}
/* NovadeResourcesUtils.formatAssigneeNames */
export async function assigneeNames(ids) {
  const dir = await directory();
  return mv(ids).map((id) => {
    if (id.startsWith('p.')) return dir.people.find((p) => p.id === id.slice(2))?.name || id;
    if (id.startsWith('f.')) return dir.groups[id.slice(2)] || id;
    return dir.companies[id] || id;
  }).join(', ');
}
/* formatDoneBy: "Name (Company)" */
async function doneBy(name) {
  if (!name) return '';
  const dir = await directory();
  const p = dir.people.find((x) => x.username === name || x.name === name);
  const co = p && dir.companies[p.companyid];
  return co ? `${name} (${co})` : name;
}

/* ---------------- logs (LibQualityUtils.addLog) ---------------- */
async function addLog(pid, table, id, col, o, n, owner) {
  const val = (v) => (v instanceof Date ? String(v.getTime()) : v == null ? '' : String(v));
  await q(`INSERT INTO nv.quality_logs(project_id, linked_table, linked_id, col, old_value, new_value, owner) VALUES (@pid,@t,@id,@c,@o,@n,@w)`,
    { pid, t: table, id, c: col, o: val(o), n: val(n), w: owner || '' });
}
const DCOLS = { status: 'status', number: 'number', location: 'location', type: 'type', subtype: 'subtype', description: 'description',
  priority: 'priority', contractorid: 'contractor_id', ccids: 'cc_ids', owner: 'owner', caseid: 'case_id', targetdate: 'target_date',
  confirmationdate: 'confirmed_at', confirmedby: 'confirmed_by', rectifieddate: 'rectified_at', rectifiedby: 'rectified_by',
  completiondate: 'completed_at', completedby: 'completed_by', closingdate: 'closed_at', closedby: 'closed_by', rejecteddate: 'rejected_at',
  rejectedby: 'rejected_by', interventiondate: 'intervention_date', additionalinfo: 'additional_info', delay: 'tags', date: 'created_at',
  lodgedby: 'lodged_by', estimatedCost: 'estimated_cost', actualCost: 'actual_cost' };
const CCOLS = { status: 'status', name: 'name', ref: 'ref', unitid: 'unit_id', targetdate: 'target_date', startdate: 'start_date',
  confirmationdate: 'confirmed_at', confirmedby: 'confirmed_by', completiondate: 'completed_at', completedby: 'completed_by',
  closingdate: 'closed_at', closedby: 'closed_by', signeddate: 'signed_at', signedby: 'signed_by', interventiondate: 'intervention_date',
  delay: 'tags', date: 'created_at' };
const isDateCol = (k) => /date$/.test(k);
const toDb = (k, v) => (isDateCol(k) ? (v ? new Date(Number(v) || v) : null) : v === undefined ? null : v);

/** Query.updateId for several fields, logging each change like Novade */
async function update(kind, rec, values, user, { log = true } = {}) {
  const cols = kind === 'defect' ? DCOLS : CCOLS;
  const table = kind === 'defect' ? 'nv.defects' : 'nv.cases';
  const sets = []; const params = { id: rec.id };
  for (const [k, v] of Object.entries(values)) {
    if (!cols[k]) continue;
    const old = rec[k];
    const same = isDateCol(k) ? ms(old) === ms(Number(v) || v) : String(old ?? '') === String(v ?? '');
    if (same) continue;
    sets.push(`${cols[k]}=@${k}`); params[k] = toDb(k, v);
    if (log) await addLog(rec.projectid, kind === 'defect' ? DEFECTS : CASES, rec.id, k, isDateCol(k) ? ms(old) || '' : old, isDateCol(k) ? (v ? ms(Number(v) || v) : '') : v, user?.name);
    rec[k] = v;
  }
  if (sets.length) await q(`UPDATE ${table} SET ${sets.join(', ')} WHERE id=@id`, params);
}

/* ---------------- library: locations, defect types, default assignee ---------------- */
async function defectLibrary(projectId, unit) {
  const [locRows, typeRaw, pc] = await Promise.all([
    unit?.unit_type_id ? q(`SELECT l.name, l.types FROM nv.unit_type_locations tl JOIN nv.locations l ON l.id=tl.location_id WHERE tl.unit_type_id=@t ORDER BY l.name`, { t: unit.unit_type_id }) : [],
    q(`SELECT data_json FROM nv.raw_records WHERE table_name='novadetrack.defecttypes'`),
    q(`SELECT company_id AS contractorid, cc_ids AS ccids, defect_type AS type, ISNULL(subtype,'') AS subtype, ISNULL(description,'') AS description
       FROM nv.project_contractors WHERE project_id=@pid`, { pid: projectId }),
  ]);
  const types = typeRaw.map((x) => { try { return JSON.parse(x.data_json); } catch { return null; } })
    .filter((t) => t && !t.deletedby && (!t.projectid || mv(t.projectid).includes(projectId)));
  const tree = {};
  types.forEach((t) => {
    if (!t.type || /^other$/i.test(t.type)) return;
    const ty = (tree[t.type] = tree[t.type] || {});
    const st = (ty[t.subtype || ''] = ty[t.subtype || ''] || []);
    if (t.description && !st.includes(t.description)) st.push(t.description);
  });
  const typeList = Object.keys(tree).sort(natural).map((type) => ({ type,
    subtypes: Object.keys(tree[type]).filter(Boolean).sort(natural),
    descriptions: Object.fromEntries(Object.entries(tree[type]).map(([s, d]) => [s, d.sort(natural)])) }));
  const locations = locRows.map((l) => ({ name: l.name, types: mv(l.types).filter((t) => !/^other$/i.test(t)) }));
  return { locations, types: typeList, rules: pc };
}
/* getDefaultAssignee(projectid, type, subtype, desc) */
export function defaultAssignee(rules, type, subtype, desc) {
  const pcs = rules.filter((x) => x.type === type);
  const res = { id: '', ccids: '' };
  if (subtype || desc) {
    const hit = pcs.find((x) => (subtype && desc ? x.subtype === subtype && x.description === desc : subtype ? x.subtype === subtype : x.description === desc));
    if (hit) { res.id = hit.contractorid || ''; res.ccids = hit.ccids || ''; }
  }
  const gen = pcs.filter((x) => !x.subtype && !x.description);
  if (gen.length) { if (!res.id) res.id = gen[0].contractorid || ''; if (!res.ccids) res.ccids = gen[0].ccids || ''; }
  return res;
}

/* ---------------- case naming & numbering ---------------- */
function addBusinessDays(t, n) {   // working days Mon–Sat (Novade default "1|2|3|4|5|6"), time 00:00
  const d = new Date(t); let k = 0;
  while (k < n) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0) k++; }
  d.setHours(0, 0, 0, 0); return d.getTime();
}
const todayMs = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const targetCompletion = (p, start = todayMs()) => addBusinessDays(start, parseInt(p.opt('targetdays', '')) || DEFAULT_TARGET_DAYS);
const lastNb = (name) => { const parts = String(name || '').split('-'); const n = parseInt(parts[parts.length - 1]); return Number.isNaN(n) ? 0 : n; };
/* LibQualityUtils.getCaseNb */
const caseNb = (c) => { const parts = String(c?.name || '').split('-'); let end = parts[parts.length - 1];
  if (Number.isNaN(parseInt(end))) { parts.pop(); const nb = parseInt(parts.pop()); return `${end}${nb}`; }
  return String(parseInt(end)); };

async function newCaseName(p, unit) {
  const counter = p.opt('caseCounter', 'unitid');
  const pad = parseInt(p.opt('casePadding', '')) || (counter === 'projectid' ? 4 : 3);
  const rows = counter === 'projectid'
    ? await q('SELECT name FROM nv.cases WHERE project_id=@pid', { pid: p.id })
    : await q('SELECT name FROM nv.cases WHERE unit_id=@u', { u: unit.id });
  const next = Math.max(0, ...rows.map((x) => lastNb(x.name))) + 1;
  const clean = String(unit.name || '').replace(/[^A-Za-z0-9#À-ÿ]/g, '');
  let name = p.code ? `${p.code}-` : '';
  name += p.opt('caseN', '0') === '0' ? `${unit.block || ''}${clean}` : `${unit.block || ''}${unit.level || ''}${clean}`;
  return `${name}-${String(next).padStart(pad, '0')}`;
}
/* getUnitNewCaseId: the unit's latest NEW case, else a new case */
async function unitNewCaseId(p, unit, user) {
  if (!p.useCases) return '';
  const [c] = await q(`SELECT TOP 1 id FROM nv.cases WHERE unit_id=@u AND status=@s AND is_archived=0 AND ISNULL(company_id,'')='' ORDER BY created_at DESC`, { u: unit.id, s: ST.NEW });
  if (c) return c.id;
  const id = newId();
  const name = await newCaseName(p, unit);
  await q(`INSERT INTO nv.cases(id, project_id, unit_id, name, status, owner, created_at, is_archived, extra_json)
           VALUES (@id, @pid, @u, @name, @s, @owner, SYSUTCDATETIME(), 0, @ex)`,
  { id, pid: p.id, u: unit.id, name, s: ST.NEW, owner: user.name, ex: JSON.stringify({ phase: p.phase & 3, src: 'app' }) });
  await addLog(p.id, CASES, id, 'creation', '', name, user.name);
  return id;
}
/* LibDefects.getDefectNewNb */
async function defectNewNb(d) {
  const rows = await q(`SELECT number FROM nv.defects WHERE ISNULL(case_id,'')=@c AND ISNULL(number,'')<>'' AND unit_id=@u`, { c: d.caseid || '', u: d.unitid });
  if (rows.length) {
    rows.sort((a, b) => lastNb(b.number) - lastNb(a.number));
    const arr = rows[0].number.split('-'); arr[arr.length - 1] = parseInt(arr[arr.length - 1]) + 1; return arr.join('-');
  }
  const c = await getCase(d.caseid);
  return c?.name ? `${caseNb(c)}-1` : '1';
}

/* ---------------- photos ---------------- */
async function photosOf(table, id) {
  return (await q(`SELECT id, name, mime, folder_id, owner, created_at, CASE WHEN local_path IS NULL THEN 0 ELSE 1 END AS is_local
    FROM nv.files WHERE linked_table=@t AND linked_id=@id ORDER BY created_at`, { t: table, id }))
    .map((f) => ({ ...f, folder: f.folder_id || '', date: ms(f.created_at) }));
}
async function saveFile(table, linkId, body, user, folder = '') {
  const { name = 'photo.jpg', mime = 'image/jpeg', data } = body || {};
  if (!data) throw httpErr(400, 'No file');
  const buf = Buffer.from(String(data).replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (buf.length > 15 * 1024 * 1024) throw httpErr(413, 'File too large (max 15 MB)');
  const id = newId();
  const dir = path.join(UPLOAD_DIR, table.replace(/\W/g, '_'), linkId);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(name) || '.jpg').slice(0, 8).replace(/[^.\w]/g, '');
  const file = path.join(dir, id + ext);
  fs.writeFileSync(file, buf);
  await q(`INSERT INTO nv.files(id, name, mime, linked_table, linked_id, folder_id, owner, size_bytes, created_at, local_path)
           VALUES (@id, @name, @mime, @t, @l, @f, @o, @s, SYSUTCDATETIME(), @p)`,
  { id, name: String(name).slice(0, 300), mime: String(mime).slice(0, 100), t: table, l: linkId, f: folder, o: user.name, s: buf.length, p: file });
  return id;
}
/* targetFolder: which section a new defect photo goes to */
function photoFolder(d, p, user) {
  const R = rights(user);
  if (d.status === ST.WIP) return p.useRectified && R.isSubcon ? FOLDER.after : FOLDER.complete;
  if (d.status === ST.RECTIFIED) return FOLDER.complete;
  if (d.status === ST.COMPLETED) return FOLDER.close;
  return FOLDER.before;
}
/* getDefectPhotosBySectionMap: sections split by reopen dates, then by folder */
async function photoSections(d, photos, p) {
  const reopen = (await q(`SELECT created_at FROM nv.comments WHERE defect_id=@id AND type=1 ORDER BY created_at`, { id: d.id })).map((x) => ms(x.created_at));
  const byDate = [];
  if (reopen.length) {
    byDate.push(['', photos.filter((x) => x.date < reopen[0])]);
    reopen.forEach((rd, i) => byDate.push([rd, photos.filter((x) => x.date >= rd && (!reopen[i + 1] || x.date < reopen[i + 1]))]));
  } else byDate.push(['', photos]);
  const title = { [FOLDER.before]: 'Photos - Before Rectification', after: 'Photos - After Rectification', complete: 'Photos - At Completion', close: 'Photos - At Closure' };
  const out = [];
  byDate.forEach(([date, list]) => {
    const f = {}; list.forEach((x) => { (f[x.folder] = f[x.folder] || []).push(x); });
    const hasFolders = ['after', 'complete', 'close'].some((k) => f[k]);
    const prefix = date ? `[Reopened ${new Date(date).toLocaleDateString('en-GB')}] ` : '';
    if (f['']) out.push({ title: prefix + (hasFolders ? title[''] : 'Photos'), photos: f[''] });
    ['after', 'complete', 'close'].forEach((k) => { if (f[k]) out.push({ title: prefix + title[k], photos: f[k] }); });
    Object.keys(f).filter((k) => !(k in title)).forEach((k) => out.push({ title: prefix + 'Photos', photos: f[k] }));
  });
  if (!p.closeEnabled) return out;
  return out;
}
const hasPhoto = async (ids, folder) => {
  if (!ids.length) return new Set();
  const rows = await q(`SELECT DISTINCT linked_id FROM nv.files WHERE linked_table=@t AND ISNULL(folder_id,'')=@f AND linked_id IN (SELECT value FROM OPENJSON(@ids))`,
    { t: DEFECTS, f: folder, ids: JSON.stringify(ids) });
  return new Set(rows.map((x) => x.linked_id));
};
/* MandatoryPhotos.canX(defects): setting on → every defect needs a photo in that folder; "[Photo]" in description forces it */
async function photosMissing(defects, p, key, folder) {
  const on = p.mandatoryPhoto(key);
  const need = defects.filter((d) => on || String(d.description || '').includes('[Photo]'));
  if (!need.length) return false;
  const ok = await hasPhoto(need.map((d) => d.id), folder);
  return need.some((d) => !ok.has(d.id));
}

/* ---------------- comments ---------------- */
async function commentsOf(field, id) {
  const col = { defectid: 'defect_id', caseid: 'case_id', unitid: 'unit_id' }[field];
  return (await q(`SELECT id, owner, comment_html AS comment, created_at, type FROM nv.comments WHERE ${col}=@id AND ISNULL(deleted_by,'')='' ORDER BY created_at`, { id }))
    .map((c) => ({ ...c, author: mv(c.owner)[0] || '', date: ms(c.created_at) }));
}
async function insertComment(values) {
  const id = newId();
  await q(`INSERT INTO nv.comments(id, project_id, defect_id, case_id, unit_id, owner, comment_html, created_at, type, let_assignee_see)
           VALUES (@id, @pid, @d, @c, @u, @o, @t, SYSUTCDATETIME(), @ty, @see)`,
  { id, pid: values.projectid, d: values.defectid || null, c: values.caseid || null, u: values.unitid || null, o: values.owner,
    t: values.comment, ty: values.type ?? 0, see: values.letAssigneeSee ? 1 : 0 });   // let_assignee_see NOT NULL marks app comments
  return id;
}
/* askForComment: reason comment for reject / reopen */
async function reasonComment(d, user, reason, action) {
  if (!String(reason || '').trim()) throw httpErr(400, 'Reason can not be empty');
  let text = String(reason).trim();
  if (action === 'reopen') {
    const old = d.rectifieddate || d.completiondate;
    const lbl = d.status === ST.RECTIFIED ? 'Previous rectification date was:' : 'Previous completion date was:';
    text += `\n(Defect reopened. ${lbl}${old ? new Date(old).toLocaleDateString('en-GB') : ''})`;
  }
  return insertComment({ projectid: d.projectid, defectid: d.id, owner: [user.name, d.owner].filter(Boolean).join('|'), comment: text, type: 1 });
}

/* ---------------- notifications ---------------- */
async function notifyAssignees(d, p, title, body, { cc = true } = {}) {
  const ids = [d.contractorid, ...(cc ? mv(d.ccids) : [])].filter(Boolean);
  const to = await assigneeEmails(ids, d.projectid);
  if (!to.length) return;
  const u = await getUnit(d.unitid);
  await queueEmail({ to, subject: `${title} - ${p.name}`, kind: 'defect', linkedId: d.id,
    html: mailHtml(title, body, [['Project', p.name], [p.zone3, u ? unitFull(p, u) : ''], ['Defect', d.number || ''], ['Location', d.location],
      ['Type', [d.type, d.subtype].filter(Boolean).join(' - ')], ['Description', d.description], ['Status', defectStatusLabel(d.status)],
      ['Target Completion Date', d.targetdate ? new Date(d.targetdate).toLocaleDateString('en-GB') : '']], `/defects/${d.id}`) });
}
async function notifyLodger(d, p, title, body) {
  const to = await emailsByNames([d.lodgedby], d.projectid);
  if (!to.length) return;
  await queueEmail({ to, subject: `${title} - ${p.name}`, kind: 'defect', linkedId: d.id,
    html: mailHtml(title, body, [['Project', p.name], ['Location', d.location], ['Description', d.description], ['Status', defectStatusLabel(d.status)]], `/defects/${d.id}`) });
}

/* ================= DEFECT: new (newUnitDefect + editDefect fields) ================= */
async function defectFormData(unit, p) {
  const [lib, assignees] = await Promise.all([defectLibrary(p.id, unit), projectAssignees(p.id)]);
  return { ...lib, assignees: assignees.map((a) => ({ id: a.id, name: a.name, type: a.type })),
    caseOptions: p.useCases ? await q(`SELECT id, name FROM nv.cases WHERE unit_id=@u AND is_archived=0 ORDER BY created_at DESC`, { u: unit.id }) : [] };
}

r.get('/units/:id/new-defect', wrap(async (req, res) => {
  const unit = await getUnit(req.params.id);
  if (!unit) throw httpErr(404, 'Unit not found');
  const p = await projectInfo(unit.project_id);
  if (!rights(req.user).canCreate) throw httpErr(403, 'You are not allowed to create defects');
  if (unit.final_inspection_date && ms(unit.final_inspection_date) + 86400000 <= Date.now())
    throw httpErr(409, 'Final Inspection Date has passed. Defects cannot be created for this Unit.');
  res.json({ unit: { ...unit, full: unitFull(p, unit) }, project: { id: p.id, name: p.name, zone3: p.zone3, useCases: p.useCases }, ...(await defectFormData(unit, p)) });
}));

r.post('/units/:id/defects', wrap(async (req, res) => {
  const R = rights(req.user);
  if (!R.canCreate) throw httpErr(403, 'You are not allowed to create defects');
  const unit = await getUnit(req.params.id);
  if (!unit) throw httpErr(404, 'Unit not found');
  if (unit.final_inspection_date && ms(unit.final_inspection_date) + 86400000 <= Date.now())
    throw httpErr(409, 'Final Inspection Date has passed. Defects cannot be created for this Unit.');
  const p = await projectInfo(unit.project_id);
  const b = req.body || {};
  const caseId = await unitNewCaseId(p, unit, req.user);
  const id = newId();
  const type = b.type && !/^other$/i.test(b.type) ? b.type : '';
  const subtype = b.subtype && !/^other$/i.test(b.subtype) ? b.subtype : '';
  let owner = req.user.name;
  const ids = [b.contractorid, ...mv(b.ccids)].filter(Boolean);
  if (ids.length) owner = [owner, ...ids].join('|');
  await q(`INSERT INTO nv.defects(id, project_id, unit_id, case_id, status, priority, location, type, subtype, description, contractor_id, cc_ids,
             owner, lodged_by, created_at, additional_info, tags, is_archived, extra_json)
           VALUES (@id, @pid, @u, @c, @s, @pr, @loc, @ty, @st, @de, @ct, @cc, @ow, @lb, SYSUTCDATETIME(), @ai, @tg, 0, @ex)`,
  { id, pid: p.id, u: unit.id, c: caseId || null, s: ST.NEW, pr: b.priority ? 1 : 0, loc: String(b.location || '').trim(), ty: type, st: subtype,
    de: String(b.description || '').trim(), ct: b.contractorid || '', cc: b.ccids || '', ow: owner, lb: req.user.name, ai: b.additionalinfo || null,
    tg: b.delay || null, ex: JSON.stringify({ phase: p.phase & 3, src: 'app' }) });
  await addLog(p.id, DEFECTS, id, 'creation', '', 'created', req.user.name);
  for (const ph of (b.photos || []).slice(0, 20)) await saveFile(DEFECTS, id, ph, req.user, FOLDER.before);
  await audit(req, 'defect.create', 'defect', id, { unit: unit.id, case: caseId });
  res.status(201).json({ id, caseId });
}));

/* ================= DEFECT: view (viewDefect) ================= */
function defectButtons(d, c, p, user) {
  const R = rights(user); const b = [];
  if (R.readOnly) return b;
  if (d.status === ST.NEW && R.canConfirm) {
    if (!c || c.status === ST.WIP || !p.useCases) b.push({ action: 'confirm', label: 'Confirm' });
    b.push({ action: 'reject', label: 'Reject', color: 'bordeaux', reason: true });
  } else if (d.status === ST.WIP && R.canComplete) {
    const asg = isAssignee(d, user);
    if (R.isSubcon && asg && p.useRectified) b.push({ action: 'rectify', label: 'Rectify' });
    else if (!R.isSubcon || (!p.useRectified && asg)) b.push({ action: 'complete', label: 'Complete' });
  } else if (d.status === ST.RECTIFIED && R.canComplete) {
    if (!R.isSubcon) b.push({ action: 'complete', label: 'Complete' });
    b.push({ action: 'reopen', label: 'Reopen', color: 'yellow', reason: true });
  } else if (d.status === ST.COMPLETED) {
    if (p.closeEnabled && R.canClose && !R.isSubcon) b.push({ action: 'close', label: 'Close' });
    const lastStage = !p.closeEnabled && c && c.status === ST.COMPLETED;
    const canAct = R.canComplete ? !lastStage : R.canCompleteCase || (R.canClose && !lastStage);
    if (!(R.isSubcon && !isAssignee(d, user)) && canAct) b.push({ action: 'reopen', label: 'Reopen', color: 'yellow', reason: true });
  } else if (d.status === ST.CLOSED) {
    if (R.canClose && c && c.status !== ST.CLOSED) b.push({ action: 'reopen', label: 'Reopen', color: 'yellow', reason: true });
  } else if (d.status === ST.REJECTED) {
    if (R.canConfirm && p.useCases) b.push({ action: 'unreject', label: 'Reopen', color: 'gray' });
  }
  return b;
}
const finalStage = (d, p) => (p.closeEnabled ? d.status === ST.CLOSED : d.status === ST.COMPLETED);
const canDeleteDefect = (d, p, user) => { const R = rights(user); return R.isAdmin || (!R.readOnly && d.status === ST.NEW && mv(d.owner)[0] === user.name); };

r.get('/defects/:id', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  const [unit, c, photos, comments] = await Promise.all([getUnit(d.unitid), p.useCases ? getCase(d.caseid) : null, photosOf(DEFECTS, d.id), commentsOf('defectid', d.id)]);
  const R = rights(req.user);
  const canEdit = !R.readOnly && (R.canConfirm || R.isAdmin || (d.status === ST.NEW && mv(d.owner)[0] === req.user.name));
  const info = [];
  const num = d.name || d.number;
  if (num) info.push({ label: 'Defect ID', value: num });
  info.push({ label: 'Type', value: (d.type || 'Other') + (d.subtype ? ` - ${d.subtype}` : '') });
  info.push({ label: 'Description', value: d.description });
  if (d.additionalinfo && p.opt('defectadditionalinfo', '0') === '1') info.push({ label: 'Additional Information', value: d.additionalinfo });
  if (d.priority === 1) info.push({ label: 'Priority', value: 'High', tag: 'red' });
  if (p.useCases && d.caseid) info.push(c ? { label: 'Case Number', value: c.name, link: `/cases/${c.id}` } : { label: 'Could not find case', value: '' });
  if (unit) info.push({ label: p.zone3, value: unitFull(p, unit), link: `/units/${unit.id}` });
  else info.push({ label: 'Common Area', value: ' ' });
  if (d.contractorid) info.push({ label: 'Assignee', value: await assigneeNames(d.contractorid), link: `/p/${d.projectid}/assignees?assignee=${encodeURIComponent(d.contractorid)}` });
  if (d.ccids) info.push({ label: 'CC', value: await assigneeNames(d.ccids) });
  // LibDefects.writeHistory
  info.push({ label: 'Lodged Date', at: d.date, by: await doneBy(d.lodgedby) });
  if (d.confirmationdate) info.push({ label: 'Confirmation Date', at: d.confirmationdate, by: await doneBy(d.confirmedby) });
  else if (d.rejecteddate) info.push({ label: 'Rejected Date', at: d.rejecteddate, by: await doneBy(d.rejectedby) });
  if (d.interventiondate) info.push({ label: 'Intervention Date', at: d.interventiondate });
  if (c?.startdate) info.push({ label: 'Work Start Date', date: c.startdate });
  if ([ST.WIP, ST.PENDINGSTART].includes(d.status) && (d.targetdate || d.completiondate)) info.push({ label: 'Target Completion Date', date: d.targetdate || d.completiondate });
  if (d.rectifieddate) info.push({ label: 'Rectification Date', at: d.rectifieddate, by: await doneBy(d.rectifiedby) });
  if ([ST.CLOSED, ST.COMPLETED].includes(d.status)) info.push({ label: 'Completion Date', at: d.completiondate, by: await doneBy(d.completedby) });
  if (d.closingdate) info.push(d.status === ST.CLOSED ? { label: 'Closing Date', at: d.closingdate, by: await doneBy(d.closedby) } : { label: 'Target Closing Date', at: d.closingdate });
  if (d.formid) info.push({ label: 'Form', value: 'Open form', link: `/forms/${d.formid}` });
  const photoBtns = !R.readOnly && !(R.isSubcon ? [ST.RECTIFIED, ST.COMPLETED, ST.CLOSED] : [ST.CLOSED]).includes(d.status);
  res.json({
    defect: d, project: { id: p.id, name: p.name, zone3: p.zone3, useCases: p.useCases, closeEnabled: p.closeEnabled },
    unit: unit ? { id: unit.id, name: unit.name, block: unit.block, level: unit.level, unit_type: unit.unit_type, plan_file_id: unit.plan_file_id, plan_local: !!unit.plan_local } : null,
    case: c ? { id: c.id, name: c.name, status: c.status } : null,
    title: d.location || 'Defect', statusLabel: defectStatusLabel(d.status, c?.startdate || 0), statusColor: statusColor(d.status, c?.startdate || 0),
    tags: mv(d.delay), info, buttons: defectButtons(d, c, p, req.user), canEdit: canEdit && !(finalStage(d, p) && !R.isAdmin),
    canDelete: canDeleteDefect(d, p, req.user), canAddPhoto: photoBtns, canComment: photoBtns,
    canArchive: R.isAdmin && !p.useCases && (finalStage(d, p) || d.status === ST.REJECTED),
    comments, photoSections: await photoSections(d, photos, p), photoCount: photos.length,
  });
}));

r.get('/defects/:id/logs', wrap(async (req, res) => res.json(await logsFor(DEFECTS, req.params.id))));
r.get('/cases/:id/logs', wrap(async (req, res) => res.json(await logsFor(CASES, req.params.id))));
async function logsFor(table, id) {
  const rows = await q(`SELECT created_at, owner, col, new_value, old_value FROM nv.quality_logs WHERE linked_table=@t AND linked_id=@id ORDER BY created_at DESC, id DESC`, { t: table, id });
  const names = async (v) => (v ? assigneeNames(v) : '');
  const colName = { contractorid: 'Assignee', ccids: 'CC', caseid: 'Case', targetdate: 'Target Completion Date', confirmationdate: 'Confirmation Date',
    completiondate: 'Completion Date', closingdate: 'Closing Date', rectifieddate: 'Rectification Date', rejecteddate: 'Rejected Date', delay: 'Tag',
    confirmedby: 'Confirmed By', completedby: 'Completed By', closedby: 'Closed By', rectifiedby: 'Rectified By', rejectedby: 'Rejected By',
    interventiondate: 'Intervention Date', startdate: 'Work Start Date', number: 'Number', creation: 'Creation' };
  const out = [];
  for (const x of rows) {
    let n = x.new_value; let o = x.old_value;
    if (x.col === 'status') { n = STATUS_LABEL[n] || n; o = STATUS_LABEL[o] || o; }
    else if (x.col === 'contractorid' || x.col === 'ccids') { n = await names(n); o = await names(o); }
    else if (/date$/.test(x.col)) { n = Number(n) ? new Date(Number(n)).toISOString() : ''; o = Number(o) ? new Date(Number(o)).toISOString() : ''; }
    out.push({ date: x.created_at, owner: x.owner, field: colName[x.col] || x.col.charAt(0).toUpperCase() + x.col.slice(1), new: n, old: o, isDate: /date$/.test(x.col) });
  }
  return out;
}

/* ================= DEFECT: edit (editDefect) ================= */
r.get('/defects/:id/edit', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  const unit = await getUnit(d.unitid);
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const admin = R.isAdmin || (!finalStage(d, p) && R.isPower);
  const core = admin || d.status === ST.NEW || (!finalStage(d, p) && canDeleteDefect(d, p, req.user));
  res.json({ defect: d, unit: unit ? { ...unit, full: unitFull(p, unit) } : null, project: { id: p.id, name: p.name, zone3: p.zone3, useCases: p.useCases, closeEnabled: p.closeEnabled },
    mode: { admin, core, assignee: admin || R.canConfirm || d.status === ST.NEW, dates: R.canConfirm && [ST.NEW, ST.WIP, ST.PENDINGSTART].includes(d.status),
      priority: d.status === ST.NEW || R.isAdmin },
    canDelete: canDeleteDefect(d, p, req.user), statuses: Object.entries(STATUS_LABEL).filter(([k]) => p.closeEnabled || Number(k) !== ST.CLOSED).map(([k, v]) => ({ value: Number(k), label: v })),
    ...(unit ? await defectFormData(unit, p) : { locations: [], types: [], rules: [], assignees: [], caseOptions: [] }) });
}));

r.put('/defects/:id', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const b = req.body || {};
  const admin = R.isAdmin || (!finalStage(d, p) && R.isPower);
  const allowed = new Set(['delay']);
  if (admin || d.status === ST.NEW || (!finalStage(d, p) && canDeleteDefect(d, p, req.user))) ['location', 'type', 'subtype', 'description', 'additionalinfo', 'priority'].forEach((k) => allowed.add(k));
  if (admin || R.canConfirm || d.status === ST.NEW) ['contractorid', 'ccids'].forEach((k) => allowed.add(k));
  if (R.canConfirm && [ST.NEW, ST.WIP, ST.PENDINGSTART].includes(d.status)) ['targetdate', 'confirmationdate', 'interventiondate'].forEach((k) => allowed.add(k));
  if (admin) ['status', 'caseid', 'date', 'lodgedby', 'confirmationdate', 'confirmedby', 'interventiondate', 'targetdate', 'completiondate', 'completedby',
    'closingdate', 'closedby', 'rejecteddate', 'rejectedby', 'number'].forEach((k) => allowed.add(k));
  const vals = {};
  for (const [k, v] of Object.entries(b)) if (allowed.has(k)) vals[k] = typeof v === 'string' ? v.trim() : v;
  if ('type' in vals && /^other$/i.test(vals.type)) vals.type = '';
  if ('subtype' in vals && /^other$/i.test(vals.subtype)) vals.subtype = '';
  if ('priority' in vals) vals.priority = vals.priority ? 1 : 0;
  const prevAssignees = new Set([d.contractorid, ...mv(d.ccids)].filter(Boolean));
  if ('contractorid' in vals || 'ccids' in vals) {   // onchangeContractor: owners = creator + assignees
    const ids = [vals.contractorid ?? d.contractorid, ...mv(vals.ccids ?? d.ccids)].filter(Boolean);
    vals.owner = [mv(d.owner)[0] || d.lodgedby, ...ids].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('|');
  }
  await update('defect', d, vals, req.user);
  if ('targetdate' in vals && d.caseid) await syncCaseTarget(d.caseid);
  // newly added assignees on a confirmed defect get notified (sendDefectNotifications)
  if (d.status !== ST.NEW) {
    const added = [d.contractorid, ...mv(d.ccids)].filter((x) => x && !prevAssignees.has(x));
    if (added.length) {
      const to = await assigneeEmails(added, d.projectid);
      if (to.length) await queueEmail({ to, subject: `New Defects - ${p.name}`, kind: 'defect', linkedId: d.id,
        html: mailHtml('New Defects', 'One defect has been assigned to you', [['Project', p.name], ['Location', d.location], ['Description', d.description]], `/defects/${d.id}`) });
    }
  }
  await audit(req, 'defect.edit', 'defect', d.id, Object.keys(vals));
  res.json({ ok: true });
}));
async function syncCaseTarget(caseId) {
  const rows = await q(`SELECT MAX(target_date) AS t FROM nv.defects WHERE case_id=@c AND target_date IS NOT NULL AND status<>@rej`, { c: caseId, rej: ST.REJECTED });
  await q('UPDATE nv.cases SET target_date=@t WHERE id=@c', { c: caseId, t: rows[0]?.t || null });
}

r.delete('/defects/:id', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  if (!canDeleteDefect(d, p, req.user)) throw httpErr(403, 'You cannot delete this defect');
  const files = await q(`SELECT local_path FROM nv.files WHERE linked_table=@t AND linked_id=@id`, { t: DEFECTS, id: d.id });
  await q(`DELETE FROM nv.files WHERE linked_table=@t AND linked_id=@id; DELETE FROM nv.comments WHERE defect_id=@id; DELETE FROM nv.defects WHERE id=@id`, { t: DEFECTS, id: d.id });
  files.forEach((f) => { try { if (f.local_path) fs.unlinkSync(f.local_path); } catch { /* ignore */ } });
  await addLog(d.projectid, DEFECTS, d.id, 'deleted', '', req.user.name, req.user.name);
  // an empty NEW case created for it goes too
  if (d.caseid) await q(`DELETE FROM nv.cases WHERE id=@c AND status=@s AND NOT EXISTS (SELECT 1 FROM nv.defects WHERE case_id=@c)`, { c: d.caseid, s: ST.NEW });
  await audit(req, 'defect.delete', 'defect', d.id);
  res.json({ ok: true, unitId: d.unitid });
}));

/* ================= DEFECT: workflow ================= */
r.post('/defects/:id/action', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  const c = p.useCases ? await getCase(d.caseid) : null;
  const action = req.body?.action;
  const btn = defectButtons(d, c, p, req.user).find((x) => x.action === action);
  if (!btn) throw httpErr(409, 'This action is not available for this defect any more. Refresh the page.');
  const who = req.user.name; const now = Date.now();
  let next = null;   // follow-up question for the client (complete / close the case)

  if (action === 'confirm') {
    if (await photosMissing([d], p, 'mandatoryPhotoToConfirm', FOLDER.before)) throw httpErr(409, 'You must add a Photo to your defect before Confirming');
    const vals = { status: ST.WIP, confirmationdate: now, confirmedby: who };
    if (!d.targetdate) vals.targetdate = targetCompletion(p);
    if (!p.opt('defectCounter', '')) vals.number = await defectNewNb(d);
    await update('defect', d, vals, req.user);
    await notifyAssignees(d, p, 'New Defects', 'One defect has been assigned to you');
  } else if (action === 'reject') {
    await reasonComment(d, req.user, req.body?.comment, 'reject');
    await update('defect', d, { status: ST.REJECTED, rejecteddate: now, rejectedby: who }, req.user);
    await notifyLodger(d, p, 'Defect Rejected', `${who} rejected a defect: ${req.body.comment}`);
  } else if (action === 'unreject') {
    await update('defect', d, { rejecteddate: null, rejectedby: '' }, req.user, { log: false });
    if (!c || c.status === ST.NEW) await update('defect', d, { status: ST.NEW }, req.user);
    else if (c.status === ST.WIP) await update('defect', d, { status: ST.WIP }, req.user);
    else {
      await update('case', c, { closingdate: null, closedby: '' }, req.user);
      const others = await q(`SELECT status FROM nv.defects WHERE case_id=@c AND id<>@id`, { c: c.id, id: d.id });
      const st = others.every((x) => x.status === ST.NEW) ? ST.NEW : ST.WIP;
      await update('defect', d, { status: st }, req.user);
      await update('case', c, { status: st }, req.user);
    }
  } else if (action === 'rectify') {
    if (await photosMissing([d], p, 'mandatoryPhotoToRectify', FOLDER.after)) throw httpErr(409, 'You must add a Photo to your defect before Rectifying');
    await update('defect', d, { status: ST.RECTIFIED, rectifieddate: now, rectifiedby: who }, req.user);
    await notifyLodger(d, p, 'Defect Rectified', `${who} rectified a defect`);
  } else if (action === 'complete') {
    const folder = p.useRectified && rights(req.user).isSubcon ? FOLDER.after : FOLDER.complete;
    if (await photosMissing([d], p, 'mandatoryPhotoToComplete', folder)) throw httpErr(409, 'You must add a Photo to your defect before Completing');
    await update('defect', d, { status: ST.COMPLETED, completiondate: now, completedby: who }, req.user);
    await notifyAssignees(d, p, 'Completed Defects', 'One defect was completed');
    if (c && c.status === ST.WIP && rights(req.user).canCompleteCase) {
      const open = await q(`SELECT COUNT(*) AS n FROM nv.defects WHERE case_id=@c AND status IN (1,2,9,4)`, { c: c.id });
      if (!open[0].n) next = { ask: 'All defects are complete. Do you want to complete the case?', go: `/cases/${c.id}` };
    }
  } else if (action === 'close') {
    if (await photosMissing([d], p, 'mandatoryPhotoToClose', FOLDER.close)) throw httpErr(409, 'You must add a Photo to your defect before Closing');
    await update('defect', d, { status: ST.CLOSED, closingdate: now, closedby: who }, req.user);
    if (c && c.status === ST.COMPLETED) {
      const open = await q(`SELECT COUNT(*) AS n FROM nv.defects WHERE case_id=@c AND status NOT IN (7,8)`, { c: c.id });
      if (!open[0].n) next = { ask: 'All defects are closed. Do you want to close the case?', go: `/cases/${c.id}` };
    }
  } else if (action === 'reopen') {
    await reasonComment(d, req.user, req.body?.comment, 'reopen');
    const old = d.rectifieddate || d.completiondate;
    await update('defect', d, { status: ST.WIP, rectifieddate: null, rectifiedby: '', completiondate: null, completedby: '', closingdate: null, closedby: '' }, req.user);
    if (!d.targetdate && old) await update('defect', d, { targetdate: old }, req.user, { log: false });
    if (c && c.status === ST.COMPLETED) {
      const prev = c.completiondate;
      await update('case', c, { status: ST.WIP, completedby: '', completiondate: null }, req.user);
      await insertComment({ projectid: d.projectid, caseid: c.id, owner: who, type: 1,
        comment: `Case reopened. Previous completion date was:${prev ? new Date(prev).toLocaleDateString('en-GB') : ''}` });
    }
    await notifyAssignees(d, p, 'Defect Reopened', `${who} reopened a defect: ${req.body.comment}`);
  }
  await audit(req, `defect.${action}`, 'defect', d.id);
  res.json({ ok: true, next });
}));

/* comments & photos on a defect */
r.post('/defects/:id/comments', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  if (rights(req.user).readOnly) throw httpErr(403, 'Read only');
  const text = String(req.body?.comment || '').trim();
  if (!text) throw httpErr(400, 'Comment is empty');
  const see = !!req.body?.letAssigneeSee || rights(req.user).isSubcon;
  await insertComment({ projectid: d.projectid, defectid: d.id, owner: see ? [req.user.name, d.contractorid].filter(Boolean).join('|') : req.user.name, comment: text, letAssigneeSee: see });
  if (see) await notifyAssignees(d, p, 'New Comment', `${req.user.name}: ${text}`, { cc: false });
  res.status(201).json({ ok: true });
}));
r.post('/defects/:id/photos', wrap(async (req, res) => {
  const d = await getDefect(req.params.id);
  const p = await projectInfo(d.projectid);
  const R = rights(req.user);
  if (R.readOnly || (R.isSubcon ? [ST.RECTIFIED, ST.COMPLETED, ST.CLOSED] : [ST.CLOSED]).includes(d.status)) throw httpErr(403, 'Photos can no longer be added');
  const id = await saveFile(DEFECTS, d.id, req.body, req.user, photoFolder(d, p, req.user));
  res.status(201).json({ id });
}));

/* ================= CASE (viewCase) ================= */
function caseButtons(c, p, user, defects) {
  const R = rights(user); const b = [];
  if (R.readOnly) return b;
  if (c.status === ST.NEW && R.canConfirm) b.push({ action: 'confirm', label: 'Confirm Case' });
  else if (c.status === ST.WIP && R.canCompleteCase) b.push({ action: 'complete', label: 'Complete Case' });
  else if (c.status === ST.COMPLETED && R.canClose && p.closeEnabled) b.push({ action: 'close', label: 'Close Case', signature: p.opt('signaturemandatory', '0') === '1' ? 'required' : 'optional' });
  if (c.status !== ST.NEW && R.isAdmin && defects.some((d) => d.status === ST.NEW)) b.push({ action: 'move-new', label: 'Move new defects to a new case' });
  return b;
}

r.get('/cases/:id', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  const p = await projectInfo(c.projectid);
  const [unit, drows, comments] = await Promise.all([getUnit(c.unitid), q('SELECT * FROM nv.defects WHERE case_id=@id', { id: c.id }), commentsOf('caseid', c.id)]);
  const defects = drows.map(mapDefect).sort((a, b) => a.date - b.date);
  // writeCaseDefects: Defect ID = number, else N1.. / R1.. for new / rejected without number
  const tmp = {}; let n = 0; let rj = 0;
  defects.filter((d) => !d.number).forEach((d) => { if (d.status === ST.NEW) tmp[d.id] = `N${++n}`; else if (d.status === ST.REJECTED) tmp[d.id] = `R${++rj}`; });
  const rows = [];
  let i = 0;
  for (const d of defects) {
    const cc = d.ccids ? await assigneeNames(d.ccids) : '';
    const date = d.targetdate && [ST.WIP, ST.PENDINGSTART].includes(d.status) ? d.targetdate : d.completiondate;
    rows.push({ id: d.id, sn: ++i, defectid: d.number || tmp[d.id] || '', location: d.location || 'Other', type: (d.type || 'Other') + (d.subtype ? ` - ${d.subtype}` : ''),
      description: d.description, status: d.status, statusLabel: defectStatusLabel(d.status, c.startdate), tag: mv(d.delay).join(', '),
      assignee: [await assigneeNames(d.contractorid), cc].filter(Boolean).join(', '), startdate: c.startdate || null, targetdate: date || null,
      priority: d.priority, date: d.date });
  }
  const count = (s) => defects.filter((d) => d.status === s).length;
  const photos = [];
  for (const d of defects) (await photosOf(DEFECTS, d.id)).forEach((ph) => photos.push({ ...ph, defect: d.number || d.location }));
  const info = [];
  if (unit) info.push({ label: p.zone3, value: unitFull(p, unit), link: `/units/${unit.id}` });
  info.push({ label: 'Created', at: c.date, by: c.owner });
  if (c.requestedby) info.push({ label: 'Submitted', at: c.requestdate, by: c.requestedby });
  if (c.confirmationdate) info.push({ label: c.confirmedby ? 'Confirmed' : 'Scheduled Confirmation Date', at: c.confirmationdate, by: c.confirmedby });
  else if (c.status === ST.NEW) info.push({ label: 'Scheduled Confirmation Date', value: 'None' });
  if (c.startdate) info.push({ label: 'Work Start Date', at: c.startdate });
  if (c.targetdate && !c.completiondate) info.push({ label: 'Target Completion Date', date: c.targetdate });
  if (c.completiondate) info.push({ label: c.completedby ? 'Completed' : 'Target Completion Date', at: c.completiondate, by: c.completedby });
  if (c.closingdate) info.push({ label: c.closedby ? 'Closed' : 'Target Closing Date', at: c.closingdate, by: c.closedby });
  else if (p.closeEnabled && c.status === ST.COMPLETED) info.push({ label: 'Scheduled Closing Date', value: 'None' });
  if ([ST.COMPLETED, ST.CLOSED].includes(c.status) && c.signedby) info.push({ label: 'Signed', at: c.signeddate || null, by: c.signedby, signature: c.hasSignature });
  const tags = mv(c.delay);
  if (c.status === ST.WIP && !defects.some((d) => [ST.NEW, ST.WIP, ST.PENDINGSTART].includes(d.status))) tags.push('All defects completed');
  const R = rights(req.user);
  res.json({
    case: c, project: { id: p.id, name: p.name, zone3: p.zone3, closeEnabled: p.closeEnabled },
    unit: unit ? { id: unit.id, name: unit.name, block: unit.block, level: unit.level, unit_type: unit.unit_type, plan_file_id: unit.plan_file_id, plan_local: !!unit.plan_local } : null,
    title: `Case #${c.name}`, statusLabel: defectStatusLabel(c.status, c.startdate), statusColor: statusColor(c.status, c.startdate), tags,
    info, buttons: caseButtons(c, p, req.user, defects), rows, comments, photos,
    counts: { all: defects.length, new: count(ST.NEW), wip: count(ST.WIP), pending: count(ST.PENDINGSTART), rectified: count(ST.RECTIFIED),
      completed: count(ST.COMPLETED), closed: count(ST.CLOSED), rejected: count(ST.REJECTED), comments: comments.length, photos: photos.length },
    canEdit: !R.readOnly, canComment: !R.readOnly, canCloseDefects: !R.readOnly && [ST.COMPLETED, ST.WIP].includes(c.status) && p.closeEnabled && R.canClose,
    canAddDefect: R.canCreate && !!unit,
    canArchive: !R.readOnly && !c.archived && c.status === (p.closeEnabled ? ST.CLOSED : ST.COMPLETED),
  });
}));

r.get('/cases/:id/signature', wrap(async (req, res) => {
  const [c] = await q('SELECT extra_json FROM nv.cases WHERE id=@id', { id: req.params.id });
  let e = {}; try { e = JSON.parse(c?.extra_json || '{}'); } catch { /* ignore */ }
  if (!e.signature) return res.status(404).end();
  res.type('png').send(Buffer.from(String(e.signature).replace(/^data:image\/\w+;base64,/, '').replace(/\s/g, ''), 'base64'));
}));

r.post('/cases/:id/action', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  const p = await projectInfo(c.projectid);
  const defects = (await q('SELECT * FROM nv.defects WHERE case_id=@id', { id: c.id })).map(mapDefect);
  const action = req.body?.action;
  const R = rights(req.user);
  const who = req.user.name; const now = Date.now();
  const btn = caseButtons(c, p, req.user, defects).find((x) => x.action === action);
  if (!btn && action !== 'close-defects') throw httpErr(409, 'This action is not available for this case any more. Refresh the page.');

  if (action === 'confirm') {   // confirmCase
    const news = defects.filter((d) => d.status === ST.NEW).sort((a, b) => a.date - b.date);
    if (news.length && await photosMissing(news, p, 'mandatoryPhotoToConfirm', FOLDER.before)) throw httpErr(409, 'You must add a Photo to every defect before Confirming');
    const rejected = defects.filter((d) => d.status === ST.REJECTED).length;
    if (!news.length && defects.length === rejected) {
      if (!req.body.confirmed) return res.json({ confirm: defects.length ? 'This case will be marked as completed automatically because all defects are rejected' : 'This case will be marked as completed automatically because there are zero defects' });
      await update('case', c, { confirmationdate: now, confirmedby: who, status: ST.COMPLETED, completiondate: now, completedby: who }, req.user);
      return res.json({ ok: true });
    }
    const unassigned = news.filter((d) => !d.contractorid).length;
    if (!req.body.confirmed) return res.json({ confirm: `Are you sure you want to confirm this case${unassigned ? `\n${unassigned} defects have not been assigned` : ''}` });
    const nb = caseNb(c);
    let k = 0;
    for (const d of news) await update('defect', d, { status: ST.WIP, confirmationdate: now, confirmedby: who, number: `${nb}-${++k}` }, req.user);
    await update('case', c, { status: ST.WIP, confirmationdate: now, confirmedby: who, ...(c.startdate ? {} : { startdate: now }) }, req.user);
    const target = targetCompletion(p, c.startdate || todayMs());
    for (const d of news) if (!d.targetdate) await update('defect', d, { targetdate: target }, req.user, { log: false });
    await syncCaseTarget(c.id);
    // one email per assignee: "X defects have been assigned to you"
    const per = {};
    news.forEach((d) => { if (d.contractorid) (per[d.contractorid] = per[d.contractorid] || { to: 0, cc: 0 }).to++; mv(d.ccids).forEach((x) => { (per[x] = per[x] || { to: 0, cc: 0 }).cc++; }); });
    for (const [id, n2] of Object.entries(per)) {
      const to = await assigneeEmails([id], p.id); const total = n2.to + n2.cc;
      if (to.length) await queueEmail({ to, subject: `${n2.to ? 'New Defects' : 'New Defects (CC)'} - ${p.name}`, kind: 'case', linkedId: c.id,
        html: mailHtml(n2.to ? 'New Defects' : 'New Defects (CC)', total > 1 ? `${total} defects have been assigned to you` : 'One defect has been assigned to you',
          [['Project', p.name], ['Case', c.name], ['Target Completion Date', new Date(target).toLocaleDateString('en-GB')]], `/cases/${c.id}`) });
    }
  } else if (action === 'complete') {   // completeCase
    const open = defects.filter((d) => [ST.WIP, ST.PENDINGSTART, ST.RECTIFIED].includes(d.status));
    if (open.length && await photosMissing(open, p, 'mandatoryPhotoToComplete', FOLDER.complete)) throw httpErr(409, 'You must add a Photo to every defect before Completing');
    if (!R.canComplete && open.length) throw httpErr(409, 'Defect(s) in this Case are not Completed. Please Complete the Defect(s) before Completing the Case.');
    if (!req.body.confirmed) {
      const notRect = p.useRectified ? defects.filter((d) => [ST.WIP, ST.PENDINGSTART].includes(d.status) && d.contractorid).length : 0;
      return res.json({ confirm: `Are you sure you want to complete this case${notRect ? '\nSome defects have not been rectified by the assignee yet.' : ''}` });
    }
    for (const d of open) await update('defect', d, { status: ST.COMPLETED, completiondate: now, completedby: who }, req.user);
    await update('case', c, { status: ST.COMPLETED, completiondate: now, completedby: who }, req.user);
    const ids = [...new Set(open.flatMap((d) => [d.contractorid, ...mv(d.ccids)]).filter(Boolean))];
    const to = await assigneeEmails(ids, p.id);
    if (to.length) await queueEmail({ to, subject: `Completed Defects - ${p.name}`, kind: 'case', linkedId: c.id,
      html: mailHtml('Completed Defects', `Case ${c.name} was completed`, [['Project', p.name], ['Case', c.name]], `/cases/${c.id}`) });
  } else if (action === 'close') {   // showCloseCase → onSaveCaseSignature → closeCase
    const signedby = String(req.body?.signedby || '').trim(); const signature = req.body?.signature || '';
    if (btn.signature === 'required' && (!signedby || !signature)) throw httpErr(400, 'Enter the name of the person who signed and the signature');
    const open = defects.filter((d) => ![ST.REJECTED, ST.CLOSED].includes(d.status));
    if (open.length && await photosMissing(open, p, 'mandatoryPhotoToClose', FOLDER.close)) throw httpErr(409, 'You must add a Photo to every defect before Closing');
    if (signedby || signature) {
      const [row] = await q('SELECT extra_json FROM nv.cases WHERE id=@id', { id: c.id });
      let e = {}; try { e = JSON.parse(row?.extra_json || '{}'); } catch { /* ignore */ }
      if (signature) e.signature = String(signature).replace(/^data:image\/\w+;base64,/, '');
      await q('UPDATE nv.cases SET signed_by=@s, signed_at=SYSUTCDATETIME(), extra_json=@e WHERE id=@id', { id: c.id, s: signedby || null, e: JSON.stringify(e) });
    }
    await update('case', c, { status: ST.CLOSED, closedby: who, closingdate: now }, req.user);
    for (const d of open) await update('defect', d, { status: ST.CLOSED, closingdate: now, closedby: who }, req.user);
  } else if (action === 'close-defects') {   // closeDefects (selected completed defects)
    if (!R.canClose || !p.closeEnabled) throw httpErr(403, 'Not allowed');
    const sel = new Set(req.body?.ids || []);
    const list = defects.filter((d) => sel.has(d.id) && d.status === ST.COMPLETED);
    if (!list.length) throw httpErr(400, 'Select completed defects to close');
    if (await photosMissing(list, p, 'mandatoryPhotoToClose', FOLDER.close)) throw httpErr(409, 'You must add a Photo to every defect before Closing');
    for (const d of list) await update('defect', d, { status: ST.CLOSED, closingdate: now, closedby: who }, req.user);
  } else if (action === 'move-new') {   // moveNewDefects: NEW defects of a running case go to a new case
    const unit = await getUnit(c.unitid);
    const id = newId(); const name = await newCaseName(p, unit);
    await q(`INSERT INTO nv.cases(id, project_id, unit_id, name, status, owner, created_at, is_archived, extra_json) VALUES (@id,@pid,@u,@n,@s,@o,SYSUTCDATETIME(),0,'{"src":"app"}')`,
      { id, pid: p.id, u: unit.id, n: name, s: ST.NEW, o: who });
    for (const d of defects.filter((x) => x.status === ST.NEW)) await update('defect', d, { caseid: id }, req.user);
    await audit(req, 'case.move-new', 'case', c.id, { to: id });
    return res.json({ ok: true, go: `/cases/${id}` });
  }
  await audit(req, `case.${action}`, 'case', c.id);
  res.json({ ok: true });
}));

r.get('/cases/:id/edit', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  const p = await projectInfo(c.projectid);
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const last = p.closeEnabled ? c.status === ST.CLOSED : c.status === ST.COMPLETED;
  res.json({ case: c, project: { id: p.id, name: p.name, closeEnabled: p.closeEnabled }, admin: (last && R.isAdmin) || (!last && R.isPower),
    canDelete: R.isAdmin || (c.status === ST.NEW && c.owner === req.user.name),
    statuses: [ST.NEW, ST.PENDINGSTART, ST.WIP, ST.COMPLETED, ...(p.closeEnabled ? [ST.CLOSED] : [])].map((s) => ({ value: s, label: STATUS_LABEL[s] })),
    rights: { confirm: R.canConfirm, completeCase: R.canCompleteCase, close: R.canClose } });
}));
r.put('/cases/:id', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  const p = await projectInfo(c.projectid);
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const last = p.closeEnabled ? c.status === ST.CLOSED : c.status === ST.COMPLETED;
  const admin = (last && R.isAdmin) || (!last && R.isPower);
  const allowed = new Set(['delay', 'ref']);
  if (admin) ['name', 'date', 'status', 'confirmationdate', 'confirmedby', 'interventiondate', 'startdate', 'targetdate', 'completiondate', 'completedby', 'closingdate', 'closedby'].forEach((k) => allowed.add(k));
  if (R.canConfirm && c.status === ST.NEW) ['confirmationdate', 'interventiondate'].forEach((k) => allowed.add(k));
  if ([ST.PENDINGSTART, ST.WIP].includes(c.status) && (R.canCompleteCase || R.canConfirm)) ['startdate', 'interventiondate', 'targetdate'].forEach((k) => allowed.add(k));
  if (p.closeEnabled && R.canClose && c.status === ST.COMPLETED) allowed.add('closingdate');
  const vals = {};
  for (const [k, v] of Object.entries(req.body || {})) if (allowed.has(k)) vals[k] = typeof v === 'string' ? v.trim() : v;
  if ('ref' in vals) { await q('UPDATE nv.cases SET ref=@r WHERE id=@id', { id: c.id, r: vals.ref || null }); delete vals.ref; }
  await update('case', c, vals, req.user);
  // "Update linked defects": dates/status pushed down to the defects (admin option)
  if (admin && req.body?.updateAll) {
    const ds = (await q('SELECT * FROM nv.defects WHERE case_id=@id AND status<>@r', { id: c.id, r: ST.REJECTED })).map(mapDefect);
    const push = {}; ['status', 'targetdate', 'confirmationdate', 'confirmedby', 'completiondate', 'completedby', 'closingdate', 'closedby'].forEach((k) => { if (k in vals) push[k] = vals[k]; });
    for (const d of ds) await update('defect', d, push, req.user);
  }
  await audit(req, 'case.edit', 'case', c.id, Object.keys(vals));
  res.json({ ok: true });
}));
r.delete('/cases/:id', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  const R = rights(req.user);
  if (!(R.isAdmin || (c.status === ST.NEW && c.owner === req.user.name))) throw httpErr(403, 'You cannot delete this case');
  const ids = (await q('SELECT id FROM nv.defects WHERE case_id=@id', { id: c.id })).map((x) => x.id);
  const files = ids.length ? await q(`SELECT local_path FROM nv.files WHERE linked_table=@t AND linked_id IN (SELECT value FROM OPENJSON(@ids))`, { t: DEFECTS, ids: JSON.stringify(ids) }) : [];
  await q(`DELETE FROM nv.files WHERE linked_table=@t AND linked_id IN (SELECT value FROM OPENJSON(@ids));
           DELETE FROM nv.comments WHERE case_id=@id OR defect_id IN (SELECT value FROM OPENJSON(@ids));
           DELETE FROM nv.defects WHERE case_id=@id; DELETE FROM nv.cases WHERE id=@id`, { t: DEFECTS, id: c.id, ids: JSON.stringify(ids) });
  files.forEach((f) => { try { if (f.local_path) fs.unlinkSync(f.local_path); } catch { /* ignore */ } });
  await addLog(c.projectid, CASES, c.id, 'deleted', c.name, req.user.name, req.user.name);
  await audit(req, 'case.delete', 'case', c.id);
  res.json({ ok: true, unitId: c.unitid });
}));
r.post('/cases/:id/comments', wrap(async (req, res) => {
  const c = await getCase(req.params.id);
  if (!c) throw httpErr(404, 'Case not found');
  if (rights(req.user).readOnly) throw httpErr(403, 'Read only');
  const text = String(req.body?.comment || '').trim();
  if (!text) throw httpErr(400, 'Comment is empty');
  await insertComment({ projectid: c.projectid, caseid: c.id, owner: req.user.name, comment: text });
  res.status(201).json({ ok: true });
}));

/* ================= UNIT: comments, files/photos (unit ＋ menu) ================= */
r.get('/units/:id/comments', wrap(async (req, res) => res.json(await commentsOf('unitid', req.params.id))));
r.post('/units/:id/comments', wrap(async (req, res) => {
  const unit = await getUnit(req.params.id);
  if (!unit) throw httpErr(404, 'Unit not found');
  if (rights(req.user).readOnly) throw httpErr(403, 'Read only');
  const text = String(req.body?.comment || '').trim();
  if (!text) throw httpErr(400, 'Comment is empty');
  await insertComment({ projectid: unit.project_id, unitid: unit.id, owner: req.user.name, comment: text });
  res.status(201).json({ ok: true });
}));
r.post('/units/:id/files', wrap(async (req, res) => {
  const unit = await getUnit(req.params.id);
  if (!unit) throw httpErr(404, 'Unit not found');
  if (rights(req.user).readOnly) throw httpErr(403, 'Read only');
  const id = await saveFile(UNITS, unit.id, req.body, req.user, '');
  await audit(req, 'unit.file', 'unit', unit.id, { id });
  res.status(201).json({ id });
}));
r.delete('/comments/:id', wrap(async (req, res) => {
  const [c] = await q('SELECT owner FROM nv.comments WHERE id=@id', { id: req.params.id });
  if (!c) throw httpErr(404, 'Comment not found');
  if (!(rights(req.user).isAdmin || mv(c.owner)[0] === req.user.name)) throw httpErr(403, 'You can only delete your own comments');
  await q('UPDATE nv.comments SET deleted_by=@u WHERE id=@id', { id: req.params.id, u: req.user.name });
  res.json({ ok: true });
}));

/* ================= Defects list actions: Assign To · Import · Update target dates · Archive ================= */
const requireAdmin = (req) => { if (!rights(req.user).isAdmin) throw httpErr(403, 'Only administrators can do this'); };

r.get('/projects/:pid/assignee-options', wrap(async (req, res) => res.json((await projectAssignees(req.params.pid)).map((a) => ({ id: a.id, name: a.name, type: a.type })))));

/* assignToPane → onAssignTo: open defects only */
r.post('/projects/:pid/defects/assign', wrap(async (req, res) => {
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const p = await projectInfo(req.params.pid);
  const ids = (req.body?.ids || []).map(String); const assignee = String(req.body?.assignee || '');
  if (!ids.length) throw httpErr(400, 'Please select at least one item from the list');
  if (!assignee) throw httpErr(400, 'Select an assignee');
  const defects = (await q(`SELECT * FROM nv.defects WHERE project_id=@pid AND id IN (SELECT value FROM OPENJSON(@ids))`, { pid: p.id, ids: JSON.stringify(ids) })).map(mapDefect);
  if (defects.some((d) => [ST.COMPLETED, ST.CLOSED].includes(d.status))) throw httpErr(409, 'You can only assign open defects');
  let wip = 0;
  for (const d of defects.filter((x) => x.contractorid !== assignee)) {
    const owner = [mv(d.owner)[0] || d.lodgedby, assignee, ...mv(d.ccids)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('|');
    await update('defect', d, { contractorid: assignee, owner }, req.user);
    if (d.status === ST.WIP) wip++;
  }
  if (wip) {
    const to = await assigneeEmails([assignee], p.id);
    if (to.length) await queueEmail({ to, subject: `New Defects - ${p.name}`, kind: 'defect', linkedId: p.id,
      html: mailHtml('New Defects', wip > 1 ? `${wip} defects have been assigned to you` : 'One defect has been assigned to you', [['Project', p.name]], `/p/${p.id}/defects?tab=wip`) });
  }
  await audit(req, 'defect.assign', 'project', p.id, { ids, assignee });
  res.json({ ok: true, updated: defects.length });
}));

/* ImportDefects: same columns as Novade's "Import Defect Sample" */
export const IMPORT_HEADER = ['Block', 'Level', 'Unit', 'Case Number', 'Case Status (NEW)', 'Defect status (NEW/ WIP/ REJECTED/ COMPLETED or CLOSED)',
  'Location', 'Type', 'Subtype', 'Description', 'Contractor', 'Lodge Date', 'Lodged by', 'Confirmation Date', 'Confirmed by', 'Target Date',
  'Completion Date', 'Completed by', 'Closing Date', 'Closed by', 'Rejected Date', 'Rejected by', 'Tag', 'Comment', 'Before Photo', 'After Photo'];
const parseDate = (v) => {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return v > 100000000000 ? v : Math.round((v - 25569) * 86400000);   // Excel serial
  const m = String(v).trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) { const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); return new Date(y, Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0)).getTime(); }
  const t = Date.parse(v); return Number.isNaN(t) ? NaN : t;
};
r.get('/projects/:pid/defects/import-header', wrap(async (req, res) => {
  const p = await projectInfo(req.params.pid);
  res.json({ header: IMPORT_HEADER.map((h, i) => (i === 0 ? p.zone1 || h : i === 1 ? p.zone2 || h : i === 2 ? p.zone3 || h : h)) });
}));
r.post('/projects/:pid/defects/import', wrap(async (req, res) => {
  requireAdmin(req);
  const p = await projectInfo(req.params.pid);
  const lines = req.body?.lines || [];   // array of arrays, first line = header
  if (lines.length < 2) throw httpErr(400, 'The file has no data lines');
  const head = lines[0].map((x) => String(x || '').trim().toLowerCase());
  const want = IMPORT_HEADER.map((h, i) => (i === 0 ? p.zone1 || h : i === 1 ? p.zone2 || h : i === 2 ? p.zone3 || h : h));
  const col = {};
  for (let i = 0; i < want.length; i++) {
    const k = head.indexOf(want[i].toLowerCase()); const alt = head.indexOf(IMPORT_HEADER[i].toLowerCase());
    if (k < 0 && alt < 0) return res.json({ errors: [{ line: 1, msg: `Missing column "${want[i]}"` }] });
    col[i] = k >= 0 ? k : alt;
  }
  const g = (line, i) => String(line[col[i]] ?? '').trim();
  const raw = (line, i) => line[col[i]];
  const units = await q('SELECT id, block, level, name FROM nv.units WHERE project_id=@pid', { pid: p.id });
  const unitByKey = Object.fromEntries(units.map((u) => [[u.block || '', u.level || '', u.name || ''].join('|').toLowerCase(), u]));
  const assignees = await projectAssignees(p.id);
  const byName = Object.fromEntries(assignees.map((a) => [a.name.toLowerCase(), a.id]));
  const existingCases = await q('SELECT id, unit_id, name, status FROM nv.cases WHERE project_id=@pid AND is_archived=0', { pid: p.id });
  const ST_IN = { new: ST.NEW, wip: ST.WIP, completed: ST.COMPLETED, rejected: ST.REJECTED, closed: ST.CLOSED };
  const errors = []; const out = []; const newCases = {};
  lines.slice(1).forEach((line, idx) => {
    if (!line.some((x) => String(x ?? '').trim())) return;
    const ln = idx + 2;
    const unit = unitByKey[[g(line, 0), g(line, 1), g(line, 2)].join('|').toLowerCase()];
    if (!unit) errors.push({ line: ln, msg: `${p.zone3}: not found` });
    const stIn = g(line, 5).toLowerCase(); const status = ST_IN[stIn];
    if (!status) errors.push({ line: ln, msg: `Unrecognise status ${stIn}` });
    const date = parseDate(raw(line, 11));
    if (!date) errors.push({ line: ln, msg: 'Lodge date is missing' }); else if (Number.isNaN(date)) errors.push({ line: ln, msg: 'Lodge date could not be read' }); else if (date > Date.now()) errors.push({ line: ln, msg: 'Lodge date is in the future' });
    const d = { unit, status, date, location: g(line, 6), type: /^other$/i.test(g(line, 7)) ? '' : g(line, 7), subtype: g(line, 8), description: g(line, 9), lodgedby: g(line, 12),
      confirmationdate: parseDate(raw(line, 13)), confirmedby: g(line, 14), targetdate: parseDate(raw(line, 15)), completiondate: parseDate(raw(line, 16)), completedby: g(line, 17),
      closingdate: parseDate(raw(line, 18)), closedby: g(line, 19), rejecteddate: parseDate(raw(line, 20)), rejectedby: g(line, 21), delay: g(line, 22), comment: g(line, 23) };
    if (!d.lodgedby) errors.push({ line: ln, msg: 'Missing lodgedby' });
    if (status === ST.COMPLETED && (!d.completiondate || !d.completedby)) errors.push({ line: ln, msg: 'Need to have both completion date and completed by' });
    if (status === ST.CLOSED && (!d.closingdate || !d.closedby)) errors.push({ line: ln, msg: 'Need to have both closing date and closed by' });
    if (status === ST.REJECTED && (!d.rejecteddate || !d.rejectedby)) errors.push({ line: ln, msg: 'Need to have both rejection date and rejected by' });
    const ct = g(line, 10);
    if (ct) { d.contractorid = byName[ct.toLowerCase()]; if (!d.contractorid) errors.push({ line: ln, msg: `Could not find contractor "${ct}"` }); }
    const cn = g(line, 3);
    if (cn && unit) {
      const ex = existingCases.find((c) => c.unit_id === unit.id && c.name === cn);
      if (ex) d.caseid = ex.id;
      else { const k = `${unit.id}|${cn}`; newCases[k] = newCases[k] || { unit, name: cn, status: ST.NEW }; d.caseKey = k; }
    }
    out.push(d);
  });
  if (errors.length) return res.json({ errors });
  if (!req.body.confirmed) return res.json({ confirm: `Confirm importing ${out.length} defects and ${Object.keys(newCases).length} cases` });
  const caseIds = {};
  for (const [k, c] of Object.entries(newCases)) {
    const id = newId(); caseIds[k] = id;
    await q(`INSERT INTO nv.cases(id, project_id, unit_id, name, status, owner, created_at, is_archived, extra_json) VALUES (@id,@pid,@u,@n,@s,@o,SYSUTCDATETIME(),0,'{"src":"app"}')`,
      { id, pid: p.id, u: c.unit.id, n: c.name, s: c.status, o: req.user.name });
  }
  for (const d of out) {
    const id = newId(); const dt = (x) => (x ? new Date(x) : null);
    await q(`INSERT INTO nv.defects(id, project_id, unit_id, case_id, status, priority, location, type, subtype, description, contractor_id, owner, lodged_by, created_at,
               confirmed_at, confirmed_by, target_date, completed_at, completed_by, closed_at, closed_by, rejected_at, rejected_by, tags, is_archived, extra_json)
             VALUES (@id,@pid,@u,@c,@s,0,@loc,@ty,@st,@de,@ct,@ow,@lb,@d,@ca,@cb,@td,@co,@cob,@cl,@clb,@rj,@rjb,@tg,0,@ex)`,
    { id, pid: p.id, u: d.unit.id, c: d.caseid || caseIds[d.caseKey] || null, s: d.status, loc: d.location, ty: d.type, st: d.subtype, de: d.description,
      ct: d.contractorid || '', ow: [d.lodgedby, d.contractorid].filter(Boolean).join('|'), lb: d.lodgedby, d: dt(d.date), ca: dt(d.confirmationdate), cb: d.confirmedby || null,
      td: dt(d.targetdate), co: dt(d.completiondate), cob: d.completedby || null, cl: dt(d.closingdate), clb: d.closedby || null, rj: dt(d.rejecteddate), rjb: d.rejectedby || null,
      tg: d.delay || null, ex: JSON.stringify({ phase: p.phase & 3, imported: true, src: 'app' }) });
    if (d.comment) await insertComment({ projectid: p.id, defectid: id, owner: d.lodgedby, comment: d.comment });
  }
  await audit(req, 'defect.import', 'project', p.id, { defects: out.length, cases: Object.keys(newCases).length });
  res.json({ ok: true, defects: out.length, cases: Object.keys(newCases).length });
}));

/* showUpdateTargetDatesPane: download current dates, upload new ones */
r.get('/projects/:pid/target-dates', wrap(async (req, res) => {
  requireAdmin(req);
  const p = await projectInfo(req.params.pid);
  const table = req.query.table === 'cases' ? 'cases' : 'defects';
  const head = ['id', p.zone1, p.zone2, p.zone3];
  if (table === 'cases') {
    const rows = await q(`SELECT c.id, u.block, u.level, u.name AS unit, c.name, c.status, c.start_date, c.target_date FROM nv.cases c LEFT JOIN nv.units u ON u.id=c.unit_id
      WHERE c.project_id=@pid AND c.is_archived=0 ORDER BY c.status`, { pid: p.id });
    return res.json({ rows: [[...head, 'Name', 'Status', 'Target Completion Date'],
      ...rows.map((x) => [x.id, x.block, x.level, x.unit, x.name, defectStatusLabel(x.status, ms(x.start_date)), x.target_date ? new Date(x.target_date).toLocaleDateString('en-GB') : ''])] });
  }
  const rows = await q(`SELECT d.id, u.block, u.level, u.name AS unit, c.name AS cname, c.start_date, d.type, d.subtype, d.description, d.status, d.target_date
    FROM nv.defects d LEFT JOIN nv.units u ON u.id=d.unit_id LEFT JOIN nv.cases c ON c.id=d.case_id WHERE d.project_id=@pid AND d.is_archived=0 ORDER BY d.case_id`, { pid: p.id });
  res.json({ rows: [[...head, 'Case', 'Type', 'Subtype', 'Description', 'Status', 'Target Completion Date'],
    ...rows.map((x) => [x.id, x.block, x.level, x.unit, x.cname || '', x.type, x.subtype, x.description, defectStatusLabel(x.status, ms(x.start_date)), x.target_date ? new Date(x.target_date).toLocaleDateString('en-GB') : ''])] });
}));
r.post('/projects/:pid/target-dates', wrap(async (req, res) => {
  requireAdmin(req);
  const p = await projectInfo(req.params.pid);
  const table = req.body?.table === 'cases' ? 'cases' : 'defects';
  const lines = req.body?.lines || [];
  const head = (lines[0] || []).map((x) => String(x || '').trim());
  const iId = head.indexOf('id'); const iDate = head.indexOf('Target Completion Date');
  if (iId < 0) throw httpErr(400, 'Missing column id');
  if (iDate < 0) throw httpErr(400, 'Missing column Target Completion Date');
  const items = lines.slice(1).filter((l) => l[iId]);
  if (!req.body.confirmed) return res.json({ confirm: `Update ${items.length} items?` });
  let n = 0;
  for (const l of items) {
    const t = parseDate(l[iDate]);
    if (Number.isNaN(t)) continue;
    const rec = table === 'cases' ? await getCase(String(l[iId])) : await getDefect(String(l[iId])).catch(() => null);
    if (!rec || rec.projectid !== p.id) continue;
    await update(table === 'cases' ? 'case' : 'defect', rec, { targetdate: t || null }, req.user);
    n++;
  }
  await audit(req, 'targetdates.import', 'project', p.id, { table, n });
  res.json({ ok: true, updated: n });
}));

/* exportCasesLogs: every change on the project's cases and their defects */
r.post('/projects/:pid/case-logs', wrap(async (req, res) => {
  const p = await projectInfo(req.params.pid);
  const ids = req.body?.ids || [];
  const rows = await q(`SELECT l.created_at, l.owner, l.linked_table, l.col, l.old_value, l.new_value, c.name AS case_name, d.number, d.location
    FROM nv.quality_logs l
    LEFT JOIN nv.cases c ON (l.linked_table='novadetrack.cases' AND c.id=l.linked_id)
    LEFT JOIN nv.defects d ON (l.linked_table='novadetrack.defects' AND d.id=l.linked_id)
    LEFT JOIN nv.cases c2 ON c2.id=d.case_id
    WHERE l.project_id=@pid AND (@all=1 OR c.id IN (SELECT value FROM OPENJSON(@ids)) OR c2.id IN (SELECT value FROM OPENJSON(@ids)))
    ORDER BY l.created_at DESC`, { pid: p.id, ids: JSON.stringify(ids), all: ids.length ? 0 : 1 });
  const v = (col, x) => (col === 'status' ? STATUS_LABEL[x] || x : /date$/.test(col) && Number(x) ? new Date(Number(x)).toLocaleString('en-GB') : x);
  res.json({ rows: [['Date', 'Owner', 'Record', 'Case / Defect', 'Field', 'New', 'Old'],
    ...rows.map((x) => [new Date(x.created_at).toLocaleString('en-GB'), x.owner, x.linked_table === CASES ? 'Case' : 'Defect',
      x.linked_table === CASES ? x.case_name || '' : [x.number, x.location].filter(Boolean).join(' '), x.col, v(x.col, x.new_value), v(x.col, x.old_value)])] });
}));

/* Archive: final-stage defects / cases go to the archive (units keep the archived counters like Novade) */
async function archive(p, cases, defects) {
  const byUnit = {};
  const bump = (u, k, n = 1) => { byUnit[u] = byUnit[u] || { d: 0, c: 0, r: 0, h: 0 }; byUnit[u][k] += n; };
  defects.forEach((d) => { if (d.status === ST.REJECTED) bump(d.unitid, 'r'); else bump(d.unitid, 'd'); if (d.priority) bump(d.unitid, 'h'); });
  cases.forEach((c) => bump(c.unitid, 'c'));
  if (defects.length) await q(`UPDATE nv.defects SET is_archived=1 WHERE id IN (SELECT value FROM OPENJSON(@ids))`, { ids: JSON.stringify(defects.map((d) => d.id)) });
  if (cases.length) await q(`UPDATE nv.cases SET is_archived=1 WHERE id IN (SELECT value FROM OPENJSON(@ids))`, { ids: JSON.stringify(cases.map((c) => c.id)) });
  for (const [u, k] of Object.entries(byUnit)) {
    await q(`UPDATE nv.units SET defects_archived=ISNULL(defects_archived,0)+@d, cases_archived=ISNULL(cases_archived,0)+@c,
      rejected_archived=ISNULL(rejected_archived,0)+@r, high_prio_archived=ISNULL(high_prio_archived,0)+@h WHERE id=@u`, { u, ...k });
  }
}
r.post('/projects/:pid/defects/archive', wrap(async (req, res) => {
  requireAdmin(req);
  const p = await projectInfo(req.params.pid);
  const final = p.closeEnabled ? ST.CLOSED : ST.COMPLETED;
  const ids = req.body?.ids || [];
  const defects = (await q(`SELECT * FROM nv.defects WHERE project_id=@pid AND is_archived=0 AND status IN (@f, @r) AND id IN (SELECT value FROM OPENJSON(@ids))`,
    { pid: p.id, f: final, r: ST.REJECTED, ids: JSON.stringify(ids) })).map(mapDefect);
  if (!defects.length) throw httpErr(400, `Select ${STATUS_LABEL[final]} or Rejected defects to archive`);
  if (!req.body.confirmed) return res.json({ confirm: defects.length === 1 ? 'This will archive this defect. Proceed?' : `This will archive ${defects.length} defects. Proceed?` });
  await archive(p, [], defects);
  await audit(req, 'defect.archive', 'project', p.id, { n: defects.length });
  res.json({ ok: true, archived: defects.length });
}));
r.post('/projects/:pid/cases/archive', wrap(async (req, res) => {
  const R = rights(req.user);
  if (R.readOnly) throw httpErr(403, 'Read only');
  const p = await projectInfo(req.params.pid);
  const final = p.closeEnabled ? ST.CLOSED : ST.COMPLETED;
  const ids = req.body?.ids || [];
  const cases = (await q(`SELECT * FROM nv.cases WHERE project_id=@pid AND is_archived=0 AND status=@f AND id IN (SELECT value FROM OPENJSON(@ids))`,
    { pid: p.id, f: final, ids: JSON.stringify(ids) })).map(mapCase);
  if (!cases.length) throw httpErr(400, `Only ${STATUS_LABEL[final]} cases can be archived`);
  if (!req.body.confirmed) return res.json({ confirm: cases.length === 1 ? 'This will archive this case and its defects. Proceed?' : `This will archive ${cases.length} cases and their defects. Proceed?` });
  const defects = (await q(`SELECT * FROM nv.defects WHERE is_archived=0 AND case_id IN (SELECT value FROM OPENJSON(@ids))`, { ids: JSON.stringify(cases.map((c) => c.id)) })).map(mapDefect);
  await archive(p, cases, defects);
  await audit(req, 'case.archive', 'project', p.id, { n: cases.length });
  res.json({ ok: true, archived: cases.length });
}));

/* My Actions (getMyActionsCaseDefectsData): cases to confirm / complete / close, defects to rectify / complete / close / assign */
r.get('/quality-actions', wrap(async (req, res) => {
  const R = rights(req.user);
  const pid = String(req.query.project || '');
  const out = { cases: { toConfirm: [], toComplete: [], toClose: [] }, defects: { toRectify: [], toComplete: [], toClose: [], toAssign: [] } };
  if (R.readOnly) return res.json(out);
  const [cases, defects, projects] = await q(`
    SELECT c.id, c.project_id, c.name, c.status, c.start_date, c.created_at, c.owner, u.block, u.level, u.name AS unit FROM nv.cases c LEFT JOIN nv.units u ON u.id=c.unit_id
      WHERE c.is_archived=0 AND c.status IN (1,2,5) AND (@pid='' OR c.project_id=@pid);
    SELECT d.id, d.project_id, d.case_id, d.number, d.location, d.type, d.description, d.status, d.contractor_id, d.created_at, d.target_date, u.block, u.level, u.name AS unit
      FROM nv.defects d LEFT JOIN nv.units u ON u.id=d.unit_id WHERE d.is_archived=0 AND d.status IN (1,2,4,5) AND (@pid='' OR d.project_id=@pid);
    SELECT id, phase, options_json FROM nv.projects;`, { pid });
  const proj = Object.fromEntries(projects.map((x) => { let o = {}; try { o = JSON.parse(x.options_json || '{}').novadetrack || {}; } catch { /* ignore */ } return [x.id, { close: (x.phase || 0) >= 2, rect: o.useRectified === '1' }]; }));
  const caseOk = new Set();
  if (!R.isSubcon) cases.forEach((c) => {
    const row = { ...c, statusLabel: defectStatusLabel(c.status, ms(c.start_date)) };
    if (c.status === ST.NEW && R.canConfirm) out.cases.toConfirm.push(row);
    else if (c.status === ST.WIP && R.canCompleteCase) out.cases.toComplete.push(row);
    else if (c.status === ST.COMPLETED && R.canClose && proj[c.project_id]?.close) out.cases.toClose.push(row);
    caseOk.add(c.id);
  });
  const allCases = new Set((await q(`SELECT id FROM nv.cases WHERE is_archived=0 ${pid ? 'AND project_id=@pid' : ''}`, { pid })).map((x) => x.id));
  const canAssign = R.canConfirm && R.canComplete;
  defects.forEach((d) => {
    if (R.isSubcon && !isAssignee({ contractorid: d.contractor_id || '' }, req.user)) return;
    if (!R.isSubcon && d.case_id && !allCases.has(d.case_id)) return;
    const row = { ...d, statusLabel: defectStatusLabel(d.status) };
    const pr = proj[d.project_id] || {};
    const canRectify = pr.rect && R.canComplete && R.isSubcon;
    if ([ST.NEW, ST.WIP].includes(d.status) && canAssign && !d.contractor_id) out.defects.toAssign.push(row);
    if (canRectify && d.status === ST.WIP) out.defects.toRectify.push(row);
    else if (R.canComplete && !canRectify && d.status === ST.WIP) out.defects.toComplete.push(row);
    else if (R.canComplete && d.status === ST.RECTIFIED && pr.rect && !R.isSubcon) out.defects.toComplete.push(row);
    else if (R.canClose && pr.close && d.status === ST.COMPLETED) out.defects.toClose.push(row);
  });
  res.json(out);
}));

export default r;
