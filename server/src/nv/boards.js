/* Project dashboards made with Novade's Dashboard Designer (Finishes Tracker, Task Progress, QNCR Dashboard,
   Finishes / MEP / MIR dashboards, Pour dashboards …). The original configuration is read from
   novadeprojects.moduledashboards and evaluated the same way FormDashboardDesigner does:
   sections → template options → one row per form; fields (unit / form / custom field / history step / formula),
   filters, indicators, charts, workflow colours. */
import { q, dbKey } from '../db.js';

const parse = (s) => { try { return JSON.parse(s); } catch { try { return JSON.parse(String(s).replace(/[\u0000-\u001f]/g, ' ')); } catch { return null; } } };
const mv = (s) => String(s || '').split('|').filter(Boolean);
const ms = (d) => (d ? new Date(d).getTime() : '');
const todayMs = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

const cache = new Map();
export async function allBoards() {
  const hit = cache.get(dbKey());
  if (hit && Date.now() - hit.at < 60000) return hit.boards;
  const rows = await q(`SELECT data_json FROM nv.raw_records WHERE table_name='novadeprojects.moduledashboards'`);
  const boards = rows.map((r) => parse(r.data_json)).filter(Boolean).map((b) => ({ ...b, cfg: parse(b.config) })).filter((b) => b.cfg);
  cache.set(dbKey(), { at: Date.now(), boards });
  return boards;
}
/** project-level designer dashboards shown as tabs on the project Overview (sorted by rank) */
export async function projectBoards(projectId) {
  return (await allBoards()).filter((b) => (b.appids || 'novadetrack').includes('novadetrack') && Number(b.level || 0) === 0
    && (mv(b.projectids).includes(projectId) || mv(b.cfg.generalSettings?.projectids).includes(projectId)))
    .sort((a, b) => (a.rank || 0) - (b.rank || 0)).map((b) => ({ id: b.id, name: b.name }));
}

/* Novade Formula.getResult: "a = …; b = …; expression", [n] = value of field n — compiled once per field */
const fcache = new Map();
function compileFormula(src) {
  if (fcache.has(src)) return fcache.get(src);
  let fn = null;
  try {
    const lines = String(src || '').split(/;\s*\n|\n|;/).map((x) => x.trim()).filter(Boolean);
    const sub = (t) => t.replace(/\[(\d+)\]/g, (_, n) => `$(${n})`);
    let body = '';
    lines.forEach((l, i) => { body += i < lines.length - 1 ? (/^[A-Za-z_]\w*\s*=[^=]/.test(l) ? `var ${sub(l)};\n` : `${sub(l)};\n`) : `return (${sub(l)});\n`; });
    // eslint-disable-next-line no-new-func
    const f = new Function('$', 'Date', 'Math', body);
    fn = (values) => {
      const $ = (n) => { const v = values[n]; return v === '' || v === undefined || v === null ? '' : (typeof v === 'number' ? v : (String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v)); };
      try { const r = f($, { today: todayMs, now: Date.now }, Math); return typeof r === 'number' && !Number.isFinite(r) ? '' : r; } catch { return ''; }
    };
  } catch { fn = () => ''; }
  fcache.set(src, fn);
  return fn;
}
const formula = (src, values) => compileFormula(src)(values);

const optMap = (s) => {
  const m = {};
  String(s || '').split('|').forEach((o) => { const i = o.indexOf(':'); if (i > 0) m[o.slice(0, i)] = o.slice(i + 1); else if (o) m[o] = o; });
  return m;
};

export async function boardData(projectId, boardId) {
  const b = (await allBoards()).find((x) => x.id === boardId);
  if (!b) return null;
  const cfg = b.cfg;
  const gs = cfg.generalSettings || {};
  const ws = cfg.workflowSettings || {};
  const projectIds = gs.projectids === 'allprojects' ? null : mv(gs.projectids).map((p) => (p === 'current' ? projectId : p === 'none' ? '' : p));
  const tplIds = [...new Set(cfg.sections.flatMap((s) => (s.templateOptions || []).map((t) => t.templateid)).filter(Boolean))];
  const T = JSON.stringify(tplIds);
  const P = JSON.stringify(projectIds || []);
  const [forms, tpls, states, fields, projects] = await q(`
    SELECT f.id, f.project_id, f.template_id, f.form_no, f.unit_id, f.status_no, f.is_closed, f.is_archived, f.owner_name, f.created_at,
           u.block, u.level, u.name AS unit_name, u.ref AS unit_ref, ut.name AS unit_type
      FROM nv.v_forms f LEFT JOIN nv.units u ON u.id=f.unit_id LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id
     WHERE f.template_id IN (SELECT value FROM OPENJSON(@t)) ${projectIds ? 'AND f.project_id IN (SELECT value FROM OPENJSON(@p))' : ''}
     ORDER BY f.created_at DESC;
    SELECT id, LTRIM(RTRIM(name)) AS name FROM nv.templates WHERE id IN (SELECT value FROM OPENJSON(@t));
    SELECT template_id, status_no, name, next_action FROM nv.workflow_states WHERE template_id IN (SELECT value FROM OPENJSON(@t));
    SELECT template_id, name, field_type, select_options FROM nv.template_fields WHERE template_id IN (SELECT value FROM OPENJSON(@t));
    SELECT id, name FROM nv.projects;`, { t: T, p: P });
  const ids = JSON.stringify(forms.map((f) => f.id));
  // values + history + photos only for the custom fields / steps the dashboard uses
  const needKeys = new Set(); let needHist = false; let needImg = false;
  cfg.sections.forEach((s) => s.fields.forEach((f) => (f.templateFields || []).forEach((t) => {
    if (t.source === 'formCustomField' && t.fieldKey) { if (f.format === 'image') needImg = true; else needKeys.add(t.fieldKey); }
    if (t.source === 'formHistory') needHist = true;
  })));
  const [vals, hist, imgs] = await Promise.all([
    needKeys.size ? q(`SELECT form_id, field_name, value FROM nv.form_values WHERE field_name IN (SELECT value FROM OPENJSON(@k)) AND form_id IN (SELECT value FROM OPENJSON(@ids))`,
      { k: JSON.stringify([...needKeys]), ids }) : [],
    needHist ? q(`SELECT form_id, seq, status_no, state_name, staff, acted_at FROM nv.form_history WHERE form_id IN (SELECT value FROM OPENJSON(@ids)) ORDER BY form_id, seq`, { ids }) : [],
    needImg ? q(`SELECT id, form_ref, linked_id, created_at, CASE WHEN local_path IS NULL THEN 0 ELSE 1 END AS is_local FROM nv.files WHERE form_ref IN (SELECT value FROM OPENJSON(@ids))`, { ids }) : [],
  ]);
  const tplName = Object.fromEntries(tpls.map((t) => [t.id, t.name]));
  const projName = Object.fromEntries(projects.map((p) => [p.id, p.name]));
  const stateMap = {}; states.forEach((s) => { stateMap[`${s.template_id}|${s.status_no}`] = s; });
  const fieldMap = {}; fields.forEach((f) => { fieldMap[`${f.template_id}|${f.name}`] = f; });
  const valMap = {}; vals.forEach((v) => { (valMap[v.form_id] = valMap[v.form_id] || {})[v.field_name] = v.value; });
  const histMap = {}; hist.forEach((h) => { (histMap[h.form_id] = histMap[h.form_id] || []).push(h); });
  const imgMap = {}; imgs.forEach((x) => { const k = `${x.form_ref}:${String(x.linked_id || '').split(':')[1] || ''}`; (imgMap[k] = imgMap[k] || []).push(x); });
  // names for ids stored in dynamic dropdowns (companies / people)
  const dir = {};
  if (needKeys.size) {
    const raw = await q(`SELECT table_name, data_json FROM nv.raw_records WHERE table_name IN ('novaderesources.companies','novaderesources.people')`);
    raw.forEach((r) => { const o = parse(r.data_json); if (o) dir[o.id] = o.name; });
  }
  const formsByTpl = {}; forms.forEach((f) => { (formsByTpl[f.template_id] = formsByTpl[f.template_id] || []).push(f); });

  const stateOf = (f) => stateMap[`${f.template_id}|${f.status_no}`];
  const color = (f) => (f.status_no === 0 ? ws.draft?.color : f.status_no < 0 ? ws.missing?.color
    : (f.is_closed || (stateOf(f) && !stateOf(f).next_action)) ? ws.completed?.color : ws.wip?.color) || '';
  const workflowLabel = (f) => (f.status_no === 0 ? ws.draft?.label : f.status_no < 0 ? ws.missing?.label
    : (f.is_closed || (stateOf(f) && !stateOf(f).next_action)) ? ws.completed?.label : ws.wip?.label) || '';

  function value(f, tf, format) {
    if (!tf || (!tf.fieldKey && tf.source !== 'mainFormData')) return '';
    switch (tf.source) {
      case 'unitField': {
        if (!f.unit_id) return '';
        const k = tf.fieldKey;
        if (k === 'block') return f.block || ''; if (k === 'level') return f.level || ''; if (k === 'name') return f.unit_name || '';
        if (k === 'ref') return f.unit_ref || ''; if (k === 'nameref') return f.unit_name + (f.unit_ref ? ` - ${f.unit_ref}` : '');
        if (k === 'type') return f.unit_type || ''; if (k === 'project') return projName[f.project_id] || '';
        return '';
      }
      case 'formField': {
        const k = tf.fieldKey;
        if (k === 'project') return projName[f.project_id] || '';
        if (k === 'template') return tplName[f.template_id] || '';
        if (k === 'status') return stateOf(f)?.name || (f.status_no === 0 ? 'Draft' : '');
        if (k === 'owner') return mv(f.owner_name)[0] || f.owner_name || '';
        if (k === 'date') return ms(f.created_at);
        if (k === 'name') return f.form_no || '';
        return '';
      }
      case 'formCustomField': {
        if (format === 'image') {
          if (f.is_archived) return { archived: true };
          const list = imgMap[`${f.id}:${tf.fieldKey}`] || [];
          const last = list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
          return last ? { image: last.id, local: !!last.is_local } : '';
        }
        const fd = fieldMap[`${f.template_id}|${tf.fieldKey}`];
        if (!fd) return '';
        let v = valMap[f.id]?.[tf.fieldKey] ?? '';
        if (v === '') return '';
        if (['date', 'datetime', 'time'].includes(fd.field_type) && /^\d{9,}$/.test(String(v))) return Number(v);
        if (['toggle', 'checkbox'].includes(fd.field_type)) return { 1: 'Yes', 0: 'No', 2: 'N/A' }[String(v)] ?? v;
        if (tf.valueFormatting !== '1') {
          const m = optMap(fd.select_options);
          v = String(v).split('|').map((x) => m[x] ?? dir[x] ?? x).join(', ');
        }
        return v;
      }
      case 'formHistory': {
        const h = histMap[f.id] || [];
        const step = String(tf.step || '');
        const log = step === 'draft' || (step === 'lastStep' && !h.length)
          ? { staff: mv(f.owner_name)[0], acted_at: f.created_at, state_name: 'Draft' }
          : step === 'lastStep' ? h[h.length - 1] : h.find((x) => x.state_name === step) || h.find((x) => String(x.status_no) === step);
        if (!log) return '';
        if (tf.fieldKey === 'date') return ms(log.acted_at);
        if (tf.fieldKey === 'staff') return log.staff || '';
        if (tf.fieldKey === 'name') return log.state_name || '';
        return '';
      }
      default: return '';
    }
  }

  const sections = cfg.sections.filter((s) => s.hidden !== '1').map((s) => {
    const rows = [];
    (s.templateOptions || []).forEach((opt, oi) => {
      if (opt.hidden === '1' || !tplName[opt.templateid]) return;
      let list = formsByTpl[opt.templateid] || [];
      if (opt.keep === 'last' && list.length) list = [list[0]];
      list.forEach((f) => {
        const v = [];
        s.fields.forEach((fd, i) => { if (fd.pattern === 'custom') v[i] = value(f, (fd.templateFields || [])[oi], fd.format); });
        s.fields.forEach((fd, i) => { if (fd.pattern === 'formula') v[i] = formula(fd.formula, v); });
        s.fields.forEach((fd, i) => { if (v[i] === undefined) v[i] = ''; });
        const ind = (s.indicators || []).map((x) => (x.pattern === 'nbrows' ? 1 : x.pattern === 'linkedfield' ? v[x.linkedFieldIndex] : 0));
        const cust = (s.filters || []).map((x) => (x.pattern === 'workflow' ? workflowLabel(f) : x.pattern === 'custom' && x.templateFields ? value(f, x.templateFields[oi], x.format) : null));
        rows.push({ id: f.id, color: color(f), archived: !!f.is_archived, v, ind, cust });
      });
    });
    if (s.sortBy) {
      const keys = String(s.sortBy).split('|').map(Number).filter((n) => !Number.isNaN(n));
      rows.sort((a, b) => { for (const k of keys) { const c = String(a.v[k] ?? '').localeCompare(String(b.v[k] ?? ''), undefined, { numeric: true }); if (c) return c; } return 0; });
    }
    return {
      label: s.label, displayLabel: s.displayLabel === '1', displayTotalRow: s.displayTotalRow === '1', hideTable: s.hideTable === '1',
      fields: s.fields.map((f) => ({ label: f.label, format: f.format, hidden: f.hidden === '1', decimals: f.nbDecimalPlaces, width: f.width })),
      filters: (s.filters || []).filter((x) => x.hidden !== '1').map((x, i) => ({ i, label: x.label, pattern: x.pattern, index: x.linkedFieldIndex, range: x.isRange === '1', multi: x.isMultiValue === '1' })),
      indicators: (s.indicators || []).map((x) => ({ label: x.label, type: x.type, pattern: x.pattern, format: x.format, decimals: x.nbDecimalPlaces, color: x.color })),
      charts: (s.charts || []).filter((c) => c.hidden !== '1').map((c) => ({ label: c.label, type: c.chartType, stacked: c.isStacked === '1', values: c.valuesDisplay,
        x: c.xField?.pattern === 'linkedfield' ? c.xField.linkedFieldIndex : null, dateType: c.xField?.dateType,
        y: (c.yFields || []).map((y) => ({ label: y.label, pattern: y.pattern, index: y.linkedFieldIndex })) })),
      rows,
    };
  });
  return {
    board: { id: b.id, name: b.name }, title: gs.displayTitle === '1' ? (gs.title || b.name) : '',
    legend: gs.displayWorkflowLegend === '1' ? ['draft', 'wip', 'completed', 'missing'].map((k) => ws[k]).filter(Boolean) : [],
    sections,
  };
}
