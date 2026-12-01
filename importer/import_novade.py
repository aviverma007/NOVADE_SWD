"""
NOVADE_SWD importer
-------------------
Loads a Novade export (novade_export.json) into the NOVADE_SWD SQL Server database.

    pip install -r importer/requirements.txt
    python importer/import_novade.py --file novade_export.json \
        --server localhost --user sa --password "***" [--database NOVADE_SWD] [--port 1433]

Connection values can also come from env vars: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.

The export file is a JSON array of {"name": "<novade table>", "columns": {...}, "items": [...]}.
Run database/01_schema.sql first. The import reloads every Novade table; app users, the audit log and
forms/photos created in the new app are kept, so it can be re-run with a newer export during the changeover.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone

import pymssql

# ----------------------------------------------------------------- helpers

def ts(ms):
    """Novade stores epoch milliseconds; 0/empty -> NULL."""
    try:
        ms = int(ms or 0)
    except (TypeError, ValueError):
        return None
    if ms <= 0:
        return None
    if ms < 10_000_000_000:          # seconds, not ms
        ms *= 1000
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).replace(tzinfo=None)


def s(v, maxlen=None):
    if v is None:
        return None
    if isinstance(v, (dict, list)):
        v = json.dumps(v, ensure_ascii=False)
    v = str(v)
    if v == "":
        return None
    return v[:maxlen] if maxlen else v


def i(v, default=0):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return default


def b(v):
    return 1 if str(v).strip() in ("1", "true", "True") else 0


def pipe(v):
    return [x for x in str(v or "").split("|") if x]


def js(v):
    """parse a JSON string field, tolerant."""
    if isinstance(v, (dict, list)):
        return v
    try:
        return json.loads(v) if v else None
    except (TypeError, ValueError):
        return None


class Loader:
    def __init__(self, conn):
        self.conn = conn
        self.cur = conn.cursor()

    def insert(self, table, cols, rows, label=None):
        """multi-row parameterised INSERT, respecting the 2100-parameter limit."""
        t0 = datetime.now(timezone.utc).replace(tzinfo=None)
        rows = list(rows)
        if rows:
            per = max(1, min(1000, 2000 // len(cols)))
            col_sql = ", ".join(f"[{c}]" for c in cols)
            one = "(" + ", ".join(["%s"] * len(cols)) + ")"
            for k in range(0, len(rows), per):
                chunk = rows[k:k + per]
                sql = f"INSERT INTO {table} ({col_sql}) VALUES " + ", ".join([one] * len(chunk))
                params = tuple(v for r in chunk for v in r)
                self.cur.execute(sql, params)
            self.conn.commit()
        self.cur.execute(
            "INSERT INTO nv.import_log(table_name, rows_loaded, started_at, finished_at) VALUES (%s,%s,%s,%s)",
            (label or table, len(rows), t0, datetime.now(timezone.utc).replace(tzinfo=None)))
        self.conn.commit()
        print(f"  {table:28s} {len(rows):>8,d} rows")
        return len(rows)


DATA_TABLES = [  # truncated before load (children first)
    "step_approvers", "group_members", "form_history", "form_values", "forms", "unit_type_templates", "unit_type_locations", "units",
    "unit_types", "unit_statuses", "workflow_options", "workflow_rules", "workflow_states",
    "template_fields", "templates", "template_groups", "project_contractors", "comments",
    "mismatch_alerts", "archive_counters", "form_counters", "defect_types", "people_signatures",
    "transfers", "people", "users", "flex_groups", "companies", "files", "dashboards", "settings",
    "locations", "project_links", "project_members", "projects", "sites", "raw_records", "import_log",
]

# ----------------------------------------------------------------- main load

def run(data, L):
    T = {t["name"]: t.get("items") or [] for t in data if t.get("name")}
    g = lambda n: T.get(n, [])

    print("Clearing existing Novade data (forms and photos created in the app are kept) ...")
    keep_app = {
        "form_values": "WHERE form_id NOT IN (SELECT id FROM nv.forms WHERE source = 'app')",
        "form_history": "WHERE form_id NOT IN (SELECT id FROM nv.forms WHERE source = 'app')",
        "forms": "WHERE source <> 'app'",
        "files": "WHERE local_path IS NULL",
    }
    for t in DATA_TABLES:
        L.cur.execute(f"DELETE FROM nv.{t} {keep_app.get(t, '')}")
    L.conn.commit()
    L.cur.execute("SELECT id FROM nv.forms")
    existing_forms = {r[0] for r in L.cur.fetchall()}
    L.cur.execute("SELECT id FROM nv.files")
    existing_files = {r[0] for r in L.cur.fetchall()}

    print("Loading ...")
    links = set()

    # sites & projects (projects you can access + public list, which includes projects without access)
    L.insert("nv.sites", ["id", "name", "address", "geo", "country", "start_date", "end_date"],
             [(x["id"], s(x.get("name")) or x["id"], s(x.get("address")), s(x.get("geo")), s(x.get("country")),
               ts(x.get("startdate")), ts(x.get("enddate"))) for x in g("novadetrack.sites")])
    site_ids = {x["id"] for x in g("novadetrack.sites")}
    pub = {x["id"]: x for x in g("novadetrack.publicprojects")}
    projects, members = {}, set()
    for x in g("novadetrack.projects"):
        projects[x["id"]] = x
        for m in pipe(x.get("owner")):
            members.add((x["id"], m[:200]))
    for pid, x in pub.items():
        projects.setdefault(pid, x)
    prow = []
    for pid, x in projects.items():
        opt = (js(x.get("options")) or {}).get("novadetrack", {})
        site = (pub.get(pid) or {}).get("siteid") or x.get("siteid")
        prow.append((pid, site if site in site_ids else None, s(x.get("name")) or pid, s(x.get("code")),
                     s(x.get("address")), i(x.get("phase")), s(x.get("email")), s(x.get("fileid")), s(x.get("logoid")),
                     b(opt.get("useDefect")), b(opt.get("useQualityForms", 1)), s(x.get("options"))))
    L.insert("nv.projects", ["id", "site_id", "name", "code", "address", "phase", "email", "cover_file_id",
                             "logo_file_id", "use_defects", "use_forms", "options_json"], prow)
    L.insert("nv.project_members", ["project_id", "member_name"], sorted(members))

    # locations
    for x in g("novadetrack.locations"):
        for p in pipe(x.get("projectid")):
            links.add(("location", x["id"], p))
    L.insert("nv.locations", ["id", "name", "types", "translations"],
             [(x["id"], s(x.get("name")) or x["id"], s(x.get("types")), s(x.get("translations")))
              for x in g("novadetrack.locations")])

    # templates
    L.insert("nv.template_groups", ["id", "name", "rank_no", "is_single_use", "icon"],
             [(x["id"], s(x.get("name")) or x["id"], i(x.get("rank")), b(x.get("singleuse")), s(x.get("icon")))
              for x in g("forms.groups")])
    group_ids = {x["id"] for x in g("forms.groups")}
    script_keys = ["onsubmit", "onreject", "oncreate", "onedit", "onrevoke", "beforerevoke", "beforereject", "dashboardjs"]
    L.insert("nv.templates", ["id", "group_id", "name", "prefix", "counter", "linked_table", "is_public",
                              "sign_on_submit", "disable_new", "archive_days", "pdf_options", "scripts_json", "created_at"],
             [(x["id"], x.get("groupid") if x.get("groupid") in group_ids else None, s(x.get("name")) or x["id"],
               s(x.get("prefix")), i(x.get("counter")), s(x.get("linkedtable")), b(x.get("public")),
               b(x.get("signonsubmit")), b(x.get("disablenew")), i(x.get("archivedays")), s(x.get("pdfoptions")),
               s({k: x[k] for k in script_keys if x.get(k)} or None), ts(x.get("date")))
              for x in g("forms.templates")])
    tpl_ids = {x["id"] for x in g("forms.templates")}
    L.insert("nv.template_fields", ["id", "template_id", "name", "label", "field_type", "select_options",
                                    "default_value", "rank_no", "status", "is_mandatory", "is_hidden",
                                    "state_ids", "on_change", "options", "help"],
             [(x["id"], x["formid"], s(x.get("name"), 20) or "", s(x.get("label"), 500), s(x.get("type"), 30),
               s(x.get("seloptions")), s(x.get("value"), 400), i(x.get("rank")), i(x.get("status")),
               b(x.get("mandatory")), b(x.get("hidden")), s(x.get("stateids")), s(x.get("onchange"), 400),
               s(x.get("options")), s(x.get("help")))
              for x in g("forms.fields") if x.get("formid") in tpl_ids])
    L.insert("nv.workflow_states", ["id", "template_id", "status_no", "name", "next_action", "staff_json",
                                    "role_id", "due_days", "requires_signature", "color", "options", "on_load"],
             [(x["id"], x["templateid"], i(x.get("status")), s(x.get("name"), 300) or "", s(x.get("action"), 300),
               s(x.get("staff")), s(x.get("roleid")), i(x.get("days")), b(x.get("sign")), s(x.get("color")),
               s(x.get("options")), s(x.get("onload"), 400))
              for x in g("forms.states") if x.get("templateid") in tpl_ids])
    L.insert("nv.workflow_rules", ["id", "template_id", "state_no", "state_id", "rules_json",
                                   "default_next_state_no", "default_next_state_id", "goto_latest_state"],
             [(x["id"], x["templateid"], i(x.get("state"), None), s(x.get("stateid")), s(x.get("rules")),
               i(x.get("defaultnextstate"), None), s(x.get("defaultnextstateid")), b(x.get("gotolateststate")))
              for x in g("novadeprojects.conditionalworkflows")])
    L.insert("nv.workflow_options", ["id", "template_id", "state_no", "state_id", "notification", "reject_hidden"],
             [(x["id"], x["templateid"], i(x.get("state"), None), s(x.get("stateid")), s(x.get("notification")),
               b(x.get("rejecthidden"))) for x in g("novadeprojects.workflowoptions")])

    # unit statuses / types / units
    for x in g("novadetrack.unitstatus"):
        for p in pipe(x.get("projectid")):
            links.add(("unit_status", x["id"], p))
    L.insert("nv.unit_statuses", ["id", "name", "color"],
             [(x["id"], s(x.get("name")) or x["id"], s(x.get("color"))) for x in g("novadetrack.unitstatus")])
    utl, utt = set(), set()
    for x in g("novadetrack.unittypes"):
        for loc in pipe(x.get("locationids")):
            utl.add((x["id"], loc))
        for t in pipe(x.get("templateids")):
            utt.add((x["id"], t, "default"))
        for t in pipe(x.get("availabletemplateids")):
            utt.add((x["id"], t, "available"))
    L.insert("nv.unit_types", ["id", "project_id", "name", "plan_file_id", "plan3d_file_id"],
             [(x["id"], x.get("projectid") if x.get("projectid") in projects else None, s(x.get("name")) or x["id"],
               s(x.get("fileid")), s(x.get("fileid3d"))) for x in g("novadetrack.unittypes")])
    L.insert("nv.unit_type_locations", ["unit_type_id", "location_id"], sorted(utl))
    L.insert("nv.unit_type_templates", ["unit_type_id", "template_id", "kind"], sorted(utt))
    L.insert("nv.units", ["id", "project_id", "unit_type_id", "name", "block", "level", "ref", "status_id",
                          "rank_no", "common_id", "manager", "sold_date", "handover_date", "target_date",
                          "defects_archived", "cases_archived", "rejected_archived", "high_prio_archived",
                          "forms_archive_json", "options_json", "geo", "address"],
             [(x["id"], x["projectid"], s(x.get("typeid")), s(x.get("name")) or x["id"], s(x.get("block")),
               s(x.get("level")), s(x.get("ref")), s(x.get("statusid")), i(x.get("rank")), s(x.get("commonid")),
               s(x.get("manager")), ts(x.get("solddate")), ts(x.get("handoverdate")), ts(x.get("targetdate")),
               i(x.get("defectsarch")), i(x.get("casesarch")), i(x.get("rejectedarch")), i(x.get("highprioarch")),
               s(x.get("formsarch")), s(x.get("options")), s(x.get("geo")), s(x.get("address")))
              for x in g("novadetrack.units") if x.get("projectid") in projects])

    # companies (needed to resolve form owner company)
    company_ids = {x["id"] for x in g("novaderesources.companies")}
    for x in g("novaderesources.companies"):
        for p in pipe(x.get("projectids")):
            links.add(("company", x["id"], p))
    L.insert("nv.companies", ["id", "name", "type", "category", "phone", "email", "website", "address1",
                              "address2", "city", "state", "country", "zipcode", "uen", "notes"],
             [(x["id"], s(x.get("name")) or x["id"], i(x.get("type"), None), s(x.get("category")), s(x.get("phone")),
               s(x.get("email")), s(x.get("website")), s(x.get("address1")), s(x.get("address2")), s(x.get("city")),
               s(x.get("state")), s(x.get("country")), s(x.get("zipcode")), s(x.get("uen")), s(x.get("notes")))
              for x in g("novaderesources.companies")])

    # forms + values + history
    forms, values, hist = [], [], []
    for x in g("forms.forms"):
        if x["id"] in existing_forms:
            continue
        owners = pipe(x.get("owner"))
        owner_co = next((o for o in owners if o in company_ids), None)
        hj = js(x.get("history")) or []
        last = max([ts(h.get("date")) for h in hj if isinstance(h, dict) and ts(h.get("date"))] or [None]) if hj else None
        forms.append((x["id"], s(x.get("projectid")), x["templateid"],
                      s(x.get("linkedid")) if x.get("linkedtable") == "novadetrack.units" else None,
                      s(x.get("linkedtable")), s(x.get("name"), 100), i(x.get("status")), ts(x.get("date")),
                      last or ts(x.get("date")), owners[0][:200] if owners else None, owner_co, s(x.get("owner"), 400),
                      s(x.get("counter"), 20), i(x.get("priority")), s(x.get("geo")), s(x.get("address"), 300),
                      s(x.get("planid")), s(x.get("value")), s(x.get("hidden")), s(x.get("usersincharge"), 400),
                      s(x.get("attendees"), 400), b(x.get("isfrozen"))))
        for k, v in (js(x.get("value")) or {}).items():
            values.append((x["id"], str(k)[:20], s(v)))
        for n, h in enumerate(hj):
            if isinstance(h, dict):
                hist.append((x["id"], n + 1, i(h.get("status"), None), s(h.get("name"), 300), s(h.get("staff"), 200),
                             ts(h.get("date")), s(h.get("note")), s(h.get("signature"))))
    L.insert("nv.forms", ["id", "project_id", "template_id", "unit_id", "linked_table", "name", "status_no",
                          "created_at", "updated_at", "owner_name", "owner_company_id", "owner_raw", "counter",
                          "priority", "geo", "address", "plan_id", "values_json", "hidden_json", "users_in_charge",
                          "attendees", "is_frozen"], forms)
    L.insert("nv.form_values", ["form_id", "field_name", "value"], values)
    L.insert("nv.form_history", ["form_id", "seq", "status_no", "state_name", "staff", "acted_at", "note",
                                 "signature_png"], hist)

    # defects library / contractors / comments / alerts / counters
    for x in g("novadetrack.defecttypes"):
        for p in pipe(x.get("projectid")):
            links.add(("defect_type", x["id"], p))
    L.insert("nv.defect_types", ["id", "type", "subtype", "description", "cost", "norm", "deleted_by"],
             [(x["id"], s(x.get("type")), s(x.get("subtype")), s(x.get("description"), 1000),
               float(x.get("cost") or 0), float(x.get("norm") or 0), s(x.get("deletedby")))
              for x in g("novadetrack.defecttypes")])
    L.insert("nv.project_contractors", ["id", "project_id", "company_id", "cc_ids", "defect_type", "subtype",
                                        "description"],
             [(x["id"], s(x.get("projectid")), s(x.get("contractorid")), s(x.get("ccids")), s(x.get("defecttype")),
               s(x.get("subtype")), s(x.get("description"), 1000)) for x in g("novadetrack.projectcontractors")])
    L.insert("nv.comments", ["id", "project_id", "defect_id", "case_id", "unit_id", "inspection_id", "owner",
                             "comment_html", "created_at", "type", "deleted_by"],
             [(x["id"], s(x.get("projectid")), s(x.get("defectid")), s(x.get("caseid")), s(x.get("unitid")),
               s(x.get("inspectionid")), s(x.get("owner"), 400), s(x.get("comment")), ts(x.get("date")),
               i(x.get("type"), None), s(x.get("deletedby"))) for x in g("novadetrack.comments")])
    L.insert("nv.mismatch_alerts", ["id", "project_id", "owner", "record_table", "record_id", "action",
                                    "expected_at", "mismatch_at", "status"],
             [(x["id"], s(x.get("projectid")), s(x.get("owner")), s(x.get("type")), s(x.get("typeid")),
               s(x.get("action"), 300), ts(x.get("expecteddate")), ts(x.get("mismatchdate")), i(x.get("status"), None))
              for x in g("novadetrack.mismatchtime")])
    L.insert("nv.archive_counters", ["id", "project_id", "key1", "key2", "value1", "value2", "time1", "time2"],
             [(x["id"], s(x.get("projectid")), s(x.get("key1")), s(x.get("key2")), i(x.get("value1"), None),
               i(x.get("value2"), None), i(x.get("time1"), None), i(x.get("time2"), None))
              for x in g("novadetrack.archive")])
    L.insert("nv.form_counters", ["id", "name", "counter_id", "linked_id", "linked_table", "issued_at", "username",
                                  "counter", "used"],
             [(x["id"], s(x.get("name")), s(x.get("counterid")), s(x.get("linkedid")), s(x.get("linkedtable")),
               ts(x.get("date")), s(x.get("username")), s(x.get("counter")), b(x.get("used")))
              for x in g("novadeprojects.servercounters")])

    # people / users
    people_cols = {"id", "name", "type", "email", "username", "userid", "phone", "mobile", "companyid", "jobtitle",
                   "category", "employeeid", "groupids", "status", "delisted", "creationdate", "projectids"}
    prow = []
    for x in g("novaderesources.people"):
        for p in pipe(x.get("projectids")):
            links.add(("person", x["id"], p))
        extra = {k: v for k, v in x.items() if k not in people_cols and v not in ("", 0, None)}
        prow.append((x["id"], s(x.get("name")) or x["id"], s(x.get("type")), s(x.get("email")), s(x.get("username")),
                     s(x.get("userid")), s(x.get("phone")), s(x.get("mobile")), s(x.get("companyid")),
                     s(x.get("jobtitle")), s(x.get("category")), s(x.get("employeeid")), s(x.get("groupids")),
                     i(x.get("status"), None), b(x.get("delisted")), ts(x.get("creationdate")), s(extra or None)))
    L.insert("nv.people", ["id", "name", "type", "email", "username", "user_id", "phone", "mobile", "company_id",
                           "job_title", "category", "employee_id", "group_ids", "status", "delisted", "created_at",
                           "extra_json"], prow)
    L.insert("nv.people_signatures", ["id", "signed_at", "username", "signature_png"],
             [(x["id"], ts(x.get("date")), s(x.get("username")), s(x.get("signature")))
              for x in g("novaderesources.peoplesignatures")])
    L.insert("nv.users", ["id", "name", "email", "mobile", "type", "status", "role_id", "group_id"],
             [(str(x["id"]), s(x.get("name")), s(x.get("email")), s(x.get("mobile")), i(x.get("type"), None),
               i(x.get("status"), None), s(x.get("roleid")), s(x.get("groupid"))) for x in g("system.users")])
    L.insert("nv.flex_groups", ["id", "name"], [(x["id"], s(x.get("name"))) for x in g("novaderesources.flexgroups")])
    L.insert("nv.group_members", ["group_id", "person_id"],
             sorted({(gid, x["id"]) for x in g("novaderesources.people") for gid in pipe(x.get("flexgroupids"))}))

    # approvers per workflow state and project. Novade "staff" comes in three shapes:
    #   {"groups": {"<proj>": "gid|gid"}, "users": {"<proj>": "Initiator"}}  or  {"<proj>": "Name|Name"}
    appr = set()
    for x in g("forms.states"):
        for k, v in (js(x.get("staff")) or {}).items():
            pairs = v.items() if k in ("groups", "users") and isinstance(v, dict) else [(k, v)]
            for proj, val in pairs:
                for item in pipe(val):
                    kind = "group" if k == "groups" else ("initiator" if item == "Initiator" else "person")
                    appr.add((x["id"], str(proj)[:40], kind, item[:200]))
    L.insert("nv.step_approvers", ["state_id", "project_id", "kind", "value"], sorted(appr))
    trows = [(x["id"], "project", s(x.get("recordid")), s(x.get("oldvalue"), 400), s(x.get("newvalue"), 400), None, None,
              ts(x.get("date")), i(x.get("status"), None), ts(x.get("submitteddate")), s(x.get("submittedby")))
             for x in g("novaderesources.transfers")]
    trows += [(x["id"], "company", s(x.get("recordid")), s(x.get("oldvalue"), 400), s(x.get("newvalue"), 400),
               s(x.get("oldvaluename"), 400), s(x.get("newvaluename"), 400), ts(x.get("date")), i(x.get("status"), None),
               ts(x.get("submitteddate")), s(x.get("submittedby"))) for x in g("novaderesources.companytransfers")]
    L.insert("nv.transfers", ["id", "kind", "record_id", "old_value", "new_value", "old_value_name", "new_value_name",
                              "effective_at", "status", "submitted_at", "submitted_by"], trows)

    # files / dashboards / settings
    L.insert("nv.files", ["id", "name", "mime", "linked_table", "linked_id", "folder_id", "owner", "size_bytes",
                          "created_at", "kind", "plan_id", "geo", "description", "external_url"],
             [(x["id"], s(x.get("name"), 300), s(x.get("mime"), 100), s(x.get("linkedtable")), s(x.get("linkedrecid")),
               s(x.get("folderid")), s(x.get("owner")), i(x.get("size"), None), ts(x.get("date")), i(x.get("kind"), None),
               s(x.get("planid")), s(x.get("geo")), s(x.get("description"), 500), s(x.get("externalurl"), 1000))
              for x in g("system.files") if x["id"] not in existing_files])
    for x in g("novadeprojects.moduledashboards"):
        for p in pipe(x.get("projectids")):
            links.add(("dashboard", x["id"], p))
    L.insert("nv.dashboards", ["id", "name", "code", "type", "level", "rank_no", "config_json"],
             [(x["id"], s(x.get("name")), s(x.get("code")), i(x.get("type"), None), i(x.get("level"), None),
               i(x.get("rank"), None), s(x.get("config"))) for x in g("novadeprojects.moduledashboards")])
    L.insert("nv.settings", ["scope", "id", "name", "value"],
             [("system", str(x["id"])[:200], None, s(x.get("value"))) for x in g("system.settings")] +
             [("global", str(x["id"])[:200], s(x.get("name")), s(x.get("value"))) for x in g("system.globalsettings")])

    L.insert("nv.project_links", ["entity", "entity_id", "project_id"], sorted(links))

    # keep running numbers ahead of forms already raised in the app
    L.cur.execute("""UPDATE t SET counter = m.mx FROM nv.templates t
                     JOIN (SELECT template_id, MAX(TRY_CAST(counter AS INT)) AS mx FROM nv.forms
                           WHERE source = 'app' GROUP BY template_id) m ON m.template_id = t.id
                     WHERE m.mx > t.counter""")
    L.conn.commit()

    # raw lossless archive of everything
    raw = []
    for t in data:
        for n, x in enumerate(t.get("items") or []):
            raw.append((t["name"], str(x.get("id", n))[:100], json.dumps(x, ensure_ascii=False)))
    L.insert("nv.raw_records", ["table_name", "record_id", "data_json"], raw)


def main():
    ap = argparse.ArgumentParser(description="Import a Novade export into SQL Server")
    ap.add_argument("--file", default="novade_export.json")
    ap.add_argument("--server", default=os.getenv("DB_SERVER", "localhost"))
    ap.add_argument("--port", default=int(os.getenv("DB_PORT", "1433")), type=int)
    ap.add_argument("--user", default=os.getenv("DB_USER"))
    ap.add_argument("--password", default=os.getenv("DB_PASSWORD"))
    ap.add_argument("--database", default=os.getenv("DB_NAME", "NOVADE_SWD"))
    a = ap.parse_args()
    if not os.path.exists(a.file):
        sys.exit(f"Export file not found: {a.file}")

    t0 = time.time()
    print(f"Reading {a.file} ...")
    with open(a.file, encoding="utf-8") as fh:
        data = json.load(fh)
    conn = pymssql.connect(server=a.server, port=a.port, user=a.user, password=a.password,
                           database=a.database, charset="UTF-8", autocommit=False)
    try:
        run(data, Loader(conn))
    finally:
        conn.close()
    print(f"Done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
