// Creates the database of every account (swd2 ... swd6) that does not have one yet, with the full schema.
// Same as opening each account once in the app.   Run from the server folder:  npm run create-accounts
import 'dotenv/config';
import { qMain } from './db.js';
import { ensureAccountDb } from './accounts.js';

const rows = await qMain('SELECT id, code, name, db_name FROM nv.accounts WHERE is_active=1 ORDER BY rank_no, id');
if (!rows.length) {
  console.log('No accounts yet: start the server once (npm start) so it creates the account list.');
  process.exit(1);
}
let failed = 0;
for (const a of rows) {
  try {
    const [x] = await qMain('SELECT DB_ID(@d) AS id', { d: a.db_name });
    if (x.id) { console.log(`${a.code}: ${a.db_name} already exists`); continue; }
    await ensureAccountDb(a);
    console.log(`${a.code}: ${a.db_name} created`);
  } catch (e) {
    failed += 1;
    console.error(`${a.code}: ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
