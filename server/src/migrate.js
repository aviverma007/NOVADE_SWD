/* Database upgrades. database/NN_*.sql (NN >= 03) are idempotent and run at every start on the main database
   and on every account database. A new account database first gets 01_schema.sql + 02_views.sql. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool, MAIN_DB } from './db.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database');
const SETS = `SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON;
  SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;`;

function batchesOf(file) {
  return fs.readFileSync(path.join(dir, file), 'utf8').split(/^\s*GO\s*$/im)
    .map((b) => b.replace(/^\s*USE\s+\w+\s*;?\s*$/gim, '').replace(/^\s*IF DB_ID\([^)]*\) IS NULL CREATE DATABASE \w+\s*;?\s*$/gim, '').trim())
    .filter((b) => b && !/^(\/\*[\s\S]*?\*\/\s*)+$/.test(b));
}
async function runFile(db, file) {
  const pool = await getPool(db);
  for (const b of batchesOf(file)) {
    await pool.request().batch(SETS);
    await pool.request().batch(b);
  }
}

/** apply upgrades to one database; fresh=true creates the full schema first (new account) */
export async function migrateDb(db = MAIN_DB, { fresh = false, quiet = false } = {}) {
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{2}_.*\.sql$/.test(f)).sort() : [];
  const files = all.filter((f) => fresh || Number(f.slice(0, 2)) >= 3);
  for (const f of files) {
    await runFile(db, f);
    if (!quiet) console.log(`Database upgrade ${f} applied${db === MAIN_DB ? '' : ` (${db})`}`);
  }
}
export const migrate = () => migrateDb(MAIN_DB);
