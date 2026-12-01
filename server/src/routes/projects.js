import { Router } from 'express';
import { q } from '../db.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

/* ---------- projects ---------- */
r.get('/projects', wrap(async (_req, res) => {
  res.json(await q(`SELECT k.*, p.address, p.cover_file_id, p.use_defects, p.is_active
                    FROM nv.v_project_kpis k JOIN nv.projects p ON p.id = k.project_id
                    ORDER BY k.forms_total DESC`));
}));

r.get('/projects/:id', wrap(async (req, res) => {
  const id = req.params.id;
  const [kpi] = await q('SELECT * FROM nv.v_project_kpis WHERE project_id=@id', { id });
  if (!kpi) return res.status(404).json({ error: 'Project not found' });
  const [project] = await q('SELECT * FROM nv.projects WHERE id=@id', { id });
  const blocks = await q(`SELECT ISNULL(block,'(none)') AS block, COUNT(*) AS units
                          FROM nv.units WHERE project_id=@id GROUP BY block ORDER BY COUNT(*) DESC`, { id });
  res.json({ project, kpi, blocks });
}));

/* dashboard numbers: forms by group/template/status + monthly trend + top contractors */
r.get('/projects/:id/dashboard', wrap(async (req, res) => {
  const id = req.params.id;
  const [byTemplate, byMonth, byCompany, byGroup] = await q(`
    SELECT template_id, template_name, template_group,
           COUNT(*) AS total,
           SUM(CASE WHEN status_no = 0 THEN 1 ELSE 0 END) AS draft,
           SUM(CASE WHEN status_no > 0 AND is_closed = 0 THEN 1 ELSE 0 END) AS in_progress,
           SUM(CASE WHEN is_closed = 1 THEN 1 ELSE 0 END) AS closed,
           SUM(CASE WHEN status_no < 0 THEN 1 ELSE 0 END) AS rejected
    FROM nv.v_forms WHERE project_id=@id
    GROUP BY template_id, template_name, template_group ORDER BY total DESC;

    SELECT FORMAT(created_at,'yyyy-MM') AS month, COUNT(*) AS raised,
           SUM(CASE WHEN is_closed = 1 THEN 1 ELSE 0 END) AS closed
    FROM nv.v_forms WHERE project_id=@id AND created_at IS NOT NULL
    GROUP BY FORMAT(created_at,'yyyy-MM') ORDER BY month;

    SELECT TOP 15 ISNULL(owner_company, owner_name) AS company, COUNT(*) AS total,
           SUM(CASE WHEN is_closed = 1 THEN 1 ELSE 0 END) AS closed,
           SUM(CASE WHEN status_no > 0 AND is_closed = 0 THEN 1 ELSE 0 END) AS pending
    FROM nv.v_forms WHERE project_id=@id
    GROUP BY ISNULL(owner_company, owner_name) ORDER BY total DESC;

    SELECT ISNULL(template_group,'(ungrouped)') AS template_group, COUNT(*) AS total,
           SUM(CASE WHEN is_closed = 1 THEN 1 ELSE 0 END) AS closed
    FROM nv.v_forms WHERE project_id=@id GROUP BY template_group ORDER BY total DESC;`, { id });
  res.json({ byTemplate, byMonth, byCompany, byGroup });
}));

/* ---------- units ---------- */
r.get('/projects/:id/units', wrap(async (req, res) => {
  const { block = '', level = '', search = '', page = 1, size = 50 } = req.query;
  const p = { id: req.params.id, block, level, search: `%${search}%`, off: (Number(page) - 1) * Number(size), size: Number(size) };
  const where = `project_id=@id AND (@block='' OR block=@block) AND (@level='' OR level=@level)
                 AND (name LIKE @search OR block LIKE @search OR unit_type LIKE @search)`;
  const [rows, [{ total }]] = await q(`
    SELECT * FROM nv.v_unit_progress WHERE ${where}
    ORDER BY block, level, name OFFSET @off ROWS FETCH NEXT @size ROWS ONLY;
    SELECT COUNT(*) AS total FROM nv.v_unit_progress WHERE ${where};`, p);
  const levels = await q(`SELECT DISTINCT level FROM nv.units WHERE project_id=@id AND level IS NOT NULL
                          AND (@block='' OR block=@block) ORDER BY level`, p);
  res.json({ rows, total, levels: levels.map((x) => x.level) });
}));

r.get('/units/:id', wrap(async (req, res) => {
  const id = req.params.id;
  const [unit] = await q(`SELECT u.*, ut.name AS unit_type, p.name AS project_name, us.name AS status_name, us.color AS status_color
                          FROM nv.units u LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id
                          JOIN nv.projects p ON p.id=u.project_id LEFT JOIN nv.unit_statuses us ON us.id=u.status_id
                          WHERE u.id=@id`, { id });
  if (!unit) return res.status(404).json({ error: 'Unit not found' });
  const forms = await q(`SELECT id, form_no, template_id, template_name, template_group, status_no, status_name,
                                next_action, is_closed, owner_company, owner_name, created_at, updated_at
                         FROM nv.v_forms WHERE unit_id=@id ORDER BY created_at DESC`, { id });
  const templates = await q(`SELECT t.id, t.name, t.prefix, g.name AS group_name, utt.kind
                             FROM nv.unit_type_templates utt JOIN nv.templates t ON t.id=utt.template_id
                             LEFT JOIN nv.template_groups g ON g.id=t.group_id
                             WHERE utt.unit_type_id=@ut AND t.disable_new=0 AND t.is_active=1
                             ORDER BY g.name, t.name`, { ut: unit.unit_type_id || '' });
  const locations = await q(`SELECT l.id, l.name FROM nv.unit_type_locations x JOIN nv.locations l ON l.id=x.location_id
                             WHERE x.unit_type_id=@ut ORDER BY l.name`, { ut: unit.unit_type_id || '' });
  res.json({ unit, forms, templates, locations });
}));

export default r;
