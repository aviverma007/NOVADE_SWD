// Paste into the browser console on https://s1.novade.net after signing in and opening a project.
// Reads the data Novade has already loaded in the browser and downloads novade_export.json.
// It changes nothing in Novade.
(async () => {
  const name = (await indexedDB.databases()).map((d) => d.name).find((n) => n.startsWith('upvise.'));
  const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = db.transaction('tables').objectStore('tables').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  const skip = new Set(['_local.settings', 'novadeprojects.userconnections']);   // local state + stored tokens
  const out = [];
  for (const t of all) {
    if (!t.name || skip.has(t.name)) continue;
    const cols = Object.keys(t.columns || {});
    let items = [];
    try { items = Query.select(t.name, cols.join(',')) || []; } catch (e) { /* not loaded in memory */ }
    if ((t.items || []).length > items.length) items = t.items;
    out.push({ name: t.name, columns: t.columns, items });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
  a.download = 'novade_export.json';
  a.click();
  console.log('Exported', out.length, 'tables,', out.reduce((s, t) => s + t.items.length, 0), 'records');
})();
