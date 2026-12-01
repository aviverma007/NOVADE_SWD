/* Home → Dashboard → By Forms (writeAllProjectsForms): All Forms table (archive counters included) + Mandatory Forms */
import { q } from '../db.js';
import { today } from './core.js';

export async function homeForms() {
  const projects = await q(`SELECT p.id, p.name FROM nv.projects p WHERE p.is_active=1 AND EXISTS (SELECT 1 FROM nv.forms f WHERE f.project_id=p.id) ORDER BY p.name`);
  const units = await q(`SELECT id, project_id, unit_type_id, forms_archive_json, options_json FROM nv.units`);
  const mand = {}; (await q(`SELECT unit_type_id, template_id FROM nv.unit_type_templates WHERE kind='default'`)).forEach((r) => { (mand[r.unit_type_id] = mand[r.unit_type_id] || []).push(r.template_id); });
  const finals = await q(`SELECT template_id, status_no FROM nv.workflow_states WHERE next_action IS NULL OR next_action=''`);
  const last = {}; finals.forEach((s) => { (last[s.template_id] = last[s.template_id] || new Set()).add(s.status_no); });
  const lastOf = (t) => last[t] || new Set([1]);
  const totals = {}; const info = {};
  units.forEach((u) => {
    const i = { wip: 0, closed: 0, rejected: 0, project: u.project_id };
    if (u.forms_archive_json) {
      const o = totals[u.project_id] = totals[u.project_id] || { draft: 0, wip: 0, closed: 0, rejected: 0 };
      try { Object.values(JSON.parse(u.forms_archive_json)).forEach((a) => { o.closed += a[0] || 0; if (a[0]) i.closed++; o.rejected += a[1] || 0; if (a[1]) i.rejected++; }); } catch { /* ignore */ }
    }
    const m = mand[u.unit_type_id];
    if (m) { let opt = {}; try { opt = JSON.parse(u.options_json || '{}'); } catch { /* ignore */ }
      i.mandatory = { wip: 0, map: Object.fromEntries(m.map((t) => [t, { target: Number(opt[t]) || 0, actual: 0 }])) }; }
    info[u.id] = i;
  });
  const forms = await q(`SELECT f.id, f.project_id, f.unit_id, f.template_id, f.status_no, f.created_at,
      (SELECT MAX(h.acted_at) FROM nv.form_history h WHERE h.form_id=f.id) AS last_hist
    FROM nv.forms f WHERE f.is_deleted=0 AND f.unit_id IS NOT NULL AND ISNULL(f.linked_table,'')='novadetrack.units'`);
  forms.forEach((f) => {
    const i = info[f.unit_id]; if (!i) return;
    const o = totals[f.project_id] = totals[f.project_id] || { draft: 0, wip: 0, closed: 0, rejected: 0 };
    const isM = i.mandatory && i.mandatory.map[f.template_id];
    if (f.status_no === 0) { o.draft++; i.wip++; if (isM) i.mandatory.wip++; }
    else if (f.status_no < 0) { o.rejected++; i.rejected++; if (isM) i.mandatory.wip++; }
    else if (lastOf(f.template_id).has(f.status_no)) { o.closed++; i.closed++; if (isM) isM.actual = new Date(f.last_hist || f.created_at).getTime(); }
    else { o.wip++; i.wip++; if (isM) i.mandatory.wip++; }
  });
  let total = 0;
  const all = projects.map((p) => {
    const us = Object.values(info).filter((i) => i.project === p.id);
    let nf = 0; let w = 0; let cl = 0; let rj = 0;
    us.forEach((i) => { if (i.wip) w++; else if (i.closed + i.rejected) { if (i.closed) cl++; if (i.rejected) rj++; } else nf++; });
    const o = totals[p.id] || { draft: 0, wip: 0, closed: 0, rejected: 0 };
    const sub = o.draft + o.wip + o.closed + o.rejected; total += sub;
    return { project_id: p.id, project: p.name, units: us.length, units_no_form: nf, units_in_progress: w, units_all_closed: cl, units_rejected: rj,
      draft: o.draft, in_progress: o.wip, closed: o.closed, rejected: o.rejected, total: sub };
  });
  const t0 = today();
  const mandatory = projects.filter((p) => Object.values(info).some((i) => i.project === p.id && i.mandatory)).map((p) => {
    let need = 0; let nf = 0; let w = 0; let behind = 0; let onTime = 0; let late = 0;
    Object.values(info).filter((i) => i.project === p.id && i.mandatory).forEach((i) => {
      need++;
      if (i.mandatory.wip) { w++; return; }
      const ts = Object.values(i.mandatory.map); let closed = 0; let ok = true;
      ts.forEach((x) => { if (x.actual) { closed++; if (x.target && x.actual > x.target) ok = false; } else if (x.target && x.target < t0) ok = false; });
      if (closed === ts.length) { if (ok) onTime++; else late++; } else if (!ok) behind++; else if (closed) w++; else nf++;
    });
    return { project_id: p.id, project: p.name, units_requiring: need, no_form: nf, wip: w, behind, closed_on_time: onTime, closed_late: late };
  });
  return { rows: all, total, mandatory };
}
