import { Router } from 'express';
import { q } from '../db.js';

const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

/* ---------- templates ---------- */
r.get('/templates', wrap(async (req, res) => {
  const { project = '' } = req.query;
  res.json(await q(`
    SELECT t.id, t.name, t.prefix, t.counter, t.disable_new, g.name AS group_name,
           (SELECT COUNT(*) FROM nv.template_fields f WHERE f.template_id=t.id) AS fields,
           (SELECT COUNT(*) FROM nv.workflow_states s WHERE s.template_id=t.id) AS states,
           (SELECT COUNT(*) FROM nv.forms f WHERE f.template_id=t.id AND f.is_deleted=0
              AND (@project='' OR f.project_id=@project)) AS forms
    FROM nv.templates t LEFT JOIN nv.template_groups g ON g.id=t.group_id
    WHERE t.is_active=1 AND (@project='' OR EXISTS (SELECT 1 FROM nv.forms f WHERE f.template_id=t.id AND f.project_id=@project)
          OR EXISTS (SELECT 1 FROM nv.unit_type_templates x JOIN nv.unit_types ut ON ut.id=x.unit_type_id
                     WHERE x.template_id=t.id AND ut.project_id=@project))
    ORDER BY g.name, t.name`, { project }));
}));

r.get('/templates/:id', wrap(async (req, res) => {
  const id = req.params.id;
  const [[tpl], fields, states] = await q(`
    SELECT t.*, g.name AS group_name FROM nv.templates t LEFT JOIN nv.template_groups g ON g.id=t.group_id WHERE t.id=@id;
    SELECT id, name, label, field_type, select_options, default_value, rank_no, is_mandatory, is_hidden
    FROM nv.template_fields WHERE template_id=@id ORDER BY rank_no;
    SELECT id, status_no, name, next_action, requires_signature, due_days FROM nv.workflow_states
    WHERE template_id=@id ORDER BY status_no;`, { id });
  if (!tpl) return res.status(404).json({ error: 'Template not found' });
  delete tpl.scripts_json;
  res.json({ template: tpl, fields, states });
}));

/* ---------- defects (library + archived statistics) ---------- */
r.get('/defects/library', wrap(async (req, res) => {
  const { project = '' } = req.query;
  res.json(await q(`
    SELECT d.id, d.type, d.subtype, d.description, d.cost
    FROM nv.defect_types d
    WHERE d.deleted_by IS NULL AND (@project='' OR EXISTS (SELECT 1 FROM nv.project_links l
          WHERE l.entity='defect_type' AND l.entity_id=d.id AND l.project_id=@project))
    ORDER BY d.type, d.subtype, d.description`, { project }));
}));

r.get('/defects/stats', wrap(async (req, res) => {
  const { project = '' } = req.query;
  const [totals, byType, byContractor, byMonth] = await q(`
    SELECT project_id, key2 AS kind, value1 AS total, value2 AS open_count
    FROM nv.archive_counters WHERE key1='items' AND (@project='' OR project_id=@project);

    SELECT TOP 25 key2 AS full_key, SUM(value1) AS defects
    FROM nv.archive_counters WHERE key1='type' AND (@project='' OR project_id=@project)
    GROUP BY key2 ORDER BY SUM(value1) DESC;

    SELECT TOP 20 COALESCE(c.name, pp.name, a.key2) AS contractor, SUM(a.value1) AS closed_count, SUM(a.value2) AS open_count
    FROM nv.archive_counters a
    LEFT JOIN nv.companies c ON c.id=a.key2
    LEFT JOIN nv.people pp ON a.key2 LIKE 'p.%' AND (pp.id=SUBSTRING(a.key2,3,40) OR pp.user_id=SUBSTRING(a.key2,3,40))
    WHERE a.key1='contractor' AND (@project='' OR a.project_id=@project)
    GROUP BY COALESCE(c.name, pp.name, a.key2) ORDER BY SUM(a.value1)+SUM(a.value2) DESC;

    SELECT FORMAT(DATEADD(SECOND, time1/1000, '1970-01-01'),'yyyy-MM') AS month, SUM(value1) AS defects
    FROM nv.archive_counters WHERE key1='d.date' AND time1>0 AND (@project='' OR project_id=@project)
    GROUP BY FORMAT(DATEADD(SECOND, time1/1000, '1970-01-01'),'yyyy-MM') ORDER BY month;`, { project });
  res.json({
    totals, byContractor, byMonth,
    byType: byType.map((x) => {
      const [type, subtype, description] = String(x.full_key).split('|');
      return { type, subtype, description, defects: x.defects };
    }),
  });
}));

r.get('/contractors', wrap(async (req, res) => {
  const { project = '' } = req.query;
  res.json(await q(`SELECT pc.id, pc.project_id, c.name AS company, pc.defect_type, pc.subtype, pc.description
                    FROM nv.project_contractors pc LEFT JOIN nv.companies c ON c.id=pc.company_id
                    WHERE (@project='' OR pc.project_id=@project) ORDER BY c.name, pc.defect_type`, { project }));
}));

/* ---------- directory ---------- */
r.get('/companies', wrap(async (req, res) => {
  const { search = '' } = req.query;
  res.json(await q(`
    SELECT c.id, c.name, c.type, c.phone, c.email, c.city,
           (SELECT COUNT(*) FROM nv.people p WHERE p.company_id=c.id) AS people,
           (SELECT COUNT(*) FROM nv.forms f WHERE f.owner_company_id=c.id) AS forms,
           STUFF((SELECT ',' + l.project_id FROM nv.project_links l WHERE l.entity='company' AND l.entity_id=c.id
                  FOR XML PATH('')),1,1,'') AS projects
    FROM nv.companies c WHERE c.name LIKE @s ORDER BY c.name`, { s: `%${search}%` }));
}));

r.get('/people', wrap(async (req, res) => {
  const { search = '', type = '', company = '' } = req.query;
  res.json(await q(`
    SELECT TOP 500 p.id, p.name, p.type, p.email, p.mobile, p.job_title, p.delisted, c.name AS company
    FROM nv.people p LEFT JOIN nv.companies c ON c.id=p.company_id
    WHERE (p.name LIKE @s OR p.email LIKE @s OR c.name LIKE @s)
      AND (@type='' OR p.type=@type) AND (@company='' OR p.company_id=@company)
    ORDER BY p.name`, { s: `%${search}%`, type, company }));
}));

r.get('/alerts', wrap(async (req, res) => {
  const { project = '' } = req.query;
  res.json(await q(`
    SELECT TOP 500 a.id, a.project_id, a.owner, a.action, a.expected_at, a.mismatch_at, a.status,
           DATEDIFF(MINUTE, a.mismatch_at, a.expected_at) AS diff_minutes, u.name AS unit_name, u.block
    FROM nv.mismatch_alerts a LEFT JOIN nv.units u ON u.id=a.record_id
    WHERE (@project='' OR a.project_id=@project) ORDER BY a.mismatch_at DESC`, { project }));
}));

export default r;
