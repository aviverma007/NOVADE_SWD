/* Defects section lists exactly as Novade builds them: Cases (viewCaseList), Defects (viewDefectList),
   Assignees (DefectAssignee.viewAssignees). Live records; "Archived" tab reads archived ones. */
import { q } from '../db.js';
import { ST, DAY, loadProject, loadProjectData, statusLabel, today, sortUnits, natural } from './core.js';

const page = (rows, query) => { const p = Math.max(1, Number(query.page) || 1); return { total: rows.length, page: p, rows: rows.slice((p - 1) * 100, p * 100) }; };
const unitSort = (unitMap) => (a, b) => { const A = unitMap[a.unitid] || {}; const B = unitMap[b.unitid] || {};
  return ((A.rank || 0) - (B.rank || 0)) || natural(A.block, B.block) || natural(A.level, B.level) || natural(A.name, B.name); };

/* companies (projectids contains project) + flex groups used by project people + employees on project */
export async function projectAssignees(projectId) {
  const raw = await q(`SELECT table_name, data_json FROM nv.raw_records WHERE table_name IN ('novaderesources.companies','novaderesources.people','novaderesources.flexgroups')`);
  const parse = (r) => { try { return JSON.parse(r.data_json); } catch { return {}; } };
  const has = (mv, id) => String(mv || '').split('|').includes(id);
  const companies = []; const people = []; const groups = []; const groupIds = new Set();
  raw.forEach((r) => {
    const x = parse(r);
    if (r.table_name === 'novaderesources.companies' && has(x.projectids, projectId)) companies.push({ id: x.id, name: x.name, type: 'company' });
    if (r.table_name === 'novaderesources.people' && has(x.projectids, projectId)) {
      if (x.type === 'employee') people.push({ id: `p.${x.id}`, name: x.name, type: 'person' });
      String(x.flexgroupids || '').split('|').filter(Boolean).forEach((g) => groupIds.add(g));
    }
    if (r.table_name === 'novaderesources.flexgroups') groups.push({ id: `f.${x.id}`, raw: x.id, name: x.name, type: 'group' });
  });
  const byName = (a, b) => natural(a.name, b.name);
  return [...companies, ...groups.filter((g) => groupIds.has(g.raw)), ...people].sort(byName);
}

async function assigneeNames() {
  const raw = await q(`SELECT table_name, data_json FROM nv.raw_records WHERE table_name IN ('novaderesources.companies','novaderesources.people','novaderesources.flexgroups')`);
  const m = {};
  raw.forEach((r) => { let x = {}; try { x = JSON.parse(r.data_json); } catch { return; }
    if (r.table_name === 'novaderesources.companies') m[x.id] = x.name;
    if (r.table_name === 'novaderesources.people') m[`p.${x.id}`] = x.username || x.name;
    if (r.table_name === 'novaderesources.flexgroups') m[`f.${x.id}`] = x.name; });
  return m;
}

/* ---------------- Cases ---------------- */
export async function casesList(projectId, tab, query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const archived = tab === 'archived';
  const data = await loadProjectData(p, { block: query.block, level: query.level, includeArchive: archived });
  let cases = archived ? data.cases.filter((c) => c.archived) : data.cases.filter((c) => !c.archived);
  const unitMap = Object.fromEntries(data.allUnits.map((u) => [u.id, u]));
  if (query.ut) { const ok = new Set((query.ut === 'units' ? data.units : data.commonareas).map((u) => u.id)); cases = cases.filter((c) => ok.has(c.unitid)); }
  const s = Number(query.start) || 0; const e = Number(query.end) || 0;
  if (s) cases = cases.filter((c) => c.date >= s); if (e) cases = cases.filter((c) => c.date > 0 && c.date <= e);
  // groupCases on live cases
  const live = cases;
  const groups = new Map([[ST.NEW, []], [ST.PENDINGSTART, []], [ST.WIP, []], [ST.COMPLETED, []], ...(p.canClose ? [[ST.CLOSED, []]] : []), [ST.INCONSISTENT, []], [ST.REOPEN, []]]);
  const openDefects = {}; data.defects.filter((d) => !d.archived && d.status !== ST.CLOSED && d.status !== ST.REJECTED).forEach((d) => { (openDefects[d.caseid] = openDefects[d.caseid] || []).push(d); });
  const reopen = new Set(data.comments.filter((c) => c.type === 1 && c.case_id).map((c) => c.case_id));
  if (!archived) live.forEach((c) => {
    let st = c.status; if (st === ST.WIP && c.startdate > Date.now()) st = ST.PENDINGSTART;
    groups.get(st)?.push(c);
    for (const d of openDefects[c.id] || []) {
      if ((d.status === ST.NEW && c.status !== ST.NEW) || ([ST.WIP, ST.PENDINGSTART].includes(d.status) && [ST.COMPLETED, ST.CLOSED].includes(c.status)) || (d.status === ST.COMPLETED && c.status === ST.CLOSED)) { groups.get(ST.INCONSISTENT).push(c); break; }
    }
    if (reopen.has(c.id) && c.status !== ST.CLOSED) groups.get(ST.REOPEN).push(c);
  });
  const archCount = (await q(`SELECT value1, value2 FROM nv.archive_counters WHERE project_id=@id AND key1='items' AND key2='cases'`, { id: projectId }))[0];
  const archiveN = archCount ? (query.ut === 'units' ? archCount.value1 : query.ut === 'common' ? archCount.value2 : archCount.value1 + archCount.value2) : 0;
  const lbl = { [ST.NEW]: 'New', [ST.PENDINGSTART]: 'Pending Start', [ST.WIP]: 'WIP', [ST.COMPLETED]: 'Completed', [ST.CLOSED]: 'Closed', [ST.INCONSISTENT]: 'Inconsistent', [ST.REOPEN]: 'Reopen' };
  const tabs = [{ key: 'all', label: live.length && !archived ? `All (${live.length})` : 'All' }];
  for (const [st, list] of groups) {
    if (st === ST.INCONSISTENT && !list.length) continue;
    const n = st === ST.REOPEN || st === ST.INCONSISTENT ? 0 : list.length;
    tabs.push({ key: String(st), label: n ? `${lbl[st]} (${n})` : lbl[st] });
  }
  if (archiveN || archived) tabs.push({ key: 'archived', label: 'Archived' });
  let rows = archived ? cases : tab && tab !== 'all' ? groups.get(Number(tab)) || [] : live;
  rows = [...rows].sort((a, b) => b.date - a.date).sort(unitSort(unitMap));
  const defectCount = {}; data.defects.forEach((d) => { if (archived === d.archived) defectCount[d.caseid] = (defectCount[d.caseid] || 0) + 1; });
  const showStatus = !tab || tab === 'all' || Number(tab) === ST.INCONSISTENT;
  const out = rows.map((c) => { const u = unitMap[c.unitid] || {}; return {
    id: c.id, cluster: u.block, floor: u.level, plot: u.name, plot_ref: u.ref, case_number: c.name, ref: c.ref, defects: defectCount[c.id] || 0,
    status: showStatus ? statusLabel(c.status, c.startdate) : undefined, tag: (c.delay || '').replace(/\|/g, ', '), lodged_by: c.owner,
    lodge_date: c.date || null, submitted_date: c.requestdate || null,
    last_date: Number(tab) === ST.CLOSED ? (c.closingdate || null) : ([ST.PENDINGSTART, ST.WIP].includes(c.status) && c.targetdate ? c.targetdate : c.completiondate || null) }; });
  return { cap: p.name, title: 'Cases', tab: tab || 'all', tabs, showStatus, showTag: !showStatus, lastLabel: Number(tab) === ST.CLOSED ? 'Closing Date' : 'Target/Compl. Date',
    zones: { zone1: p.zone1, zone2: p.zone2, zone3: p.zone3 }, empty: 'No Cases', ...page(out, query) };
}

/* ---------------- Defects ---------------- */
export async function defectsList(projectId, tab, query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const archived = tab === 'archived';
  const data = await loadProjectData(p, { block: query.block, level: query.level, includeArchive: archived });
  let defects = data.defects.filter((d) => (archived ? d.archived : !d.archived));
  if (query.ut) { const ok = new Set((query.ut === 'units' ? data.units : data.commonareas).map((u) => u.id)); defects = defects.filter((d) => ok.has(d.unitid)); }
  if (query.type) defects = defects.filter((d) => d.type === query.type);
  if (query.location) defects = defects.filter((d) => d.location === query.location);
  if (query.assignee) defects = defects.filter((d) => d.contractorid === query.assignee);
  const unitMap = Object.fromEntries(data.allUnits.map((u) => [u.id, u]));
  const startByCase = Object.fromEntries(data.cases.filter((c) => c.status === ST.WIP).map((c) => [c.id, c.startdate]));
  const by = {}; [ST.NEW, ST.WIP, ST.PENDINGSTART, ST.RECTIFIED, ST.COMPLETED, ST.CLOSED, ST.REJECTED, ST.REOPEN].forEach((s) => { by[s] = []; });
  const reopen = new Set(data.comments.filter((c) => c.type === 1 && c.defect_id).map((c) => c.defect_id));
  defects.forEach((d) => { let s = d.status; if (s === ST.WIP && startByCase[d.caseid] > Date.now()) s = ST.PENDINGSTART; (by[s] = by[s] || []).push(d); if (reopen.has(d.id) && d.status !== ST.REJECTED) by[ST.REOPEN].push(d); });
  const hp = defects.filter((d) => d.priority); const na = defects.filter((d) => !d.contractorid && d.status !== ST.COMPLETED && d.status !== ST.CLOSED);
  const names = await assigneeNames();
  const deleted = defects.filter((d) => d.contractorid && !names[d.contractorid]);
  const tabs = [{ key: 'all', label: defects.length && !archived ? `All (${defects.length})` : 'All' }];
  [ST.NEW, ST.WIP, ST.PENDINGSTART, ST.RECTIFIED, ST.COMPLETED, ST.CLOSED, ST.REJECTED, ST.REOPEN].forEach((s) => {
    if (s === ST.RECTIFIED && !p.useRectified) return; if (s === ST.CLOSED && !p.canClose) return;
    const n = s === ST.REOPEN ? 0 : by[s].length; tabs.push({ key: String(s), label: n ? `${statusLabel(s)} (${n})` : statusLabel(s) });
  });
  tabs.push({ key: 'high', label: 'High Priority' }, { key: 'unassigned', label: 'Non-Assigned' });
  if (deleted.length) tabs.push({ key: 'deleted', label: 'Deleted Assignees' });
  if (!p.useCases) {
    const ac = (await q(`SELECT value1, value2 FROM nv.archive_counters WHERE project_id=@id AND key1='items' AND key2 IN ('defects','rejected')`, { id: projectId }));
    if (archived || ac.some((a) => a.value1 + a.value2 > 0)) tabs.push({ key: 'archived', label: 'Archived' });
  }
  let rows = !tab || tab === 'all' || archived ? defects : tab === 'high' ? hp : tab === 'unassigned' ? na : tab === 'deleted' ? deleted : by[Number(tab)] || [];
  if (tab === 'high' || tab === 'unassigned') rows = [...rows].sort((a, b) => (a.status - b.status) || (b.date - a.date));
  else rows = [...rows].sort((a, b) => b.date - a.date).sort(unitSort(unitMap));
  const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = (d) => {
    const end = d.status === ST.REJECTED ? d.rejecteddate : d.status === ST.RECTIFIED ? d.rectifieddate : [ST.COMPLETED, ST.CLOSED].includes(d.status) ? d.completiondate : today();
    return Math.round((end - dayStart(d.confirmationdate || d.date)) / DAY);
  };
  const showId = p.opt('caseCounter', '') === 'projectid' || p.opt('defectCounter', '') === 'projectid';
  const daysHeader = rows.length && rows[0].status !== ST.NEW ? (p.opt('clockStart', 'wip') === 'new' ? 'Nb. Days Open' : 'Nb. Days WIP') : 'Nb. Days Open';
  const out = rows.map((d) => { const u = unitMap[d.unitid] || {}; const n = days(d); return {
    id: d.id, cluster: u.block, floor: u.level, plot: u.name, plot_ref: u.ref, defect_id: p.opt('caseCounter', '') === 'projectid' ? d.number : d.name,
    location: d.location || 'Other', type: (d.type || 'Other') + (d.subtype ? ` - ${d.subtype}` : ''), description: d.description,
    lodged_date: d.date || null, status: statusLabel(d.status, startByCase[d.caseid]), tag: (d.delay || '').replace(/\|/g, ', '), lodged_by: d.lodgedby,
    assignee: names[d.contractorid] || '', days: `${n} ${n > 1 ? 'Days' : 'Day'}`, priority: !!d.priority }; });
  return { cap: p.name, title: 'Defects', tab: tab || 'all', tabs, showId, daysHeader, zones: { zone1: p.zone1, zone2: p.zone2, zone3: p.zone3 }, empty: 'No Defects', ...page(out, query) };
}

/* ---------------- Assignees ---------------- */
export async function assigneesList(projectId, tab, query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const data = await loadProjectData(p, { includeArchive: true });
  let all = await projectAssignees(projectId);
  if (query.atype) all = all.filter((a) => a.type === query.atype);
  const defects = data.defects.filter((d) => d.status !== ST.REJECTED && d.status !== ST.NEW);
  const z = () => ({}); const c = { wip: z(), rect: z(), od: z(), comp: z(), closed: z(), time: z(), wipCc: z(), rectCc: z(), odCc: z(), compCc: z() };
  const inc = (m, k, v = 1) => { m[k] = (m[k] || 0) + v; };
  const t = today();
  defects.forEach((d) => {
    if (d.status === ST.WIP) { if (!d.contractorid) return; inc(c.wip, d.contractorid); if (d.targetdate && d.targetdate < t) inc(c.od, d.contractorid); }
    else if (d.status === ST.RECTIFIED) inc(c.rect, d.contractorid);
    else if (d.status === ST.COMPLETED) { inc(c.comp, d.contractorid); inc(c.time, d.contractorid, ((d.rectifieddate || d.completiondate) - d.confirmationdate) / 60000); }
    else if (d.status === ST.CLOSED) { inc(c.closed, d.contractorid); inc(c.time, d.contractorid, (d.closingdate - d.confirmationdate) / 60000); }
  });
  // cc counts
  const ccRows = await q(`SELECT id, cc_ids FROM nv.defects WHERE project_id=@id AND cc_ids IS NOT NULL AND cc_ids<>''`, { id: projectId });
  const ccOf = Object.fromEntries(ccRows.map((r) => [r.id, String(r.cc_ids).split('|')]));
  defects.forEach((d) => (ccOf[d.id] || []).forEach((a) => {
    if (d.status === ST.WIP) { inc(c.wipCc, a); if (d.targetdate && d.targetdate < t) inc(c.odCc, a); }
    else if (d.status === ST.RECTIFIED) inc(c.rectCc, a); else if (d.status === ST.COMPLETED) inc(c.compCc, a);
  }));
  const g = (m, id) => m[id] || 0;
  const open = all.filter((a) => g(c.wip, a.id) > 0); const overdue = all.filter((a) => g(c.od, a.id) > 0); const completed = all.filter((a) => g(c.comp, a.id) > 0);
  const lab = (l, n) => (n ? `${l} (${n})` : l);
  const tabs = [{ key: 'all', label: lab('All', all.length) }, { key: 'wip', label: lab('With WIP Defects', open.length) },
    { key: 'overdue', label: lab('With Overdue Defects', overdue.length) }, { key: 'completed', label: lab('With Completed Defects', completed.length) }];
  const list = tab === 'wip' ? open : tab === 'overdue' ? overdue : tab === 'completed' ? completed : all;
  const resp = (a) => { const n = g(c.comp, a.id) + g(c.closed, a.id); if (!n) return ''; const avg = g(c.time, a.id) / n; const dd = Math.floor(avg / 1440); return `${dd} Days ${Math.floor((avg - dd * 1440) / 60)} Hours`; };
  const out = list.map((a) => ({ id: a.id, name: a.name, wip: `${g(c.wip, a.id)} (${g(c.wipCc, a.id)})`, rectified: `${g(c.rect, a.id)} (${g(c.rectCc, a.id)})`,
    overdue: `${g(c.od, a.id)} (${g(c.odCc, a.id)})`, completed: `${g(c.comp, a.id)} (${g(c.compCc, a.id)})`,
    total: `${g(c.wip, a.id) + g(c.rect, a.id) + g(c.comp, a.id)} (${g(c.wipCc, a.id) + g(c.rectCc, a.id) + g(c.compCc, a.id)})`, response: resp(a) }));
  return { cap: p.name, title: 'Assignees', tab: tab || 'all', tabs, useRectified: p.useRectified, ...page(out, query) };
}
