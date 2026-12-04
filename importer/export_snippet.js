// Paste into the browser console on https://s1.novade.net after signing in to an account and
// opening one of its projects (so its data is loaded). It changes nothing in Novade.
//
//   __swdExport('gems')      -> novade_export_gems_part01.json, _part02.json ...
//
// Uses the browser database of the account that is signed in now (Novade keeps one per account
// you have switched to) and splits the output into ~120 MB parts so the browser can save them.
window.__swdExport = async (acc) => {
  const names = (await indexedDB.databases()).map((d) => d.name);
  const name = names.find((n) => n === 'upvise.' + User.userid) || names.find((n) => n.startsWith('upvise.') && n.includes(String(User.userid)));
  if (!name) throw new Error('No browser database for the signed-in account; open a project first');
  const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = db.transaction('tables').objectStore('tables').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  const skip = new Set(['_local.settings', 'novadeprojects.userconnections']);   // local state + stored tokens
  const st = window.__swdExportState = { acc, files: [], done: false, records: 0, tables: 0 };
  const LIMIT = 120 * 1024 * 1024, CHUNK = 20000;
  let part = [], size = 0, n = 0;
  const flush = () => {
    if (!part.length) return;
    n += 1;
    const fname = `novade_export_${acc}_part${String(n).padStart(2, '0')}.json`;
    const blob = new Blob([JSON.stringify(part)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    st.files.push([fname, blob.size]);
    part = []; size = 0;
  };
  for (const t of all) {
    if (!t.name || skip.has(t.name)) continue;
    const cols = Object.keys(t.columns || {});
    let items = [];
    try { items = Query.select(t.name, cols.join(',')) || []; } catch (e) { /* not loaded in memory */ }
    if ((t.items || []).length > items.length) items = t.items;
    st.tables += 1; st.records += items.length;
    for (let i = 0; i < Math.max(items.length, 1); i += CHUNK) {
      const piece = { name: t.name, columns: t.columns, items: items.slice(i, i + CHUNK) };
      const s = JSON.stringify(piece.items).length;
      if (size + s > LIMIT) { flush(); await new Promise((r) => setTimeout(r, 1500)); }
      part.push(piece); size += s;
    }
  }
  flush();
  st.done = true;
  console.log('Exported', st.tables, 'tables,', st.records, 'records in', st.files.length, 'files');
  return st;
};
