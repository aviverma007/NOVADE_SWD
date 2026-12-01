/* =====================================================================
   NOVADE_SWD  -  SQL Server schema
   In-house Quality Management database replacing the hosted Novade app.

   Run on SQL Server 2017+ :
       sqlcmd -S <server> -U <user> -P <pwd> -i database/01_schema.sql
   Creates database NOVADE_SWD (if missing) and schema [nv].
   Re-runnable: drops and recreates all nv.* tables.  !! Destroys data !!
   ===================================================================== */

IF DB_ID('NOVADE_SWD') IS NULL CREATE DATABASE NOVADE_SWD;
GO
USE NOVADE_SWD;
GO
IF SCHEMA_ID('nv') IS NULL EXEC('CREATE SCHEMA nv');
GO

/* ---------- drop (child tables first) ---------- */
DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql += N'DROP VIEW nv.' + QUOTENAME(name) + N';' FROM sys.views WHERE schema_id = SCHEMA_ID('nv');
EXEC (@sql);
SET @sql = N'';
SELECT @sql += N'ALTER TABLE nv.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'
FROM sys.foreign_keys WHERE schema_id = SCHEMA_ID('nv');
EXEC (@sql);
SET @sql = N'';
SELECT @sql += N'DROP TABLE nv.' + QUOTENAME(name) + N';' FROM sys.tables WHERE schema_id = SCHEMA_ID('nv');
EXEC (@sql);
GO

/* =====================================================================
   1. SITES / PROJECTS / LOCATIONS
   ===================================================================== */
CREATE TABLE nv.sites (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NOT NULL,
    address         NVARCHAR(500) NULL,
    geo             NVARCHAR(60)  NULL,
    country         NVARCHAR(100) NULL,
    start_date      DATETIME2     NULL,
    end_date        DATETIME2     NULL
);

CREATE TABLE nv.projects (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    site_id         NVARCHAR(40)  NULL REFERENCES nv.sites(id),
    name            NVARCHAR(200) NOT NULL,
    code            NVARCHAR(40)  NULL,
    address         NVARCHAR(500) NULL,
    phase           INT           NULL,
    email           NVARCHAR(200) NULL,
    cover_file_id   NVARCHAR(40)  NULL,
    logo_file_id    NVARCHAR(40)  NULL,
    use_defects     BIT           NOT NULL DEFAULT 0,
    use_forms       BIT           NOT NULL DEFAULT 1,
    options_json    NVARCHAR(MAX) NULL,      -- original Novade project options
    is_active       BIT           NOT NULL DEFAULT 1,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);

/* named members of each project (Novade "owner" pipe list) */
CREATE TABLE nv.project_members (
    project_id      NVARCHAR(40)  NOT NULL REFERENCES nv.projects(id),
    member_name     NVARCHAR(200) NOT NULL,
    CONSTRAINT PK_project_members PRIMARY KEY (project_id, member_name)
);

/* many-to-many: entities that belong to several projects
   entity = 'location' | 'defect_type' | 'company' | 'person' | 'unit_status' | 'dashboard' */
CREATE TABLE nv.project_links (
    entity          NVARCHAR(30)  NOT NULL,
    entity_id       NVARCHAR(40)  NOT NULL,
    project_id      NVARCHAR(40)  NOT NULL,
    CONSTRAINT PK_project_links PRIMARY KEY (entity, entity_id, project_id)
);
CREATE INDEX IX_project_links_project ON nv.project_links(project_id, entity);

CREATE TABLE nv.locations (            -- rooms / areas inside a unit type (KITCHEN, LIFT ...)
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NOT NULL,
    types           NVARCHAR(400) NULL,
    translations    NVARCHAR(MAX) NULL
);

/* =====================================================================
   2. FORM TEMPLATES & WORKFLOW
   ===================================================================== */
CREATE TABLE nv.template_groups (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NOT NULL,
    rank_no         INT           NOT NULL DEFAULT 0,
    is_single_use   BIT           NOT NULL DEFAULT 0,
    icon            NVARCHAR(100) NULL
);

CREATE TABLE nv.templates (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    group_id        NVARCHAR(40)  NULL REFERENCES nv.template_groups(id),
    name            NVARCHAR(300) NOT NULL,
    prefix          NVARCHAR(40)  NULL,          -- form number prefix e.g. WIR-CPC
    counter         INT           NOT NULL DEFAULT 0,
    linked_table    NVARCHAR(60)  NULL,          -- 'novadetrack.units' = filled against a unit
    is_public       BIT           NOT NULL DEFAULT 0,
    sign_on_submit  BIT           NOT NULL DEFAULT 0,
    disable_new     BIT           NOT NULL DEFAULT 0,
    archive_days    INT           NOT NULL DEFAULT 0,
    pdf_options     NVARCHAR(MAX) NULL,
    scripts_json    NVARCHAR(MAX) NULL,          -- onsubmit/onreject/oncreate... kept for reference
    is_active       BIT           NOT NULL DEFAULT 1,
    created_at      DATETIME2     NULL
);

CREATE TABLE nv.template_fields (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    template_id     NVARCHAR(40)  NOT NULL REFERENCES nv.templates(id),
    name            NVARCHAR(20)  NOT NULL,      -- F1, F2 ... key used in form values
    label           NVARCHAR(500) NULL,
    field_type      NVARCHAR(30)  NULL,          -- text, textarea, toggle, photo, select, header, signature, date ...
    select_options  NVARCHAR(MAX) NULL,          -- "a|b|c" or "key:label|..."
    default_value   NVARCHAR(400) NULL,
    rank_no         INT           NOT NULL DEFAULT 0,
    status          INT           NOT NULL DEFAULT 0,
    is_mandatory    BIT           NOT NULL DEFAULT 0,
    is_hidden       BIT           NOT NULL DEFAULT 0,
    state_ids       NVARCHAR(MAX) NULL,          -- workflow states in which the field is editable/visible
    on_change       NVARCHAR(400) NULL,
    options         NVARCHAR(MAX) NULL,
    help            NVARCHAR(MAX) NULL
);
CREATE INDEX IX_template_fields_tpl ON nv.template_fields(template_id, rank_no);

/* approval workflow: each template has ordered states (status_no 1..n) */
CREATE TABLE nv.workflow_states (
    id                  NVARCHAR(40)  NOT NULL PRIMARY KEY,
    template_id         NVARCHAR(40)  NOT NULL REFERENCES nv.templates(id),
    status_no           INT           NOT NULL,      -- value stored in forms.status_no when reached
    name                NVARCHAR(300) NOT NULL,      -- e.g. "Submitted by Contractor"
    next_action         NVARCHAR(300) NULL,          -- e.g. "SWD Engineer Approval" (who acts next)
    staff_json          NVARCHAR(MAX) NULL,          -- {"groups":{"<projectId>":"groupId|groupId"}}
    role_id             NVARCHAR(40)  NULL,
    due_days            INT           NOT NULL DEFAULT 0,
    requires_signature  BIT           NOT NULL DEFAULT 0,
    color               NVARCHAR(20)  NULL,
    options             NVARCHAR(MAX) NULL,
    on_load             NVARCHAR(400) NULL
);
CREATE INDEX IX_workflow_states_tpl ON nv.workflow_states(template_id, status_no);

CREATE TABLE nv.workflow_rules (            -- conditional next-state rules
    id                      NVARCHAR(40)  NOT NULL PRIMARY KEY,
    template_id             NVARCHAR(40)  NOT NULL,
    state_no                INT           NULL,
    state_id                NVARCHAR(40)  NULL,
    rules_json              NVARCHAR(MAX) NULL,
    default_next_state_no   INT           NULL,
    default_next_state_id   NVARCHAR(40)  NULL,
    goto_latest_state       BIT           NOT NULL DEFAULT 0
);
CREATE INDEX IX_workflow_rules_tpl ON nv.workflow_rules(template_id);

CREATE TABLE nv.workflow_options (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    template_id     NVARCHAR(40)  NOT NULL,
    state_no        INT           NULL,
    state_id        NVARCHAR(40)  NULL,
    notification    NVARCHAR(MAX) NULL,
    reject_hidden   BIT           NOT NULL DEFAULT 0
);

/* =====================================================================
   3. UNIT TYPES / UNITS
   ===================================================================== */
CREATE TABLE nv.unit_statuses (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NOT NULL,
    color           NVARCHAR(20)  NULL
);

CREATE TABLE nv.unit_types (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL REFERENCES nv.projects(id),
    name            NVARCHAR(300) NOT NULL,
    plan_file_id    NVARCHAR(40)  NULL,
    plan3d_file_id  NVARCHAR(40)  NULL
);

CREATE TABLE nv.unit_type_locations (
    unit_type_id    NVARCHAR(40)  NOT NULL REFERENCES nv.unit_types(id),
    location_id     NVARCHAR(40)  NOT NULL,
    CONSTRAINT PK_unit_type_locations PRIMARY KEY (unit_type_id, location_id)
);

/* kind = 'default' (auto-assigned) | 'available' (can be raised on this unit type) */
CREATE TABLE nv.unit_type_templates (
    unit_type_id    NVARCHAR(40)  NOT NULL REFERENCES nv.unit_types(id),
    template_id     NVARCHAR(40)  NOT NULL,
    kind            NVARCHAR(10)  NOT NULL,
    CONSTRAINT PK_unit_type_templates PRIMARY KEY (unit_type_id, template_id, kind)
);

CREATE TABLE nv.units (
    id                  NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id          NVARCHAR(40)  NOT NULL REFERENCES nv.projects(id),
    unit_type_id        NVARCHAR(40)  NULL,
    name                NVARCHAR(200) NOT NULL,
    block               NVARCHAR(100) NULL,       -- Opal / Jade / Nest / Topaz / Plot ...
    level               NVARCHAR(60)  NULL,       -- Basement / Stilt / 01 / Terrace ...
    ref                 NVARCHAR(60)  NULL,
    status_id           NVARCHAR(40)  NULL,
    rank_no             INT           NOT NULL DEFAULT 0,
    common_id           NVARCHAR(40)  NULL,
    manager             NVARCHAR(200) NULL,
    sold_date           DATETIME2     NULL,
    handover_date       DATETIME2     NULL,
    target_date         DATETIME2     NULL,
    defects_archived    INT           NOT NULL DEFAULT 0,
    cases_archived      INT           NOT NULL DEFAULT 0,
    rejected_archived   INT           NOT NULL DEFAULT 0,
    high_prio_archived  INT           NOT NULL DEFAULT 0,
    forms_archive_json  NVARCHAR(MAX) NULL,       -- {"templateId":[open,closed]} archived counters
    options_json        NVARCHAR(MAX) NULL,
    geo                 NVARCHAR(60)  NULL,
    address             NVARCHAR(500) NULL
);
CREATE INDEX IX_units_project ON nv.units(project_id, block, level);

/* =====================================================================
   4. FORMS (filled checklists / WIR / MIR / QNCR ...)
   ===================================================================== */
CREATE TABLE nv.forms (
    id                  NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id          NVARCHAR(40)  NULL,
    template_id         NVARCHAR(40)  NOT NULL,
    unit_id             NVARCHAR(40)  NULL,
    linked_table        NVARCHAR(60)  NULL,
    name                NVARCHAR(100) NULL,       -- form number e.g. CEWCB-003
    status_no           INT           NOT NULL DEFAULT 0,   -- 0 draft, n = workflow_states.status_no
    created_at          DATETIME2     NULL,
    updated_at          DATETIME2     NULL,
    owner_name          NVARCHAR(200) NULL,       -- first entry of owner list (raised by)
    owner_company_id    NVARCHAR(40)  NULL,
    owner_raw           NVARCHAR(400) NULL,
    counter             NVARCHAR(20)  NULL,
    priority            INT           NOT NULL DEFAULT 0,
    geo                 NVARCHAR(60)  NULL,
    address             NVARCHAR(300) NULL,
    plan_id             NVARCHAR(40)  NULL,
    values_json         NVARCHAR(MAX) NULL,       -- {"F2":"..","F13":"1"} (also exploded into form_values)
    hidden_json         NVARCHAR(MAX) NULL,
    users_in_charge     NVARCHAR(400) NULL,
    attendees           NVARCHAR(400) NULL,
    is_frozen           BIT           NOT NULL DEFAULT 0,
    is_deleted          BIT           NOT NULL DEFAULT 0,
    source              NVARCHAR(20)  NOT NULL DEFAULT 'novade'   -- 'novade' imported | 'app' created here
);
CREATE INDEX IX_forms_project_tpl ON nv.forms(project_id, template_id, status_no);
CREATE INDEX IX_forms_unit ON nv.forms(unit_id);
CREATE INDEX IX_forms_created ON nv.forms(created_at);

CREATE TABLE nv.form_values (
    form_id         NVARCHAR(40)  NOT NULL,
    field_name      NVARCHAR(20)  NOT NULL,
    value           NVARCHAR(MAX) NULL,
    CONSTRAINT PK_form_values PRIMARY KEY (form_id, field_name)
);

CREATE TABLE nv.form_history (              -- each workflow step with signature
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    form_id         NVARCHAR(40)  NOT NULL,
    seq             INT           NOT NULL,
    status_no       INT           NULL,
    state_name      NVARCHAR(300) NULL,
    staff           NVARCHAR(200) NULL,       -- who signed / acted
    acted_at        DATETIME2     NULL,
    action          NVARCHAR(20)  NULL,       -- submit / approve / reject (app-created rows)
    note            NVARCHAR(MAX) NULL,
    signature_png   NVARCHAR(MAX) NULL        -- base64 PNG
);
CREATE INDEX IX_form_history_form ON nv.form_history(form_id, seq);

/* =====================================================================
   5. DEFECTS LIBRARY / CONTRACTORS / COMMENTS / ALERTS
   ===================================================================== */
CREATE TABLE nv.defect_types (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    type            NVARCHAR(200) NULL,       -- Block Work / RCC Works ...
    subtype         NVARCHAR(200) NULL,       -- Pre & during work / Post Defects ...
    description     NVARCHAR(1000) NULL,
    cost            DECIMAL(18,2) NOT NULL DEFAULT 0,
    norm            DECIMAL(18,4) NOT NULL DEFAULT 0,
    deleted_by      NVARCHAR(200) NULL
);

CREATE TABLE nv.project_contractors (       -- which contractor fixes which defect type
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL,
    company_id      NVARCHAR(40)  NULL,
    cc_ids          NVARCHAR(400) NULL,
    defect_type     NVARCHAR(200) NULL,
    subtype         NVARCHAR(200) NULL,
    description     NVARCHAR(1000) NULL
);

CREATE TABLE nv.comments (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL,
    defect_id       NVARCHAR(40)  NULL,
    case_id         NVARCHAR(40)  NULL,
    unit_id         NVARCHAR(40)  NULL,
    inspection_id   NVARCHAR(40)  NULL,
    owner           NVARCHAR(400) NULL,
    comment_html    NVARCHAR(MAX) NULL,
    created_at      DATETIME2     NULL,
    type            INT           NULL,
    deleted_by      NVARCHAR(200) NULL
);

CREATE TABLE nv.mismatch_alerts (           -- action done earlier/later than device time ("Mismatch Time Alert")
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL,
    owner           NVARCHAR(200) NULL,
    record_table    NVARCHAR(60)  NULL,
    record_id       NVARCHAR(40)  NULL,
    action          NVARCHAR(300) NULL,
    expected_at     DATETIME2     NULL,
    mismatch_at     DATETIME2     NULL,
    status          INT           NULL
);

CREATE TABLE nv.archive_counters (          -- project-level archived defect/case totals
    id              NVARCHAR(60)  NOT NULL PRIMARY KEY,
    project_id      NVARCHAR(40)  NULL,
    key1            NVARCHAR(200) NULL,
    key2            NVARCHAR(1000) NULL,
    value1          INT NULL, value2 INT NULL, time1 BIGINT NULL, time2 BIGINT NULL
);

CREATE TABLE nv.form_counters (             -- server-side running numbers per template/project
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NULL,
    counter_id      NVARCHAR(100) NULL,
    linked_id       NVARCHAR(40)  NULL,
    linked_table    NVARCHAR(60)  NULL,
    issued_at       DATETIME2     NULL,
    username        NVARCHAR(200) NULL,
    counter         NVARCHAR(40)  NULL,
    used            BIT           NOT NULL DEFAULT 0
);

/* =====================================================================
   6. PEOPLE / COMPANIES / USERS
   ===================================================================== */
CREATE TABLE nv.companies (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(300) NOT NULL,
    type            INT           NULL,       -- 1 = contractor
    category        NVARCHAR(200) NULL,
    phone           NVARCHAR(60)  NULL,
    email           NVARCHAR(200) NULL,
    website         NVARCHAR(200) NULL,
    address1        NVARCHAR(300) NULL,
    address2        NVARCHAR(300) NULL,
    city            NVARCHAR(100) NULL,
    state           NVARCHAR(100) NULL,
    country         NVARCHAR(100) NULL,
    zipcode         NVARCHAR(20)  NULL,
    uen             NVARCHAR(60)  NULL,       -- registration / GST no.
    notes           NVARCHAR(MAX) NULL
);

CREATE TABLE nv.people (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NOT NULL,
    type            NVARCHAR(20)  NULL,       -- employee | subcon
    email           NVARCHAR(200) NULL,
    username        NVARCHAR(200) NULL,
    user_id         NVARCHAR(40)  NULL,       -- -> nv.users.id
    phone           NVARCHAR(60)  NULL,
    mobile          NVARCHAR(60)  NULL,
    company_id      NVARCHAR(40)  NULL,
    job_title       NVARCHAR(200) NULL,
    category        NVARCHAR(200) NULL,
    employee_id     NVARCHAR(60)  NULL,
    group_ids       NVARCHAR(MAX) NULL,
    status          INT           NULL,
    delisted        BIT           NOT NULL DEFAULT 0,
    created_at      DATETIME2     NULL,
    extra_json      NVARCHAR(MAX) NULL        -- remaining Novade profile fields
);

CREATE TABLE nv.people_signatures (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    signed_at       DATETIME2     NULL,
    username        NVARCHAR(200) NULL,
    signature_png   NVARCHAR(MAX) NULL
);

CREATE TABLE nv.users (                     -- Novade login accounts (no passwords exported)
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NULL,
    email           NVARCHAR(200) NULL,
    mobile          NVARCHAR(60)  NULL,
    type            INT           NULL,
    status          INT           NULL,
    role_id         NVARCHAR(40)  NULL,
    group_id        NVARCHAR(40)  NULL
);

CREATE TABLE nv.flex_groups (             -- Novade approval groups, e.g. "Gems - 1. SWD Site engineer Approval"
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NULL
);

CREATE TABLE nv.group_members (
    group_id        NVARCHAR(40)  NOT NULL,
    person_id       NVARCHAR(40)  NOT NULL,
    CONSTRAINT PK_group_members PRIMARY KEY (group_id, person_id)
);
CREATE INDEX IX_group_members_person ON nv.group_members(person_id);

/* who may act on a form while it sits in a workflow state, per project (Novade "staff")
   kind = 'group' (value = flex_groups.id) | 'person' (value = person name) | 'initiator' (whoever raised it) */
CREATE TABLE nv.step_approvers (
    state_id        NVARCHAR(40)  NOT NULL,
    project_id      NVARCHAR(40)  NOT NULL,
    kind            NVARCHAR(10)  NOT NULL,
    value           NVARCHAR(200) NOT NULL,
    CONSTRAINT PK_step_approvers PRIMARY KEY (state_id, project_id, kind, value)
);

CREATE TABLE nv.transfers (                 -- project / company assignment changes of people
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    kind            NVARCHAR(20)  NOT NULL,   -- project | company
    record_id       NVARCHAR(40)  NULL,       -- person id
    old_value       NVARCHAR(400) NULL,
    new_value       NVARCHAR(400) NULL,
    old_value_name  NVARCHAR(400) NULL,
    new_value_name  NVARCHAR(400) NULL,
    effective_at    DATETIME2     NULL,
    status          INT           NULL,
    submitted_at    DATETIME2     NULL,
    submitted_by    NVARCHAR(200) NULL
);

/* =====================================================================
   7. FILES / DASHBOARDS / SETTINGS / RAW ARCHIVE
   ===================================================================== */
CREATE TABLE nv.files (                     -- metadata only; binaries stay on Novade (s1.novade.net/v2/downloadfile?id=)
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(300) NULL,
    mime            NVARCHAR(100) NULL,
    linked_table    NVARCHAR(60)  NULL,
    linked_id       NVARCHAR(60)  NULL,
    folder_id       NVARCHAR(40)  NULL,
    owner           NVARCHAR(200) NULL,
    size_bytes      BIGINT        NULL,
    created_at      DATETIME2     NULL,
    kind            INT           NULL,
    plan_id         NVARCHAR(40)  NULL,
    geo             NVARCHAR(60)  NULL,
    description     NVARCHAR(500) NULL,
    external_url    NVARCHAR(1000) NULL,
    local_path      NVARCHAR(1000) NULL       -- set when the binary is migrated to our storage
);
CREATE INDEX IX_files_linked ON nv.files(linked_table, linked_id);

CREATE TABLE nv.dashboards (
    id              NVARCHAR(40)  NOT NULL PRIMARY KEY,
    name            NVARCHAR(200) NULL,
    code            NVARCHAR(MAX) NULL,
    type            INT           NULL,
    level           INT           NULL,
    rank_no         INT           NULL,
    config_json     NVARCHAR(MAX) NULL
);

CREATE TABLE nv.settings (
    scope           NVARCHAR(20)  NOT NULL,   -- system | global
    id              NVARCHAR(200) COLLATE Latin1_General_100_CS_AS NOT NULL,
    name            NVARCHAR(200) NULL,
    value           NVARCHAR(MAX) NULL,
    CONSTRAINT PK_settings PRIMARY KEY (scope, id)
);

/* lossless copy of every exported Novade record (all tables, all columns) */
CREATE TABLE nv.raw_records (
    table_name      NVARCHAR(100) NOT NULL,
    record_id       NVARCHAR(100) COLLATE Latin1_General_100_CS_AS NOT NULL,
    data_json       NVARCHAR(MAX) NOT NULL,
    imported_at     DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_raw_records PRIMARY KEY (table_name, record_id)
);

CREATE TABLE nv.import_log (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    table_name      NVARCHAR(100) NOT NULL,
    rows_loaded     INT           NOT NULL,
    started_at      DATETIME2     NOT NULL,
    finished_at     DATETIME2     NOT NULL
);

/* =====================================================================
   8. APPLICATION (new in-house app)
   ===================================================================== */
CREATE TABLE nv.app_users (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    email           NVARCHAR(200) NOT NULL UNIQUE,
    name            NVARCHAR(200) NOT NULL,
    password_hash   NVARCHAR(200) NOT NULL,   -- bcrypt
    role            NVARCHAR(20)  NOT NULL DEFAULT 'viewer',  -- admin | engineer | contractor | viewer
    person_id       NVARCHAR(40)  NULL,       -- -> nv.people (approval group membership)
    company_id      NVARCHAR(40)  NULL,       -- contractor company
    novade_user_id  NVARCHAR(40)  NULL,       -- -> nv.users
    must_change_password BIT      NOT NULL DEFAULT 0,
    is_active       BIT           NOT NULL DEFAULT 1,
    last_login_at   DATETIME2     NULL,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE nv.audit_log (
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    app_user_id     INT           NULL,
    action          NVARCHAR(60)  NOT NULL,
    entity          NVARCHAR(60)  NULL,
    entity_id       NVARCHAR(60)  NULL,
    detail          NVARCHAR(MAX) NULL,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
