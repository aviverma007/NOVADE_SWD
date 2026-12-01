/* Files (NovadeFiles.viewProjectFiles): "Files (n)" = project files, "Drawings (n)" = project + unit drawings with the plots using them */
import { q } from '../db.js';
import { loadProject, natural } from './core.js';

export async function projectFiles(projectId, tab = 'files', query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const rows = await q(`
    SELECT f.id, f.name, f.kind, f.linked_table, f.linked_id, f.owner, f.size_bytes, f.created_at, f.description, f.mime,
           CASE WHEN f.local_path IS NULL THEN 0 ELSE 1 END AS is_local, r.data_json
    FROM nv.files f LEFT JOIN nv.raw_records r ON r.table_name='system.files' AND r.record_id = f.id COLLATE Latin1_General_100_CS_AS
    WHERE (f.linked_table='novadetrack.publicprojects' AND f.linked_id=@id)
       OR (f.linked_table='novadetrack.units' AND f.kind=1 AND f.linked_id IN (SELECT id FROM nv.units WHERE project_id=@id))`, { id: projectId });
  const info = (f) => {
    let raw = {}; try { raw = JSON.parse(f.data_json || '{}'); } catch { /* ignore */ }
    let uploader = raw.owner || f.owner || ''; let note = raw.description ?? f.description ?? '';
    try { const o = JSON.parse(note); uploader = o.uploader || uploader; note = o.note || ''; } catch { /* plain text */ }
    return { id: f.id, name: f.name, description: note, date: raw.date || (f.created_at ? new Date(f.created_at).getTime() : null), owner: uploader,
      size: raw.size ?? f.size_bytes ?? null, is_local: f.is_local, mime: f.mime, linked_table: f.linked_table, linked_id: f.linked_id };
  };
  const files = rows.filter((f) => f.linked_table === 'novadetrack.publicprojects' && f.kind !== 1).map(info).sort((a, b) => (b.date || 0) - (a.date || 0));
  const drawings = rows.filter((f) => f.kind === 1).map(info);
  // plots using each drawing: unit type fileid (pipe list or {alias:[ids]})
  const types = await q(`SELECT data_json FROM nv.raw_records WHERE table_name='novadetrack.unittypes' AND data_json LIKE '%' + @id + '%'`, { id: projectId });
  const units = await q(`SELECT id, name, block, level, unit_type_id FROM nv.units WHERE project_id=@id`, { id: projectId });
  const byType = {}; units.forEach((u) => { (byType[u.unit_type_id] = byType[u.unit_type_id] || []).push(u); });
  const unitsOf = {};
  types.forEach((r) => {
    let t = {}; try { t = JSON.parse(r.data_json); } catch { return; }
    if (t.projectid !== projectId || !t.fileid) return;
    let ids = []; try { Object.values(JSON.parse(t.fileid)).forEach((a) => { ids = ids.concat(a); }); } catch { ids = String(t.fileid).split('|'); }
    ids.forEach((fid) => { unitsOf[fid] = (unitsOf[fid] || []).concat(byType[t.id] || []); });
  });
  const unitById = Object.fromEntries(units.map((u) => [u.id, u]));
  const fmtUnit = (u) => [u.block, u.level, u.name].filter(Boolean).join(' - ');
  drawings.forEach((d) => {
    const us = d.linked_table === 'novadetrack.units' ? [unitById[d.linked_id]].filter(Boolean) : (unitsOf[d.id] || []);
    const sorted = [...us].sort((a, b) => natural(a.block, b.block) || natural(a.level, b.level) || natural(a.name, b.name));
    d.units = sorted.length > 4 ? [...sorted.slice(0, 3).map(fmtUnit), '...'] : sorted.map(fmtUnit);
  });
  const list = tab === 'drawings' ? drawings : files;
  const s = (query.search || '').toLowerCase();
  const filtered = s ? list.filter((f) => [f.name, f.description, f.owner].some((v) => String(v || '').toLowerCase().includes(s))) : list;
  return { cap: p.name, title: tab === 'drawings' ? 'Drawings' : 'Files', tab,
    tabs: [{ key: 'files', label: `Files (${files.length})` }, { key: 'drawings', label: `Drawings (${drawings.length})` }],
    total: filtered.length, page: 1, rows: filtered, empty: '' };
}
