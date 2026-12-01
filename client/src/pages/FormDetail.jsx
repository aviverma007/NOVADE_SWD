import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePageChrome } from '../chrome.jsx';
import NvTable, { d8t, exportCsv } from '../components/NvTable.jsx';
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
  const role = session.user?.role;

  useEffect(() => { if (data) { setVals(data.values); setDyn(data.dynamic || {}); setDirty(false); } }, [data]);

  const form = data?.form;
  const nextState = useMemo(() => {
    if (!data) return null;
    return data.states.find((s) => s.status_no > Math.max(0, form.status_no)) || null;
  }, [data, form]);

  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'form';
  const [closedSecs, setClosedSecs] = useState({});
  const logs = useApi(tab === 'logs' ? `/forms/${id}/logs` : null, [tab, id]);
  const duplicate = async () => {
    try { const r = await api(`/forms/${id}/duplicate`, { method: 'POST' }); nav(`/forms/${r.id}`); }
    catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const csvExport = () => exportCsv(`${form?.form_no || 'form'}`, [{ key: 'label', label: 'Field' }, { key: 'value', label: 'Value' }],
    (data?.fields || []).filter((f) => !['header', 'Header', 'button'].includes(f.field_type)).map((f) => ({ label: f.label, value: vals[f.name] ?? '' })));
  const assignUsers = async () => {
    const v = window.prompt('Users in charge (names, separated by |)', form?.users_in_charge || '');
    if (v == null) return;
    try { await api(`/forms/${id}/meta`, { method: 'PUT', body: { users_in_charge: v } }); reload(); setMsg({ type: 'ok', text: 'Users in charge updated' }); }
    catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  usePageChrome({
    tabs: [{ key: 'form', label: 'Form' }, { key: 'files', label: 'Files' }, { key: 'drawing', label: 'Drawing' }, { key: 'history', label: 'History' }, { key: 'logs', label: 'Logs' }],
    tab, onTab: (t) => setSp(t === 'form' ? {} : { tab: t }),
    onExport: [{ header: true, label: 'Export' }, { label: 'PDF', icon: '🖶', onClick: () => { setSp({}); setTimeout(() => window.print(), 300); } }, { label: 'Excel (CSV)', icon: '⇩', onClick: csvExport }],
    extra: [
      ...(data?.permission?.allowed && form && !form.is_closed ? [{ icon: '✎', title: 'Edit', onClick: () => { setSp({}); setTimeout(() => document.querySelector('.fields input, .fields textarea, .fields select')?.focus(), 200); } }] : []),
      ...(can(role, 'contractor') ? [{ icon: '⧉', title: 'Duplicate', onClick: duplicate }] : []),
    ],
    more: [
      ...(data?.permission?.allowed && form && form.status_no > 0 && !form.is_closed ? [{ label: 'Send to Draft state', icon: '↩', onClick: () => setMode('reject') }] : []),
      { label: 'Copy link', icon: '🔗', onClick: () => navigator.clipboard?.writeText(window.location.href) },
      ...(can(role, 'engineer') ? [{ label: 'Assign users in charge', icon: '👤', onClick: assignUsers }, { label: 'Manage subcon viewers', icon: '👥', onClick: () => nav('/admin') }] : []),
    ],
  }, [tab, data, vals, role]);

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

  return (
    <>
      <div className="nv-cap">{form.project_name}</div>
      <div className="nv-title" style={{ fontSize: 19 }}>{form.template_name} <span className="muted">{form.form_no}</span> <StatusPill row={form} /></div>
      {msg.text && <div className={`alert ${msg.type}`}>{msg.text}</div>}

      {tab === 'form' && <>
        <div className="small" style={{ margin: '6px 0' }}>
          <span className="expand-link" onClick={() => setClosedSecs(Object.fromEntries(sections.map((s) => [s.key, true])))}>Collapse All Sections</span> | <span className="expand-link" onClick={() => setClosedSecs({})}>Expand All Sections</span>
        </div>
        <div className="grid-2 wide-left">
          <div>
            <div className="nv-card" style={{ marginBottom: 12 }}>
              <div className="ar-label">Sections Summary ⓘ</div>
              {sections.map((s) => <div key={s.key} className="small"><span className="expand-link" onClick={() => { setClosedSecs((c) => ({ ...c, [s.key]: false })); document.getElementById(`sec-${s.key}`)?.scrollIntoView({ behavior: 'smooth' }); }}>{s.title}</span></div>)}
              <div className="small" style={{ marginTop: 8 }}><b>Completed {answered}/{answerable.length}</b></div>
              {(canAdvance || canReject) && <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                {canAdvance && <button className="btn primary sm" onClick={() => setMode('advance')}>{isDraft ? 'Submit' : 'Approve'}</button>}
                {canReject && <button className="btn danger sm" onClick={() => setMode('reject')}>Send back</button>}
              </div>}
              <div className="small muted" style={{ marginTop: 6 }}>Plot Cluster {form.block} Floor {form.level || '—'} Plot <Link to={`/units/${form.unit_id}`}>{form.unit_name}</Link></div>
              <div className="small muted">Created by {form.owner_name}{form.owner_company && form.owner_company !== form.owner_name ? ` (${form.owner_company})` : ''} on {d8t(form.created_at)}</div>
            </div>
            <label className="small muted toggle-hidden"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden fields</label>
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
            {(editable || canAdvance || canReject) && (
              <div className="action-bar">
                {editable && <button className="btn" disabled={!dirty || busy} onClick={save}>Save</button>}
                {canReject && <button className="btn danger" onClick={() => setMode('reject')}>Send back</button>}
                {canAdvance && <button className="btn primary" onClick={() => setMode('advance')}>{isDraft ? 'Submit' : 'Approve'}{nextState ? ` → ${nextState.name}` : ''}</button>}
              </div>
            )}
          </div>
          <div>
            {!form.is_closed && form.status_no > 0 && (
              <section className={`card ${allowed ? 'your-turn' : ''}`}>
                <h2>{allowed ? 'Your turn to act' : 'Waiting for'}</h2>
                <div className="muted small" style={{ marginBottom: 8 }}>{form.next_action}</div>
                {data.approvers.length === 0 ? <div className="small">Any engineer</div> : (
                  <div className="chips">{data.approvers.map((a) => <span key={a.kind + a.value} className="chip">{a.kind === 'initiator' ? 'Whoever raised the form' : a.label}{a.kind === 'group' ? <b>{a.members}</b> : null}</span>)}</div>
                )}
              </section>
            )}
            <section className="card">
              <h2>Approval workflow</h2>
              <ol className="steps">
                {data.states.map((s) => (
                  <li key={s.id} className={`${form.status_no >= s.status_no && form.status_no > 0 ? 'done' : ''} ${form.status_no === s.status_no ? 'cur' : ''}`}>
                    <div className="step-name">{s.name}</div>{s.next_action && <div className="muted small">then: {s.next_action}</div>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      </>}

      {tab === 'files' && <>
        <h3>Files</h3>
        {data.files.length === 0 ? <div className="nv-empty">No files</div> : <div className="photos">
          {data.files.map((x) => x.is_local ? <LocalImg key={x.id} id={x.id} /> : <a key={x.id} className="chip" href={`${data.novadeFileUrl}${x.id}`} target="_blank" rel="noreferrer">📷 {x.name}</a>)}
        </div>}
      </>}

      {tab === 'drawing' && <div className="nv-card"><b>{form.unit_name}</b><div className="muted small">The unit drawing is shown on the unit's Drawing tab.</div>
        <Link className="btn sm" style={{ marginTop: 8, display: 'inline-block' }} to={`/units/${form.unit_id}?tab=drawing`}>Open drawing</Link></div>}

      {tab === 'history' && <div className="nv-card">
        <div className="small" style={{ marginBottom: 8 }}>Created by {form.owner_name} ({form.owner_company || form.owner_name}) on {d8t(form.created_at)}</div>
        <ul className="history">
          {data.history.map((h) => (
            <li key={h.id} className={h.action === 'reject' ? 'rej' : ''}>
              <div className="small"><b>{h.state_name}</b> by {h.staff} on {d8t(h.acted_at)}</div>
              {h.note && <div className="note">{h.note}</div>}
              {h.has_signature ? <><div className="muted small">Signature</div><SignatureImg formId={id} hid={h.id} /></> : null}
            </li>
          ))}
        </ul>
      </div>}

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
