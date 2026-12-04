"""
Load the Novade photos (novade_photos_partNNN.zip) into the app's photo folder on the server.

    python importer/import_photos.py --zips "D:\\novade_photos" --dest "D:\\SWD_Quality\\uploads" \
        --server <srv> --user <sql user> --password <sql pwd>

- Extracts every photo to <dest>/novade/<first 2 chars of id>/<id>.<ext>
- Sets nv.files.local_path, so the app shows the photo from your server instead of Novade.
- Safe to re-run: photos already extracted with the right size are skipped.
- Prints a summary of photos loaded, missing from the zips, and not matched to a Novade record.
Use the same folder as UPLOAD_DIR in server/.env (or a folder inside it).
"""
import argparse
import csv
import glob
import io
import os
import zipfile

import pymssql

from accounts_db import connect, resolve


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zips", required=True, help="folder containing the photo zips")
    ap.add_argument("--pattern", default="novade_photos_part*.zip",
                    help="zip file names, e.g. novade_photos_onedxp_part*.zip (default: novade_photos_part*.zip)")
    ap.add_argument("--dest", required=True, help="photo folder of the app (UPLOAD_DIR)")
    ap.add_argument("--server", default=os.getenv("DB_SERVER", "localhost"))
    ap.add_argument("--port", default=int(os.getenv("DB_PORT", "1433")), type=int)
    ap.add_argument("--user", default=os.getenv("DB_USER"))
    ap.add_argument("--password", default=os.getenv("DB_PASSWORD"))
    ap.add_argument("--database", default=os.getenv("DB_NAME", "NOVADE_SWD"), help="main database")
    ap.add_argument("--account", default=None, help="Novade account code: swd2, swd3 ... (default: main account)")
    a = ap.parse_args()
    _acc_id, account_db, _main = resolve(a)

    zips = sorted(glob.glob(os.path.join(a.zips, a.pattern)))
    if not zips:
        raise SystemExit(f"No novade_photos_part*.zip found in {a.zips}")
    dest_root = os.path.abspath(os.path.join(a.dest, "novade"))
    os.makedirs(dest_root, exist_ok=True)

    conn = connect(a, account_db)
    cur = conn.cursor()
    cur.execute("SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;")
    cur.execute("SELECT id FROM nv.files WHERE local_path IS NULL OR local_path LIKE %s", (dest_root + "%",))
    known = {r[0] for r in cur.fetchall()}
    # project covers / logos and unit-type plans may not be in the file list: register them when their image arrives
    cur.execute("""SELECT cover_file_id FROM nv.projects WHERE cover_file_id IS NOT NULL
                   UNION SELECT logo_file_id FROM nv.projects WHERE logo_file_id IS NOT NULL
                   UNION SELECT plan_file_id FROM nv.unit_types WHERE plan_file_id IS NOT NULL""")
    extra = {r[0] for r in cur.fetchall()} - known
    cur.execute("SELECT id FROM nv.files")
    extra -= {r[0] for r in cur.fetchall()}
    cur.execute("SELECT COUNT(*) FROM nv.files WHERE local_path IS NULL")
    missing_before = cur.fetchone()[0]

    loaded = skipped = unknown = 0
    for zpath in zips:
        updates = []
        with zipfile.ZipFile(zpath) as z:
            rows = list(csv.DictReader(io.TextIOWrapper(z.open("manifest.csv"), encoding="utf-8")))
            for row in rows:
                fid, fname = row["id"], row["file"]
                if fid in extra:
                    ext = fname.rsplit(".", 1)[-1].lower()
                    cur.execute("INSERT INTO nv.files(id, name, mime, linked_table) VALUES (%s, %s, %s, 'projects')",
                                (fid, fname, "image/png" if ext == "png" else "image/jpeg"))
                    extra.discard(fid)
                    known.add(fid)
                if fid not in known:
                    unknown += 1
                    continue
                sub = os.path.join(dest_root, fid[:2].upper())
                os.makedirs(sub, exist_ok=True)
                target = os.path.join(sub, fname)
                info = z.getinfo("photos/" + fname)
                if os.path.exists(target) and os.path.getsize(target) == info.file_size:
                    skipped += 1
                else:
                    with z.open(info) as src, open(target, "wb") as out:
                        while True:
                            chunk = src.read(1 << 20)
                            if not chunk:
                                break
                            out.write(chunk)
                    loaded += 1
                updates.append((target, fid))
        for k in range(0, len(updates), 500):
            cur.executemany("UPDATE nv.files SET local_path=%s WHERE id=%s", updates[k:k + 500])
        conn.commit()
        print(f"  {os.path.basename(zpath)}: {len(rows)} photos")

    cur.execute("SELECT COUNT(*) FROM nv.files WHERE local_path IS NULL")
    still_missing = cur.fetchone()[0]
    conn.close()
    print(f"Extracted {loaded}, already present {skipped}, not in database {unknown}.")
    print(f"Photos still only on Novade: {still_missing} (was {missing_before}).")


if __name__ == "__main__":
    main()
