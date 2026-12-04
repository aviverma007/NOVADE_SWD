/* Speed: covering indexes for the Projects screen, dashboards and unit lists (safe to run again) */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_forms_kpi' AND object_id = OBJECT_ID('nv.forms'))
    CREATE INDEX IX_forms_kpi ON nv.forms(project_id, template_id, status_no) INCLUDE (is_archived, is_deleted, unit_id, created_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_forms_unit_kpi' AND object_id = OBJECT_ID('nv.forms'))
    CREATE INDEX IX_forms_unit_kpi ON nv.forms(unit_id) INCLUDE (template_id, status_no, is_archived, is_deleted);
