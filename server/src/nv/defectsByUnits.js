/* Defects → Defect by Units (viewUnitList): 13 tabs with counts, Novade columns, live data only */
import { ST, loadProject, loadProjectData, sortUnits } from './core.js';
import { unitRollup } from './defectsDashboard.js';
import { q } from '../db.js';

export async function defectsByUnits(projectId, tab = 'all', query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const data = await loadProjectData(p, { block: query.block, level: query.level, includeArchive: false });
  if (query.ut === 'units') data.commonareas = []; else if (query.ut === 'common') data.units = [];
  const { units, S } = unitRollup(p, data);
  const set = (a) => new Set(a);
  const nd = set(S.nodefects); const acl = set(S.allclosed); const comp = set(S.completed); const acomp = set(S.allcompleted);
  const open = units.filter((u) => !nd.has(u.id) && (p.canClose ? !acl.has(u.id) : !comp.has(u.id) && !acomp.has(u.id)));
  const allCompleted = query.allcompleted === '1';
  const completedUnits = units.filter((u) => acomp.has(u.id) || (!allCompleted && comp.has(u.id)));
  const byIds = (ids) => { const s = set(ids); return units.filter((u) => s.has(u.id)); };
  const lists = {
    all: units, withOpenDefects: open, withNewDefects: byIds(S.new), wip: byIds(S.wip), unitid06: byIds(S.u06), unitid714: byIds(S.u714),
    unitid1522: byIds(S.u1522), unitid2330: byIds(S.u2330), unitid30: byIds(S.u30), overdue: byIds(S.overdue), syncIssues: byIds(data.unitIdsPb),
    withCompletedDefects: completedUnits, withClosedDefects: byIds(S.allclosed), withNoDefects: byIds(S.nodefects),
  };
  const titles = { all: 'All', withOpenDefects: 'With Open Defects', withNewDefects: 'With New Defects', wip: 'With WIP Defects',
    unitid06: '< 7 Days', unitid714: '7 - 14 Days', unitid1522: '15 - 22 Days', unitid2330: '23 - 30 Days', unitid30: '> 30 Days',
    overdue: 'With Overdue Defects', syncIssues: 'Sync Issues', withCompletedDefects: 'With Completed Defects',
    withClosedDefects: 'With All Closed Defects', withNoDefects: 'Not Inspected' };
  const order = ['all', 'withOpenDefects', 'withNewDefects', 'wip', 'unitid06', 'unitid714', 'unitid1522', 'unitid2330', 'unitid30', 'overdue',
    ...(!p.useCases ? ['syncIssues'] : []), 'withCompletedDefects', ...(p.canClose ? ['withClosedDefects'] : []), 'withNoDefects'];
  if (!lists[tab]) tab = 'all';
  const tabs = order.map((k) => ({ key: k, label: lists[k].length ? `${titles[k]} (${lists[k].length})` : titles[k] }));

  // per-unit counts (countOpenAndFinalDefects, archive excluded)
  const cnt = {};
  data.defects.forEach((d) => { const o = cnt[d.unitid] = cnt[d.unitid] || {}; o[d.status] = (o[d.status] || 0) + 1; });
  const statuses = await q('SELECT id, color FROM nv.unit_statuses');
  const colorOf = Object.fromEntries(statuses.map((s) => [s.id, s.color]));
  let rows = sortUnits([...lists[tab]]).map((u) => { const o = cnt[u.id] || {}; return {
    id: u.id, cluster: u.block, floor: u.level, plot: u.name, ref: u.ref, tags: (u.tags || '').split('|').filter(Boolean).sort().join(', '), owner: '',
    new_: o[ST.NEW] || 0, wip: (o[ST.WIP] || 0) + (o[ST.PENDINGSTART] || 0), rectified: o[ST.RECTIFIED] || 0, completed: o[ST.COMPLETED] || 0,
    closed: o[ST.CLOSED] || 0, handover: u.handoverdate || null, color: colorOf[u.statusid] || null }; });
  const search = (query.search || '').toLowerCase();
  if (search) rows = rows.filter((r) => [r.cluster, r.floor, r.plot, r.tags].some((v) => String(v || '').toLowerCase().includes(search)));
  const total = rows.length; const page = Math.max(1, Number(query.page) || 1);
  const z3p = query.ut === 'common' ? 'Common Areas' : p.zone3Plural;
  return {
    title: `Defects by ${z3p}: ${titles[tab]}`, cap: p.name, tab, tabs, total, page,
    rows: rows.slice((page - 1) * 100, page * 100),
    columns: { zone1: p.zone1, zone2: p.zone2, zone3: p.zone3, useRectified: p.useRectified, canClose: p.canClose, handover: p.phase === 2 },
    showAllCompleted: tab === 'withCompletedDefects',
  };
}
