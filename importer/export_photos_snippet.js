window.__swdPhotos = async (acc, opts = {}) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const st = window.__swdPhotoState = { acc, done: false, part: 0, ok: 0, fail: 0, bytes: 0, total: 0, files: [], failed: [] };
  const crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = crcT[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const enc = new TextEncoder();
  const extOf = (f) => { const m = String(f.name || '').match(/\.(\w{2,5})$/); if (m) return m[1].toLowerCase(); const t = String(f.mime || ''); return t.includes('png') ? 'png' : t.includes('pdf') ? 'pdf' : 'jpg'; };
  let all = opts.list || (Query.select('system.files', 'id,name,mime,size,linkedtable') || []).filter((f) => f.id);
  if (opts.ids) all = all.filter((f) => opts.ids.has(f.id));
  st.total = all.length;
  const LIMIT = 500 * 1024 * 1024;
  let parts = []; let central = []; let offset = 0; let manifest = ['id,file']; let count = 0; let partNo = opts.startPart || 1;
  const flush = async () => {
    if (!count) return;
    const man = enc.encode(manifest.join('\n'));
    addEntry('manifest.csv', man);
    const cdStart = offset; let cdSize = 0;
    for (const c of central) { parts.push(c); cdSize += c.length; }
    const end = new Uint8Array(22); const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length, true); v.setUint16(10, central.length, true);
    v.setUint32(12, cdSize, true); v.setUint32(16, cdStart, true); parts.push(end);
    const fn = `novade_photos_${acc}_part${String(partNo++).padStart(3, '0')}.zip`;
    const blob = new Blob(parts, { type: 'application/zip' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; document.body.appendChild(a); a.click(); a.remove();
    st.files.push([fn, blob.size, count]);
    await sleep(8000); URL.revokeObjectURL(a.href);
    parts = []; central = []; offset = 0; manifest = ['id,file']; count = 0;
  };
  function addEntry(name, data) {
    const nm = enc.encode(name); const crc = crc32(data);
    const h = new Uint8Array(30 + nm.length); const v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint32(14, crc, true);
    v.setUint32(18, data.length, true); v.setUint32(22, data.length, true); v.setUint16(26, nm.length, true); h.set(nm, 30);
    const c = new Uint8Array(46 + nm.length); const w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint32(16, crc, true);
    w.setUint32(20, data.length, true); w.setUint32(24, data.length, true); w.setUint16(28, nm.length, true); w.setUint32(42, offset, true); c.set(nm, 46);
    parts.push(h, data); central.push(c); offset += h.length + data.length;
  }
  let i = 0;
  const worker = async () => {
    while (i < all.length && !st.stop) {
      const f = all[i++];
      let data = null;
      for (let t = 0; t < 3 && !data; t++) {
        try { const r = await fetch(getFileUrl(f.id)); if (r.ok) data = new Uint8Array(await r.arrayBuffer()); else if (r.status === 404) break; } catch (e) { await sleep(1500); }
      }
      if (!data) { st.fail++; st.failed.push(f.id); continue; }
      const file = `${f.id}.${extOf(f)}`;
      addEntry(`photos/${file}`, data); manifest.push(`${f.id},${file}`); count++; st.ok++; st.bytes += data.length;
      if (offset > LIMIT) { const keep = flushing; flushing = flush(); await flushing; void keep; }
    }
  };
  let flushing = null;
  // single-threaded writes keep the zip consistent: fetch in parallel, add in order
  const N = opts.parallel || 6; const queue = [];
  while (i < all.length && !st.stop) {
    const batch = all.slice(i, i + N); i += batch.length;
    const got = await Promise.all(batch.map(async (f) => {
      for (let t = 0; t < 3; t++) { try { const r = await fetch(getFileUrl(f.id)); if (r.ok) return [f, new Uint8Array(await r.arrayBuffer())]; if (r.status === 404) return [f, null]; } catch (e) { await sleep(1500); } }
      return [f, null];
    }));
    for (const [f, data] of got) {
      if (!data) { st.fail++; st.failed.push(f.id); continue; }
      const file = `${f.id}.${extOf(f)}`;
      addEntry(`photos/${file}`, data); manifest.push(`${f.id},${file}`); count++; st.ok++; st.bytes += data.length;
    }
    if (offset > LIMIT) await flush();
    st.progress = `${st.ok + st.fail}/${st.total}`;
  }
  await flush();
  st.done = true;
  void worker; void queue;
};

// project cover pictures, logos and unit-type plans of the signed-in account (small):
//   __swdCovers('trump')  ->  novade_photos_covers_trump_part001.zip
window.__swdCovers = async (acc) => {
  const ids = new Set();
  const add = (v) => {
    v = String(v || '');
    if (v.startsWith('{')) { try { Object.values(JSON.parse(v)).flat().forEach((x) => x && ids.add(String(x))); } catch (e) { /* skip */ } } else if (v) ids.add(v);
  };
  for (const t of ['NovadeTrack.projects', 'NovadeTrack.publicprojects']) (Query.select(t, 'id,fileid,logoid') || []).forEach((p) => { add(p.fileid); add(p.logoid); });
  (Query.select('NovadeTrack.unittypes', 'id,fileid,fileid3d') || []).forEach((u) => { add(u.fileid); add(u.fileid3d); });
  await window.__swdPhotos('covers_' + acc, { list: [...ids].map((id) => ({ id, name: '', mime: 'image/jpeg' })), parallel: 4 });
  return window.__swdPhotoState;
};
'photo exporters ready';
