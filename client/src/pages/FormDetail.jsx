import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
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

  return (
    <>
      <PageHead title={form.form_no || 'Form'} sub={form.template_name}
        crumbs={[{ label: form.project_name, to: `/p/${form.project_id}` }, { label: 'Forms', to: `/p/${form.project_id}/forms` }, { label: form.form_no || id }]}
        actions={<>
          {editable && <button className="btn" disabled={!dirty || busy} onClick={save}>Save</button>}
          {canReject && <button className="btn danger" onClick={() => setMode('reject')}>Send back</button>}
          {canAdvance && <button className="btn primary" onClick={() => setMode('advance')}>{isDraft ? 'Submit' : 'Approve'}</button>}
        </>} />

      {msg.text && <div className={`alert ${msg.type}`}>{msg.text}</div>}

      <div className="grid-2 wide-left">
        <section className="card">
          <div className="form-meta">
            <div><span className="muted small">Status</span><StatusPill row={form} /></div>
            <div><span className="muted small">Unit</span><Link to={`/units/${form.unit_id}`}>{form.unit_name}</Link> <span className="muted small">{[form.block, form.level].filter(Boolean).join(' · ')}</span></div>
            <div><span className="muted small">Raised by</span>{form.owner_company || form.owner_name}</div>
            <div><span className="muted small">Raised on</span>{fmtDate(form.created_at, true)}</div>
          </div>
          <label className="small muted toggle-hidden"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden fields</label>
          <div className="fields">
            {fields.map((f) => (
              <Field key={f.id} f={f} value={vals[f.name]} editable={editable && inStep(f, form.current_state_id)}
                onChange={(v) => change(f.name, v)} options={dyn[f.name]}
                files={data.files.filter((x) => x.field === f.name)} novadeUrl={data.novadeFileUrl}
                onUpload={upload} onRemove={removeFile} />
            ))}
          </div>
          {data.files.some((x) => !x.field) && <>
            <h3>Attachments</h3>
            <ul className="files">{data.files.filter((x) => !x.field).map((x) => <li key={x.id}>{x.name} <span className="muted small">{x.mime} · {fmtDate(x.created_at)}</span></li>)}</ul>
          </>}
        </section>

        <div>
          {!form.is_closed && form.status_no > 0 && (
            <section className={`card ${allowed ? 'your-turn' : ''}`}>
              <h2>{allowed ? 'Your turn to act' : 'Waiting for'}</h2>
              <div className="muted small" style={{ marginBottom: 8 }}>{form.next_action}</div>
              {data.approvers.length === 0 ? <div className="small">Any engineer</div> : (
                <div className="chips">
                  {data.approvers.map((a) => (
                    <span key={a.kind + a.value} className="chip" title={a.kind}>
                      {a.kind === 'initiator' ? 'Whoever raised the form' : a.label}{a.kind === 'group' ? <b>{a.members}</b> : null}
                    </span>
                  ))}
                </div>
              )}
              {!allowed && data.permission?.reason && <div className="muted small" style={{ marginTop: 8 }}>You can view this form but not act on this step.</div>}
            </section>
          )}
          <section className="card">
            <h2>Approval workflow</h2>
            <ol className="steps">
              {data.states.map((s) => {
                const done = form.status_no >= s.status_no && form.status_no > 0;
                const cur = form.status_no === s.status_no;
                return (
                  <li key={s.id} className={`${done ? 'done' : ''} ${cur ? 'cur' : ''}`}>
                    <div className="step-name">{s.name}</div>
                    {s.next_action && <div className="muted small">then: {s.next_action}</div>}
                  </li>
                );
              })}
            </ol>
          </section>
          <section className="card">
            <h2>History</h2>
            {data.history.length === 0 ? <div className="muted">No actions yet.</div> : (
              <ul className="history">
                {data.history.map((h) => (
                  <li key={h.id} className={h.action === 'reject' ? 'rej' : ''}>
                    <div className="h-top"><b>{h.state_name}</b><span className="muted small">{fmtDate(h.acted_at, true)}</span></div>
                    <div className="small">{h.staff}</div>
                    {h.note && <div className="note">{h.note}</div>}
                    {h.has_signature ? <SignatureImg formId={id} hid={h.id} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {mode && (
        <div className="modal-bg" onClick={() => !busy && setMode('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{mode === 'advance' ? (isDraft ? 'Submit form' : 'Approve form') : 'Send back to contractor'}</h2>
            {mode === 'advance' && nextState && <p className="muted">Moves to <b>{nextState.name}</b>{nextState.next_action ? `, then waits for ${nextState.next_action}` : ' (final step)'}.</p>}
            <label>Comment{mode === 'reject' && <span className="req"> *</span>}
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'reject' ? 'What needs to be corrected?' : 'Optional'} />
            </label>
            {mode === 'advance' && <>
              <div className="field-label">Signature{nextState?.requires_signature ? <span className="req"> *</span> : ''}</div>
              <SignaturePad onChange={setSig} />
            </>}
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => setMode('')}>Cancel</button>
              <button className={`btn ${mode === 'reject' ? 'danger' : 'primary'}`} disabled={busy} onClick={act}>
                {busy ? 'Working…' : mode === 'reject' ? 'Send back' : isDraft ? 'Submit' : 'Approve'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
