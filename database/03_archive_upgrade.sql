/* NOVADE_SWD - upgrade for archived Novade data (defects, cases, archived forms, signatures on disk).
   Safe to run on an existing database: only adds what is missing, never drops data.
   Run once in SSMS after 01_schema.sql / 02_views.sql (new installs get it from 01_schema.sql too). */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
USE NOVADE_SWD;
GO

IF COL_LENGTH('nv.forms', 'is_archived') IS NULL
    ALTER TABLE nv.forms ADD is_archived BIT NOT NULL CONSTRAINT DF_forms_is_archived DEFAULT 0;
IF COL_LENGTH('nv.form_history', 'signature_path') IS NULL
    ALTER TABLE nv.form_history ADD signature_path NVARCHAR(400) NULL;   -- PNG on disk (archived forms)
GO

IF OBJECT_ID('nv.cases') IS NULL
CREATE TABLE nv.cases (
    id                  NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id          NVARCHAR(40)  NULL,
    unit_id             NVARCHAR(40)  NULL,
    name                NVARCHAR(300) NULL,
    ref                 NVARCHAR(60)  NULL,
    status              INT           NULL,
    company_id          NVARCHAR(40)  NULL,
    owner               NVARCHAR(400) NULL,
    created_at          DATETIME2     NULL,
    confirmed_at        DATETIME2     NULL,  confirmed_by NVARCHAR(200) NULL,
    start_date          DATETIME2     NULL,
    target_date         DATETIME2     NULL,
    completed_at        DATETIME2     NULL,  completed_by NVARCHAR(200) NULL,
    closed_at           DATETIME2     NULL,  closed_by    NVARCHAR(200) NULL,
    signed_at           DATETIME2     NULL,  signed_by    NVARCHAR(200) NULL,
    requested_at        DATETIME2     NULL,  requested_by NVARCHAR(200) NULL,
    intervention_date   DATETIME2     NULL,
    is_archived         BIT           NOT NULL DEFAULT 0,
    extra_json          NVARCHAR(MAX) NULL
);
GO
IF OBJECT_ID('nv.defects') IS NULL
CREATE TABLE nv.defects (
    id                  NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id          NVARCHAR(40)  NULL,
    unit_id             NVARCHAR(40)  NULL,
    case_id             NVARCHAR(40)  NULL,
    number              NVARCHAR(60)  NULL,
    name                NVARCHAR(300) NULL,
    status              INT           NULL,
    priority            INT           NULL,
    location            NVARCHAR(200) NULL,
    type                NVARCHAR(200) NULL,
    subtype             NVARCHAR(200) NULL,
    description         NVARCHAR(MAX) NULL,
    contractor_id       NVARCHAR(40)  NULL,
    cc_ids              NVARCHAR(400) NULL,
    owner               NVARCHAR(400) NULL,
    lodged_by           NVARCHAR(200) NULL,
    created_at          DATETIME2     NULL,
    confirmed_at        DATETIME2     NULL,  confirmed_by NVARCHAR(200) NULL,
    target_date         DATETIME2     NULL,
    rectified_at        DATETIME2     NULL,  rectified_by NVARCHAR(200) NULL,
    completed_at        DATETIME2     NULL,  completed_by NVARCHAR(200) NULL,
    closed_at           DATETIME2     NULL,  closed_by    NVARCHAR(200) NULL,
    rejected_at         DATETIME2     NULL,  rejected_by  NVARCHAR(200) NULL,
    form_id             NVARCHAR(40)  NULL,
    form_field          NVARCHAR(20)  NULL,
    plan_id             NVARCHAR(40)  NULL,
    geo                 NVARCHAR(60)  NULL,
    estimated_cost      DECIMAL(18,2) NULL,
    actual_cost         DECIMAL(18,2) NULL,
    is_archived         BIT           NOT NULL DEFAULT 0,
    extra_json          NVARCHAR(MAX) NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_defects_project')
    CREATE INDEX IX_defects_project ON nv.defects(project_id, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_cases_project')
    CREATE INDEX IX_cases_project ON nv.cases(project_id, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_forms_archived')
    CREATE INDEX IX_forms_archived ON nv.forms(project_id, is_archived);
GO

/* v_forms: archived forms count as closed */
CREATE OR ALTER VIEW nv.v_forms AS
SELECT  f.id, f.name AS form_no, f.project_id, p.name AS project_name,
        f.template_id, t.name AS template_name, t.prefix, g.name AS template_group,
        f.unit_id, u.name AS unit_name, u.block, u.level,
        f.status_no,
        CASE WHEN f.status_no = 0 THEN 'Draft'
             WHEN f.status_no < 0 THEN 'Rejected'
             ELSE ISNULL(s.name, CONCAT('Status ', f.status_no)) END AS status_name,
        s.next_action,
        CASE WHEN f.is_archived = 1 THEN 1
             WHEN f.status_no > 0 AND (s.next_action IS NULL OR s.next_action = '') THEN 1 ELSE 0 END AS is_closed,
        f.owner_name, c.name AS owner_company, f.created_at, f.updated_at, f.source, f.is_archived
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

/* fast photo -> form link (linked_id is "<formId>:<field>") */
IF COL_LENGTH('nv.files', 'form_ref') IS NULL
    ALTER TABLE nv.files ADD form_ref AS CAST(LEFT(linked_id, CHARINDEX(':', ISNULL(linked_id,'') + ':') - 1) AS NVARCHAR(60)) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_files_form_ref')
    CREATE INDEX IX_files_form_ref ON nv.files(form_ref) INCLUDE (name, mime, created_at, local_path, size_bytes, owner);
GO
