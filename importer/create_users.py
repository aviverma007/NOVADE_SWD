"""
Create a login in the new app for every Novade user.

    python importer/create_users.py --server <srv> --user <sql user> --password <sql pwd> --first-password "<shared first password>"

- Every Novade person with an email (nv.people, ~620: Smart World staff, consultants, contractor staff)
  gets an app account with that email, plus any Novade login (nv.users) without a person record.
- Everyone starts with the same first password and must change it at first login.
- Linked to their Novade person record, so Novade approval-group membership applies as-is.
- Role: contractor staff -> 'contractor' (tied to their company); Smart World / consultants -> 'engineer'.
  Who can act on each workflow step is still decided by Novade's approval groups, not by the role.
- Existing app accounts (same email) are left unchanged, so the script is safe to re-run.
Pass --admins "a@x.com,b@y.com" to give those accounts the admin role.

Several Novade accounts: run it once per account with --account <code> (swd2, swd3 ...). People of that account get a
login (one login per email across all accounts) and access to that account with the role above; a person who
already has a login just gets access to the extra account.
"""
import argparse
import os

import bcrypt
import pymssql

from accounts_db import resolve


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default=os.getenv("DB_SERVER", "localhost"))
    ap.add_argument("--port", default=int(os.getenv("DB_PORT", "1433")), type=int)
    ap.add_argument("--user", default=os.getenv("DB_USER"))
    ap.add_argument("--password", default=os.getenv("DB_PASSWORD"))
    ap.add_argument("--database", default=os.getenv("DB_NAME", "NOVADE_SWD"), help="main database")
    ap.add_argument("--account", default=None, help="Novade account code: swd2, swd3 ... (default: main account)")
    ap.add_argument("--first-password", required=True, help="shared first password (8+ characters)")
    ap.add_argument("--admins", default="", help="comma-separated emails to make admin")
    a = ap.parse_args()
    if len(a.first_password) < 8:
        raise SystemExit("First password must be 8+ characters")
    admins = {e.strip().lower() for e in a.admins.split(",") if e.strip()}

    acc_id, account_db, main_db = resolve(a)
    src = pymssql.connect(server=a.server, port=a.port, user=a.user, password=a.password, database=account_db, charset="UTF-8")
    conn = pymssql.connect(server=a.server, port=a.port, user=a.user, password=a.password, database=main_db, charset="UTF-8")
    scur = src.cursor(as_dict=True)
    cur = conn.cursor(as_dict=True)
    cur.execute("SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;")
    scur.execute("SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;")
    scur.execute("""
        SELECT u.id, p.name, LOWER(LTRIM(RTRIM(p.email))) AS email,
               p.id AS person_id, p.type AS person_type, c.id AS company_id
        FROM nv.people p
        LEFT JOIN nv.users u ON u.id = p.user_id OR LOWER(u.email) = LOWER(p.email)
        LEFT JOIN nv.companies c ON c.id = COALESCE(p.company_id, u.group_id)
        WHERE p.email LIKE '%@%' AND p.delisted = 0
        UNION ALL
        SELECT u.id, u.name, LOWER(LTRIM(RTRIM(u.email))), NULL, NULL, c.id
        FROM nv.users u LEFT JOIN nv.companies c ON c.id = u.group_id
        WHERE u.status = 1 AND u.email LIKE '%@%'
          AND NOT EXISTS (SELECT 1 FROM nv.people p WHERE p.user_id = u.id OR LOWER(p.email) = LOWER(u.email))
        ORDER BY 3, 4 DESC""")
    users = scur.fetchall()
    src.close()
    cur.execute("SELECT LOWER(email) AS email FROM nv.app_users")
    existing = {r["email"] for r in cur.fetchall()}

    pw_hash = bcrypt.hashpw(a.first_password.encode(), bcrypt.gensalt(10)).decode()
    created = skipped = 0
    seen = set()
    added = 0
    for u in users:
        email = u["email"]
        if not email or email in seen:
            skipped += 1
            continue
        seen.add(email)
        if email in admins:
            role = "admin"
        elif u["person_type"] == "subcon":
            role = "contractor"
        else:
            role = "engineer"
        if acc_id:   # access to this account (role / company / person of this account)
            cur.execute("""IF NOT EXISTS (SELECT 1 FROM nv.user_accounts ua JOIN nv.app_users x ON x.id=ua.user_id
                                          WHERE LOWER(x.email)=%s AND ua.account_id=%s)
                           AND EXISTS (SELECT 1 FROM nv.app_users WHERE LOWER(email)=%s)
                           INSERT INTO nv.user_accounts(user_id, account_id, role, company_id, person_id)
                           SELECT id, %s, %s, %s, %s FROM nv.app_users WHERE LOWER(email)=%s""",
                        (email, acc_id, email, acc_id, role, u["company_id"] if role == "contractor" else None, u["person_id"], email))
            added += cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
        if email in existing:
            skipped += 1
            continue
        cur.execute("""INSERT INTO nv.app_users(email, name, password_hash, role, person_id, company_id,
                                                novade_user_id, must_change_password)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, 1)""",
                    (email, u["name"] or email, pw_hash, role, u["person_id"],
                     u["company_id"] if role == "contractor" else None, str(u["id"]) if u["id"] else None))
        created += 1
        if acc_id:
            cur.execute("""INSERT INTO nv.user_accounts(user_id, account_id, role, company_id, person_id)
                           SELECT id, %s, %s, %s, %s FROM nv.app_users WHERE LOWER(email)=%s
                           AND NOT EXISTS (SELECT 1 FROM nv.user_accounts ua WHERE ua.user_id=nv.app_users.id AND ua.account_id=%s)""",
                        (acc_id, role, u["company_id"] if role == "contractor" else None, u["person_id"], email, acc_id))
    for e in admins:
        cur.execute("UPDATE nv.app_users SET role='admin' WHERE LOWER(email)=%s", (e,))
    conn.commit()
    cur.execute("SELECT role, COUNT(*) AS n FROM nv.app_users GROUP BY role")
    print(f"Created {created} logins, skipped {skipped} (already existed or duplicate email).")
    if acc_id:
        print(f"Gave {added} existing logins access to this account as well.")
    print("Accounts by role:", {r["role"]: r["n"] for r in cur.fetchall()})
    conn.close()


if __name__ == "__main__":
    main()
