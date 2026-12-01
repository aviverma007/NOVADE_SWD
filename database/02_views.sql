/* NOVADE_SWD - reporting views (run after 01_schema.sql) */
USE NOVADE_SWD;
GO

/* one row per form with readable names and current workflow state */
CREATE OR ALTER VIEW nv.v_forms AS
SELECT  f.id, f.name AS form_no, f.project_id, p.name AS project_name,
        f.template_id, t.name AS template_name, t.prefix, g.name AS template_group,
        f.unit_id, u.name AS unit_name, u.block, u.level,
        f.status_no,
        CASE WHEN f.status_no = 0 THEN 'Draft'
             WHEN f.status_no < 0 THEN 'Rejected'
             ELSE ISNULL(s.name, CONCAT('Status ', f.status_no)) END AS status_name,
        s.next_action,
        CASE WHEN f.status_no > 0 AND (s.next_action IS NULL OR s.next_action = '') THEN 1 ELSE 0 END AS is_closed,
        f.owner_name, c.name AS owner_company, f.created_at, f.updated_at, f.source
FROM nv.forms f
LEFT JOIN nv.projects p        ON p.id = f.project_id
LEFT JOIN nv.templates t       ON t.id = f.template_id
LEFT JOIN nv.template_groups g ON g.id = t.group_id
LEFT JOIN nv.units u           ON u.id = f.unit_id
LEFT JOIN nv.companies c       ON c.id = f.owner_company_id
OUTER APPLY (SELECT TOP 1 ws.name, ws.next_action FROM nv.workflow_states ws
             WHERE ws.template_id = f.template_id AND ws.status_no = f.status_no) s
WHERE f.is_deleted = 0;
GO

/* project KPI card numbers */
CREATE OR ALTER VIEW nv.v_project_kpis AS
SELECT  p.id AS project_id, p.name, p.code,
        (SELECT COUNT(*) FROM nv.units u WHERE u.project_id = p.id)                         AS units,
        (SELECT COUNT(*) FROM nv.v_forms f WHERE f.project_id = p.id)                       AS forms_total,
        (SELECT COUNT(*) FROM nv.v_forms f WHERE f.project_id = p.id AND f.status_no = 0)   AS forms_draft,
        (SELECT COUNT(*) FROM nv.v_forms f WHERE f.project_id = p.id AND f.is_closed = 1)   AS forms_closed,
        (SELECT COUNT(*) FROM nv.v_forms f WHERE f.project_id = p.id AND f.status_no > 0 AND f.is_closed = 0) AS forms_in_progress,
        (SELECT COUNT(*) FROM nv.v_forms f WHERE f.project_id = p.id AND f.status_no < 0)   AS forms_rejected,
        (SELECT ISNULL(SUM(u.defects_archived),0) FROM nv.units u WHERE u.project_id = p.id) AS defects_archived,
        (SELECT ISNULL(SUM(u.cases_archived),0)   FROM nv.units u WHERE u.project_id = p.id) AS cases_archived
FROM nv.projects p;
GO

/* forms per template per status, per project (feeds tracker dashboards) */
CREATE OR ALTER VIEW nv.v_template_status AS
SELECT project_id, template_id, template_name, template_group, status_no, status_name, is_closed, COUNT(*) AS forms
FROM nv.v_forms
GROUP BY project_id, template_id, template_name, template_group, status_no, status_name, is_closed;
GO

/* unit progress: forms raised / closed per unit */
CREATE OR ALTER VIEW nv.v_unit_progress AS
SELECT u.id AS unit_id, u.project_id, u.name, u.block, u.level, ut.name AS unit_type,
       COUNT(f.id)                                   AS forms_total,
       SUM(CASE WHEN f.is_closed = 1 THEN 1 ELSE 0 END) AS forms_closed,
       SUM(CASE WHEN f.status_no > 0 AND f.is_closed = 0 THEN 1 ELSE 0 END) AS forms_in_progress,
       u.defects_archived, u.cases_archived
FROM nv.units u
LEFT JOIN nv.unit_types ut ON ut.id = u.unit_type_id
LEFT JOIN nv.v_forms f     ON f.unit_id = u.id
GROUP BY u.id, u.project_id, u.name, u.block, u.level, ut.name, u.defects_archived, u.cases_archived;
GO
