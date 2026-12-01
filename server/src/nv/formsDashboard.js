/* Forms → Dashboard: By Action · By <zone3> · By Type · By Date · By User (Novade FormsDashboard rules) */
import { q } from '../db.js';
import { C, Page, loadProject, loadProjectData, round2, fmtDate, weekStart, today, addDays, natural, statusColor, ST } from './core.js';

const NEWs = 'new'; const WIPs = 'wip'; const CLOSEDs = 'closed'; const REJs = 'rejected'; const NA = 'na';
const unitColor = { [NEWs]: C.LIGHTGRAY, [CLOSEDs]: C.GREEN, [WIPs]: C.YELLOW, [REJs]: C.RED, [NA]: C.DARKGRAY };

export function formTabs(p) {
  return [{ key: 'byaction', label: 'By Action' }, { key: 'byunit', label: `By ${p.zone3}` }, { key: 'bytype', label: 'By Type' },
    { key: 'bydate', label: 'By Date' }, { key: 'byuser', label: 'By User' }];
}

/* getFormData: main (non sub-) forms of the project, archive included, grouped draft / wip / closed / rejected */
export async function loadForms(projectId, unitIds) {
  const forms = await q(`
    SELECT f.id, f.template_id, f.unit_id, f.status_no, f.created_at, f.owner_name, f.name, f.is_archived, t.name AS template_name
    FROM nv.forms f JOIN nv.templates t ON t.id=f.template_id
    WHERE f.project_id=@id AND f.is_deleted=0 AND ISNULL(f.linked_table,'') <> 'Forms.forms'`, { id: projectId });
  const finals = await q(`SELECT template_id, status_no FROM nv.workflow_states WHERE next_action IS NULL OR next_action=''`);
  const last = {}; finals.forEach((s) => { (last[s.template_id] = last[s.template_id] || new Set()).add(s.status_no); });
  const lastOf = (tid) => last[tid] || new Set([1]);
  const t0 = today();
  const d = { all: [], draft: [], wip: [], closed: [], rejected: [], today: [], lastOf };
  forms.forEach((f) => {
    if (unitIds && !unitIds.has(f.unit_id)) return;
    const x = { ...f, date: f.created_at ? new Date(f.created_at).getTime() : 0 };
    if (x.status_no === 0) d.draft.push(x);
    else if (lastOf(x.template_id).has(x.status_no)) d.closed.push(x);
    else if (x.status_no === -1 || x.status_no < 0) d.rejected.push(x);
    else d.wip.push(x);
    if (x.date >= t0) d.today.push(x);
    d.all.push(x);
  });
  d.all.sort((a, b) => b.date - a.date);
  return d;
}

/* getUnitFormStatus — status of a unit from its forms + archive counters (mandatory templates first) */
function unitFormStatus(unit, forms, lastOf, templateIds, mandatory, useNA) {
  let arch = {}; try { arch = JSON.parse(unit.formsarch || '{}'); } catch { /* ignore */ }
  const filtered = {}; Object.keys(arch).forEach((t) => { if (templateIds.includes(t)) filtered[t] = arch[t]; });
  const hasM = mandatory && mandatory.length > 0; mandatory = mandatory || [];
  let ret = NEWs; let mCount = 0;
  if (!forms.length) {
    if (!Object.keys(filtered).length) {
      if (useNA && templateIds.length === 1 && (!hasM || !mandatory.includes(templateIds[0]))) return NA;
      return NEWs;
    }
    if (hasM) {
      mandatory.forEach((t) => { const a = filtered[t]; if (a) { if (a[0] > 0) { ret = CLOSEDs; mCount++; } else if (a[1] > 0 && ret !== CLOSEDs) ret = REJs; } });
      if (ret === CLOSEDs && mCount < mandatory.length) ret = WIPs;
    } else templateIds.forEach((t) => { const a = filtered[t]; if (a) { if (a[0] > 0 && ret !== REJs) ret = CLOSEDs; else if (a[1] > 0) ret = REJs; } });
    return ret;
  }
  const byT = {}; forms.forEach((f) => { if (templateIds.includes(f.template_id)) (byT[f.template_id] = byT[f.template_id] || []).push(f); });
  const mandT = Object.keys(byT).filter((t) => mandatory.includes(t)); const otherT = Object.keys(byT).filter((t) => !mandatory.includes(t));
  let mDone = true;
  if (hasM) {
    mandT.forEach((t) => {
      const a = filtered[t]; const ls = lastOf(t); const tf = byT[t].sort((x, y) => y.date - x.date); const lastF = tf[0];
      tf.forEach((f) => { if (f.status_no && !ls.has(f.status_no) && f.status_no !== -1) mDone = false; });
      const max = Math.max(...tf.map((f) => f.status_no));
      if (lastF.status_no === -1) ret = REJs;
      else if (ls.has(max) && mDone) { ret = CLOSEDs; mCount++; }
      else { mDone = false; ret = max === -1 && ret !== WIPs ? REJs : WIPs; }
      if (ret !== CLOSEDs && a) { if (a[0] > 0) { ret = CLOSEDs; mCount++; } else if (a[1] > 0) ret = REJs; }
    });
    mandatory.forEach((t) => { const a = filtered[t]; if (a) { if (a[0] > 0) { ret = CLOSEDs; mCount++; } else if (a[1] > 0 && ret !== CLOSEDs) ret = REJs; } });
    if (ret === CLOSEDs && mCount < mandatory.length) ret = WIPs;
  }
  let nmDone = true;
  otherT.forEach((t) => {
    if ((hasM && ![CLOSEDs, WIPs].includes(ret)) || !hasM) {
      const a = filtered[t]; const ls = lastOf(t); const tf = byT[t].sort((x, y) => y.date - x.date);
      if (tf.length) {
        const lastF = tf[0];
        tf.forEach((f) => { if (!ls.has(f.status_no) && f.status_no !== -1) nmDone = false; });
        const max = Math.max(...tf.map((f) => f.status_no));
        if (lastF.status_no === -1) ret = REJs;
        else if (ls.has(max) && nmDone && [CLOSEDs, NEWs].includes(ret)) ret = CLOSEDs;
        else if (ret !== REJs) ret = WIPs;
      } else if (a) { if (a[1] > 0) ret = REJs; else if (a[0] > 0 && ret !== REJs) ret = CLOSEDs; }
    }
  });
  return ret;
}

export async function formsDashboard(projectId, tab, query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const tabs = formTabs(p);
  if (!tabs.some((t) => t.key === tab)) tab = 'byaction';
  const data = await loadProjectData(p, { block: query.block, level: query.level });
  const units = data.units.concat(data.commonareas);
  const filtered = query.block || query.level;
  const fd = await loadForms(projectId, filtered ? new Set(units.map((u) => u.id)) : null);
  const pg = new Page();
  pg.title(p.name, tabs.find((t) => t.key === tab).label);
  const L = (t, extra = {}) => ({ path: `/p/${p.id}/forms`, qs: { tab: t, ...extra } });
  const unitRows = await q(`SELECT id, forms_archive_json FROM nv.units WHERE project_id=@id`, { id: projectId });
  const formsarch = Object.fromEntries(unitRows.map((u) => [u.id, u.forms_archive_json]));

  if (tab === 'byaction') {
    let rej = fd.rejected.length;
    units.forEach((u) => { try { Object.values(JSON.parse(formsarch[u.id] || '{}')).forEach((a) => { rej += a[1] || 0; }); } catch { /* ignore */ } });
    pg.cols((Lp) => Lp.chart({ kind: 'hbar', title: 'All Actions', height: 350, series: [''], colors: [C.BLUE], rows: [['Draft', fd.draft.length], ['In Progress', fd.wip.length], ['Rejected', rej]] }),
      (R) => { if (p.fileid) R.image(`/api/public/project-cover/${p.id}`); });
    pg.header('Activities');
    if (fd.draft.length) pg.box('Draft', fd.draft.length, L('draft'), C.ORANGE);
    pg.box('In Progress', fd.wip.length, L('wip'), C.GREEN);
    pg.box('Today', fd.today.length, L('today'), C.BLUE);
    if (rej) pg.box('Rejected', rej, L('rejected'), C.RED);
  } else if (tab === 'byunit') {
    const types = await q(`SELECT unit_type_id, template_id FROM nv.unit_type_templates WHERE kind='default'`);
    const mand = {}; types.forEach((t) => { (mand[t.unit_type_id] = mand[t.unit_type_id] || []).push(t.template_id); });
    const templateIds = [...new Set(fd.all.map((f) => f.template_id))];
    const tf = query.template || '';
    const forms = tf ? fd.all.filter((f) => f.template_id === tf) : fd.all;
    const byUnit = {}; forms.forEach((f) => { (byUnit[f.unit_id] = byUnit[f.unit_id] || []).push(f); });
    const st = {};
    units.forEach((u) => {
      let m = mand[u.typeid]; if (tf && m) m = m.filter((x) => x === tf);
      st[u.id] = unitFormStatus({ formsarch: formsarch[u.id] }, byUnit[u.id] || [], fd.lastOf, tf ? [tf] : templateIds, m, !!tf);
    });
    const vals = Object.values(st); const n = (s) => vals.filter((v) => v === s).length;
    const total = tf ? vals.filter((v) => v !== NA).length : units.length;
    const pc = (v) => `${total ? round2((100 * v) / total) : 0}%`;
    if (n(NEWs)) pg.box(`No Form (${n(NEWs)})`, pc(n(NEWs)), { path: `/p/${p.id}/forms/units`, qs: { tab: 'new' } }, C.LIGHTGRAY);
    if (n(WIPs)) pg.box(`WIP (${n(WIPs)})`, pc(n(WIPs)), { path: `/p/${p.id}/forms/units`, qs: { tab: 'wip' } }, C.YELLOW);
    pg.box(`All Closed (${n(CLOSEDs)})`, pc(n(CLOSEDs)), { path: `/p/${p.id}/forms/units`, qs: { tab: 'closed' } }, C.GREEN);
    if (n(REJs)) pg.box(`Rejected (${n(REJs)})`, pc(n(REJs)), { path: `/p/${p.id}/forms/units`, qs: { tab: 'rejected' } }, C.RED);
    pg.box('Total Units', total, { path: `/p/${p.id}/forms/units`, qs: {} });
    pg.chart({ kind: 'legend', items: [['No Form', C.LIGHTGRAY], ['WIP', C.YELLOW], ['All Closed', C.GREEN], ['Rejected', C.RED], ['Not Mandatory', C.DARKGRAY]] });
    const tnames = await q(`SELECT id, LTRIM(RTRIM(name)) AS name FROM nv.templates WHERE id IN (SELECT value FROM OPENJSON(@ids)) ORDER BY name`, { ids: JSON.stringify(templateIds) });
    pg.cur.push({ t: 'select', id: 'template', label: 'Template', value: tf, options: [['', 'All'], ...tnames.map((t) => [t.id, t.name])] });
    const blocks = [...new Set(units.sort((a, b) => (a.rank - b.rank) || natural(a.block, b.block)).map((u) => u.block))];
    pg.cur.push({ t: 'unitgrid', sections: blocks.map((b) => {
      const us = units.filter((u) => u.block === b);
      const levels = [...new Set(us.map((u) => u.level))];
      return { label: `${p.zone1}: ${b || 'None'}`, rows: levels.map((lv) => ({ label: lv, cells: us.filter((u) => u.level === lv).sort((x, y) => natural(x.name, y.name))
        .map((u) => ({ id: u.id, label: u.ref || u.name, color: unitColor[st[u.id]], tip: u.name, link: { path: `/units/${u.id}`, qs: { tab: 'forms' } } })) })) };
    }) });
  } else if (tab === 'bytype') {
    if (fd.all.length) {
      const cnt = (list) => { const m = {}; list.forEach((f) => { m[f.template_id] = (m[f.template_id] || 0) + 1; }); return m; };
      const all = cnt(fd.all); const dr = cnt(fd.draft); const wi = cnt(fd.wip); const cl = cnt(fd.closed); const rj = cnt(fd.rejected);
      const name = Object.fromEntries(fd.all.map((f) => [f.template_id, (f.template_name || '').trim()]));
      const ids = Object.keys(all).sort((a, b) => all[b] - all[a]);
      const rows = ids.map((t) => [`${name[t]}, ${all[t]}, [${Math.round((all[t] / fd.all.length) * 100)}%]`, dr[t] || 0, wi[t] || 0, cl[t] || 0, rj[t] || 0]);
      pg.chart({ kind: 'hstack', series: ['Draft', 'In Progress', 'Closed', 'Rejected'], colors: [statusColor(ST.NEW), statusColor(ST.WIP), statusColor(ST.CLOSED), statusColor(ST.REJECTED)],
        rows, links: ids.map((t) => ({ path: `/p/${p.id}/forms`, qs: { tab: 'all', template: t } })) });
    }
  } else if (tab === 'bydate') {
    const tnames = Object.fromEntries(fd.all.map((f) => [f.template_id, (f.template_name || '').trim()]));
    const sel = query.templates ? query.templates.split('|') : Object.keys(tnames);
    const hist = await q(`SELECT h.form_id, MAX(h.acted_at) AS d FROM nv.form_history h JOIN nv.forms f ON f.id=h.form_id WHERE f.project_id=@id GROUP BY h.form_id`, { id: projectId });
    const closeDate = Object.fromEntries(hist.map((h) => [h.form_id, new Date(h.d).getTime()]));
    const weeks = {};
    fd.closed.filter((f) => sel.includes(f.template_id)).forEach((f) => { const w = weekStart(closeDate[f.id] || f.date); (weeks[w] = weeks[w] || []).push(f); });
    const keys = Object.keys(weeks).map(Number);
    if (keys.length) {
      let min = Math.min(...keys) - 7 * 86400000; const lastMonday = weekStart(Date.now());
      const selected = Object.entries(tnames).filter(([id]) => sel.includes(id)).sort((a, b) => natural(a[1], b[1]));
      const tot = Object.fromEntries(selected.map(([id]) => [id, 0])); const rows = [];
      while (min <= lastMonday) { (weeks[min] || []).forEach((f) => { tot[f.template_id]++; }); rows.push([fmtDate(min), ...selected.map(([id]) => tot[id])]); min += 7 * 86400000; }
      pg.chart({ kind: 'line', title: 'Closed Forms per Week', height: 500, series: selected.map(([, n]) => n), rows });
    } else pg.empty('No closed forms to display');
    pg.cur.push({ t: 'select', id: 'templates', label: 'Template', multi: true, value: query.templates || '', options: Object.entries(tnames).sort((a, b) => natural(a[1], b[1])) });
  } else if (tab === 'byuser') {
    const limit = addDays(today(), -30);
    const m = {};
    const hist = await q(`SELECT h.staff, COUNT(*) n FROM nv.form_history h JOIN nv.forms f ON f.id=h.form_id
      WHERE f.project_id=@id AND h.acted_at >= @lim GROUP BY h.staff`, { id: projectId, lim: new Date(limit) }).catch(() => []);
    hist.forEach((h) => { if (h.staff) m[h.staff] = (m[h.staff] || 0) + h.n; });
    const rows = Object.entries(m).sort((a, b) => b[1] - a[1]);
    if (rows.length) { pg.chart({ kind: 'hbar', title: 'Forms by Staff Last 30 Days', series: [''], colors: [C.BLUE], rows }); pg.note('Forms in Draft State are not included.'); }
    else pg.empty('No Field');
  }
  const opts = await q(`SELECT DISTINCT block, level FROM nv.units WHERE project_id=@id`, { id: projectId });
  const filters = [
    { key: 'block', label: p.zone1, options: [...new Set(opts.map((o) => o.block || ''))].sort(natural).map((v) => ({ value: v, label: v || 'None' })) },
    { key: 'level', label: p.zone2, options: [...new Set(opts.map((o) => o.level || ''))].sort(natural).map((v) => ({ value: v, label: v || 'None' })) },
  ];
  return pg.json({ tab, tabs, filters, toolbar: { export: tab === 'byunit' } });
}

/* Forms → Forms by Units (viewAllForms): tabs by unit form status, per-unit live form counts */
export async function formsByUnits(projectId, tab = 'all', query = {}) {
  const p = await loadProject(projectId);
  if (!p) return null;
  const data = await loadProjectData(p, { block: query.block, level: query.level, includeArchive: false });
  const units = data.units.concat(data.commonareas).sort((a, b) => (a.rank - b.rank) || natural(a.block, b.block) || natural(a.level, b.level) || natural(a.name, b.name));
  const fd = await loadForms(projectId, new Set(units.map((u) => u.id)));
  const live = fd.all.filter((f) => !f.is_archived);
  const cnt = {}; const byUnit = {};
  live.forEach((f) => {
    const a = cnt[f.unit_id] = cnt[f.unit_id] || [0, 0, 0, 0];
    if (f.status_no === 0) a[0]++; else if (fd.lastOf(f.template_id).has(f.status_no)) a[2]++; else if (f.status_no < 0) a[3]++; else a[1]++;
    (byUnit[f.unit_id] = byUnit[f.unit_id] || []).push(f);
  });
  const types = await q(`SELECT unit_type_id, template_id FROM nv.unit_type_templates WHERE kind='default'`);
  const mand = {}; types.forEach((t) => { (mand[t.unit_type_id] = mand[t.unit_type_id] || []).push(t.template_id); });
  const archRows = await q(`SELECT id, forms_archive_json FROM nv.units WHERE project_id=@id`, { id: projectId });
  const arch = Object.fromEntries(archRows.map((u) => [u.id, u.forms_archive_json]));
  const templateIds = [...new Set(live.map((f) => f.template_id))];
  const st = {}; units.forEach((u) => { st[u.id] = unitFormStatus({ formsarch: arch[u.id] }, byUnit[u.id] || [], fd.lastOf, templateIds, mand[u.typeid]); });
  const n = (s) => units.filter((u) => st[u.id] === s).length;
  const lab = (l, k) => (k ? `${l} (${k})` : l);
  const tabs = [{ key: 'all', label: lab('All', units.length) }, { key: 'new', label: lab('No Form', n(NEWs)) }, { key: 'wip', label: lab('With WIP Forms', n(WIPs)) },
    { key: 'closed', label: lab('All Forms Closed', n(CLOSEDs)) }, { key: 'rejected', label: lab('Rejected', n(REJs)) }];
  const titles = { all: 'All', new: 'No Form', wip: 'With WIP Forms', closed: 'All Forms Closed', rejected: 'Rejected' };
  if (!titles[tab]) tab = 'all';
  let list = tab === 'all' ? units : units.filter((u) => st[u.id] === ({ new: NEWs, wip: WIPs, closed: CLOSEDs, rejected: REJs })[tab]);
  const s = (query.search || '').toLowerCase();
  if (s) list = list.filter((u) => [u.block, u.level, u.name].some((v) => String(v || '').toLowerCase().includes(s)));
  const pg = Math.max(1, Number(query.page) || 1);
  const rows = list.slice((pg - 1) * 100, pg * 100).map((u) => { const a = cnt[u.id] || [0, 0, 0, 0];
    return { id: u.id, cluster: u.block, floor: u.level, plot: u.name, plot_ref: u.ref, draft: a[0], in_progress: a[1], closed: a[2], rejected: a[3] }; });
  return { cap: p.name, title: `Forms by ${p.zone3Plural}: ${titles[tab]}`, tab, tabs, total: list.length, page: pg, rows,
    zones: { zone1: p.zone1, zone2: p.zone2, zone3: p.zone3 }, empty: 'No Data' };
}
