/* Endpoints for the Novade-identical screens (same tabs, same columns). */
import { Router } from 'express';
import { q } from '../db.js';
import { defectsDashboard } from '../nv/defectsDashboard.js';
import { defectsByUnits } from '../nv/defectsByUnits.js';
import { casesList, defectsList, assigneesList } from '../nv/lists.js';
import { formsDashboard, formsByUnits } from '../nv/formsDashboard.js';
import { projectFiles } from '../nv/files.js';
import { homeForms } from '../nv/home.js';
import { projectBoards, boardData } from '../nv/boards.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

export const CASE_STATUS = { 0: 'New', 1: 'Pending Start', 2: 'WIP', 3: 'Completed', 7: 'Closed', 9: 'Reopen' };
export const DEFECT_STATUS = { 0: 'New', 1: 'Pending', 2: 'WIP', 3: 'Rectified', 4: 'Completed', 7: 'Closed', 8: 'Rejected' };
const page = (req) => ({ off: (Math.max(1, Number(req.query.page || 1)) - 1) * 100, size: 100 });
const SORT = (req, allowed, def) => {
  const s = String(req.query.sort || '');
  const [col, dir] = s.split(':');
  return allowed[col] ? `${allowed[col]} ${dir === 'desc' ? 'DESC' : 'ASC'}` : def;
};
/* form buckets as Novade counts them */
const BUCKETS = `
  SUM(CASE WHEN f.status_no = 0 AND f.is_archived = 0 THEN 1 ELSE 0 END) AS draft,
  SUM(CASE WHEN f.status_no > 0 AND f.is_closed = 0 THEN 1 ELSE 0 END) AS in_progress,
  SUM(CASE WHEN f.is_closed = 1 THEN 1 ELSE 0 END) AS closed,
  SUM(CASE WHEN f.status_no < 0 THEN 1 ELSE 0 END) AS rejected,
  COUNT(*) AS total`;

/* =================== HOME: Dashboard (By Cases … By Forms) =================== */
r.get('/home/dashboard/:tab', wrap(async (req, res) => {
  const tab = req.params.tab;
  if (tab === 'forms') return res.json(await homeForms());
  if (tab === 'cases' || tab === 'defects') {
    const t = tab === 'cases' ? 'nv.cases' : 'nv.defects';
    const cols = tab === 'cases'
      ? `SUM(CASE WHEN c.status=0 THEN 1 ELSE 0 END) AS new_, SUM(CASE WHEN c.status=1 THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN c.status=2 THEN 1 ELSE 0 END) AS wip, SUM(CASE WHEN c.status=3 THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN c.status=7 THEN 1 ELSE 0 END) AS closed`
      : `SUM(CASE WHEN c.status=0 THEN 1 ELSE 0 END) AS new_, SUM(CASE WHEN c.status=1 THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN c.status=2 THEN 1 ELSE 0 END) AS wip, SUM(CASE WHEN c.status=3 THEN 1 ELSE 0 END) AS rectified,
         SUM(CASE WHEN c.status=4 THEN 1 ELSE 0 END) AS completed, SUM(CASE WHEN c.status=7 THEN 1 ELSE 0 END) AS closed`;
    const rows = await q(`
      SELECT p.id AS project_id, p.name AS project, (SELECT COUNT(*) FROM nv.units u WHERE u.project_id=p.id) AS units,
             ${cols.replace(/c\.status/g, 'x.status')}, COUNT(x.id) AS total
      FROM nv.projects p LEFT JOIN ${t} x ON x.project_id = p.id
      WHERE p.id IN (SELECT DISTINCT project_id FROM nv.units) AND EXISTS (SELECT 1 FROM nv.forms f WHERE f.project_id=p.id)
      GROUP BY p.id, p.name ORDER BY p.name`);
    const aging = await q(`SELECT DATEDIFF(day, created_at, SYSUTCDATETIME()) / 30 AS months, COUNT(*) AS n
                           FROM ${t} WHERE status = 2 GROUP BY DATEDIFF(day, created_at, SYSUTCDATETIME()) / 30`);
    return res.json({ rows, aging });
  }
  if (tab === 'assignee') {
    return res.json({ rows: await q(`
      SELECT a.name AS assignee,
        SUM(CASE WHEN d.status=2 THEN 1 ELSE 0 END) AS wip, SUM(CASE WHEN d.status=3 THEN 1 ELSE 0 END) AS rectified,
        SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) AS completed, COUNT(d.id) AS total,
        AVG(CASE WHEN d.rectified_at IS NOT NULL THEN DATEDIFF(day, d.created_at, d.rectified_at) END) AS response_days
      FROM (SELECT id, name FROM nv.companies UNION ALL SELECT id, name FROM nv.flex_groups) a
      LEFT JOIN nv.defects d ON d.contractor_id = a.id
      GROUP BY a.name ORDER BY a.name`) });
  }
  if (tab === 'user') {
    const [defects, cases] = await q(`
      SELECT TOP 50 lodged_by AS name, COUNT(*) AS n FROM nv.defects WHERE created_at >= DATEADD(day,-30,SYSUTCDATETIME()) GROUP BY lodged_by ORDER BY n DESC;
      SELECT TOP 50 owner AS name, COUNT(*) AS n FROM nv.cases WHERE created_at >= DATEADD(day,-30,SYSUTCDATETIME()) GROUP BY owner ORDER BY n DESC;`);
    return res.json({ defects, cases });
  }
  if (tab === 'type') {
    return res.json({ rows: await q(`SELECT type, subtype, COUNT(*) AS n FROM nv.defects GROUP BY type, subtype ORDER BY n DESC`) });
  }
  if (tab === 'date') {
    return res.json({ rows: await q(`SELECT FORMAT(created_at,'yyyy-MM') AS month, COUNT(*) AS lodged,
        SUM(CASE WHEN closed_at IS NOT NULL THEN 1 ELSE 0 END) AS closed FROM nv.defects
        WHERE created_at IS NOT NULL GROUP BY FORMAT(created_at,'yyyy-MM') ORDER BY month`) });
  }
  if (tab === 'forms') {
    return res.json({ rows: await q(`
      WITH uf AS (
        SELECT u.id, u.project_id, COUNT(f.id) AS n,
               SUM(CASE WHEN f.is_closed=0 AND f.status_no>=0 THEN 1 ELSE 0 END) AS open_n,
               SUM(CASE WHEN f.status_no<0 THEN 1 ELSE 0 END) AS rej_n
        FROM nv.units u LEFT JOIN nv.v_forms f ON f.unit_id=u.id GROUP BY u.id, u.project_id)
      SELECT p.id AS project_id, p.name AS project,
        (SELECT COUNT(*) FROM uf WHERE uf.project_id=p.id) AS units,
        (SELECT COUNT(*) FROM uf WHERE uf.project_id=p.id AND n=0) AS units_no_form,
        (SELECT COUNT(*) FROM uf WHERE uf.project_id=p.id AND open_n>0) AS units_in_progress,
        (SELECT COUNT(*) FROM uf WHERE uf.project_id=p.id AND n>0 AND open_n=0 AND rej_n=0) AS units_all_closed,
        (SELECT COUNT(*) FROM uf WHERE uf.project_id=p.id AND rej_n>0) AS units_rejected,
        b.draft, b.in_progress, b.closed, b.rejected, b.total
      FROM nv.projects p CROSS APPLY (SELECT ${BUCKETS} FROM nv.v_forms f WHERE f.project_id=p.id) b
      WHERE EXISTS (SELECT 1 FROM nv.units u WHERE u.project_id=p.id) ORDER BY p.name`) });
  }
  res.status(404).json({ error: 'Unknown tab' });
}));

/* =================== HOME: My Actions (Defects | Forms per project) =================== */
r.get('/home/my-actions', wrap(async (req, res) => {
  const [defects, forms] = await q(`
    SELECT p.name AS project, p.id AS project_id,
      SUM(CASE WHEN d.status IN (2,3) THEN 1 ELSE 0 END) AS to_complete,
      SUM(CASE WHEN d.status=0 OR d.contractor_id IS NULL THEN 1 ELSE 0 END) AS to_assign
    FROM nv.projects p JOIN nv.defects d ON d.project_id=p.id AND d.status NOT IN (7,8)
    GROUP BY p.name, p.id;
    SELECT p.name AS project, p.id AS project_id,
      SUM(CASE WHEN f.status_no=0 AND f.owner_name=@uname THEN 1 ELSE 0 END) AS drafts,
      0 AS action_required, 0 AS cc
    FROM nv.projects p JOIN nv.v_forms f ON f.project_id=p.id AND f.is_closed=0
    GROUP BY p.name, p.id HAVING SUM(CASE WHEN f.status_no=0 AND f.owner_name=@uname THEN 1 ELSE 0 END) > 0;`,
  { uname: req.user.name || '#' });
  res.json({ defects, forms });
}));

/* =================== PROJECT: Overview =================== */
r.get('/projects/:id/overview', wrap(async (req, res) => {
  const id = req.params.id;
  const [[cases], casesBy, [defects], defectsBy, types, assignees, [forms], formsBy] = await q(`
    SELECT COUNT(*) AS total, SUM(CASE WHEN status=0 THEN 1 ELSE 0 END) AS to_confirm,
           SUM(CASE WHEN status=2 THEN 1 ELSE 0 END) AS to_complete, SUM(CASE WHEN status=3 THEN 1 ELSE 0 END) AS ready_to_complete,
           SUM(CASE WHEN status=4 THEN 1 ELSE 0 END) AS to_close FROM nv.cases WHERE project_id=@id;
    SELECT status, COUNT(*) AS n FROM nv.cases WHERE project_id=@id GROUP BY status;
    SELECT COUNT(*) AS total, SUM(CASE WHEN status IN (2,3) THEN 1 ELSE 0 END) AS to_complete,
           SUM(CASE WHEN status=4 THEN 1 ELSE 0 END) AS to_close, SUM(CASE WHEN status=0 OR contractor_id IS NULL THEN 1 ELSE 0 END) AS to_assign
    FROM nv.defects WHERE project_id=@id AND status NOT IN (8);
    SELECT status, COUNT(*) AS n FROM nv.defects WHERE project_id=@id GROUP BY status;
    SELECT TOP 5 type, COUNT(*) AS n FROM nv.defects WHERE project_id=@id GROUP BY type ORDER BY n DESC;
    SELECT TOP 5 COALESCE(c.name, d.contractor_id) AS name, COUNT(*) AS n FROM nv.defects d LEFT JOIN nv.companies c ON c.id=d.contractor_id
      WHERE d.project_id=@id GROUP BY COALESCE(c.name, d.contractor_id) ORDER BY n DESC;
    SELECT COUNT(*) AS total, SUM(CASE WHEN status_no > 0 AND is_closed = 0 THEN 1 ELSE 0 END) AS action_required FROM nv.v_forms WHERE project_id=@id;
    SELECT TOP 15 template_name, COUNT(*) AS n FROM nv.v_forms WHERE project_id=@id GROUP BY template_name ORDER BY n DESC;`, { id });
  const boards = await projectBoards(id);
  res.json({ cases, casesBy, defects, defectsBy, types, assignees, forms, formsBy, boards,
             caseStatus: CASE_STATUS, defectStatus: DEFECT_STATUS });
}));

/* =================== PROJECT: dashboard tabs (Finishes Tracker, Task Progress, QNCR …) =================== */
const boardKind = (name) => {
  const n = name.toLowerCase();
  if (n.includes('task progress')) return { kind: 'progress' };
  if (n.includes('ncr')) return { kind: 'ncr', group: 'NCR' };
  if (n.includes('mir')) return { kind: 'list', group: 'MIR' };
  if (n.includes('mep')) return { kind: 'list', group: 'MEP' };
  if (n.includes('pour')) return { kind: 'list', group: 'Pour' };
  if (n.includes('finishes dashboard')) return { kind: 'list', group: 'Finishes' };
  return { kind: 'tracker' };
};
r.get('/projects/:id/boards/:bid', wrap(async (req, res) => {
  const d = await boardData(req.params.id, req.params.bid);
  if (!d) return res.status(404).json({ error: 'Dashboard not found' });
  res.json(d);
}));
r.get('/projects/:id/boards-legacy/:bid', wrap(async (req, res) => {
  const { id, bid } = req.params;
  const [b] = await q('SELECT id, name FROM nv.dashboards WHERE id=@bid', { bid });
  if (!b) return res.status(404).json({ error: 'Dashboard not found' });
  const k = boardKind(b.name);
  const f = req.query;
  const p = { id, group: k.group ? `%${k.group}%` : '%', block: f.block || '', level: f.level || '', unit: f.unit ? `%${f.unit}%` : '%',
              tname: f.template ? `%${f.template}%` : '%', num: f.number ? `%${f.number}%` : '%', status: f.status || '',
              creator: f.creator ? `%${f.creator}%` : '%', from: f.from || null, to: f.to || null, ...page(req) };
  const where = `v.project_id=@id AND ISNULL(v.template_group,'') + ' ' + ISNULL(v.template_name,'') LIKE @group
    AND (@block='' OR v.block=@block) AND (@level='' OR v.level=@level) AND ISNULL(v.unit_name,'') LIKE @unit
    AND v.template_name LIKE @tname AND ISNULL(v.form_no,'') LIKE @num AND (@status='' OR v.status_name=@status)
    AND ISNULL(ISNULL(v.owner_company, v.owner_name),'') LIKE @creator
    AND (@from IS NULL OR v.created_at >= @from) AND (@to IS NULL OR v.created_at < DATEADD(day,1,@to))
    ${k.kind === 'ncr' ? "AND (v.template_name LIKE '%NCR%' OR v.template_name LIKE '%NON CONFORMANCE%')" : ''}
    ${k.kind === 'progress' ? 'AND v.status_no > 0' : ''}`;
  const [rows, [{ total }], opts] = await q(`
    SELECT v.id, v.project_name, v.block, v.level, v.unit_name, v.template_name, v.form_no, v.status_name, v.status_no, v.is_closed,
           ISNULL(v.owner_company, v.owner_name) AS creator, v.created_at, v.updated_at,
           (SELECT MAX(h.acted_at) FROM nv.form_history h WHERE h.form_id=v.id AND h.seq>1) AS latest_approval
    FROM nv.v_forms v WHERE ${where} ORDER BY v.created_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.v_forms v WHERE ${where};
    SELECT DISTINCT v.block, v.level, v.status_name FROM nv.v_forms v WHERE v.project_id=@id AND ISNULL(v.template_group,'') + ' ' + ISNULL(v.template_name,'') LIKE @group;`, p);
  let ncr = null;
  if (k.kind === 'ncr' && rows.length) {
    // NCR columns come from the form fields (description, repetition, contractor, engineer, risk, closure date)
    const ids = rows.map((x) => `'${String(x.id).replace(/'/g, "''")}'`).join(',');
    ncr = await q(`SELECT v.form_id, tf.label, v.value FROM nv.form_values v JOIN nv.forms f ON f.id=v.form_id
                   JOIN nv.template_fields tf ON tf.template_id=f.template_id AND tf.name=v.field_name
                   WHERE v.form_id IN (${ids}) AND (tf.label LIKE '%Description%' OR tf.label LIKE '%Repetition%' OR tf.label LIKE '%Contractor%'
                     OR tf.label LIKE '%Engineer%' OR tf.label LIKE '%Risk%' OR tf.label LIKE '%Closure%')`);
  }
  res.json({ board: b, kind: k.kind, rows, total, ncr,
             blocks: [...new Set(opts.map((o) => o.block).filter(Boolean))].sort(),
             levels: [...new Set(opts.map((o) => o.level).filter(Boolean))].sort(),
             statuses: [...new Set(opts.map((o) => o.status_name).filter(Boolean))].sort() });
}));

/* =================== PROJECT: Units / Common Areas =================== */
r.get('/projects/:id/unitlist', wrap(async (req, res) => {
  const common = req.query.common === '1';
  const p = { id: req.params.id, s: `%${req.query.search || ''}%`, block: req.query.block || '', level: req.query.level || '', ...page(req) };
  const order = SORT(req, { cluster: 'u.block', floor: 'u.level', plot: 'u.name', forms: 'forms', defects: 'defects', cases: 'cases' }, 'u.block, u.rank_no, u.name');
  const where = `u.project_id=@id AND ${common ? '' : 'NOT '}(ISNULL(ut.name,'') LIKE 'common[_]%')
    AND (u.name LIKE @s OR ISNULL(u.block,'') LIKE @s OR ISNULL(u.level,'') LIKE @s)
    AND (@block='' OR u.block=@block) AND (@level='' OR u.level=@level)`;
  const [rows, [{ total }]] = await q(`
    SELECT u.id, u.block AS cluster, u.level AS floor, u.name AS plot, ISNULL(us.name, 'None') AS tags,
      (SELECT COUNT(*) FROM nv.cases c WHERE c.unit_id=u.id AND c.is_archived=0) AS cases,
      (SELECT COUNT(*) FROM nv.defects d WHERE d.unit_id=u.id AND d.is_archived=0) AS defects,
      (SELECT COUNT(*) FROM nv.forms f WHERE f.unit_id=u.id AND f.is_archived=0 AND f.is_deleted=0) AS forms,
      0 AS inspections, 0 AS requests
    FROM nv.units u LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id LEFT JOIN nv.unit_statuses us ON us.id=u.status_id
    WHERE ${where} ORDER BY ${order} OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.units u LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id WHERE ${where};`, p);
  res.json({ rows, total });
}));

/* unit detail tabs: Defects · Cases · Forms · Info · Drawing · Archive · Photos */
r.get('/units/:id/tab/:tab', wrap(async (req, res) => {
  const { id, tab } = req.params;
  // sort menu: Date (Newest on top) | Date (Oldest on top) | Group | Priority
  const ord = { old: 'created_at ASC', group: 'type, subtype, created_at DESC', priority: 'priority DESC, created_at DESC' }[req.query.sort] || 'created_at DESC';
  if (tab === 'defects') {
    const st = req.query.status; const ty = req.query.type;
    return res.json(await q(`SELECT id, number, location, type, subtype, description, status, priority, created_at FROM nv.defects
      WHERE unit_id=@id AND is_archived=0 ${st ? 'AND status=@st' : ''} ${ty ? 'AND type=@ty' : ''} ORDER BY ${ord}`, { id, st: Number(st) || 0, ty: ty || '' }));
  }
  if (tab === 'cases') return res.json(await q(`SELECT id, name AS case_number, status, start_date, owner AS lodged_by, created_at FROM nv.cases WHERE unit_id=@id AND is_archived=0 ORDER BY created_at DESC`, { id }));
  if (tab === 'forms') return res.json(await unitForms(id));
  if (tab === 'info') return res.json(await q(`SELECT id, name, email, mobile, role FROM nv.unit_contacts WHERE unit_id=@id ORDER BY name`, { id }));
  if (tab === 'drawing') return res.json(await q(`SELECT ut.plan_file_id, ut.name, fi.name AS file_name, fi.local_path FROM nv.units u JOIN nv.unit_types ut ON ut.id=u.unit_type_id LEFT JOIN nv.files fi ON fi.id=ut.plan_file_id WHERE u.id=@id`, { id }));
  if (tab === 'archive') {
    // Novade: tiles from units.formsarch {templateId: [closedArchived, rejectedArchived]}
    const [u] = await q('SELECT forms_archive_json FROM nv.units WHERE id=@id', { id });
    let arch = {}; try { arch = JSON.parse(u?.forms_archive_json || '{}'); } catch { /* ignore */ }
    const ids = Object.keys(arch).filter((k) => (arch[k][0] || 0) + (arch[k][1] || 0) > 0);
    if (!ids.length) return res.json([]);
    const names = await q(`SELECT id, LTRIM(RTRIM(name)) AS name FROM nv.templates WHERE id IN (SELECT value FROM OPENJSON(@ids))`, { ids: JSON.stringify(ids) });
    const nm = Object.fromEntries(names.map((x) => [x.id, x.name]));
    return res.json(ids.map((k) => ({ template_id: k, template_name: nm[k] || k, n: (arch[k][0] || 0) + (arch[k][1] || 0) })));
  }
  if (tab === 'photos') return res.json(await q(`SELECT * FROM (
      SELECT fi.id, fi.name, fi.created_at, CASE WHEN fi.local_path IS NULL THEN 0 ELSE 1 END AS is_local, 'form' AS src
      FROM nv.files fi JOIN nv.forms f ON fi.form_ref = f.id WHERE f.unit_id=@id
      UNION ALL SELECT fi.id, fi.name, fi.created_at, CASE WHEN fi.local_path IS NULL THEN 0 ELSE 1 END, 'unit'
      FROM nv.files fi WHERE fi.linked_table='novadetrack.units' AND fi.linked_id=@id
      UNION ALL SELECT fi.id, fi.name, fi.created_at, CASE WHEN fi.local_path IS NULL THEN 0 ELSE 1 END, 'defect'
      FROM nv.files fi JOIN nv.defects d ON fi.linked_table='novadetrack.defects' AND fi.linked_id=d.id WHERE d.unit_id=@id) x ORDER BY created_at DESC`, { id }));
  res.status(404).json({ error: 'Unknown tab' });
}));

/* Unit "Forms" tab exactly as Novade builds it (buildUnitFormsMap + getUnitFormsScore):
   - Mandatory Forms = unit type's templates, sorted by name; one row per live form,
     else "Closed, Archived" / "Rejected, Archived" from units.formsarch, else "Not created".
   - Other templates with live forms follow as their own groups.
   - Progress = sum over mandatory templates of step score / (states+1). */
async function unitForms(id) {
  const [u] = await q('SELECT unit_type_id, forms_archive_json FROM nv.units WHERE id=@id', { id });
  if (!u) return { groups: [], progress: 0, color: 'red' };
  let arch = {}; try { arch = JSON.parse(u.forms_archive_json || '{}'); } catch { /* ignore */ }
  const tpls = await q(`
    SELECT t.id, LTRIM(RTRIM(t.name)) AS name, utt.kind, ISNULL(g.rank_no, 1000) AS grank,
           (SELECT COUNT(*) FROM nv.workflow_states s WHERE s.template_id=t.id) AS states
    FROM nv.templates t JOIN nv.unit_type_templates utt ON utt.template_id=t.id AND utt.unit_type_id=@ut
    LEFT JOIN nv.template_groups g ON g.id=t.group_id`, { ut: u.unit_type_id || '' });
  const forms = await q(`
    SELECT v.id, v.template_id, LTRIM(RTRIM(v.template_name)) AS template_name, v.form_no, v.status_no, v.status_name, v.is_closed,
           v.created_at, ISNULL(v.owner_company, v.owner_name) AS creator,
           (SELECT TOP 1 s.next_action FROM nv.workflow_states s WHERE s.template_id=v.template_id AND s.status_no=v.status_no) AS next_action,
           (SELECT COUNT(*) FROM nv.workflow_states s WHERE s.template_id=v.template_id) AS states
    FROM nv.v_forms v WHERE v.unit_id=@id AND ISNULL(v.is_archived,0)=0 ORDER BY v.created_at DESC`, { id });
  const color = (f) => (f.status_no < 0 ? 'red' : f.status_no === 0 ? 'orange' : f.is_closed ? 'green' : 'yellow');
  const label = (f) => (f.status_no < 0 ? 'Rejected' : f.status_no === 0 && !f.status_name ? 'Draft' : f.status_name || 'Submitted');
  const row = (f) => ({ id: f.id, template_id: f.template_id, name: `${f.template_name} ${f.form_no || ''}`.trim(), status: label(f),
    created_at: f.created_at, creator: f.creator, color: color(f) });
  const byTpl = {};
  forms.forEach((f) => { (byTpl[f.template_id] = byTpl[f.template_id] || []).push(f); });

  const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  const mandatory = tpls.filter((x) => x.kind === 'default').sort((a, b) => (a.grank - b.grank) || byName(a, b));
  const mandIds = new Set(mandatory.map((x) => x.id));
  let max = 0; let score = 0; const items = [];
  for (const tp of mandatory) {
    const full = tp.states ? tp.states + 1 : 2;
    max += full;
    const list = byTpl[tp.id] || [];
    const a = arch[tp.id] || [0, 0];
    if (!list.length) {
      if ((a[0] || 0) > 0) { score += full; items.push({ template_id: tp.id, name: tp.name, status: 'Closed, Archived', color: 'green' }); }
      else if ((a[1] || 0) > 0) items.push({ template_id: tp.id, name: tp.name, status: 'Rejected, Archived', color: 'red' });
      else items.push({ template_id: tp.id, name: tp.name, status: 'Not created', create: true });
    } else {
      const last = list[0];   // newest
      score += (last.status_no > 0 && !last.next_action) ? full : Math.min(Math.max(last.status_no, 0) + 1, full);
      [...list].sort((x, y) => new Date(x.created_at) - new Date(y.created_at)).forEach((f) => items.push(row(f)));
    }
  }
  if (score > max) score = max;
  const groups = [{ key: 'mandatory', name: 'Mandatory Forms', items }];
  Object.entries(byTpl).filter(([k]) => !mandIds.has(k))
    .sort((a, b) => a[1][0].template_name.localeCompare(b[1][0].template_name))
    .forEach(([k, list]) => groups.push({ key: k, name: list[0].template_name, template_id: k, items: list.map(row) }));
  const progress = max ? Math.round((10000 * score) / max) / 100 : 0;
  return { groups, progress, color: score >= max && max ? 'green' : score === 0 ? 'red' : 'yellow',
    count: forms.length, templates: tpls.map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/* Info tab: contacts */
r.post('/units/:id/contacts', wrap(async (req, res) => {
  const { name, email, mobile, role } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
  await q(`INSERT INTO nv.unit_contacts (unit_id, name, email, mobile, role) VALUES (@id, @name, @email, @mobile, @role)`,
    { id: req.params.id, name: String(name).trim(), email: email || null, mobile: mobile || null, role: role || null });
  res.json({ ok: true });
}));
r.delete('/units/:id/contacts/:cid', wrap(async (req, res) => {
  await q('DELETE FROM nv.unit_contacts WHERE unit_id=@id AND id=@cid', { id: req.params.id, cid: Number(req.params.cid) });
  res.json({ ok: true });
}));

/* ✎ Edit unit: Final Inspection Date (Included) + Target Completion Date per mandatory template */
r.get('/units/:id/edit', wrap(async (req, res) => {
  const [u] = await q('SELECT id, name, project_id, unit_type_id, final_inspection_date FROM nv.units WHERE id=@id', { id: req.params.id });
  if (!u) return res.status(404).json({ error: 'Unit not found' });
  const rows = await q(`
    SELECT t.id AS template_id, LTRIM(RTRIM(t.name)) AS name, tt.target_date
    FROM nv.unit_type_templates utt JOIN nv.templates t ON t.id=utt.template_id
    LEFT JOIN nv.unit_template_targets tt ON tt.unit_id=@id AND tt.template_id=t.id
    WHERE utt.unit_type_id=@ut AND utt.kind='default'
    ORDER BY LOWER(LTRIM(RTRIM(t.name)))`, { id: req.params.id, ut: u.unit_type_id || '' });
  // Novade order: templates with live/archived forms first is not applied here; it lists in unit-type order
  res.json({ unit: u, targets: rows });
}));
r.put('/units/:id/edit', wrap(async (req, res) => {
  const { final_inspection_date, targets = {} } = req.body || {};
  const id = req.params.id;
  await q('UPDATE nv.units SET final_inspection_date=@d WHERE id=@id', { id, d: final_inspection_date || null });
  for (const [tid, d] of Object.entries(targets)) {
    await q(`MERGE nv.unit_template_targets AS x USING (SELECT @id AS unit_id, @tid AS template_id) s
             ON x.unit_id=s.unit_id AND x.template_id=s.template_id
             WHEN MATCHED THEN UPDATE SET target_date=@d
             WHEN NOT MATCHED THEN INSERT (unit_id, template_id, target_date) VALUES (@id, @tid, @d);`, { id, tid, d: d || null });
  }
  res.json({ ok: true });
}));

/* =================== PROJECT: Mismatch Time Alert =================== */
r.get('/projects/:id/mismatch', wrap(async (req, res) => {
  // Novade viewMismatchTimeErrors: unread alerts (status != 1), newest "Last Recorded Time" first
  const p = { id: req.params.id, ...page(req) };
  const where = 'a.project_id=@id AND ISNULL(a.status,0) <> 1';
  const [rows, [{ total }]] = await q(`
    SELECT a.id, CASE WHEN a.record_table='novadetrack.inspections' THEN 'Inspection' WHEN a.record_table='novadetrack.requests' THEN 'Request For Inspection' ELSE 'Forms' END AS objects,
           ISNULL(v.form_no, 'Deleted or Archived') AS name, LTRIM(RTRIM(ISNULL(v.template_name,''))) AS type, a.action, a.owner AS [user],
           a.expected_at AS last_recorded, a.mismatch_at AS mismatched, v.id AS form_id
    FROM nv.mismatch_alerts a LEFT JOIN nv.v_forms v ON v.id = a.record_id
    WHERE ${where} ORDER BY a.expected_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.mismatch_alerts a WHERE ${where};`, p);
  res.json({ rows, total });
}));
r.post('/projects/:id/mismatch/read', wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (ids.length) await q(`UPDATE nv.mismatch_alerts SET status=1 WHERE project_id=@id AND id IN (SELECT value FROM OPENJSON(@ids))`, { id: req.params.id, ids: JSON.stringify(ids) });
  else await q(`UPDATE nv.mismatch_alerts SET status=1 WHERE project_id=@id`, { id: req.params.id });
  res.json({ ok: true });
}));

/* =================== DEFECTS: Cases / Defects lists, by units, assignees =================== */
r.get('/projects/:id/cases', wrap(async (req, res) => {
  const st = req.query.status;    // all | archived | <number>
  const p = { id: req.params.id, st: st && /^\d+$/.test(st) ? Number(st) : -99, ...page(req) };
  const where = `c.project_id=@id ${st === 'archived' ? 'AND c.is_archived=1' : st && st !== 'all' ? 'AND c.status=@st AND c.is_archived=0' : 'AND c.is_archived=0'}`;
  const [rows, [{ total }]] = await q(`
    SELECT c.id, u.block AS cluster, u.level AS floor, u.name AS plot, c.ref AS case_number,
           (SELECT COUNT(*) FROM nv.defects d WHERE d.case_id=c.id) AS defects, NULL AS tag, c.owner AS lodged_by,
           c.created_at AS lodge_date, c.confirmed_at AS submitted_date, COALESCE(c.completed_at, c.target_date) AS target_date, c.status
    FROM nv.cases c LEFT JOIN nv.units u ON u.id=c.unit_id WHERE ${where}
    ORDER BY c.created_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.cases c WHERE ${where};`, p);
  res.json({ rows, total });
}));

r.get('/projects/:id/defectlist', wrap(async (req, res) => {
  const st = req.query.status;
  const p = { id: req.params.id, st: st && /^\d+$/.test(st) ? Number(st) : -99, ...page(req) };
  const extra = st === 'high' ? 'AND d.priority > 0' : st === 'unassigned' ? 'AND d.contractor_id IS NULL'
    : st === 'archived' ? '' : st && st !== 'all' ? 'AND d.status=@st' : '';
  const where = `d.project_id=@id AND d.is_archived=${st === 'archived' ? 1 : 0} ${extra}`;
  const [rows, [{ total }]] = await q(`
    SELECT d.id, u.block AS cluster, u.level AS floor, u.name AS plot, d.number, d.location, d.type, d.subtype, d.description,
           COALESCE(c.name, d.contractor_id) AS assignee, d.status, d.created_at AS lodge_date, d.target_date, d.closed_at
    FROM nv.defects d LEFT JOIN nv.units u ON u.id=d.unit_id LEFT JOIN nv.companies c ON c.id=d.contractor_id WHERE ${where}
    ORDER BY d.created_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.defects d WHERE ${where};`, p);
  res.json({ rows, total });
}));

r.get('/projects/:id/defects-by-units', wrap(async (req, res) => {
  const tab = req.query.tab || 'all';
  const p = { id: req.params.id, ...page(req) };
  const having = {
    all: '', open: 'HAVING SUM(CASE WHEN d.status NOT IN (7,8) THEN 1 ELSE 0 END) > 0',
    new: 'HAVING SUM(CASE WHEN d.status=0 THEN 1 ELSE 0 END) > 0', wip: 'HAVING SUM(CASE WHEN d.status=2 THEN 1 ELSE 0 END) > 0',
    d7: 'HAVING MAX(CASE WHEN d.status NOT IN (7,8) THEN DATEDIFF(day,d.created_at,SYSUTCDATETIME()) END) < 7',
    d14: 'HAVING MAX(CASE WHEN d.status NOT IN (7,8) THEN DATEDIFF(day,d.created_at,SYSUTCDATETIME()) END) BETWEEN 7 AND 14',
    d22: 'HAVING MAX(CASE WHEN d.status NOT IN (7,8) THEN DATEDIFF(day,d.created_at,SYSUTCDATETIME()) END) BETWEEN 15 AND 22',
    d30: 'HAVING MAX(CASE WHEN d.status NOT IN (7,8) THEN DATEDIFF(day,d.created_at,SYSUTCDATETIME()) END) BETWEEN 23 AND 30',
    d31: 'HAVING MAX(CASE WHEN d.status NOT IN (7,8) THEN DATEDIFF(day,d.created_at,SYSUTCDATETIME()) END) > 30',
    overdue: 'HAVING SUM(CASE WHEN d.status NOT IN (7,8) AND d.target_date < SYSUTCDATETIME() THEN 1 ELSE 0 END) > 0',
    completed: 'HAVING SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) > 0',
    closed: 'HAVING COUNT(d.id) > 0 AND SUM(CASE WHEN d.status NOT IN (7,8) THEN 1 ELSE 0 END) = 0',
    notinspected: 'HAVING COUNT(d.id) = 0',
  }[tab] ?? '';
  const base = `SELECT u.id, u.block AS cluster, u.level AS floor, u.name AS plot, ISNULL(us.name,'') AS tags, u.manager AS owner, u.rank_no,
      SUM(CASE WHEN d.status=0 THEN 1 ELSE 0 END) AS new_, SUM(CASE WHEN d.status IN (1,2) THEN 1 ELSE 0 END) AS wip,
      SUM(CASE WHEN d.status=3 THEN 1 ELSE 0 END) AS rectified, SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN d.status=7 AND d.is_archived=0 THEN 1 ELSE 0 END) AS closed
    FROM nv.units u LEFT JOIN nv.unit_statuses us ON us.id=u.status_id LEFT JOIN nv.defects d ON d.unit_id=u.id
    WHERE u.project_id=@id GROUP BY u.id, u.block, u.level, u.name, us.name, u.manager, u.rank_no ${having}`;
  const [rows, [{ total }], counts] = await q(`
    ${base} ORDER BY u.block, u.level, u.rank_no, u.name OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM (${base}) x;
    SELECT (SELECT COUNT(*) FROM nv.units WHERE project_id=@id) AS all_,
           (SELECT COUNT(DISTINCT unit_id) FROM nv.defects WHERE project_id=@id) AS inspected;`, p);
  const c = counts[0];
  res.json({ rows, total, counts: { all: c.all_, notinspected: c.all_ - c.inspected } });
}));

/* DEFECTS dashboard: all 10 tabs in one call */
r.get('/projects/:id/defects-dashboard', wrap(async (req, res) => {
  const id = req.params.id;
  const [cs, ds, [hp], [pl], byMonth, uDef, uCase, byType, byCluster, [rt], [crt], byAssignee, plots] = await q(`
    SELECT status, COUNT(*) AS n FROM nv.cases WHERE project_id=@id GROUP BY status;
    SELECT status, COUNT(*) AS n FROM nv.defects WHERE project_id=@id GROUP BY status;
    SELECT COUNT(*) AS n FROM nv.defects WHERE project_id=@id AND priority > 0;
    SELECT SUM(CASE WHEN o>0 THEN 1 ELSE 0 END) AS open_, SUM(CASE WHEN n>0 AND o=0 AND c4>0 THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN n>0 AND o=0 THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN n=0 THEN 1 ELSE 0 END) AS not_inspected
    FROM (SELECT u.id, COUNT(d.id) n, SUM(CASE WHEN d.status NOT IN (7,8) THEN 1 ELSE 0 END) o, SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) c4
          FROM nv.units u LEFT JOIN nv.defects d ON d.unit_id=u.id WHERE u.project_id=@id GROUP BY u.id) x;
    SELECT FORMAT(created_at,'yyyy-MM') AS month, COUNT(*) AS lodged, SUM(CASE WHEN status IN (7,8) THEN 1 ELSE 0 END) AS closed
      FROM nv.defects WHERE project_id=@id AND created_at IS NOT NULL GROUP BY FORMAT(created_at,'yyyy-MM') ORDER BY month;
    SELECT TOP 30 lodged_by AS name, COUNT(*) AS n FROM nv.defects WHERE project_id=@id AND created_at >= DATEADD(day,-30,SYSUTCDATETIME()) GROUP BY lodged_by ORDER BY n DESC;
    SELECT TOP 30 owner AS name, COUNT(*) AS n FROM nv.cases WHERE project_id=@id AND created_at >= DATEADD(day,-30,SYSUTCDATETIME()) GROUP BY owner ORDER BY n DESC;
    SELECT type, COUNT(*) AS n, AVG(CASE WHEN rectified_at IS NOT NULL THEN DATEDIFF(day, created_at, rectified_at) END) AS median_days
      FROM nv.defects WHERE project_id=@id GROUP BY type ORDER BY n DESC;
    SELECT u.block AS cluster, COUNT(DISTINCT u.id) AS total_plot,
           COUNT(DISTINCT CASE WHEN c.status=7 THEN u.id END) AS plot_done,
           COUNT(DISTINCT CASE WHEN c.status<>7 THEN u.id END) AS plot_open,
           COUNT(c.id) AS total_cases, SUM(CASE WHEN c.status<>7 THEN 1 ELSE 0 END) AS open_cases, SUM(CASE WHEN c.status=7 THEN 1 ELSE 0 END) AS closed_cases
      FROM nv.units u LEFT JOIN nv.cases c ON c.unit_id=u.id WHERE u.project_id=@id GROUP BY u.block ORDER BY u.block;
    SELECT CAST(100.0*SUM(CASE WHEN DATEDIFF(day,created_at,COALESCE(completed_at,closed_at)) <= 15 THEN 1 ELSE 0 END)/NULLIF(COUNT(*),0) AS DECIMAL(6,2)) AS within15,
           AVG(DATEDIFF(day,created_at,COALESCE(completed_at,closed_at))) AS avg_days FROM nv.defects WHERE project_id=@id AND COALESCE(completed_at,closed_at) IS NOT NULL;
    SELECT AVG(DATEDIFF(day,created_at,COALESCE(completed_at,closed_at))) AS avg_days FROM nv.cases WHERE project_id=@id AND COALESCE(completed_at,closed_at) IS NOT NULL;
    SELECT COALESCE(c.name, d.contractor_id, '(unassigned)') AS name, SUM(CASE WHEN d.status=2 THEN 1 ELSE 0 END) AS wip,
           SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) AS completed, SUM(CASE WHEN d.status=7 THEN 1 ELSE 0 END) AS closed, COUNT(*) AS total
      FROM nv.defects d LEFT JOIN nv.companies c ON c.id=d.contractor_id WHERE d.project_id=@id GROUP BY COALESCE(c.name, d.contractor_id, '(unassigned)') ORDER BY total DESC;
    SELECT u.id, u.block, u.name, u.rank_no, SUM(CASE WHEN d.status NOT IN (7,8) THEN 1 ELSE 0 END) AS open_, SUM(CASE WHEN d.status IN (7,8) THEN 1 ELSE 0 END) AS closed
      FROM nv.units u LEFT JOIN nv.defects d ON d.unit_id=u.id WHERE u.project_id=@id GROUP BY u.id, u.block, u.name, u.rank_no ORDER BY u.block, u.rank_no, u.name;`, { id });
  const DS = { 0: 'New', 2: 'WIP', 3: 'Rectified', 4: 'Completed', 7: 'Closed', 8: 'Rejected' };
  const CS = { 0: 'New', 1: 'Pending Start', 2: 'WIP', 3: 'Completed', 7: 'Closed', 9: 'Reopen' };
  const dTotal = ds.reduce((s, x) => s + x.n, 0) || 1;
  const grid = {};
  plots.forEach((u) => { (grid[u.block || '-'] = grid[u.block || '-'] || []).push({ id: u.id, name: u.name, open: u.open_, closed: u.closed }); });
  const tc = byCluster.reduce((a, c) => ({ plots: a.plots + c.total_plot, done: a.done + c.plot_done, cases: a.cases + c.total_cases, closed: a.closed + c.closed_cases }), { plots: 0, done: 0, cases: 0, closed: 0 });
  res.json({
    inconsistent: cs.filter((x) => !(x.status in CS)).reduce((s, x) => s + x.n, 0),
    highPriority: hp.n,
    casesByStatus: cs.map((x) => ({ name: CS[x.status] || `Status ${x.status}`, n: x.n })),
    defectsByStatus: Object.entries(DS).map(([k, name]) => { const nn = ds.filter((x) => String(x.status) === k).reduce((s, x) => s + x.n, 0); return { name, n: nn, pct: Math.round((nn / dTotal) * 100) }; }),
    plots: { open: pl.open_ || 0, completed: pl.completed || 0, closed: pl.closed || 0, not_inspected: pl.not_inspected || 0 },
    byMonth, userDefects: uDef, userCases: uCase, byType,
    byCluster: byCluster.map((c) => ({ ...c, signed_pct: c.total_cases ? Math.round((c.closed_cases / c.total_cases) * 100) : 0 })),
    clusterTotals: { plot_done_pct: tc.plots ? Math.round((tc.done / tc.plots) * 10000) / 100 : 0, signed_pct: tc.cases ? Math.round((tc.closed / tc.cases) * 100) : 0 },
    within15: rt?.within15 ?? 0, avgDays: rt?.avg_days, caseAvgDays: crt?.avg_days, byAssignee,
    plotGrid: Object.entries(grid).map(([cluster, units]) => ({ cluster, units })),
  });
}));

r.get('/projects/:id/assignees', wrap(async (req, res) => {
  const tab = req.query.tab || 'all';
  const having = { wip: 'WHERE x.wip > 0', overdue: 'WHERE x.overdue > 0', completed: 'WHERE x.completed > 0' }[tab] || '';
  res.json(await q(`
    WITH a AS (
      SELECT c.id, c.name FROM nv.companies c JOIN nv.project_links l ON l.entity='company' AND l.entity_id=c.id AND l.project_id=@id
      UNION SELECT g.id, g.name FROM nv.flex_groups g
      UNION SELECT p.id, p.name FROM nv.people p JOIN nv.project_links l ON l.entity='person' AND l.entity_id=p.id AND l.project_id=@id WHERE p.delisted=0),
    x AS (
      SELECT a.id, a.name AS assignee,
        SUM(CASE WHEN d.status=2 THEN 1 ELSE 0 END) AS wip, SUM(CASE WHEN d.status=3 THEN 1 ELSE 0 END) AS rectified,
        SUM(CASE WHEN d.status NOT IN (7,8) AND d.target_date < SYSUTCDATETIME() THEN 1 ELSE 0 END) AS overdue,
        SUM(CASE WHEN d.status=4 THEN 1 ELSE 0 END) AS completed, COUNT(d.id) AS total,
        AVG(CASE WHEN COALESCE(d.completed_at, d.closed_at) IS NOT NULL THEN DATEDIFF(hour, d.created_at, COALESCE(d.completed_at, d.closed_at)) END) AS response_hours
      FROM a LEFT JOIN nv.defects d ON d.project_id=@id AND (d.contractor_id=a.id OR d.contractor_id='p.'+a.id OR d.contractor_id='f.'+a.id)
      GROUP BY a.id, a.name)
    SELECT * FROM x ${having} ORDER BY x.assignee`, { id: req.params.id }));
}));

r.get('/projects/:id/form-counts', wrap(async (req, res) => {
  const [c] = await q(`SELECT COUNT(*) AS all_, SUM(CASE WHEN status_no=0 THEN 1 ELSE 0 END) AS draft,
      SUM(CASE WHEN status_no>0 AND is_closed=0 THEN 1 ELSE 0 END) AS open_, SUM(CASE WHEN is_closed=1 THEN 1 ELSE 0 END) AS closed,
      SUM(CASE WHEN status_no<0 THEN 1 ELSE 0 END) AS rejected FROM nv.v_forms WHERE project_id=@id AND is_archived=0`, { id: req.params.id });
  res.json({ all: c.all_, draft: c.draft, open: c.open_, closed: c.closed, rejected: c.rejected });
}));

/* =================== FORMS: by units, types, files, recycle bin =================== */
const UNIT_FORM_AGG = `SELECT u.id, u.block AS cluster, u.level AS floor, u.name AS plot, u.rank_no,
      SUM(CASE WHEN f.status_no = 0 THEN 1 ELSE 0 END) AS draft, SUM(CASE WHEN f.status_no > 0 AND f.is_closed = 0 THEN 1 ELSE 0 END) AS in_progress,
      SUM(CASE WHEN f.is_closed = 1 THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN f.status_no < 0 THEN 1 ELSE 0 END) AS rejected, COUNT(f.id) AS total
    FROM nv.units u LEFT JOIN nv.v_forms f ON f.unit_id=u.id AND f.is_archived=0 WHERE u.project_id=@id
    GROUP BY u.id, u.block, u.level, u.name, u.rank_no`;
const UF_FILTER = { all: '1=1', noform: 'total = 0', wip: '(draft + in_progress) > 0', closed: 'total > 0 AND draft = 0 AND in_progress = 0 AND rejected = 0', rejected: 'rejected > 0' };
r.get('/projects/:id/forms-by-units', wrap(async (req, res) => {
  const tab = UF_FILTER[req.query.tab] ? req.query.tab : 'all';
  const p = { id: req.params.id, ...page(req) };
  const [rows, [{ total }], [c]] = await q(`
    SELECT * FROM (${UNIT_FORM_AGG}) x WHERE ${UF_FILTER[tab]} ORDER BY cluster, floor, rank_no, plot OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM (${UNIT_FORM_AGG}) x WHERE ${UF_FILTER[tab]};
    SELECT COUNT(*) AS all_, SUM(CASE WHEN ${UF_FILTER.noform} THEN 1 ELSE 0 END) AS noform, SUM(CASE WHEN ${UF_FILTER.wip} THEN 1 ELSE 0 END) AS wip,
           SUM(CASE WHEN ${UF_FILTER.closed} THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN ${UF_FILTER.rejected} THEN 1 ELSE 0 END) AS rejected FROM (${UNIT_FORM_AGG}) x;`, p);
  res.json({ rows, total, counts: { all: c.all_, noform: c.noform, wip: c.wip, closed: c.closed, rejected: c.rejected } });
}));

/* FORMS dashboard: By Action · By Plot · By Type · By Date · By User */
r.get('/projects/:id/forms-dashboard', wrap(async (req, res) => {
  const id = req.params.id;
  const [[act], [pl], plots, byType, byDate, byUser] = await q(`
    SELECT SUM(CASE WHEN status_no=0 AND is_archived=0 THEN 1 ELSE 0 END) AS draft, SUM(CASE WHEN status_no>0 AND is_closed=0 THEN 1 ELSE 0 END) AS in_progress,
           SUM(CASE WHEN CAST(updated_at AS DATE)=CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS today,
           (SELECT COUNT(*) FROM nv.form_history h JOIN nv.forms f2 ON f2.id=h.form_id WHERE f2.project_id=@id AND (h.action='reject' OR h.state_name LIKE '%Draft%' OR h.state_name LIKE '%Reject%' OR h.state_name LIKE 'Sent%')) AS rejected
    FROM nv.v_forms WHERE project_id=@id;
    SELECT COUNT(*) AS units, SUM(CASE WHEN ${UF_FILTER.noform} THEN 1 ELSE 0 END) AS noform, SUM(CASE WHEN ${UF_FILTER.wip} THEN 1 ELSE 0 END) AS wip,
           SUM(CASE WHEN ${UF_FILTER.closed} THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN ${UF_FILTER.rejected} THEN 1 ELSE 0 END) AS rejected FROM (${UNIT_FORM_AGG}) x;
    SELECT id, cluster, plot, CASE WHEN rejected>0 THEN 'rejected' WHEN total=0 THEN 'noform' WHEN (draft+in_progress)>0 THEN 'wip' ELSE 'closed' END AS st
      FROM (${UNIT_FORM_AGG}) x ORDER BY cluster, rank_no, plot;
    SELECT TOP 40 template_name, ${BUCKETS.replace(/f\./g, '')} FROM nv.v_forms WHERE project_id=@id GROUP BY template_name ORDER BY COUNT(*) DESC;
    SELECT FORMAT(created_at,'yyyy-MM') AS month, COUNT(*) AS created, SUM(CASE WHEN is_closed=1 THEN 1 ELSE 0 END) AS closed
      FROM nv.v_forms WHERE project_id=@id AND created_at IS NOT NULL GROUP BY FORMAT(created_at,'yyyy-MM') ORDER BY month;
    SELECT TOP 50 ISNULL(owner_company, owner_name) AS name, SUM(CASE WHEN status_no>0 AND is_closed=0 THEN 1 ELSE 0 END) AS in_progress,
           SUM(CASE WHEN is_closed=1 THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN status_no<0 THEN 1 ELSE 0 END) AS rejected, COUNT(*) AS total
      FROM nv.v_forms WHERE project_id=@id AND status_no<>0 GROUP BY ISNULL(owner_company, owner_name) ORDER BY total DESC;`, { id });
  const grid = {};
  plots.forEach((u) => { (grid[u.cluster || '-'] = grid[u.cluster || '-'] || []).push(u); });
  res.json({ act, plot: pl, grid: Object.entries(grid).map(([cluster, units]) => ({ cluster, units })), byType, byDate, byUser });
}));

r.get('/projects/:id/form-types', wrap(async (req, res) => {
  res.json(await q(`
    SELECT t.id, LTRIM(RTRIM(t.name)) AS type, ${BUCKETS.replace('COUNT(*) AS total', 'COUNT(f.id) AS total')}
    FROM nv.templates t
    LEFT JOIN nv.v_forms f ON f.template_id=t.id AND f.project_id=@id AND f.is_archived=0
    WHERE t.is_active=1 AND (EXISTS (SELECT 1 FROM nv.forms x WHERE x.template_id=t.id AND x.project_id=@id)
       OR EXISTS (SELECT 1 FROM nv.unit_type_templates utt JOIN nv.unit_types ut ON ut.id=utt.unit_type_id WHERE utt.template_id=t.id AND ut.project_id=@id))
    GROUP BY t.id, t.name ORDER BY t.name`, { id: req.params.id }));
}));

r.get('/projects/:id/files', wrap(async (req, res) => {
  const p = { id: req.params.id, s: `%${req.query.search || ''}%`, ...page(req) };
  const where = `f.project_id=@id AND fi.name LIKE @s`;
  const [rows, [{ total }]] = await q(`
    SELECT fi.id, fi.name, fi.mime, fi.size_bytes, fi.created_at, fi.owner, CASE WHEN fi.local_path IS NULL THEN 0 ELSE 1 END AS is_local,
           f.id AS form_id, f.name AS form_no, u.name AS unit_name, u.block, u.level
    FROM nv.files fi JOIN nv.forms f ON fi.form_ref = f.id LEFT JOIN nv.units u ON u.id=f.unit_id
    WHERE ${where} ORDER BY fi.created_at DESC OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.files fi JOIN nv.forms f ON fi.form_ref = f.id WHERE ${where};`, p);
  res.json({ rows, total });
}));

r.get('/recycle-bin', wrap(async (req, res) => {
  const project = req.query.project || '';
  res.json(await q(`
    SELECT 'Forms' AS objects, COUNT(*) AS count, MAX(f.updated_at) AS latest
    FROM nv.forms f WHERE f.is_deleted=1 AND f.updated_at >= DATEADD(day,-7,SYSUTCDATETIME()) AND (@p='' OR f.project_id=@p)
    HAVING COUNT(*) > 0`, { p: project }));
}));
r.get('/recycle-bin/items', wrap(async (req, res) => {
  const project = req.query.project || '';
  res.json(await q(`SELECT id, form_no, template_name, unit_name, updated_at FROM nv.v_forms v
    WHERE 1=0`, { p: project }).then(async () => q(`
    SELECT f.id, f.name AS form_no, t.name AS template_name, u.name AS unit_name, f.updated_at
    FROM nv.forms f LEFT JOIN nv.templates t ON t.id=f.template_id LEFT JOIN nv.units u ON u.id=f.unit_id
    WHERE f.is_deleted=1 AND f.updated_at >= DATEADD(day,-7,SYSUTCDATETIME()) AND (@p='' OR f.project_id=@p)
    ORDER BY f.updated_at DESC`, { p: project })));
}));

/* Novade-identical Defects Dashboard (all tabs) */
r.get('/projects/:id/nv/defects-dashboard/:tab', wrap(async (req, res) => {
  const out = await defectsDashboard(req.params.id, req.params.tab, req.query);
  if (!out) return res.status(404).json({ error: 'Project not found' });
  res.json(out);
}));

r.get('/projects/:id/nv/defects-by-units/:tab', wrap(async (req, res) => {
  const out = await defectsByUnits(req.params.id, req.params.tab, req.query);
  if (!out) return res.status(404).json({ error: 'Project not found' });
  res.json(out);
}));

for (const [name, fn] of [['forms-dashboard', formsDashboard], ['forms-by-units', formsByUnits], ['cases', casesList], ['defects', defectsList], ['assignees', assigneesList], ['files', projectFiles]]) {
  r.get(`/projects/:id/nv/${name}/:tab`, wrap(async (req, res) => {
    const out = await fn(req.params.id, req.params.tab, req.query);
    if (!out) return res.status(404).json({ error: 'Project not found' });
    res.json(out);
  }));
}

export default r;
