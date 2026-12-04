// Paste into the browser console on https://s1.novade.net (signed in to the account to export).
// Downloads the account's ARCHIVED records as novade_archive_<acc>_<table>_NNN.json (defects, cases, comments, forms,
// photo records). It only reads; nothing changes in Novade. Then:  __swdArchive('gems')
window.__swdArchive = async (acc) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const save = (fname, data) => { const b = new Blob([JSON.stringify(data)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return b.size; };
  const st = window.__swdArchiveState = { acc, done: false, log: [], files: [] };
  const tables = [['novadetrack.defects', 'defects'], ['novadetrack.cases', 'cases'], ['novadetrack.comments', 'comments'], ['forms.forms', 'forms'], ['system.files', 'files']];
  for (const [t, short] of tables) {
    const total = Query.countArchived(t, '');
    const per = short === 'files' ? 100000 : 25000;
    let buf = []; let part = 1; const seen = new Set(); let off = 0; let dup = 0;
    while (off < total + 2000) {
      let rows = [];
      for (let tries = 0; tries < 4; tries++) { try { rows = Query.selectArchived(t, '*', '', 2000, off); if (Array.isArray(rows)) break; } catch (e) { await sleep(2000); } }
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) { if (seen.has(r.id)) { dup++; continue; } seen.add(r.id); buf.push(r); }
      off += 2000;
      st.progress = `${short} ${seen.size}/${total}`;
      if (buf.length >= per) { const fn = `novade_archive_${acc}_${short}_${String(part++).padStart(3, '0')}.json`; st.files.push([fn, save(fn, [{ name: t, items: buf }])]); buf = []; await sleep(1500); }
      await sleep(20);
    }
    if (buf.length || part === 1) { const fn = `novade_archive_${acc}_${short}_${String(part++).padStart(3, '0')}.json`; st.files.push([fn, save(fn, [{ name: t, items: buf }])]); await sleep(1500); }
    st.log.push(`${short}: ${seen.size} of ${total} (dup ${dup})`);
  }
  st.done = true;
};
