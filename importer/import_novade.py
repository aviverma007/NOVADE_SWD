"""
NOVADE_SWD importer
-------------------
Loads a Novade export (novade_export.json) into the NOVADE_SWD SQL Server database.

    pip install -r importer/requirements.txt
    python importer/import_novade.py --file novade_export.json \
        --server localhost --user sa --password "***" [--database NOVADE_SWD] [--port 1433] [--account swd3]

Several Novade accounts: export each account separately (Novade → Switch Account, then run export_snippet.js) and
import it with --account <code> (swd2, swd3 ...). Each account is loaded into its own database; the others are untouched.

Archived Novade data (older forms, defects, cases, photo records) exported with importer/export_archive.js:
    ... --archive "C:\\Downloads\\novade_archive_*.json" --signature-dir "<UPLOAD_DIR>\\signatures"

Connection values can also come from env vars: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.

The export file is a JSON array of {"name": "<novade table>", "columns": {...}, "items": [...]}.
Run database/01_schema.sql first. The import reloads every Novade table; app users, the audit log and
forms/photos created in the new app are kept, so it can be re-run with a newer export during the changeover.
"""
import argparse
import base64
import glob
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

EPOCH = datetime(1970, 1, 1)

import pymssql

from accounts_db import connect, resolve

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
    try:                             # timedelta works on Windows for any date (fromtimestamp does not)
        d = EPOCH + timedelta(milliseconds=ms)
    except OverflowError:
        return None
    return d if 1900 <= d.year <= 2100 else None     # junk dates (typos like year 20250) -> NULL


def fid(v):
    """A file id; Novade sometimes stores {"Default": ["<id>", ...]} (one plan per layer) - take the first id."""
    v = s(v)
    if v and v.startswith("{"):
        try:
            for ids in json.loads(v).values():
                ids = ids if isinstance(ids, list) else [ids]
                if ids and ids[0]:
                    return str(ids[0])[:40]
        except ValueError:
            pass
        return None
    return v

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
        self.cur.execute("SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;")   # required for the indexed computed column nv.files.form_ref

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
    "defects", "cases", "step_approvers", "group_members", "form_history", "form_values", "forms", "unit_type_templates", "unit_type_locations", "units",
    "unit_types", "unit_statuses", "workflow_options", "workflow_rules", "workflow_states",
    "template_fields", "templates", "template_groups", "project_contractors", "comments",
    "mismatch_alerts", "archive_counters", "form_counters", "defect_types", "people_signatures",
    "transfers", "people", "users", "flex_groups", "companies", "files", "dashboards", "settings",
    "locations", "project_links", "project_members", "projects", "sites", "raw_records", "import_log",
]


SIGDIR = None   # set by --signature-dir: drawn signatures are written as PNG files instead of into the database


def save_signature(form_id, seq, sig):
    """write a base64 signature to SIGDIR; returns the path (or None if not saved)"""
    if not SIGDIR or not sig:
        return None
    try:
        data = base64.b64decode(str(sig).split(",")[-1])
    except (ValueError, TypeError):
        return None
    sub = os.path.join(SIGDIR, form_id[:2].upper())
    os.makedirs(sub, exist_ok=True)
    path = os.path.join(sub, f"{form_id}_{seq}.png")
    with open(path, "wb") as fh:
        fh.write(data)
    return path


def load_forms(L, items, company_ids, existing, archived, sigdir=None):
    forms, values, hist = [], [], []
    for x in items:
        if x["id"] in existing:
            continue
        existing.add(x["id"])
        owners = pipe(x.get("owner"))
        owner_co = next((o for o in owners if o in company_ids), None)
        hj = js(x.get("history")) or []
        if not isinstance(hj, list):
            hj = []
        last = max([ts(h.get("date")) for h in hj if isinstance(h, dict) and ts(h.get("date"))] or [None]) if hj else None
        forms.append((x["id"], s(x.get("projectid")), x["templateid"],
                      s(x.get("linkedid")) if x.get("linkedtable") == "novadetrack.units" else None,
                      s(x.get("linkedtable")), s(x.get("name"), 100), i(x.get("status")), ts(x.get("date")),
                      last or ts(x.get("date")), owners[0][:200] if owners else None, owner_co, s(x.get("owner"), 400),
                      s(x.get("counter"), 20), i(x.get("priority")), s(x.get("geo")), s(x.get("address"), 300),
                      s(x.get("planid")), s(x.get("value")), s(x.get("hidden")), s(x.get("usersincharge"), 400),
                      s(x.get("attendees"), 400), b(x.get("isfrozen")), 1 if archived else 0))
        for k, v in (js(x.get("value")) or {}).items():
            values.append((x["id"], str(k)[:20], s(v)))
        for n, h in enumerate(hj):
            if isinstance(h, dict):
                path = save_signature(x["id"], n + 1, h.get("signature")) if SIGDIR else None
                hist.append((x["id"], n + 1, i(h.get("status"), None), s(h.get("name"), 300), s(h.get("staff"), 200),
                             ts(h.get("date")), s(h.get("note")), None if path else s(h.get("signature")), path))
    tag = " (archived)" if archived else ""
    L.insert("nv.forms", ["id", "project_id", "template_id", "unit_id", "linked_table", "name", "status_no",
                          "created_at", "updated_at", "owner_name", "owner_company_id", "owner_raw", "counter",
                          "priority", "geo", "address", "plan_id", "values_json", "hidden_json", "users_in_charge",
                          "attendees", "is_frozen", "is_archived"], forms, label="nv.forms" + tag)
    L.insert("nv.form_values", ["form_id", "field_name", "value"], values, label="nv.form_values" + tag)
    L.insert("nv.form_history", ["form_id", "seq", "status_no", "state_name", "staff", "acted_at", "note",
                                 "signature_png", "signature_path"], hist, label="nv.form_history" + tag)


def load_files(L, items, existing):
    rows = []
    for x in items:
        if x["id"] in existing:
            continue
        existing.add(x["id"])
        rows.append((x["id"], s(x.get("name"), 300), s(x.get("mime"), 100), s(x.get("linkedtable")), s(x.get("linkedrecid"), 60),
                     s(x.get("folderid")), s(x.get("owner"), 200), i(x.get("size"), None), ts(x.get("date")), i(x.get("kind"), None),
                     s(x.get("planid")), s(x.get("geo")), s(x.get("description"), 500), s(x.get("externalurl"), 1000)))
    L.insert("nv.files", ["id", "name", "mime", "linked_table", "linked_id", "folder_id", "owner", "size_bytes",
                          "created_at", "kind", "plan_id", "geo", "description", "external_url"], rows)


DEFECT_COLS = {"id", "owner", "projectid", "unitid", "caseid", "status", "location", "type", "subtype", "description",
               "priority", "date", "lodgedby", "confirmationdate", "confirmedby", "targetdate", "rectifieddate",
               "rectifiedby", "completiondate", "completedby", "closingdate", "closedby", "rejecteddate", "rejectedby",
               "contractorid", "ccids", "geo", "number", "planid", "formid", "formfield", "name", "estimatedCost",
               "actualCost", "deletedby"}
CASE_COLS = {"id", "owner", "projectid", "unitid", "name", "status", "date", "confirmationdate", "confirmedby",
             "startdate", "targetdate", "completiondate", "completedby", "closingdate", "closedby", "signeddate",
             "signedby", "requestdate", "requestedby", "ref", "companyid", "interventiondate", "deletedby"}


def extra(x, known):
    e = {k: v for k, v in x.items() if k not in known and v not in ("", 0, None)}
    return s(e or None)


def money(v):
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def load_defects_cases(L, defects, cases, archived, existing=None):
    existing = existing if existing is not None else set()
    arc = 1 if archived else 0
    drows, crows = [], []
    for x in defects:
        if x["id"] in existing or x.get("deletedby"):
            continue
        existing.add(x["id"])
        drows.append((x["id"], s(x.get("projectid")), s(x.get("unitid")), s(x.get("caseid")), s(x.get("number"), 60),
                      s(x.get("name"), 300), i(x.get("status"), None), i(x.get("priority"), None), s(x.get("location"), 200),
                      s(x.get("type"), 200), s(x.get("subtype"), 200), s(x.get("description")), s(x.get("contractorid")),
                      s(x.get("ccids"), 400), s(x.get("owner"), 400), s(x.get("lodgedby"), 200), ts(x.get("date")),
                      ts(x.get("confirmationdate")), s(x.get("confirmedby"), 200), ts(x.get("targetdate")),
                      ts(x.get("rectifieddate")), s(x.get("rectifiedby"), 200), ts(x.get("completiondate")),
                      s(x.get("completedby"), 200), ts(x.get("closingdate")), s(x.get("closedby"), 200),
                      ts(x.get("rejecteddate")), s(x.get("rejectedby"), 200), s(x.get("formid")), s(x.get("formfield"), 20),
                      s(x.get("planid")), s(x.get("geo")), money(x.get("estimatedCost")), money(x.get("actualCost")),
                      arc, extra(x, DEFECT_COLS)))
    for x in cases:
        if x["id"] in existing or x.get("deletedby"):
            continue
        existing.add(x["id"])
        crows.append((x["id"], s(x.get("projectid")), s(x.get("unitid")), s(x.get("name"), 300), s(x.get("ref"), 60),
                      i(x.get("status"), None), s(x.get("companyid")), s(x.get("owner"), 400), ts(x.get("date")),
                      ts(x.get("confirmationdate")), s(x.get("confirmedby"), 200), ts(x.get("startdate")),
                      ts(x.get("targetdate")), ts(x.get("completiondate")), s(x.get("completedby"), 200),
                      ts(x.get("closingdate")), s(x.get("closedby"), 200), ts(x.get("signeddate")),
                      s(x.get("signedby"), 200), ts(x.get("requestdate")), s(x.get("requestedby"), 200),
                      ts(x.get("interventiondate")), arc, extra(x, CASE_COLS)))
    L.insert("nv.defects", ["id", "project_id", "unit_id", "case_id", "number", "name", "status", "priority", "location",
                            "type", "subtype", "description", "contractor_id", "cc_ids", "owner", "lodged_by", "created_at",
                            "confirmed_at", "confirmed_by", "target_date", "rectified_at", "rectified_by", "completed_at",
                            "completed_by", "closed_at", "closed_by", "rejected_at", "rejected_by", "form_id", "form_field",
                            "plan_id", "geo", "estimated_cost", "actual_cost", "is_archived", "extra_json"], drows)
    L.insert("nv.cases", ["id", "project_id", "unit_id", "name", "ref", "status", "company_id", "owner", "created_at",
                          "confirmed_at", "confirmed_by", "start_date", "target_date", "completed_at", "completed_by",
                          "closed_at", "closed_by", "signed_at", "signed_by", "requested_at", "requested_by",
                          "intervention_date", "is_archived", "extra_json"], crows)


def run_archive(paths, L):
    """load novade_archive_*.json files one at a time (archived forms, defects, cases, comments, photo records)"""
    L.cur.execute("SELECT id FROM nv.companies")
    company_ids = {r[0] for r in L.cur.fetchall()}
    L.cur.execute("SELECT id FROM nv.forms")
    forms_seen = {r[0] for r in L.cur.fetchall()}
    L.cur.execute("SELECT id FROM nv.files")
    files_seen = {r[0] for r in L.cur.fetchall()}
    L.cur.execute("SELECT id FROM nv.defects UNION ALL SELECT id FROM nv.cases")
    dc_seen = {r[0] for r in L.cur.fetchall()}
    L.cur.execute("SELECT id FROM nv.comments")
    comments_seen = {r[0] for r in L.cur.fetchall()}
    for path in paths:
        print(f"Archive file {os.path.basename(path)}")
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        for tbl in data:
            name = (tbl.get("name") or "").lower()
            items = tbl.get("items") or []
            if name == "forms.forms":
                load_forms(L, items, company_ids, forms_seen, archived=True)
            elif name == "system.files":
                load_files(L, items, files_seen)
            elif name == "novadetrack.defects":
                load_defects_cases(L, items, [], archived=True, existing=dc_seen)
            elif name == "novadetrack.cases":
                load_defects_cases(L, [], items, archived=True, existing=dc_seen)
            elif name == "novadetrack.comments":
                rows = [(x["id"], s(x.get("projectid")), s(x.get("defectid")), s(x.get("caseid")), s(x.get("unitid")),
                         s(x.get("inspectionid")), s(x.get("owner"), 400), s(x.get("comment")), ts(x.get("date")),
                         i(x.get("type"), None), s(x.get("deletedby"))) for x in items if x["id"] not in comments_seen]
                comments_seen.update(r[0] for r in rows)
                L.insert("nv.comments", ["id", "project_id", "defect_id", "case_id", "unit_id", "inspection_id", "owner",
                                         "comment_html", "created_at", "type", "deleted_by"], rows)
        del data


# ----------------------------------------------------------------- main load

def run(data, L):
    T = {t["name"]: t.get("items") or [] for t in data if t.get("name")}
    g = lambda n: T.get(n, [])

    print("Clearing existing Novade data (forms, defects, cases, comments and photos created in the app are kept) ...")
    keep_app = {
        "form_values": "WHERE form_id NOT IN (SELECT id FROM nv.forms WHERE source = 'app')",
        "form_history": "WHERE form_id NOT IN (SELECT id FROM nv.forms WHERE source = 'app')",
        "forms": "WHERE source <> 'app'",
        "files": "WHERE local_path IS NULL",
        # defects, cases and comments created in SWD Quality (not in Novade) are kept
        "defects": "WHERE ISNULL(CASE WHEN ISJSON(extra_json) = 1 THEN JSON_VALUE(extra_json, '$.src') END, '') <> 'app'",
        "cases": "WHERE ISNULL(CASE WHEN ISJSON(extra_json) = 1 THEN JSON_VALUE(extra_json, '$.src') END, '') <> 'app'",
        "comments": "WHERE let_assignee_see IS NULL",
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
               fid(x.get("fileid")), fid(x.get("fileid3d"))) for x in g("novadetrack.unittypes")])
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
    load_forms(L, g("forms.forms"), company_ids, existing_forms, archived=False, sigdir=SIGDIR)
    load_defects_cases(L, g("novadetrack.defects"), g("novadetrack.cases"), archived=False)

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
    load_files(L, g("system.files"), existing_files)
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
    ap.add_argument("--file", nargs="+", default=["novade_export.json"],
                    help="export file(s) or pattern, e.g. novade_export_onedxp_part*.json (parts are merged)")
    ap.add_argument("--archive", nargs="*", default=[],
                    help="archive files or patterns, e.g. C:\\Downloads\\novade_archive_*.json")
    ap.add_argument("--signature-dir", default=None,
                    help="folder for signature PNGs (recommended: <UPLOAD_DIR>\\signatures); keeps the database small")
    ap.add_argument("--server", default=os.getenv("DB_SERVER", "localhost"))
    ap.add_argument("--port", default=int(os.getenv("DB_PORT", "1433")), type=int)
    ap.add_argument("--user", default=os.getenv("DB_USER"))
    ap.add_argument("--password", default=os.getenv("DB_PASSWORD"))
    ap.add_argument("--database", default=os.getenv("DB_NAME", "NOVADE_SWD"), help="main database")
    ap.add_argument("--account", default=None, help="Novade account code: swd2, swd3 ... (default: main account)")
    a = ap.parse_args()
    _acc_id, account_db, _main = resolve(a)
    live_paths = sorted({p for pat in a.file for p in glob.glob(pat)})
    if not live_paths:
        sys.exit(f"Export file not found: {a.file}")

    global SIGDIR
    SIGDIR = os.path.abspath(a.signature_dir) if a.signature_dir else None
    archive_paths = sorted({p for pat in a.archive for p in glob.glob(pat)})
    if a.archive and not archive_paths:
        sys.exit(f"No archive files match {a.archive}")
    t0 = time.time()
    data, by_name = [], {}
    for path in live_paths:     # an export may come in parts; tables split across parts are merged
        print(f"Reading {os.path.basename(path)} ...")
        with open(path, encoding="utf-8") as fh:
            for t in json.load(fh):
                n = t.get("name")
                if n in by_name:
                    by_name[n]["items"].extend(t.get("items") or [])
                else:
                    by_name[n] = t
                    data.append(t)
    conn = connect(a, account_db)
    try:
        L = Loader(conn)
        run(data, L)
        del data
        if archive_paths:
            run_archive(archive_paths, L)
    finally:
        conn.close()
    print(f"Done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
