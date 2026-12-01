# NOVADE_SWD — SWD Quality

In-house replacement for the hosted **Novade Quality** app (`s1.novade.net`) used by Smart World Developers
for site inspections, checklists (WIR / MIR / QNCR / NCR) and multi-step approvals on the Gems, Sector 89 projects.

- **database/** – SQL Server schema (`nv` schema) + reporting views
- **importer/** – loads a Novade data export (`novade_export.json`) into SQL Server
- **server/** – Node.js / Express REST API (JWT login, roles, workflow engine)
- **client/** – React (Vite) web app

> The repository is public. **Never commit Novade exports or `.env` files** — they contain staff names,
> emails, phone numbers and signatures. `.gitignore` already blocks `novade_export*.json`, `data/`, `uploads/` and `.env`.

---

## What the app does

| Area | Features |
|---|---|
| Projects | KPI cards, forms raised vs closed per month, top contractors, checklist tracker per template group, blocks |
| Units | Block tabs, level filter, search, forms / pending / closed / archived defects per unit |
| Forms | Filter by status, checklist, contractor, date; full form view rendered from the template (toggle, select, multi-select, date, text, photo…) |
| Workflow | Raise a form on a unit → fill → **Submit** with signature → engineers **Approve** step by step or **Send back** with a comment. Follows each template's Novade states and conditional rules; each field is only editable in the step it belongs to; mandatory checks per step |
| Photos | Upload photos per field (stored on the app server). Photos imported from Novade open from Novade (`downloadfile?id=`) while signed in there |
| Defects | Archived defect statistics (by month, trade, contractor), defect library, contractor ↔ defect mapping |
| Other | Templates (fields + workflow), time-mismatch alerts, companies & people directory, admin (users/roles, audit log, import status) |

Roles: **viewer** (read) · **contractor** (raise & submit) · **engineer** (approve / send back) · **admin** (users).

## Data model (SQL Server, schema `nv`)

```
sites ─ projects ─┬─ units ─ unit_types ─┬─ unit_type_locations ─ locations
                  │                      └─ unit_type_templates
                  └─ forms ─┬─ form_values      (one row per field: F1, F2 …)
                            ├─ form_history     (each workflow step + signature)
                            └─ files            (photos, linked "formId:Fxx")
template_groups ─ templates ─┬─ template_fields
                             ├─ workflow_states (status_no 1..n, next_action, signature)
                             └─ workflow_rules / workflow_options
defect_types · project_contractors · comments · mismatch_alerts · archive_counters
companies · people · people_signatures · users · transfers · settings · dashboards
raw_records  (lossless JSON copy of every exported Novade record)
app_users · audit_log  (new app)
```

Views: `nv.v_forms`, `nv.v_project_kpis`, `nv.v_template_status`, `nv.v_unit_progress`.

---

## Setup

Requirements: SQL Server 2017+, Node.js 18+, Python 3.9+.

### 1. Database
```bash
sqlcmd -S <server> -U <user> -P <pwd> -i database/01_schema.sql
sqlcmd -S <server> -U <user> -P <pwd> -i database/02_views.sql
```
`01_schema.sql` **drops and recreates** all `nv.*` tables — run it only on a new database.

### 2. Import the Novade data
```bash
pip install -r importer/requirements.txt
python importer/import_novade.py --file novade_export.json --server <server> --user <user> --password <pwd>
```
Takes ~3 minutes for the current export (166k records). It reloads all Novade tables and keeps app users,
the audit log, and forms/photos created in the new app, so it can be re-run with a newer export while both
systems run in parallel. Changes made in the new app to a form that came from Novade are overwritten by
the next import — once a team switches, stop editing that project in Novade.

### 3. API
```bash
cd server
cp .env.example .env      # fill DB_*, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm install
npm start                 # http://localhost:5055
```
The first admin is created automatically from `ADMIN_EMAIL` / `ADMIN_PASSWORD` when no app users exist.
Uploaded photos go to `UPLOAD_DIR` (default `server/uploads`) — back this folder up.

### 4. Web app
```bash
cd client
npm install
npm run build             # the API serves client/dist on the same port
# or during development:
npm run dev               # http://localhost:5173 (proxies /api to :5055)
```

### Running as a Windows service
```bash
npm i -g pm2 pm2-windows-startup
cd server && pm2 start src/index.js --name swd-quality && pm2 save && pm2-startup install
```

---

## Taking a fresh export from Novade
1. Sign in at `https://s1.novade.net` in Chrome and open a project so the data loads.
2. F12 → Console → paste the script in [`importer/export_snippet.js`](importer/export_snippet.js) → it downloads `novade_export.json`.
3. Run the importer (step 2).

## Known gaps
- **Defect & case records** were archived inside Novade and are not in the browser export; only their
  counters are (totals by month / trade / contractor). Ask Novade support for a full export if the individual records are needed.
- **Photo binaries** (≈100k) remain on Novade; only their metadata is imported. Migrate them before the
  Novade subscription ends (`nv.files.local_path` is ready for it).
- Novade custom scripts (`onsubmit`, dashboard JS) are stored in `nv.templates.scripts_json` for reference but not executed.
