/* Shared Novade model: status codes, colours, labels, project data loading and a page builder
   that produces the same building blocks Novade screens are made of (section headers, number
   boxes, charts, tables, toggles). The client renders these blocks with Novade's layout. */
import { q } from '../db.js';

export const ST = { NEW: 1, WIP: 2, REOPEN: 3, RECTIFIED: 4, COMPLETED: 5, CLOSED: 7, REJECTED: 8, PENDINGSTART: 9, INCONSISTENT: 98 };
export const HANDOVER = 2;
export const DAY = 86400000;
export const C = {
  BLUE: '#2768AF', GREEN: '#7EC141', YELLOW: '#EAA60F', ORANGE: '#F47119', RED: '#E54D39', BLUEGRAY: '#647E9B',
  GRAY: '#8D8D8D', CHARTREUSE: '#C0C900', DARKGRAY: '#636363', LIGHTGRAY: '#BFBFBF', BORDEAUX: '#C73826',
};
export const STATUS_LABEL = { 1: 'New', 2: 'WIP', 3: 'Reopen', 4: 'Rectified', 5: 'Completed', 7: 'Closed', 8: 'Rejected', 9: 'Pending Start' };

export function statusColor(status, startdate) {
  if (status === ST.NEW) return C.ORANGE;
  if (status === ST.PENDINGSTART) return C.BLUEGRAY;
  if (status === ST.WIP) return startdate && startdate > Date.now() ? C.BLUEGRAY : C.YELLOW;
  if (status === ST.RECTIFIED) return C.CHARTREUSE;
  if (status === ST.COMPLETED) return C.GREEN;
  if (status === ST.CLOSED) return C.DARKGRAY;
  if (status === ST.REJECTED) return C.BORDEAUX;
  return '';
}
export function statusLabel(status, startdate) {
  if (status === ST.WIP && startdate && startdate > Date.now()) return 'Pending Start';
  return STATUS_LABEL[status] || 'Error';
}

const ms = (d) => (d ? new Date(d).getTime() : 0);
export const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const addDays = (t, n) => t + n * DAY;
export const round2 = (x) => Math.round(x * 100) / 100;
export const fmtDate = (t) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
export const weekStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); const wd = (d.getDay() + 6) % 7; return d.getTime() - wd * DAY; };

/* project + options exactly as Novade reads them (getAppOption / getProjOption) */
export async function loadProject(id) {
  const [p] = await q('SELECT id, name, phase, cover_file_id, options_json FROM nv.projects WHERE id=@id', { id });
  if (!p) return null;
  let o = {}; try { o = JSON.parse(p.options_json || '{}'); } catch { /* ignore */ }
  const app = o.novadetrack || {};
  const opt = (k, def) => (app[k] !== undefined && app[k] !== '' ? String(app[k]) : def);
  const zone = (k, def) => o[k] || def;
  const zone3 = zone('zone3', 'Unit');
  return {
    id: p.id, name: p.name, phase: p.phase || 0, fileid: p.cover_file_id, opt,
    zone1: zone('zone1', 'Block'), zone2: zone('zone2', 'Level'), zone3, zone3Plural: o.zone3Plural || zone3 || 'Units',
    useCases: opt('useCases', '1') === '1', useRectified: opt('useRectified', '0') === '1',
    canClose: (p.phase || 0) >= HANDOVER,
    utabs: opt('utabs', 'D|P|F|I').split('|'),
  };
}

/* getProjectData(projectid, block, level, …, includeArchive=true): cases, defects, units, common areas */
export async function loadProjectData(project, { block, level, includeArchive = true } = {}) {
  const id = project.id;
  const [cases, defects, units, comments] = await Promise.all([
    q(`SELECT id, project_id, unit_id, name, ref, status, company_id, owner, created_at, confirmed_at, confirmed_by, start_date, target_date,
              completed_at, completed_by, closed_at, closed_by, requested_at, is_archived, tags, extra_json FROM nv.cases WHERE project_id=@id ${includeArchive ? '' : 'AND is_archived=0'}`, { id }),
    q(`SELECT id, project_id, unit_id, case_id, number, name, status, priority, location, type, subtype, description, contractor_id, owner, lodged_by,
              created_at, confirmed_at, confirmed_by, target_date, rectified_at, completed_at, completed_by, closed_at, closed_by, rejected_at,
              is_archived, tags, extra_json FROM nv.defects WHERE project_id=@id ${includeArchive ? '' : 'AND is_archived=0'}`, { id }),
    q(`SELECT u.id, u.name, u.block, u.level, u.rank_no, u.ref, u.unit_type_id, u.status_id, u.handover_date, u.defects_archived, u.cases_archived,
              u.rejected_archived, u.high_prio_archived, u.options_json, ut.name AS unit_type
       FROM nv.units u LEFT JOIN nv.unit_types ut ON ut.id=u.unit_type_id WHERE u.project_id=@id`, { id }),
    q('SELECT case_id, defect_id, type FROM nv.comments WHERE project_id=@id AND type IS NOT NULL', { id }),
  ]);
  const ex = (x) => { try { return JSON.parse(x.extra_json || '{}'); } catch { return {}; } };
  const C2 = cases.map((c) => { const e = ex(c); return {
    id: c.id, projectid: c.project_id, unitid: c.unit_id, name: c.name || '', ref: c.ref, status: c.status, companyid: c.company_id,
    owner: c.owner, date: ms(c.created_at), confirmationdate: ms(c.confirmed_at), confirmedby: c.confirmed_by, startdate: ms(c.start_date),
    targetdate: ms(c.target_date), completiondate: ms(c.completed_at), completedby: c.completed_by, closingdate: ms(c.closed_at),
    closedby: c.closed_by, requestdate: ms(c.requested_at), request: Number(e.request || 0), delay: c.tags || e.delay || '', archived: !!c.is_archived }; });
  const D2 = defects.map((d) => { const e = ex(d); return {
    id: d.id, projectid: d.project_id, unitid: d.unit_id, caseid: d.case_id || '', number: d.number, name: d.name, status: d.status,
    priority: d.priority || 0, location: d.location, type: d.type || '', subtype: d.subtype || '', description: d.description,
    contractorid: d.contractor_id || '', owner: d.owner, lodgedby: d.lodged_by, date: ms(d.created_at), confirmationdate: ms(d.confirmed_at),
    confirmedby: d.confirmed_by, targetdate: ms(d.target_date), rectifieddate: ms(d.rectified_at), completiondate: ms(d.completed_at),
    completedby: d.completed_by, closingdate: ms(d.closed_at), closedby: d.closed_by, rejecteddate: ms(d.rejected_at), delay: d.tags || e.delay || '',
    archived: !!d.is_archived }; });
  let U = units.map((u) => ({ id: u.id, name: u.name, rank: u.rank_no || 0, ref: u.ref || '', tags: (() => { try { return (JSON.parse(u.options_json || '{}').tags || ''); } catch { return ''; } })(), block: u.block || '', level: u.level || '', typeid: u.unit_type_id, unit_type: u.unit_type,
    statusid: u.status_id || '', handoverdate: ms(u.handover_date), defectsarch: u.defects_archived || 0, casesarch: u.cases_archived || 0,
    rejectedarch: u.rejected_archived || 0, highprioarch: u.high_prio_archived || 0 }));
  if (block) { const b = block.split('|'); U = U.filter((u) => b.includes(u.block)); }
  if (level) { const l = level.split('|'); U = U.filter((u) => l.includes(u.level)); }
  const inUnits = new Set(U.map((u) => u.id));
  const isCommon = (u) => u.typeid === 'common' || (u.unit_type || '').toLowerCase().startsWith('common_');
  const data = {
    project, cases: C2.filter((c) => inUnits.has(c.unitid)).sort((a, b) => b.date - a.date),
    defects: D2.filter((d) => inUnits.has(d.unitid)).sort((a, b) => b.date - a.date),
    units: U.filter((u) => !isCommon(u)), commonareas: U.filter(isCommon), allUnits: U, comments,
    phase: project.phase,
  };
  data.casesJI = data.cases.filter((c) => c.status === ST.NEW && c.request === 1 && !c.confirmationdate);
  data.casesCI = data.cases.filter((c) => c.status === ST.COMPLETED && !c.closingdate);
  data.unitIdsPb = [];
  if (!project.useCases && !project.opt('defectCounter', '')) {
    const m = {};
    data.defects.forEach((d) => { if (!d.number) return; m[d.unitid] = m[d.unitid] || new Set();
      if (m[d.unitid].has(d.number) && !data.unitIdsPb.includes(d.unitid)) data.unitIdsPb.push(d.unitid); m[d.unitid].add(d.number); });
  }
  return data;
}

/* Page builder — same building blocks as Novade's List / NovadeChart / Layout */
export class Page {
  constructor() { this.blocks = []; this.cur = this.blocks; }
  title(cap, title, extra) { this.cur.push({ t: 'title', cap, title, ...extra }); return this; }
  header(text) { this.cur.push({ t: 'header', text }); return this; }
  box(label, value, link, color) { this.cur.push({ t: 'box', label, value, link, color }); return this; }
  chart(c) { this.cur.push({ t: 'chart', ...c }); return this; }
  image(src, height = 350) { this.cur.push({ t: 'image', src, height }); return this; }
  text(html) { this.cur.push({ t: 'text', html }); return this; }
  note(text) { this.cur.push({ t: 'note', text }); return this; }
  table(columns, rows, extra) { this.cur.push({ t: 'table', columns, rows, ...extra }); return this; }
  toggle(id, value, options) { this.cur.push({ t: 'toggle', id, value, options }); return this; }
  checks(items) { this.cur.push({ t: 'checks', items }); return this; }
  empty(text) { this.cur.push({ t: 'empty', text }); return this; }
  cols(left, right) {   // Layout.firstColumn / secondColumn
    const L = new Page(); const R = new Page(); left(L); right(R);
    this.cur.push({ t: 'cols', left: L.blocks, right: R.blocks }); return this;
  }
  json(extra = {}) { return { blocks: this.blocks, ...extra }; }
}

/* NovadeProjectUtils.sortUnits: rank, then block / level / name naturally */
export const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' });
export function sortUnits(units) {
  return units.sort((a, b) => (a.rank - b.rank) || natural(a.block, b.block) || natural(a.level, b.level) || natural(a.name, b.name));
}
