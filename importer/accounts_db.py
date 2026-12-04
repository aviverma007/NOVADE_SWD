"""Novade accounts: each account (SmartWorldDevelopers, swd2 ... swd6) has its own database.
--account <code> picks the account's database from nv.accounts in the main database."""
import os
import pymssql


def _load_server_env():
    """Use the app's own SQL settings (server/.env) when --server/--user/--password are not given."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server", ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k, v = k.strip(), v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
                v = v[1:-1]
            if k.startswith("DB_") and k not in os.environ:
                os.environ[k] = v


_load_server_env()


def connect(a, database):
    if "\\" in str(a.server):   # named instance (localhost\SQLEXPRESS): let SQL Browser find the port
        return pymssql.connect(server=a.server, user=a.user, password=a.password,
                               database=database, charset="UTF-8", autocommit=False)
    return pymssql.connect(server=a.server, port=a.port, user=a.user, password=a.password,
                           database=database, charset="UTF-8", autocommit=False)


def resolve(a):
    """returns (account_id, account_db, main_db). Without --account: the main account and database."""
    main_db = a.database
    conn = connect(a, main_db)
    try:
        cur = conn.cursor(as_dict=True)
        cur.execute("SELECT OBJECT_ID('nv.accounts') AS t")
        if not cur.fetchone()["t"]:
            if getattr(a, "account", None):
                raise SystemExit("Start the new server version once first: it creates the accounts list.")
            return None, main_db, main_db
        if getattr(a, "account", None):
            cur.execute("SELECT id, name, db_name FROM nv.accounts WHERE code=%s OR name=%s", (a.account, a.account))
        else:
            cur.execute("SELECT id, name, db_name FROM nv.accounts WHERE is_main=1")
        acc = cur.fetchone()
        if not acc:
            cur.execute("SELECT code, name FROM nv.accounts ORDER BY rank_no")
            raise SystemExit("Unknown account. Accounts: " + ", ".join(f"{r['code']} ({r['name']})" for r in cur.fetchall()))
        cur.execute("SELECT DB_ID(%s) AS id", (acc["db_name"],))
        if not cur.fetchone()["id"]:
            raise SystemExit(f"The database of {acc['name']} does not exist yet. Open the account once in SWD Quality "
                             f"(avatar menu → Switch Account → {acc['name']}) so it is created, then run this again.")
        print(f"Account: {acc['name']}  →  database {acc['db_name']}")
        return acc["id"], acc["db_name"], main_db
    finally:
        conn.close()
