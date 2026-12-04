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
| Workflow | Raise a form on a unit → fill → **Submit** with signature → approvers **Approve** step by step or **Send back** with a comment. Follows each template's Novade states and next-step rules; each field is only editable in the step it belongs to; mandatory checks per step |
| Who approves | Exactly as in Novade: each step can only be acted on by that step's approval groups for the project (e.g. *Gems - 1. SWD Site engineer Approval*), named people, or the initiator. Group memberships come from Novade |
| My actions | Every user sees the forms waiting for their approval groups, plus their drafts |
| Users | Every Novade person with an email (~620) gets a login with one shared first password and must set their own at first sign-in |
| Photos | Upload photos per field (stored on the app server). Photos imported from Novade open from Novade (`downloadfile?id=`) while signed in there |
| Defects | Archived defect statistics (by month, trade, contractor), defect library, contractor ↔ defect mapping |
| Other | Templates (fields + workflow), time-mismatch alerts, companies & people directory, admin (users/roles, audit log, import status) |

Roles: **viewer** (read) · **contractor** (raise & submit) · **engineer** (Smart World / consultant staff) · **admin** (users).
Who can approve a given step is decided by Novade's approval groups, not by the role.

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

### 3. Logins for every Novade user
```bash
pip install -r importer/requirements.txt
python importer/create_users.py --server <server> --user <user> --password <pwd> \
    --first-password "<shared first password>" --admins "anirudh.verma@smartworlddevelopers.com"
```
Creates ~620 accounts (Novade email = login), linked to their Novade approval groups. Everyone must change the
shared first password at first sign-in. Safe to re-run; existing accounts are not touched.

### 4. Photos (≈100k, 12.9 GB)
Copy all `novade_photos_partNNN.zip` files to the server, then:
```bash
python importer/import_photos.py --zips "D:\novade_photos" --dest "<UPLOAD_DIR>" --server <server> --user <user> --password <pwd>
```
Photos are extracted under `<UPLOAD_DIR>/novade/` and linked to their forms; the app then shows them from your server.
After this, the zips can be archived.

### 5. API
```bash
cd server
cp .env.example .env      # fill DB_*, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm install
npm start                 # http://localhost:5055
```
The first admin is created automatically from `ADMIN_EMAIL` / `ADMIN_PASSWORD` when no app users exist.
Uploaded photos go to `UPLOAD_DIR` (default `server/uploads`) — back this folder up.

### 6. Web app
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

## Accounts (SmartWorldDevelopers, swd2 … swd6)

Like Novade, every account has its own projects, users, form types and dashboards, kept in its own database:
the main account (SmartWorldDevelopers) uses `NOVADE_SWD`, the others `NOVADE_SWD_SWD2` … `NOVADE_SWD_SWD6`.
The server creates the account list at first start; an account's database is created the first time someone
opens it (avatar menu → **Switch Account**). Administrators of the main account can open every account and add
accounts (avatar menu → **Add another account**); **Manage Users** gives people access to the current account.

Loading an account's Novade data (one account at a time):
1. In Novade (Chrome), avatar menu → Switch Account → the account; open one of its projects. F12 → Console → paste
   `importer/export_snippet.js`, `importer/export_archive_snippet.js` and `importer/export_photos_snippet.js`, then run
   `__swdExport('orchard')`, `__swdArchive('orchard')` and (optional, large) `__swdPhotos('orchard')`.
   They download `novade_export_orchard_partNN.json`, `novade_archive_orchard_*.json` and `novade_photos_orchard_partNNN.zip`.
2. In SWD Quality open the same account once (Switch Account) so its database exists.
3. Import it into that account only:
   ```
   python importer/import_novade.py --file "novade_export_orchard_part*.json" --archive "novade_archive_orchard_*.json" --server localhost --user sa --password "***" --account swd4
   python importer/create_users.py --server localhost --user sa --password "***" --account swd4 --first-password "<first password>"
   python importer/import_photos.py --zips <folder> --pattern "novade_photos_orchard_part*.zip" --dest <UPLOAD_DIR> --server localhost --user sa --password "***" --account swd4
   ```
   Without `--account` the main account is used. Re-running an account's import replaces only that account
   (defects, cases and comments created in SWD Quality itself are kept).

| Novade account | Site | `--account` | Export name | Projects |
|---|---|---|---|---|
| SmartWorldDevelopers | Gems | *(none)* | gems | Gems - Finishes, Gems - Pour, SWD Gems Sector89 - CRM Milestone |
| swd2 | One DXP | swd2 | onedxp_v2 | One DXP - Finishes, One DXP - Pour |
| swd3 | The Edition | swd3 | edition | The Edition Finishes, The Edition Structure, The Edition, Sector - 66 - CRM Milestone |
| swd4 | Orchard | swd4 | orchard | Orchard - Finishes, Orchard - Pour, SWD Orchard, Sector61 - CRM Milestone |
| swd5 | Sky Arc | swd5 | skyarc | Sky Arc, Sector - 69 - CRM Milestone, The Sky Arc Finishes, The Sky Arc Structures |
| swd6 | Trump Tower | swd6 | trump | Trump Tower Finishes, Trump Tower Structures, Trump Tower, Sector - 69 - CRM Milestone |

## Known gaps
- **Defect & case records** were archived inside Novade and are not in the browser export; only their
  counters are (totals by month / trade / contractor). Ask Novade support for a full export if the individual records are needed.
- Photos added in Novade after the photo export stay on Novade until the next export + `import_photos.py` run.
- Novade custom scripts (`onsubmit`, dashboard JS) are stored in `nv.templates.scripts_json` for reference but not executed.
