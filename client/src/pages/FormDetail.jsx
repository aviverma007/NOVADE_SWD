import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../chrome.jsx';
import NvTable, { d8t } from '../components/NvTable.jsx';
import { downloadXlsx } from '../components/excel.js';
import { useApi } from '../hooks.js';
import { api, can, fmtDate, session } from '../api.js';
import { PageHead, Loading, ErrorBox, StatusPill } from '../components/ui.jsx';
import SignaturePad from '../components/SignaturePad.jsx';

const parseOptions = (s) => String(s || '').split('|').filter(Boolean).map((o) => {
  const i = o.indexOf(':');
  return i > 0 ? { value: o.slice(0, i), label: o.slice(i + 1) } : { value: o, label: o };
});
const TOGGLE = [{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }, { value: '2', label: 'N/A' }];
const NON_INPUT = new Set(['header', 'Header', 'label', 'button']);
const FILE_TYPES = new Set(['photo', 'signature', 'file', 'image']);
// a field is filled in one workflow step: no state_ids = by the raiser in draft
const inStep = (f, stateId) => (stateId ? `|${f.state_ids || ''}|`.includes(`|${stateId}|`) : !f.state_ids);

/* Novade stores date/datetime values as epoch milliseconds */
const pad = (x) => String(x).padStart(2, '0');
const toInput = (v, type) => {
  if (!v) return '';
  if (!/^\d{9,}$/.test(String(v))) return String(v);
  const d = new Date(Number(v));
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return type === 'datetime-local' ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
};
const fromInput = (s) => (s ? String(new Date(s).getTime()) : '');
const showDate = (v, t) => (/^\d{9,}$/.test(String(v)) ? new Date(Number(v)).toLocaleString('en-IN',
  t === 'date' ? { day: '2-digit', month: 'short', year: 'numeric' } : { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : v);

function LocalImg({ id, onRemove }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u;
    api(`/files/${id}`, { raw: true }).then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => u && URL.revokeObjectURL(u);
  }, [id]);
  return (
    <div className="thumb">
      {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a> : <div className="thumb-ph">…</div>}
      {onRemove && <button type="button" className="thumb-x" onClick={onRemove} title="Remove">✕</button>}
    </div>
  );
}

function Photos({ files, editable, novadeUrl, onUpload, onRemove }) {
  const remote = files.filter((f) => !f.is_local);
  return (
    <div className="photos">
      {files.filter((f) => f.is_local).map((f) => <LocalImg key={f.id} id={f.id} onRemove={editable ? () => onRemove(f.id) : null} />)}
      {remote.length > 0 && (
        <div className="remote-files">
          {remote.map((f) => <a key={f.id} href={`${novadeUrl}${f.id}`} target="_blank" rel="noreferrer" title="Opens on Novade (sign in there first)">📷 {f.name}</a>)}
        </div>
      )}
      {editable && (
        <label className="upload">
          <input type="file" accept="image/*" capture="environment" multiple onChange={(e) => { onUpload([...e.target.files]); e.target.value = ''; }} />
          + Add photo
        </label>
      )}
      {!files.length && !editable && <span className="muted">—</span>}
    </div>
  );
}

function SignatureImg({ formId, hid }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u;
    api(`/forms/${formId}/history/${hid}/signature`, { raw: true })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => u && URL.revokeObjectURL(u);
  }, [formId, hid]);
  return url ? <img className="sig" src={url} alt="signature" /> : null;
}

function Field({ f, value, editable, onChange, options, files, novadeUrl, onUpload, onRemove }) {
  const t = f.field_type || 'text';
  if (t === 'header' || t === 'Header') return <h3 className="field-header">{f.label}</h3>;
  if (t === 'label') return <div className="field-label-only">{f.label}</div>;
  if (t === 'button') return null;
  const label = <div className="field-label">{f.label}{f.is_mandatory ? <span className="req"> *</span> : null}</div>;
  let input;
  const opts = options || parseOptions(f.select_options);
  if (t === 'photo' || t === 'image' || t === 'file') {
    input = <Photos files={files} editable={editable} novadeUrl={novadeUrl} onUpload={(fl) => onUpload(f.name, fl)} onRemove={onRemove} />;
  } else if (t === 'signature') {
    input = files.length ? <Photos files={files} editable={false} novadeUrl={novadeUrl} /> : <div className="muted small">Signed in the approval step</div>;
  } else if (!editable || t === 'formula') {
    let shown = value;
    if (t === 'toggle') shown = TOGGLE.find((o) => o.value === String(value))?.label ?? value;
    else if (t === 'date' || t === 'datetime') shown = showDate(value, t);
    else if (t.startsWith('select')) {
      shown = String(value || '').split('|').map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ');
    }
    input = <div className="field-value">{shown || <span className="muted">—</span>}</div>;
  } else if (t === 'toggle') {
    input = (
      <div className="seg">
        {TOGGLE.map((o) => <button type="button" key={o.value} className={String(value) === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}>{o.label}</button>)}
      </div>
    );
  } else if (t === 'textarea') {
    input = <textarea rows={2} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  } else if (t === 'selectmulti') {
    const cur = new Set(String(value || '').split('|').filter(Boolean));
    input = (
      <div className="checks">
        {opts.map((o) => (
          <label key={o.value}><input type="checkbox" checked={cur.has(o.value)}
            onChange={(e) => { e.target.checked ? cur.add(o.value) : cur.delete(o.value); onChange([...cur].join('|')); }} /> {o.label}</label>
        ))}
      </div>
    );
  } else if (t.startsWith('select')) {
    input = (
      <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  } else {
    const type = { date: 'date', datetime: 'datetime-local', time: 'time', numeric: 'number' }[t] || 'text';
    input = (type === 'date' || type === 'datetime-local')
      ? <input type={type} value={toInput(value, type)} onChange={(e) => onChange(fromInput(e.target.value))} />
      : <input type={type} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  }
  return <div className={`field ${t === 'textarea' || t === 'photo' ? 'wide' : ''}`}>{label}{input}</div>;
}

const viewValue = (f, value, opts, files, novadeUrl) => {
  const t = f.field_type || 'text';
  if (FILE_TYPES.has(t)) return files.length ? <Photos files={files} editable={false} novadeUrl={novadeUrl} /> : '';
  if (t === 'toggle') { const v = String(value ?? ''); const lab = TOGGLE.find((o) => o.value === v)?.label; return lab ? <span className={`fv-chip v${v}`}>{lab}</span> : ''; }
  if (t === 'date' || t === 'datetime') return value ? showDate(value, t) : '';
  if (t.startsWith('select')) { const o = opts || parseOptions(f.select_options); return String(value || '').split('|').filter(Boolean).map((v) => o.find((x) => x.value === v)?.label ?? v).join(', '); }
  return value == null ? '' : String(value);
};

function FormDrawing({ unitId }) {
  const { data } = useApi(unitId ? `/units/${unitId}/tab/drawing` : null, [unitId]);
  const [z, setZ] = useState(1);
  const plan = data?.[0];
  return (
    <div className="unit-plan-wrap" style={{ marginLeft: 100 }}>
      <div className="zoom" style={{ left: -96 }}>
        <button className="zbtn" onClick={() => setZ((v) => Math.min(4, v + 0.25))}>+</button>
        <button className="zbtn" onClick={() => setZ((v) => Math.max(0.5, v - 0.25))}>−</button>
      </div>
      <div className="unit-plan" style={{ height: 560 }}>
        <div className="cap">{plan?.name || ''}</div>
        <div className="img" style={{ transform: `scale(${z})` }}>
          {plan?.local_path ? <LocalImg id={plan.plan_file_id} /> : <div className="ph">{plan?.plan_file_id ? 'Drawing not downloaded yet' : 'No drawing'}</div>}
        </div>
      </div>
    </div>
  );
}

export default function FormDetail() {
  const { id } = useParams();
  const { data, error, loading, reload } = useApi(`/forms/${id}`, [id]);
  const outlet = useOutletContext();
  useEffect(() => { outlet?.setProject(data?.form?.project_id); }, [data?.form?.project_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [vals, setVals] = useState({});
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState({ type: '', text: '' });
  const [mode, setMode] = useState('');      // '' | 'advance' | 'reject'
  const [sig, setSig] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [dyn, setDyn] = useState({});
  const saveRef = useRef(null);
  const [navOpen, setNavOpen] = useState(true);
  const role = session.user?.role;

  useEffect(() => { if (data) { setVals(data.values); setDyn(data.dynamic || {}); setDirty(false); } }, [data]);

  const form = data?.form;
  const nextState = useMemo(() => {
    if (!data) return null;
    return data.states.find((s) => s.status_no > Math.max(0, form.status_no)) || null;
  }, [data, form]);

  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const pr = sp.get('print');
  const tab = pr ? 'form' : (sp.get('tab') || 'form');
  const [closedSecs, setClosedSecs] = useState({});
  const logs = useApi(tab === 'logs' ? `/forms/${id}/logs` : null, [tab, id]);
  const duplicate = async () => {
    try { const r = await api(`/forms/${id}/duplicate`, { method: 'POST' }); nav(`/forms/${r.id}`); }
    catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const xlsxExport = async () => {
    try { const r = await api('/forms/export', { method: 'POST', body: { ids: [id] } }); await downloadXlsx(form?.form_no || 'form', r.sheets); }
    catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const printAs = (kind) => {
    setSp({ print: kind });
    setTimeout(() => { window.print(); setTimeout(() => setSp({}), 500); }, kind === 'att' ? 2500 : 600);
  };
  const assignUsers = async () => {
    const v = window.prompt('Users in charge (names, separated by |)', form?.users_in_charge || '');
    if (v == null) return;
    try { await api(`/forms/${id}/meta`, { method: 'PUT', body: { users_in_charge: v } }); reload(); setMsg({ type: 'ok', text: 'Users in charge updated' }); }
    catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const editMode = sp.get('edit') === '1';
  usePageChrome(editMode ? { onSave: async () => { await saveRef.current?.(); setSp({}); } } : {
    order: ['back', 'edit', 'export', 'extra'],
    back: true,
    tabs: [{ key: 'form', label: 'Form' }, { key: 'files', label: `Files${data?.files?.filter((x) => !x.field).length ? ` (${data.files.filter((x) => !x.field).length})` : ''}` }, { key: 'drawing', label: 'Drawing' }, { key: 'history', label: 'History' }, { key: 'logs', label: 'Logs' }],
    tab, onTab: (t) => setSp(t === 'form' ? {} : { tab: t }),
    onEdit: data?.permission?.allowed && form && !form.is_closed && !form.is_frozen ? () => setSp({ edit: '1' }) : null,
    onExport: [{ header: true, label: 'Export' },
      { label: 'Export Excel', icon: '▦', onClick: xlsxExport },
      { label: 'Export PDF', icon: '🖶', onClick: () => printAs('pdf') },
      { label: 'Export PDF with attachments', icon: '🖶', onClick: () => printAs('att') }],
    extra: can(role, 'contractor') ? [{ icon: '⧉', title: 'Duplicate', onClick: duplicate }] : [],
    more: [
      ...(data?.permission?.allowed && form && form.status_no > 0 && !form.is_closed ? [{ label: 'Send to Draft state', icon: '↩', onClick: () => setMode('reject') }] : []),
      { label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) },
      ...(can(role, 'engineer') ? [{ label: 'Reassign', icon: '👤', onClick: assignUsers }] : []),
    ],
  }, [tab, data, vals, role, editMode]);

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const isDraft = form.status_no <= 0;
  const allowed = !!data.permission?.allowed && can(role, 'contractor');
  const editable = allowed && !form.is_closed && !form.is_frozen;
  const canAdvance = allowed && !form.is_closed && !!nextState;
  const canReject = allowed && !isDraft && !form.is_closed;
  const fields = data.fields.filter((f) => showHidden || !f.is_hidden || vals[f.name]);

  const change = async (name, v) => {
    const next = { ...vals, [name]: v };
    setVals(next); setDirty(true);
    const deps = Object.entries(data.dynamicDepends || {}).filter(([, ref]) => ref === name).map(([k]) => k);
    if (deps.length) {
      deps.forEach((k) => { next[k] = ''; });
      setVals({ ...next });
      try { setDyn(await api(`/forms/${id}/options`, { method: 'POST', body: { values: next } })); } catch { /* keep old */ }
    }
  };
  const upload = async (field, list) => {
    setMsg({});
    try {
      for (const file of list) {
        const data64 = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
        await api(`/forms/${id}/files`, { method: 'POST', body: { field, name: file.name, mime: file.type, data: data64 } });
      }
      reload();
    } catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const removeFile = async (fid) => {
    try { await api(`/files/${fid}`, { method: 'DELETE' }); reload(); } catch (e) { setMsg({ type: 'error', text: e.message }); }
  };

  const save = async () => {
    setBusy(true); setMsg({});
    try {
      await api(`/forms/${id}/values`, { method: 'PUT', body: { values: vals } });
      setDirty(false); setMsg({ type: 'ok', text: 'Saved' });
    } catch (e) { setMsg({ type: 'error', text: e.message }); } finally { setBusy(false); }
  };

  saveRef.current = save;

  const act = async () => {
    setBusy(true); setMsg({});
    try {
      if (dirty) await api(`/forms/${id}/values`, { method: 'PUT', body: { values: vals } });
      if (mode === 'advance') await api(`/forms/${id}/advance`, { method: 'POST', body: { signature: sig, note } });
      else await api(`/forms/${id}/reject`, { method: 'POST', body: { note } });
      setMode(''); setSig(null); setNote('');
      setMsg({ type: 'ok', text: mode === 'advance' ? 'Done — moved to the next step' : 'Sent back to contractor' });
      reload();
    } catch (e) { setMsg({ type: 'error', text: e.message }); } finally { setBusy(false); }
  };

  // split fields into sections at each header (Novade "Sections Summary")
  const sections = [];
  fields.forEach((f) => {
    if (f.field_type === 'header' || f.field_type === 'Header' || !sections.length) sections.push({ title: f.field_type?.toLowerCase() === 'header' ? f.label : 'Details', key: f.id, items: [] });
    if (f.field_type?.toLowerCase() !== 'header') sections[sections.length - 1].items.push(f);
  });
  const answerable = data.fields.filter((f) => !['header', 'Header', 'label', 'button', 'formula'].includes(f.field_type) && !f.is_hidden);
  const answered = answerable.filter((f) => vals[f.name] != null && String(vals[f.name]).trim() !== '' || data.files.some((x) => x.field === f.name)).length;
  const fieldFiles = (name) => data.files.filter((x) => x.field === name);
  // Novade Sections Summary: per section, mandatory fields editable in the current step
  const sectionsSummary = [];
  { let cur = null; const isEmpty = (f) => (FILE_TYPES.has(f.field_type) ? !fieldFiles(f.name).length : vals[f.name] == null || String(vals[f.name]).trim() === '');
    data.fields.forEach((f) => {
      if ((f.field_type || '').toLowerCase() === 'header') { cur = { id: f.id, label: f.label, m: 0, c: 0, o: 0 }; sectionsSummary.push(cur); return; }
      if (!cur || f.is_hidden || !inStep(f, form.current_state_id) || NON_INPUT.has(f.field_type)) return;
      if (f.is_mandatory) { cur.m++; if (!isEmpty(f)) cur.c++; } else cur.o++;
    });
    sectionsSummary.forEach((s) => {
      if (!s.m) { s.status = s.o ? 'Optional' : ' '; s.color = '#8D8D8D'; }
      else if (s.m === s.c) { s.status = `Completed ${s.c}/${s.m}`; s.color = '#7EC141'; }
      else { s.status = `To Complete ${s.c}/${s.m}`; s.color = '#F47119'; }
    }); }

  return (
    <>
      <div className="nv-cap">{form.project_name}</div>
      <div className="fv-title">{form.template_name} {form.form_no} <StatusPill row={form} /></div>
      {msg.text && <div className={`alert ${msg.type}`}>{msg.text}</div>}

      {tab === 'form' && !editMode && <>
        {(canAdvance || canReject) && <div className="fv-actions">
          {canAdvance && <button className="nv-btn" onClick={() => setMode('advance')}>{form.next_action || (isDraft ? 'Submit' : 'Approve')}</button>}
          {canReject && <button className="nv-btn gray" onClick={() => setMode('reject')}>Reject</button>}
        </div>}
        <table className="fv-table"><tbody>
          <tr><td className="l">{data.zone3 || 'Plot'}</td><td><Link to={`/units/${form.unit_id}`}>Cluster {form.block} Floor {form.level} Plot {form.unit_name}</Link></td></tr>
          <tr><td className="l">Created by</td><td>{form.owner_name}{form.owner_company ? ` (${form.owner_company})` : ''} on {d8t(form.created_at)}</td></tr>
          {(() => { const out = []; let collapsed = false; let sk = null;
            data.fields.forEach((f) => {
              const tp = (f.field_type || '').toLowerCase();
              if (tp === 'header') { sk = f.id; collapsed = !!closedSecs[sk];
                out.push(<tr key={f.id} id={`sec-${f.id}`} className="fv-sec" onClick={() => setClosedSecs((c) => ({ ...c, [f.id]: !c[f.id] }))}><td colSpan={2}><span className="tri">{collapsed ? '▶' : '▼'}</span>{f.label}</td></tr>);
                return; }
              if (collapsed || tp === 'button' || (f.is_hidden && !vals[f.name])) return;
              const hasFiles = FILE_TYPES.has(f.field_type) && fieldFiles(f.name).length > 0;
              if (tp !== 'label' && !hasFiles && (vals[f.name] == null || String(vals[f.name]) === '')) return;
              if (tp === 'label') { out.push(<tr key={f.id}><td colSpan={2} className="fv-lab">{f.label}</td></tr>); return; }
              out.push(<tr key={f.id}><td className="l">{f.label}</td><td>{viewValue(f, vals[f.name], dyn[f.name], fieldFiles(f.name), data.novadeFileUrl)}</td></tr>);
            });
            return out; })()}
        </tbody></table>
        {navOpen && sectionsSummary.length > 0 && <div className="fv-nav">
          <div className="fv-nav-top"><span><span className="expand-link" onClick={() => setClosedSecs(Object.fromEntries(sectionsSummary.map((s) => [s.id, true])))}>Collapse All Sections</span> | <span className="expand-link" onClick={() => setClosedSecs({})}>Expand All Sections</span></span>
            <button onClick={() => setNavOpen(false)}>✕</button></div>
          <div className="fv-nav-title">Sections Summary <span title="Shows the mandatory fields that are completed in the current step">ⓘ</span></div>
          {sectionsSummary.map((s) => <div key={s.id} className="fv-nav-row" onClick={() => { setClosedSecs((c) => ({ ...c, [s.id]: false })); setTimeout(() => document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }}>
            <span>{s.label}</span><span style={{ color: s.color }}>{s.status}</span></div>)}
        </div>}
        {!navOpen && sectionsSummary.length > 0 && <button className="fv-nav-open" onClick={() => setNavOpen(true)}>☰</button>}
      </>}

      {tab === 'form' && editMode && <>
        <div className="small" style={{ margin: '6px 0' }}>
          <span className="expand-link" onClick={() => setClosedSecs(Object.fromEntries(sections.map((s) => [s.key, true])))}>Collapse All Sections</span> | <span className="expand-link" onClick={() => setClosedSecs({})}>Expand All Sections</span>
        </div>
        {sections.map((s) => (
          <section key={s.key} id={`sec-${s.key}`} className="card" style={{ marginBottom: 10 }}>
            <h3 className="field-header" style={{ borderTop: 0, marginTop: 0, paddingTop: 0, cursor: 'pointer' }} onClick={() => setClosedSecs((c) => ({ ...c, [s.key]: !c[s.key] }))}>{closedSecs[s.key] ? '▶' : '▼'} {s.title}</h3>
            {!closedSecs[s.key] && <div className="fields">
              {s.items.map((f) => (
                <Field key={f.id} f={f} value={vals[f.name]} editable={editable && inStep(f, form.current_state_id)}
                  onChange={(v) => change(f.name, v)} options={dyn[f.name]}
                  files={fieldFiles(f.name)} novadeUrl={data.novadeFileUrl}
                  onUpload={upload} onRemove={removeFile} />
              ))}
            </div>}
          </section>
        ))}
      </>}

      {(tab === 'files' || pr === 'att') && (() => {
        // Novade getFilesByFormStatusMap: form-level files grouped by the step they were uploaded in
        const own = data.files.filter((x) => !x.field);
        const steps = [...data.history].sort((a, b) => new Date(a.acted_at) - new Date(b.acted_at));
        const first = data.states.find((s) => s.status_no <= 0)?.name || 'Draft';
        const groups = {};
        own.forEach((x) => { let name = first; steps.forEach((h) => { if (new Date(h.acted_at) <= new Date(x.created_at)) name = h.state_name; }); (groups[name] = groups[name] || []).push(x); });
        return Object.entries(groups).map(([name, list]) => (
          <table key={name} className="nv-table" style={{ marginBottom: 14 }}>
            <thead><tr><th>{name}</th><th>Uploaded By</th><th>Date</th></tr></thead>
            <tbody>{list.map((x) => (
              <tr key={x.id} onClick={() => (x.is_local ? api(`/files/${x.id}`, { raw: true }).then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank')) : window.open(`${data.novadeFileUrl}${x.id}`, '_blank'))}>
                <td>{x.name}</td><td>{x.owner || ''}</td><td>{d8t(x.created_at)}</td></tr>))}</tbody>
          </table>)).concat(pr === 'att' ? [<div key="imgs" className="photo-grid" style={{ marginTop: 10 }}>{data.files.filter((x) => x.is_local && /^image\//.test(x.mime || 'image/')).map((x) => (
            <div key={x.id} className="photo-cell"><div className="im"><LocalImg id={x.id} /></div><label>{x.name}</label></div>))}</div>] : []);
      })()}

      {tab === 'drawing' && <FormDrawing unitId={form.unit_id} />}

      {pr && <div className="dv-sec" style={{ marginTop: 18 }}>History</div>}
      {(tab === 'history' || pr) && <table className="fv-table"><tbody>
        <tr><td className="l">Created by</td><td><span className="lnk">{form.owner_name}</span>{form.owner_company ? ` (${form.owner_company})` : ''} on {d8t(form.created_at)}</td></tr>
        {data.history.map((h) => {
          const rejected = h.action === 'reject';
          const sentBack = /^sent to /i.test(h.state_name || '');
          return [
            <tr key={`${h.id}a`}><td className="l">{rejected ? 'Rejected by' : `${h.state_name} by`}</td><td><span className="lnk">{h.staff}</span>{h.staff_company ? ` (${h.staff_company})` : ''} on {d8t(h.acted_at)}</td></tr>,
            h.has_signature ? <tr key={`${h.id}s`}><td className="l">Signature</td><td><SignatureImg formId={id} hid={h.id} /></td></tr> : null,
            h.note ? <tr key={`${h.id}n`}><td className="l">{rejected || sentBack ? 'Reason' : 'Note'}</td><td>{h.note}</td></tr> : null,
          ];
        })}
        {data.nextSteps?.length > 0 && <>
          <tr className="fv-sec"><td colSpan={2}>Next Steps</td></tr>
          {data.nextSteps.map((s, i) => <tr key={`ns${i}`}><td className="l">{s.action}</td><td>{s.people}</td></tr>)}
        </>}
      </tbody></table>}

      {tab === 'logs' && <NvTable onPage={() => {}} rows={logs.data} total={logs.data?.length} rowKey="id"
        columns={[{ key: 'created_at', label: 'Date', render: (r) => d8t(r.created_at) }, { key: 'username', label: 'Username' }, { key: 'field', label: 'Field' }, { key: 'old_value', label: 'Old Value' }, { key: 'new_value', label: 'New Value' }]} />}

      {mode && (
        <div className="modal-bg" onClick={() => !busy && setMode('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{mode === 'advance' ? (isDraft ? 'Submit form' : 'Approve form') : 'Send to Draft state'}</h2>
            {mode === 'advance' && nextState && <p className="muted">Moves to <b>{nextState.name}</b>{nextState.next_action ? `, then waits for ${nextState.next_action}` : ' (final step)'}.</p>}
            <label>Comment{mode === 'reject' && <span className="req"> *</span>}
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'reject' ? 'What needs to be corrected?' : 'Optional'} />
            </label>
            {mode === 'advance' && <><div className="field-label">Signature{nextState?.requires_signature ? <span className="req"> *</span> : ''}</div><SignaturePad onChange={setSig} /></>}
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => setMode('')}>Cancel</button>
              <button className={`btn ${mode === 'reject' ? 'danger' : 'primary'}`} disabled={busy} onClick={act}>{busy ? 'Working…' : mode === 'reject' ? 'Send back' : isDraft ? 'Submit' : 'Approve'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
