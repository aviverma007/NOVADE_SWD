/* 04 — unit page details (Info contacts, unit edit: final inspection + target completion per template). Idempotent. */
SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON;
GO
IF OBJECT_ID('nv.unit_contacts') IS NULL
CREATE TABLE nv.unit_contacts (
    id          INT IDENTITY(1,1) PRIMARY KEY,
    unit_id     NVARCHAR(40)  NOT NULL,
    name        NVARCHAR(200) NOT NULL,
    email       NVARCHAR(200) NULL,
    mobile      NVARCHAR(60)  NULL,
    role        NVARCHAR(100) NULL,
    created_at  DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF OBJECT_ID('nv.unit_template_targets') IS NULL
CREATE TABLE nv.unit_template_targets (
    unit_id     NVARCHAR(40) NOT NULL,
    template_id NVARCHAR(40) NOT NULL,
    target_date DATE         NULL,
    CONSTRAINT PK_unit_template_targets PRIMARY KEY (unit_id, template_id)
);
GO
IF COL_LENGTH('nv.units', 'final_inspection_date') IS NULL
    ALTER TABLE nv.units ADD final_inspection_date DATE NULL;
GO
