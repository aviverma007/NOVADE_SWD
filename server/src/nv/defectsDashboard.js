/* Defects → Dashboard: By Case · By Defect · By <zone3> · By Date · By User · By Type · By <zone1> ·
   By Response Time · <zone3> Status · By Assignee — same rules, counts, charts and boxes as Novade. */
import { q } from '../db.js';
import { ST, C, HANDOVER, DAY, Page, loadProject, loadProjectData, statusColor, statusLabel,
  today, addDays, round2, fmtDate, weekStart } from './core.js';

export const DEFECT_TABS = ['bycase', 'bydefect', 'byunit', 'bydate', 'byuser', 'bytype', 'byblock', 'byresponsetime', 'unitstatus', 'byassignee'];

export function defectTabs(p) {
  const t = [];
  if (p.useCases) t.push({ key: 'bycase', label: 'By Case' });
  t.push({ key: 'bydefect', label: 'By Defect' }, { key: 'byunit', label: `By ${p.zone3}` }, { key: 'bydate', label: 'By Date' },
    { key: 'byuser', label: 'By User' }, { key: 'bytype', label: 'By Type' }, { key: 'byblock', label: `By ${p.zone1}` },
    { key: 'byresponsetime', label: 'By Response Time' }, { key: 'unitstatus', label: `${p.zone3Plural} Status` },
    { key: 'byassignee', label: 'By Assignee' });
  return t;
}

const coverSrc = (p) => (p.fileid ? `/api/public/project-cover/${p.id}` : null);
const lnk = (path, qs = {}) => ({ path, qs });

/* ---------- shared helpers ---------- */
function groupCases(canClose, cases, defects, comments) {
  const states = [ST.NEW, ST.PENDINGSTART, ST.WIP, ST.COMPLETED, ...(canClose ? [ST.CLOSED] : []), ST.INCONSISTENT, ST.REOPEN];
  const map = new Map(states.map((s) => [s, []]));
  const open = {};
  defects.filter((d) => d.status !== ST.CLOSED && d.status !== ST.REJECTED).forEach((d) => { (open[d.caseid] = open[d.caseid] || []).push(d); });
  const reopen = new Set(comments.filter((c) => c.type === 1 && c.case_id).map((c) => c.case_id));
  cases.forEach((c) => {
    let s = c.status;
    if (s === ST.WIP && c.startdate > Date.now()) s = ST.PENDINGSTART;
    map.get(s)?.push(c);
    for (const d of open[c.id] || []) {
      if ((d.status === ST.NEW && c.status !== ST.NEW) || ((d.status === ST.WIP || d.status === ST.PENDINGSTART) && (c.status === ST.COMPLETED || c.status === ST.CLOSED))
        || (d.status === ST.COMPLETED && c.status === ST.CLOSED)) { map.get(ST.INCONSISTENT).push(c); break; }
    }
    if (reopen.has(c.id) && c.status !== ST.CLOSED) map.get(ST.REOPEN).push(c);
  });
  return map;
}

function caseDefectIssues(data) {
  const issues = [];
  const fromCase = new Set(data.comments.filter((c) => c.type === 16).map((c) => c.case_id));
  const M = 60000;
  data.cases.forEach((c) => {
    if (!c.date) issues.push(c);
    if (c.status >= ST.WIP) {
      if (c.date - c.confirmationdate > M && !fromCase.has(c.id)) issues.push(c);
      if (c.status >= ST.COMPLETED && c.status !== ST.PENDINGSTART) {
        if (c.confirmationdate - c.completiondate > M) issues.push(c);
        if (c.status === ST.CLOSED && c.completiondate - c.closingdate > M) issues.push(c);
      }
    }
  });
  const caseStatus = Object.fromEntries(data.cases.map((c) => [c.id, c.status]));
  data.defects.forEach((d) => {
    const cs = caseStatus[d.caseid];
    if (cs === undefined) issues.push(d);
    else if (d.status === ST.NEW && cs !== ST.NEW) issues.push(d);
    else if ([ST.WIP, ST.PENDINGSTART].includes(d.status) && [ST.COMPLETED, ST.CLOSED].includes(cs)) issues.push(d);
    else if (d.status === ST.COMPLETED && cs === ST.CLOSED) issues.push(d);
    if (!d.date) issues.push(d);
    if (d.status === ST.REJECTED) { if (d.date - d.rejecteddate > M) issues.push(d); }
    else if (d.status >= ST.WIP) {
      if (d.date - d.confirmationdate > M) issues.push(d);
      if (d.status >= ST.COMPLETED && d.status !== ST.PENDINGSTART) {
        if (d.confirmationdate - d.completiondate > M) issues.push(d);
        if (d.status === ST.CLOSED && d.completiondate - d.closingdate > M) issues.push(d);
      }
    }
  });
  return issues;
}

function agingBuckets(items, p, data, isCases) {
  // getWIPByDate: WIP items (clock starts at WIP) bucketed by confirmation date
  const clock = p.opt('clockStart', 'wip');
  const now = Date.now();
  let list = items.filter((x) => (clock === 'wip' ? x.status === ST.WIP : [ST.NEW, ST.PENDINGSTART, ST.WIP].includes(x.status)));
  if (clock !== 'new') {
    if (isCases) list = list.filter((x) => x.startdate <= now);
    else { const wipCases = new Set(data.cases.filter((c) => c.status === ST.WIP && c.startdate <= now).map((c) => c.id)); list = list.filter((x) => wipCases.has(x.caseid)); }
  }
  const t = today(); const th = { d30: addDays(t, -30), d22: addDays(t, -22), d14: addDays(t, -14), d7: addDays(t, -7) };
  const b = { recent: [], over7Days: [], over14Days: [], over22Days: [], over30Days: [] };
  list.forEach((x) => {
    const d = clock === 'new' ? x.date : x.confirmationdate;
    const k = d < th.d30 ? 'over30Days' : d <= th.d22 ? 'over22Days' : d <= th.d14 ? 'over14Days' : d <= th.d7 ? 'over7Days' : 'recent';
    b[k].push(x);
  });
  return b;
}

function defectsByStatus(data) {
  const m = {}; [ST.NEW, ST.WIP, ST.PENDINGSTART, ST.RECTIFIED, ST.COMPLETED, ST.CLOSED, ST.REJECTED, ST.REOPEN].forEach((s) => { m[s] = []; });
  const reopen = new Set(data.comments.filter((c) => c.type === 1 && c.defect_id).map((c) => c.defect_id));
  const start = Object.fromEntries(data.cases.filter((c) => c.status === ST.WIP).map((c) => [c.id, c.startdate]));
  data.defects.forEach((d) => {
    let s = d.status;
    if (s === ST.WIP && start[d.caseid] > Date.now()) s = ST.PENDINGSTART;
    (m[s] = m[s] || []).push(d);
    if (reopen.has(d.id) && d.status !== ST.REJECTED) m[ST.REOPEN].push(d);
  });
  return m;
}

function donut(title, rows) { return { kind: 'donut', title, height: 350, rows: rows.filter((r) => r.value > 0) }; }

/* ---------- By Case ---------- */
function byCase(pg, p, data) {
  const map = groupCases(p.canClose, data.cases, data.defects, data.comments);
  const cs = { 1: 'New', 9: 'Pending Start', 2: 'WIP', 5: 'Completed', 7: 'Closed' };
  pg.cols((L) => L.chart(donut('Cases by Status', [...map.keys()].filter((s) => s !== ST.INCONSISTENT && s !== ST.REOPEN)
    .map((s) => ({ label: cs[s], value: map.get(s).length, color: statusColor(s), link: lnk(`/p/${p.id}/cases`, { status: s }) })))),
  (R) => { if (p.fileid) R.image(coverSrc(p)); });
  const wip = map.get(ST.WIP); const n = (s) => (map.get(s) || []).length;
  const openByCase = new Set(data.defects.filter((d) => [ST.NEW, ST.PENDINGSTART, ST.WIP].includes(d.status)).map((d) => d.caseid));
  const ready = wip.filter((c) => !openByCase.has(c.id)).length;
  pg.header('Actions');
  if (n(ST.NEW)) pg.box('New Cases to Confirm', n(ST.NEW), lnk(`/p/${p.id}/cases`, { status: ST.NEW }), statusColor(ST.NEW));
  if (n(ST.PENDINGSTART)) pg.box('Pending Start Cases', n(ST.PENDINGSTART), lnk(`/p/${p.id}/cases`, { status: ST.PENDINGSTART }), statusColor(ST.PENDINGSTART));
  if (wip.length) pg.box('Work In Progress Cases to complete', wip.length, lnk(`/p/${p.id}/cases`, { status: ST.WIP }), statusColor(ST.WIP));
  if (ready) pg.box('Ready to Complete Cases', ready, lnk(`/p/${p.id}/cases`, { status: ST.WIP, ready: 1 }), statusColor(ST.WIP));
  if (p.canClose && n(ST.COMPLETED)) pg.box('Completed Cases to close', n(ST.COMPLETED), lnk(`/p/${p.id}/cases`, { status: ST.COMPLETED }), statusColor(ST.COMPLETED));
  if (n(ST.INCONSISTENT)) pg.box('Cases with Inconsistent Data', n(ST.INCONSISTENT), lnk(`/p/${p.id}/cases`, { status: ST.INCONSISTENT }), 'red');
  const dup = {}; data.cases.forEach((c) => { const k = `${c.unitid}|${c.name}`; dup[k] = (dup[k] || 0) + 1; });
  const dupN = Object.values(dup).filter((v) => v > 1).reduce((a, b) => a + b, 0);
  if (dupN) pg.box('Duplicate Cases', dupN, lnk(`/p/${p.id}/cases`, { status: 'duplicate' }), 'red');
  const issues = caseDefectIssues(data).length;
  if (issues) pg.box('Inconsistent Data', issues, lnk(`/p/${p.id}/cases`, { status: 'issues' }), 'red');
  pg.header('Project Tracking');
  const ag = agingBuckets(data.cases, p, data, true);
  [['recent', 'Cases < 7 days'], ['over7Days', 'Cases 7 - 14 days'], ['over14Days', 'Cases 15 - 22 days'], ['over22Days', 'Cases 23 - 30 days'], ['over30Days', 'Cases > 30 days']]
    .forEach(([k, l], i) => { if (ag[k].length) pg.box(l, ag[k].length, lnk(`/p/${p.id}/cases`, { status: ST.WIP, aging: i }), statusColor(ST.WIP)); });
  const overdue = wip.filter((c) => c.targetdate && c.targetdate < today()).length;
  if (overdue) pg.box('Overdue', overdue, lnk(`/p/${p.id}/cases`, { status: ST.WIP, aging: 7 }), 'red');
  if (data.phase === HANDOVER) {
    pg.header('Scheduling');
    if (data.casesJI.length) pg.box('Confirmation to Schedule', data.casesJI.length);
    if (data.casesCI.length) pg.box('Closing Inspection to Schedule', data.casesCI.length);
  }
}

/* ---------- By Defect ---------- */
function byDefect(pg, p, data) {
  const m = defectsByStatus(data);
  pg.cols((L) => L.chart(donut('Defects by Status', [ST.NEW, ST.WIP, ST.PENDINGSTART, ST.RECTIFIED, ST.COMPLETED, ST.CLOSED, ST.REJECTED]
    .map((s) => ({ label: statusLabel(s), value: m[s].length, color: statusColor(s), link: lnk(`/p/${p.id}/defects`, { tab: s }) })))),
  (R) => { if (p.fileid) R.image(coverSrc(p)); });
  pg.header('Actions');
  const D = (s) => lnk(`/p/${p.id}/defects`, { tab: s });
  if (!p.useCases && m[ST.NEW].length) pg.box('New Defects To Confirm', m[ST.NEW].length, D(ST.NEW), statusColor(ST.NEW));
  if (m[ST.PENDINGSTART].length) pg.box('Pending Start Defects', m[ST.PENDINGSTART].length, D(ST.PENDINGSTART), statusColor(ST.PENDINGSTART));
  if (p.useRectified) {
    if (m[ST.WIP].length) pg.box('Work In Progress Defects to rectify', m[ST.WIP].length, D(ST.WIP), statusColor(ST.WIP));
    if (m[ST.RECTIFIED].length) pg.box('Rectified Defects to complete', m[ST.RECTIFIED].length, D(ST.RECTIFIED), statusColor(ST.RECTIFIED));
  } else if (m[ST.WIP].length) pg.box('Work In Progress Defects to complete', m[ST.WIP].length, D(ST.WIP), statusColor(ST.WIP));
  if (p.canClose && m[ST.COMPLETED].length) pg.box('Completed Defects to close', m[ST.COMPLETED].length, D(ST.COMPLETED), statusColor(ST.COMPLETED));
  if (p.useCases) {
    const ids = new Set(data.cases.map((c) => c.id));
    const orphan = data.defects.filter((d) => d.caseid && !ids.has(d.caseid)).length;
    if (orphan) pg.box('Orphan Defects', orphan, D('orphan'), 'red');
  }
  const toAssign = data.defects.filter((d) => !d.contractorid && ![ST.COMPLETED, ST.CLOSED, ST.REJECTED].includes(d.status)).length;
  if (toAssign) pg.box('Defect to assign', toAssign, D('unassigned'), 'red');
  pg.header('Project Tracking');
  const ag = agingBuckets(data.defects, p, data, false);
  [['recent', 'Defects < 7 days'], ['over7Days', 'Defects 7 - 14 days'], ['over14Days', 'Defects 15 - 22 days'], ['over22Days', 'Defects 23 - 30 days'], ['over30Days', 'Defects > 30 days']]
    .forEach(([k, l]) => { if (ag[k].length) pg.box(l, ag[k].length, D(ST.WIP), k === 'over30Days' ? 'red' : statusColor(ST.WIP)); });
  const hp = data.defects.filter((d) => d.priority === 1).length;
  if (hp) pg.box('High Priority Defects', hp, D('high'), 'red');
  const od = m[ST.WIP].filter((d) => d.targetdate < today()).length;
  if (od) pg.box('Overdue', od, D(ST.WIP), 'red');
}

/* ---------- unit roll-up (getProjectUnitData) ---------- */
function unitRollup(p, data) {
  const units = data.units.concat(data.commonareas);
  const R = {}; units.forEach((u) => { R[u.id] = { new: 0, w06: 0, w714: 0, w1522: 0, w2330: 0, w30: 0, rectified: 0, completed: p.canClose ? 0 : u.defectsarch, closed: p.canClose ? u.defectsarch : 0, overdue: 0, wip: 0 }; });
  const t = today(); const d30 = addDays(t, -30); const d22 = addDays(t, -22); const d14 = addDays(t, -14); const d7 = addDays(t, -7);
  const dayStart = (x) => { const d = new Date(x); d.setHours(0, 0, 0, 0); return d.getTime(); };
  data.defects.forEach((d) => {
    const o = R[d.unitid]; if (!o) return;
    if (d.status === ST.NEW) o.new++;
    else if (d.status === ST.WIP || d.status === ST.PENDINGSTART) {
      if (d.targetdate && dayStart(d.targetdate) < t) o.overdue++;
      if (d.confirmationdate) { const c = dayStart(d.confirmationdate); if (c < d30) o.w30++; else if (c < d22) o.w2330++; else if (c < d14) o.w1522++; else if (c < d7) o.w714++; else o.w06++; }
      if (d.status === ST.WIP) o.wip++;
    } else if (d.status === ST.RECTIFIED) o.rectified++;
    else if (d.status === ST.COMPLETED) o.completed++;
    else if (d.status === ST.CLOSED) o.closed++;
  });
  const S = { nodefects: [], allclosed: [], allcompleted: [], completed: [], overdue: [], u30: [], u2330: [], u1522: [], u714: [], u06: [], wip: [], new: [] };
  Object.entries(R).forEach(([id, o]) => {
    const w = o.new + o.w06 + o.w714 + o.w1522 + o.w2330 + o.w30;
    if (w + o.rectified + o.completed + o.closed === 0) S.nodefects.push(id);
    else if (p.canClose) { if (w + o.rectified + o.completed === 0) S.allclosed.push(id); else if (w + o.rectified === 0) S.allcompleted.push(id); else if (o.completed) S.completed.push(id); }
    else if (w + o.rectified === 0) S.allcompleted.push(id); else if (o.completed) S.completed.push(id);
    if (o.overdue) S.overdue.push(id);
    if (o.w30) S.u30.push(id); else if (o.w2330) S.u2330.push(id); else if (o.w1522) S.u1522.push(id); else if (o.w714) S.u714.push(id); else if (o.w06) S.u06.push(id);
    if (o.new) S.new.push(id);
    if (o.wip) S.wip.push(id);
  });
  return { units, S, R };
}

function byUnit(pg, p, data, view) {
  const { units, S } = unitRollup(p, data);
  if (view === 'unitview') return unitView(pg, p, data, 'unit');
  const notIn = (arr) => { const s = new Set(arr); return (u) => !s.has(u.id); };
  const open = units.filter(notIn(S.nodefects)).filter(p.canClose ? notIn(S.allclosed) : (u) => !S.completed.includes(u.id) && !S.allcompleted.includes(u.id));
  const U = (filter) => lnk(`/p/${p.id}/defects/units`, { tab: filter });
  pg.cols((L) => L.chart(donut(`${p.zone3} Count by Status`, [
    { label: 'With Open Defects', value: open.length, color: statusColor(ST.WIP), link: U('open') },
    { label: 'With All Defects Completed', value: S.allcompleted.length, color: statusColor(ST.COMPLETED), link: U('all') },
    ...(p.canClose ? [{ label: 'With All Defects Closed', value: S.allclosed.length, color: statusColor(ST.CLOSED), link: U('all') }] : []),
    { label: 'Not Inspected', value: S.nodefects.length, color: C.LIGHTGRAY, link: U('all') }])), (R) => { if (p.fileid) R.image(coverSrc(p)); });
  pg.header('Status');
  pg.box('With Open Defects', open.length, U('open'), C.BLUE);
  pg.box('With All Defects Completed', S.allcompleted.length, U('all'), statusColor(ST.COMPLETED));
  if (p.canClose) pg.box('With All Defects Closed', S.allclosed.length, U('all'), statusColor(ST.CLOSED));
  pg.box('Not Inspected', S.nodefects.length, U('all'), C.LIGHTGRAY);
  pg.header('Tracking');
  const zp = p.zone3Plural; const w = 'With WIP Defects';
  if (S.wip.length) pg.box(`${zp} ${w}`, S.wip.length, U('wip'), statusColor(ST.WIP));
  [['u06', '< 7'], ['u714', '7 - 14'], ['u1522', '15 - 22'], ['u2330', '23 - 30'], ['u30', '> 30']].forEach(([k, l]) => {
    if (S[k].length) pg.box(`${zp} ${w} ${l} Days`, S[k].length, U(k === 'u06' ? 'd7' : k === 'u714' ? 'd14' : k === 'u1522' ? 'd22' : k === 'u2330' ? 'd30' : 'd31'), k === 'u30' ? C.RED : C.ORANGE);
  });
  if (S.overdue.length) pg.box(`${zp} With Overdue Defects`, S.overdue.length, U('open'), C.RED);
  if (data.unitIdsPb.length) pg.box(`${zp} With Duplicate Defects Numbers`, data.unitIdsPb.length, null, C.RED);
  if (data.phase === HANDOVER) {
    pg.header('Info');
    pg.box(`Total ${p.zone3}`, data.units.length);
    const ho = data.allUnits.filter((u) => u.handoverdate).length;
    if (ho) pg.box(`${p.zone3} Handed Over`, ho);
  }
}

/* unit grid (UnitViewDashboard): one section per zone1, rows = zone2, cells = units */
function unitGrid(units, colorOf, labelOf, p, tab) {
  const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  const blocks = [...new Set(units.map((u) => u.block))].sort(nat);
  return blocks.map((b) => {
    const us = units.filter((u) => u.block === b);
    const levels = [...new Set(us.map((u) => u.level))];
    return { label: `${p.zone1}: ${b || 'None'}`, rows: levels.map((lv) => ({ label: lv, cells: us.filter((u) => u.level === lv)
      .sort((x, y) => nat(x.name, y.name)).map((u) => ({ id: u.id, label: labelOf(u), color: colorOf(u), tip: `${u.name}`, link: { path: `/units/${u.id}`, qs: { tab } } })) })) };
  });
}

function unitView(pg, p, data, page) {
  const { units, S } = unitRollup(p, data);
  if (page === 'unit') {
    const set = (a) => new Set(a);
    const nd = set(S.nodefects); const ac = set(S.allcompleted); const acl = set(S.allclosed);
    const open = units.filter((u) => !nd.has(u.id) && !(p.canClose ? acl : ac).has(u.id));
    const all = open.length + S.nodefects.length + S.allclosed.length + S.allcompleted.length;
    const pc = (n) => (all ? `${round2((n / all) * 100)}%` : '-%');
    pg.box(`With Open Defects (${open.length})`, pc(open.length), null, C.BLUE);
    pg.box(`With All Defects Completed (${S.allcompleted.length})`, pc(S.allcompleted.length), null, statusColor(ST.COMPLETED));
    if (p.canClose) pg.box(`With All Defects Closed (${S.allclosed.length})`, pc(S.allclosed.length), null, statusColor(ST.CLOSED));
    pg.box(`Not Inspected (${S.nodefects.length})`, pc(S.nodefects.length), null, C.LIGHTGRAY);
    pg.chart({ kind: 'legend', items: [['With Open Defects', C.BLUE], ['With All Defects Completed', statusColor(ST.COMPLETED)],
      ...(p.canClose ? [['With All Defects Closed', statusColor(ST.CLOSED)]] : []), ['Not Inspected', C.LIGHTGRAY]] });
    const color = (u) => (nd.has(u.id) ? C.LIGHTGRAY : ac.has(u.id) ? statusColor(ST.COMPLETED) : acl.has(u.id) ? statusColor(ST.CLOSED) : C.BLUE);
    pg.cur.push({ t: 'unitgrid', sections: unitGrid(units, color, (u) => u.name, p, 'defects') });
    return;
  }
  // heat map of open items per unit (case / defect pages)
  const items = page === 'case' ? data.cases : data.defects;
  const openSt = [ST.NEW, ST.PENDINGSTART, ST.WIP, ST.RECTIFIED];
  const cnt = {}; items.filter((x) => openSt.includes(x.status)).forEach((x) => { cnt[x.unitid] = (cnt[x.unitid] || 0) + 1; });
  const max = Math.max(0, ...Object.values(cnt));
  pg.chart({ kind: 'legend', items: [['Not Inspected', C.LIGHTGRAY], ['Less', 'rgba(0,120,215,.2)'], ['', 'rgba(0,120,215,.4)'], ['', 'rgba(0,120,215,.6)'], ['', 'rgba(0,120,215,.8)'], ['More', 'rgb(0,120,215)']],
    note: 'Color intensity reflects the number of items: the darker, the more items' });
  const color = (u) => (!cnt[u.id] ? C.LIGHTGRAY : `rgba(0,120,215,${(1 - 0.8 * (max - cnt[u.id]) / max).toFixed(2)})`);
  pg.cur.push({ t: 'unitgrid', sections: unitGrid(units, color, (u) => (cnt[u.id] ? String(cnt[u.id]) : u.name), p, page === 'case' ? 'cases' : 'defects') });
}

/* ---------- By Date ---------- */
function byDate(pg, p, data, opts) {
  const chk = { lodged: true, wiporrectified: false, completed: false, closedorrejected: true, cumulative: true, ...opts };
  const perDate = (items, isCases) => {
    const weeks = new Map();
    const inc = (t, i) => { const k = weekStart(t); if (!weeks.has(k)) weeks.set(k, [0, 0, 0, 0, 0]); weeks.get(k)[i]++; };
    const start = Object.fromEntries(data.cases.map((c) => [c.id, c.startdate || c.confirmationdate]));
    items.filter((x) => x.date > 0).forEach((x) => {
      inc(x.date, 0);
      if (x.status >= ST.RECTIFIED && x.rectifieddate) inc(x.rectifieddate, 1);
      else if (x.status >= ST.WIP) { const s = isCases ? start[x.id] : start[x.caseid]; if (s) inc(s, 1); }
      if (x.completiondate) inc(x.completiondate, 2);
      if (p.canClose && x.closingdate) inc(x.closingdate, 3);
      if (x.rejecteddate) inc(x.rejecteddate, 4);
    });
    const lm = weekStart(Date.now()); if (!weeks.has(lm)) weeks.set(lm, [0, 0, 0, 0, 0]);
    const keys = [...weeks.keys()].sort((a, b) => a - b);
    const cols = []; const colors = [];
    if (chk.lodged) { cols.push(chk.cumulative ? 'Cumulative Lodged' : 'Lodged'); colors.push(statusColor(ST.NEW)); }
    if (chk.wiporrectified) { cols.push(chk.cumulative ? 'Cumulative Work In Progress/Rectified' : 'Work In Progress/Rectified'); colors.push(statusColor(ST.WIP)); }
    if (chk.completed) { cols.push(chk.cumulative ? 'Cumulative Completed' : 'Completed'); colors.push(statusColor(ST.COMPLETED)); }
    if (chk.closedorrejected) { cols.push(chk.cumulative ? 'Cumulative Closed/Rejected' : 'Closed/Rejected'); colors.push(statusColor(ST.CLOSED)); }
    const L = chk.lodged; const W = chk.wiporrectified; const Cm = chk.completed; const Cl = chk.closedorrejected;
    const daily = chk.cumulative && ((L && W && Cl && !Cm) || (L && W && Cm && !Cl) || (L && Cm && Cl && !W) || (Cm && Cl && !L && !W));
    if (daily) { cols.push('Daily Outstanding'); colors.push(C.RED); }
    const T = [0, 0, 0, 0, 0, 0]; const rows = [];
    const push = (label, wk) => {
      const r = [label];
      if (L) r.push(chk.cumulative ? T[0] : wk[0]);
      if (W) r.push(chk.cumulative ? T[1] : wk[1]);
      if (Cm) r.push(chk.cumulative ? T[2] : wk[2]);
      if (Cl) r.push(chk.cumulative ? T[5] : wk[3] + wk[4]);
      if (daily) {
        if (L && W && Cl && !Cm) r.push(T[0] - T[4] - T[2]); else if (L && W && Cm && !Cl) r.push(T[0] - T[4] - T[3]);
        else if (L && Cm && Cl && !W) r.push(T[1] - T[2]); else r.push(T[2] - T[3]);
      }
      rows.push(r);
    };
    let prev = keys[0];
    keys.forEach((k) => {
      while (k - prev > 7 * DAY) { push(fmtDate(prev), [0, 0, 0, 0, 0]); prev += 7 * DAY; }
      prev = k; const wk = weeks.get(k);
      T[0] += wk[0]; T[1] += wk[1]; T[2] += wk[2]; T[3] += wk[3]; T[4] += wk[4]; T[5] += wk[3] + wk[4];
      push(fmtDate(k), wk);
    });
    let note = null;
    if (chk.cumulative && L && W && Cl && !Cm) note = 'Daily Outstanding: Defects yet to be completed. Cumulative (Lodged - Rejected - Completed)';
    else if (chk.cumulative && L && W && Cm && !Cl) note = 'Daily Outstanding: Defects yet to be closed. Cumulative (Lodged - Rejected- Closed)';
    else if (chk.cumulative && L && Cm && Cl && !W) note = 'Daily Outstanding: Defects that are in WIP. Cumulative (WIP/Rectified - Completed)';
    else if (chk.cumulative && Cm && Cl && !L && !W) note = 'Daily Outstanding: Completed Defects not Closed. Cumulative (Completed - Closed)';
    if (note) pg.note(note);
    if (cols.length) pg.chart({ kind: chk.cumulative ? 'line' : 'column', height: chk.cumulative ? 500 : 200, xLabel: 'Week', series: cols, colors, rows });
  };
  pg.header('Defects'); perDate(data.defects, false);
  if (p.useCases && (chk.lodged || chk.wiporrectified || chk.completed || chk.closedorrejected)) { pg.header('Cases'); perDate(data.cases, true); }
}

/* ---------- By User ---------- */
function byUser(pg, p, data, f) {
  const filt = (items) => {
    const k = f.dateField || 'date'; const s = Number(f.start) || 0; const e = Number(f.end) || 0;
    if (!s && !e) return items;
    return items.filter((x) => (s ? x[k] >= s : x[k] > 0) && (e ? x[k] <= e : true));
  };
  const on = Number(f.start) || Number(f.end);
  const per = (items) => {
    const from = on ? 0 : addDays(today(), -30); const to = Date.now(); const m = {};
    const inc = (who, k) => { if (!who) return; m[who] = m[who] || { Lodge: 0, Confirm: 0, Complete: 0, Close: 0 }; m[who][k]++; };
    items.forEach((x) => {
      if (x.date >= from && x.date <= to) inc(x.lodgedby || (x.owner || '').split('|')[0], 'Lodge');
      if (x.confirmationdate >= from && x.confirmationdate <= to) inc(x.confirmedby, 'Confirm');
      if (x.completiondate >= from && x.completiondate <= to) inc(x.completedby, 'Complete');
      if (x.closingdate >= from && x.closingdate <= to) inc(x.closedby, 'Close');
    });
    const rows = Object.entries(m).sort((a, b) => Object.values(b[1]).reduce((s, v) => s + v, 0) - Object.values(a[1]).reduce((s, v) => s + v, 0))
      .map(([u, v]) => [u, v.Lodge, v.Confirm, v.Complete, v.Close]);
    pg.chart({ kind: 'hbar', series: ['Lodge', 'Confirm', 'Complete', 'Close'], colors: [statusColor(ST.NEW), statusColor(ST.WIP), statusColor(ST.COMPLETED), statusColor(ST.CLOSED)], rows });
  };
  pg.header(on ? 'Defects Activities with Archived Data' : 'Defects Activity in the last 30 days'); per(filt(data.defects));
  if (p.useCases) { pg.header(on ? 'Cases Activities with Archived Data' : 'Cases Activity in the last 30 days'); per(filt(data.cases)); }
}

/* ---------- By Type ---------- */
function byType(pg, p, data, f) {
  let defects = data.defects;
  const s = Number(f.start) || 0; const e = f.end ? Number(f.end) + DAY : 0;
  if (s || e) defects = defects.filter((d) => (!s || d.date >= s) && (!e || d.date <= e));
  const states = [ST.NEW, ST.WIP, ST.PENDINGSTART, ST.RECTIFIED, ST.COMPLETED, ST.CLOSED, ST.REJECTED]
    .filter((x) => !(x === ST.CLOSED && !p.canClose) && !(x === ST.RECTIFIED && !p.useRectified));
  const present = states.filter((x) => defects.some((d) => d.status === x) || (!defects.length && x === (p.canClose ? ST.CLOSED : ST.COMPLETED)));
  const map = {};
  defects.forEach((d) => {
    let t = d.type || 'Other'; if (t !== 'Other' && d.subtype) t += ` - ${d.subtype}`;
    map[t] = map[t] || Object.fromEntries(present.map((x) => [x, 0])); if (map[t][d.status] !== undefined) map[t][d.status]++;
  });
  const total = Object.values(map).reduce((a, o) => a + Object.values(o).reduce((x, y) => x + y, 0), 0);
  const rows = Object.entries(map).map(([t, o]) => [t, ...present.map((x) => o[x])]).sort((a, b) => b.slice(1).reduce((x, y) => x + y, 0) - a.slice(1).reduce((x, y) => x + y, 0))
    .slice(0, 30).map((r) => { const n = r.slice(1).reduce((x, y) => x + y, 0); return [`${r[0]}, ${n}, [${total ? Math.round((n / total) * 100) : 0}%]`, ...r.slice(1)]; });
  pg.header('Number of defects per type');
  pg.chart({ kind: 'hstack', series: present.map((x) => statusLabel(x)), colors: present.map((x) => statusColor(x)), rows });
  const resp = {};
  defects.forEach((d) => { if ((d.status === ST.COMPLETED || d.status === ST.CLOSED) && d.completiondate && d.confirmationdate) { const t = d.type || 'Other'; (resp[t] = resp[t] || []).push(d.completiondate - d.confirmationdate); } });
  const med = Object.entries(resp).map(([t, l]) => { l.sort((a, b) => a - b); const n = l.length; return [t, n % 2 ? l[(n - 1) / 2] : (l[n / 2 - 1] + l[n / 2]) / 2]; })
    .sort((a, b) => b[1] - a[1]).slice(0, 30).map(([t, v]) => { const d = round2(v / DAY); return [`${t}, ${d} Days`, d]; });
  pg.header('Median Response Time Per Defect Type (Last 30 days)');
  pg.chart({ kind: 'hbar', series: ['Days'], rows: med });
}

/* ---------- By zone1 (block) ---------- */
function byBlock(pg, p, data) {
  const useCases = p.useCases; const fin = p.phase >= 2 ? ST.CLOSED : ST.COMPLETED;
  const records = useCases ? data.cases : data.defects; const arch = useCases ? 'casesarch' : 'defectsarch';
  const itemsMap = {}; records.forEach((x) => { itemsMap[x.unitid] = itemsMap[x.unitid] || [0, 0]; itemsMap[x.unitid][x.status === fin ? 1 : 0]++; });
  const map = {};
  data.units.concat(data.commonareas).forEach((u) => {
    const b = u.block || ''; const a = map[b] = map[b] || [0, 0, 0, 0, 0, 0];
    a[0]++;
    let total = u[arch] || 0; let final = u[arch] || 0;
    if (!useCases) { total += u.rejectedarch; final += u.rejectedarch; }
    const l = itemsMap[u.id]; let open = 0;
    if (l) { open = l[0]; final += l[1]; total += l[0] + l[1]; if (open) { a[2]++; a[4] += open; } }
    if ((p.phase & 3) === HANDOVER) { if (u.handoverdate) a[1]++; } else if (!open && final) a[1]++;
    a[3] += total; a[5] += final;
  });
  const signed = (tc, oc) => (tc ? round2(((tc - oc) / tc) * 100) : 0);
  const fp = useCases ? (p.canClose ? 'Cases Signed off' : 'Cases Completed') : (p.canClose ? 'Defects Closed' : 'Defects Completed');
  const z3 = p.zone3; const ho = data.phase === HANDOVER;
  const cols = [p.zone1, `Total ${z3}`, ho ? `${z3} Handed Over` : `${z3} Done*`, useCases ? `${z3} With Open Cases` : `${z3} With Open Defects`,
    useCases ? 'Total Cases' : 'Total Defects', useCases ? 'Open Cases' : 'Open Defects', useCases ? 'Closed Cases' : 'Closed Defects', `% ${fp.replace('off', 'Off')}`];
  let tu = 0; let td = 0; let ti = 0; let to = 0;
  const rows = Object.keys(map).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((b) => {
    const a = map[b]; tu += a[0]; td += a[1]; ti += a[3]; to += a[4];
    return [b, a[0], a[1], a[2], a[3], a[4], a[5], `${signed(a[3], a[4])}%`];
  });
  pg.box(ho ? `% ${z3} Handed Over` : `% ${z3} Done*`, `${tu ? round2((td / tu) * 100) : 0}%`);
  pg.box(`% ${fp.replace('off', 'Off')}`, `${signed(ti, to)}%`);
  pg.table(cols, rows, { links: Object.keys(map).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((b) => ({ path: `/p/${p.id}/defects/units`, qs: { block: b } })) });
  if (!ho) {
    pg.header('Definitions');
    pg.text(`* A ${z3} is considered as DONE when: <ul><li>there is at least one ${useCases ? 'Case' : 'Defects'}</li><li>all the ${useCases ? 'cases' : 'defects'} for that unit are resolved</li></ul>`);
  }
}

/* ---------- By Response Time ---------- */
function byResponseTime(pg, p, data, f = {}) {
  const s = Number(f.start) || 0; let e = Number(f.end) || 0;
  if (s || e) {
    if (!e) e = today();
    const keep = (x) => x.date < e && (x.status === ST.CLOSED ? x.closingdate > s : x.status === ST.COMPLETED ? x.completiondate > s
      : [ST.RECTIFIED, ST.PENDINGSTART, ST.WIP].includes(x.status) ? x.confirmationdate > s : false);
    data.cases = data.cases.filter(keep); data.defects = data.defects.filter(keep);
  }
  const fin = p.phase >= 2 ? ST.CLOSED : ST.COMPLETED;
  const within = (items, k, days) => { let tot = 0; let ok = 0; items.forEach((x) => { if (x[k] && x.confirmationdate) { if (x[k] - x.confirmationdate <= days) ok++; tot++; } }); return tot ? round2((ok * 100) / tot) : NaN; };
  const times = (items) => {
    let a = 0; let an = 0; let b = 0; let bn = 0; let c = 0; let cn = 0;
    items.forEach((x) => {
      if (x.confirmationdate > 0 && x.date > 0) { a += x.confirmationdate - x.date; an++; }
      if (x.completiondate > 0 && x.confirmationdate > 0 && (x.status === ST.COMPLETED || x.status === ST.CLOSED)) { b += x.completiondate - x.confirmationdate; bn++; }
      if (x.closingdate > 0 && x.completiondate > 0 && x.status === ST.CLOSED) { c += x.closingdate - x.completiondate; cn++; }
    });
    const h = (v) => ` ( ${Math.floor(v)} Days, ${((v - Math.floor(v)) * 24).toFixed(1)} Hours ) `;
    const rows = [];
    const av = (t, n) => (t > 0 ? t / DAY / n : undefined);
    const A = av(a, an); const B = av(b, bn); const Cc = av(c, cn);
    rows.push([`Lodge - Confirm${h(A || 0)}`, A || 0]);
    if (B) rows.push([`Confirm - Complete${h(B)}`, B]);
    if (Cc) rows.push([`Complete - Close${h(Cc)}`, Cc]);
    pg.chart({ kind: 'hbar', height: 200, series: ['Day'], rows: rows.map((r) => [r[0], round2(r[1])]) });
  };
  pg.header('Defects Average Response Time');
  const pc = within(data.defects, 'completiondate', 15 * DAY);
  if (!Number.isNaN(pc)) pg.box('Percentage Completed Within 15 Days', `${pc}%`, null, statusColor(ST.COMPLETED));
  times(data.defects.filter((d) => d.status === ST.COMPLETED || d.status === ST.CLOSED));
  if (p.useCases) {
    pg.header('Cases Average Response Time');
    if (data.phase >= HANDOVER) { const x = within(data.cases.filter((c) => c.status === fin), 'closingdate', 30 * DAY); if (!Number.isNaN(x)) pg.box('Percentage Closed Within 30 Days', `${x}%`, null, statusColor(ST.CLOSED)); }
    times(data.cases);
  }
}

/* ---------- zone3 Status (unit statuses) ---------- */
async function unitStatus(pg, p, data, view) {
  const statuses = await q(`SELECT s.id, s.name, s.color FROM nv.unit_statuses s WHERE EXISTS (SELECT 1 FROM nv.units u WHERE u.project_id=@id AND u.status_id=s.id) ORDER BY s.name`, { id: p.id }).catch(() => []);
  const units = data.units.concat(data.commonareas);
  if (statuses.length) pg.toggle('unitStatusView', view || 'units', [['defects', 'Defects'], ['units', `${p.zone3Plural} Status`]]);
  if ((view || (statuses.length ? 'units' : 'defects')) === 'defects') return defectStatusGrid(pg, p, data, units);
  const by = Object.fromEntries(statuses.map((s) => [s.id, s]));
  const cnt = {}; units.forEach((u) => { if (u.statusid) cnt[u.statusid] = (cnt[u.statusid] || 0) + 1; });
  let n = 0;
  statuses.forEach((s) => { const c = cnt[s.id] || 0; n += c; if (c) pg.box(`${s.name} (${c})`, `${round2((c * 100) / units.length)}%`, null, s.color); });
  if (n !== units.length) pg.box(`No Status (${units.length - n})`, `${round2(((units.length - n) * 100) / units.length)}%`, null, C.LIGHTGRAY);
  pg.box(`Total ${p.zone3Plural}`, units.length, { path: `/p/${p.id}/units`, qs: {} });
  if (statuses.length) pg.chart({ kind: 'legend', items: statuses.map((s) => [s.name, s.color]) });
  pg.cur.push({ t: 'unitgrid', sections: unitGrid(units, (u) => by[u.statusid]?.color || C.LIGHTGRAY, (u) => u.name, p, 'defects') });
}

function defectStatusGrid(pg, p, data, units) {
  const useR = p.useRectified;
  const k = (s) => data.defects.filter((d) => (d.status === ST.PENDINGSTART ? ST.WIP : d.status) === s).length;
  const n = { new: k(ST.NEW), wip: k(ST.WIP), rect: useR ? k(ST.RECTIFIED) : 0, comp: k(ST.COMPLETED), closed: k(ST.CLOSED) };
  const tot = n.new + n.wip + n.rect + n.comp + n.closed;
  const pc = (v) => (tot ? `${round2((100 * v) / tot)}%` : '-');
  const D = (s) => lnk(`/p/${p.id}/defects`, { tab: s });
  pg.box(`New (${n.new})`, pc(n.new), D(ST.NEW), statusColor(ST.NEW));
  pg.box(`WIP (${n.wip})`, pc(n.wip), D(ST.WIP), statusColor(ST.WIP));
  if (useR) pg.box(`Rectified (${n.rect})`, pc(n.rect), D(ST.RECTIFIED), statusColor(ST.RECTIFIED));
  pg.box(`Completed (${n.comp})`, pc(n.comp), D(ST.COMPLETED), statusColor(ST.COMPLETED));
  pg.box(`Closed (${n.closed})`, pc(n.closed), D(ST.CLOSED), statusColor(ST.CLOSED));
  const leg = [ST.NEW, ST.WIP, ...(useR ? [ST.RECTIFIED] : []), ST.COMPLETED, ...(p.canClose ? [ST.CLOSED] : [])];
  pg.chart({ kind: 'legend', items: leg.map((s) => [statusLabel(s), statusColor(s)]) });
  const last = p.canClose ? ST.CLOSED : ST.COMPLETED;
  const low = {}; units.forEach((u) => { if (u.defectsarch) low[u.id] = last; });
  data.defects.forEach((d) => { const s = d.status === ST.PENDINGSTART ? ST.WIP : d.status; if (s === ST.REJECTED) return; if (!low[d.unitid] || s < low[d.unitid]) low[d.unitid] = s; });
  pg.cur.push({ t: 'unitgrid', sections: unitGrid(units, (u) => (low[u.id] ? statusColor(low[u.id]) : C.LIGHTGRAY), (u) => u.name, p, 'defects') });
}

/* ---------- By Assignee ---------- */
async function byAssignee(pg, p, data) {
  const [companies, people, groups] = await Promise.all([
    q(`SELECT c.id, c.name FROM nv.companies c WHERE EXISTS (SELECT 1 FROM nv.project_contractors pc WHERE pc.company_id=c.id AND pc.project_id=@id)
         OR EXISTS (SELECT 1 FROM nv.defects d WHERE d.contractor_id=c.id AND d.project_id=@id) ORDER BY c.name`, { id: p.id }).catch(() => []),
    q(`SELECT 'p.'+pe.id AS id, pe.name FROM nv.people pe WHERE EXISTS (SELECT 1 FROM nv.defects d WHERE d.contractor_id='p.'+pe.id AND d.project_id=@id) ORDER BY pe.name`, { id: p.id }).catch(() => []),
    q(`SELECT 'f.'+g.id AS id, g.name FROM nv.flex_groups g WHERE EXISTS (SELECT 1 FROM nv.defects d WHERE d.contractor_id='f.'+g.id AND d.project_id=@id) ORDER BY g.name`, { id: p.id }).catch(() => []),
  ]);
  const all = [...companies, ...groups, ...people];
  const c = { wip: {}, od: {}, rect: {}, comp: {}, closed: {} }; const inc = (m, k) => { m[k] = (m[k] || 0) + 1; };
  const t = today();
  data.defects.forEach((d) => {
    if (d.status === ST.WIP) { if (!d.contractorid) return; inc(c.wip, d.contractorid); if (d.targetdate && d.targetdate < t) inc(c.od, d.contractorid); }
    else if (d.status === ST.RECTIFIED) inc(c.rect, d.contractorid);
    else if (d.status === ST.COMPLETED) inc(c.comp, d.contractorid);
    else if (d.status === ST.CLOSED) inc(c.closed, d.contractorid);
  });
  const g = (m, id) => m[id] || 0;
  let tot = 0;
  const rows = all.map((a) => { const total = g(c.wip, a.id) + g(c.rect, a.id) + g(c.comp, a.id) + g(c.closed, a.id); tot += total;
    return { a, total, arr: [g(c.wip, a.id) - g(c.od, a.id), g(c.od, a.id), ...(p.useRectified ? [g(c.rect, a.id)] : []), g(c.comp, a.id), g(c.closed, a.id)] }; })
    .sort((x, y) => y.total - x.total);
  pg.chart({ kind: 'hstack', series: ['WIP', 'WIP - Overdue', ...(p.useRectified ? ['Rectified'] : []), 'Completed', 'Closed'],
    colors: [statusColor(ST.WIP), C.RED, ...(p.useRectified ? [statusColor(ST.RECTIFIED)] : []), statusColor(ST.COMPLETED), statusColor(ST.CLOSED)],
    rows: rows.map((r) => [`${r.a.name}, ${r.total}, [${tot ? `${Math.round((r.total / tot) * 100)}%` : '-'}]`, ...r.arr]),
    links: rows.map((r) => ({ path: `/p/${p.id}/assignees`, qs: { id: r.a.id } })) });
}

export async function defectsDashboard(projectId, tab, query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const tabs = defectTabs(p);
  if (!tabs.some((t) => t.key === tab)) tab = tabs[0].key;
  const data = await loadProjectData(p, { block: query.block, level: query.level });
  // Units / Common Areas filter (_UNITorCA_FILTER)
  if (query.ut === 'units' || query.ut === 'common') {
    const keep = new Set((query.ut === 'units' ? data.units : data.commonareas).map((u) => u.id));
    if (query.ut === 'units') data.commonareas = []; else data.units = [];
    data.cases = data.cases.filter((c) => keep.has(c.unitid)); data.defects = data.defects.filter((d) => keep.has(d.unitid));
  }
  const pg = new Page();
  const title = tabs.find((t) => t.key === tab).label;
  const withToggle = ['bycase', 'bydefect', 'byunit'].includes(tab);
  pg.title(p.name, title, withToggle ? { toggle: { id: 'view', value: query.view || 'overview', options: [['overview', 'Overview'], ['unitview', `${p.zone3} View`]] } } : {});
  if (tab === 'bydate') pg.checks([['lodged', 'Lodged'], ['wiporrectified', 'Work In Progress/Rectified'], ['completed', 'Completed'], ['closedorrejected', 'Closed/Rejected'], ['cumulative', 'Line Chart']]
    .filter(([k]) => p.canClose || k === 'cumulative'));
  if (withToggle && query.view === 'unitview') unitView(pg, p, data, tab === 'bycase' ? 'case' : tab === 'bydefect' ? 'defect' : 'unit');
  else if (tab === 'bycase') byCase(pg, p, data);
  else if (tab === 'bydefect') byDefect(pg, p, data);
  else if (tab === 'byunit') byUnit(pg, p, data);
  else if (tab === 'bydate') byDate(pg, p, data, Object.fromEntries(['lodged', 'wiporrectified', 'completed', 'closedorrejected', 'cumulative'].filter((k) => query[k] !== undefined).map((k) => [k, query[k] === '1'])));
  else if (tab === 'byuser') byUser(pg, p, data, query);
  else if (tab === 'bytype') byType(pg, p, data, query);
  else if (tab === 'byblock') byBlock(pg, p, data);
  else if (tab === 'byresponsetime') byResponseTime(pg, p, data, query);
  else if (tab === 'unitstatus') await unitStatus(pg, p, data, query.view);
  else if (tab === 'byassignee') await byAssignee(pg, p, data);
  // toolbar exactly as Novade: projects · create defect · filter (not on By Assignee) · export on some tabs
  const toolbar = { switchProject: true, add: 'defect', filter: tab !== 'byassignee', export: ['bydefect', 'byuser', 'bytype', 'byblock'].includes(tab) };
  const opts = await q(`SELECT DISTINCT block, level FROM nv.units WHERE project_id=@id`, { id: projectId });
  const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
  const filters = [
    { key: 'block', label: p.zone1, multi: true, options: [...new Set(opts.map((o) => o.block || ''))].sort(nat).map((v) => ({ value: v, label: v || 'None' })) },
    { key: 'level', label: p.zone2, multi: true, options: [...new Set(opts.map((o) => o.level || ''))].sort(nat).map((v) => ({ value: v, label: v || 'None' })) },
    { key: 'ut', label: 'Type', options: [{ value: 'units', label: p.zone3Plural }, { value: 'common', label: 'Common Areas' }] },
    ...(['byuser', 'bytype', 'byresponsetime'].includes(tab) ? [{ key: 'start', label: 'Start Date', type: 'date' }, { key: 'end', label: 'End Date', type: 'date' }] : []),
  ];
  return pg.json({ tab, tabs, toolbar, filters, zones: { zone1: p.zone1, zone2: p.zone2, zone3: p.zone3 } });
}
