/* NOVADE_SWD - defects & cases workflow (create, confirm, rectify, complete, close, reject, reopen),
   comments, photos and the history log, as in Novade Quality.
   Safe to run on an existing database: only adds what is missing. Applied automatically at server start. */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF COL_LENGTH('nv.defects', 'tags') IS NULL ALTER TABLE nv.defects ADD tags NVARCHAR(400) NULL;               -- Novade "delay"
IF COL_LENGTH('nv.defects', 'intervention_date') IS NULL ALTER TABLE nv.defects ADD intervention_date DATETIME2 NULL;
IF COL_LENGTH('nv.defects', 'additional_info') IS NULL ALTER TABLE nv.defects ADD additional_info NVARCHAR(MAX) NULL;
IF COL_LENGTH('nv.defects', 'deleted_by') IS NULL ALTER TABLE nv.defects ADD deleted_by NVARCHAR(200) NULL;
IF COL_LENGTH('nv.cases', 'tags') IS NULL ALTER TABLE nv.cases ADD tags NVARCHAR(400) NULL;
IF COL_LENGTH('nv.cases', 'deleted_by') IS NULL ALTER TABLE nv.cases ADD deleted_by NVARCHAR(200) NULL;
IF COL_LENGTH('nv.comments', 'let_assignee_see') IS NULL ALTER TABLE nv.comments ADD let_assignee_see BIT NULL;
GO

IF OBJECT_ID('nv.quality_logs') IS NULL
CREATE TABLE nv.quality_logs (                -- Novade "Logs" tab (field, new, old)
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL,
    linked_table    NVARCHAR(60)  NOT NULL,   -- novadetrack.defects | novadetrack.cases
    linked_id       NVARCHAR(40)  NOT NULL,
    col             NVARCHAR(60)  NOT NULL,
    old_value       NVARCHAR(MAX) NULL,
    new_value       NVARCHAR(MAX) NULL,
    owner           NVARCHAR(200) NULL,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_quality_logs_link')
    CREATE INDEX IX_quality_logs_link ON nv.quality_logs(linked_table, linked_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_defects_case')
    CREATE INDEX IX_defects_case ON nv.defects(case_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_defects_unit')
    CREATE INDEX IX_defects_unit ON nv.defects(unit_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_comments_links')
    CREATE INDEX IX_comments_links ON nv.comments(defect_id, case_id, unit_id);
GO

IF OBJECT_ID('nv.email_outbox') IS NULL
CREATE TABLE nv.email_outbox (                -- every notification email (sent or waiting for SMTP settings)
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    to_emails       NVARCHAR(MAX) NOT NULL,
    subject         NVARCHAR(400) NOT NULL,
    body_html       NVARCHAR(MAX) NULL,
    kind            NVARCHAR(60)  NULL,
    linked_id       NVARCHAR(60)  NULL,
    status          NVARCHAR(20)  NOT NULL DEFAULT 'pending',   -- pending | sent | failed | skipped
    error           NVARCHAR(1000) NULL,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    sent_at         DATETIME2     NULL
);
GO
