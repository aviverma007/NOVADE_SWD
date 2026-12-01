/* Applies database/03_archive_upgrade.sql (and any later NN_*.sql upgrade scripts) at startup.
   The scripts are idempotent (IF ... IS NULL / CREATE OR ALTER), so running them on every start is safe. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from './db.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database');

export async function migrate() {
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => /^\d{2}_.*\.sql$/.test(f) && Number(f.slice(0, 2)) >= 3).sort()
    : [];
  const pool = await getPool();
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const batches = text.split(/^\s*GO\s*$/im)
      .map((b) => b.replace(/^\s*USE\s+\w+\s*;?\s*$/gim, '').trim())
      .filter((b) => b && !/^(\/\*[\s\S]*?\*\/\s*)+$/.test(b));
    for (const b of batches) {
      await pool.request().batch(`SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON;
        SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;`);
      await pool.request().batch(b);
    }
    console.log(`Database upgrade ${f} applied`);
  }
}
