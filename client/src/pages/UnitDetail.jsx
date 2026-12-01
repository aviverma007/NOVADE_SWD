import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useApi } from '../hooks.js';
import { api, can, fmtDate, session } from '../api.js';
import { PageHead, Loading, ErrorBox, StatusPill, Empty, Kpi } from '../components/ui.jsx';

export default function UnitDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error, loading } = useApi(`/units/${id}`, [id]);
  const outlet = useOutletContext();
  useEffect(() => { outlet?.setProject(data?.unit?.project_id); }, [data?.unit?.project_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tpl, setTpl] = useState('');
  const [err, setErr] = useState('');
  const role = session.user?.role;

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const { unit, forms, templates, locations } = data;
  const closed = forms.filter((f) => f.is_closed).length;
  const pending = forms.filter((f) => f.status_no > 0 && !f.is_closed).length;

  const create = async () => {
    setErr('');
    try {
      const r = await api('/forms', { method: 'POST', body: { template_id: tpl, unit_id: unit.id } });
      nav(`/forms/${r.id}`);
    } catch (e) { setErr(e.message); }
  };

  return (
    <>
      <PageHead title={unit.name} sub={`${unit.block || ''} · Level ${unit.level || '—'} · ${unit.unit_type || ''}`}
        crumbs={[{ label: unit.project_name, to: `/p/${unit.project_id}` }, { label: 'Units', to: `/p/${unit.project_id}/units` }, { label: unit.name }]} />

      <div className="kpis">
        <Kpi label="Forms" value={forms.length} />
        <Kpi label="Pending" value={pending} tone="amber" />
        <Kpi label="Closed" value={closed} tone="green" />
        <Kpi label="Defects (archived)" value={unit.defects_archived} tone="red" hint={`${unit.cases_archived} cases`} />
        {unit.status_name && <Kpi label="Unit status" value={<span style={{ color: unit.status_color }}>{unit.status_name}</span>} />}
      </div>

      <div className="grid-2 wide-left">
        <section className="card">
          <h2>Forms on this unit</h2>
          {forms.length === 0 ? <Empty text="No forms raised on this unit yet." /> : (
            <table className="tbl">
              <thead><tr><th>No.</th><th>Checklist</th><th>Status</th><th>Raised by</th><th>Updated</th></tr></thead>
              <tbody>
                {forms.map((f) => (
                  <tr key={f.id}>
                    <td><Link to={`/forms/${f.id}`}><b>{f.form_no || '—'}</b></Link></td>
                    <td>{f.template_name}<div className="muted small">{f.template_group}</div></td>
                    <td><StatusPill row={f} /></td>
                    <td className="small">{f.owner_company || f.owner_name}</td>
                    <td className="small">{fmtDate(f.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <div>
          {can(role, 'contractor') && (
            <section className="card">
              <h2>Raise a new form</h2>
              {templates.length === 0 ? <Empty text="No checklists are linked to this unit type." /> : (
                <>
                  <select className="full" value={tpl} onChange={(e) => setTpl(e.target.value)}>
                    <option value="">Choose a checklist…</option>
                    {templates.map((t) => <option key={`${t.id}${t.kind}`} value={t.id}>{t.group_name ? `${t.group_name} — ` : ''}{t.name}</option>)}
                  </select>
                  <ErrorBox error={err} />
                  <button className="btn primary full" disabled={!tpl} onClick={create} style={{ marginTop: 10 }}>Create draft</button>
                </>
              )}
            </section>
          )}
          <section className="card">
            <h2>Details</h2>
            <dl className="dl">
              <dt>Project</dt><dd>{unit.project_name}</dd>
              <dt>Block</dt><dd>{unit.block || '—'}</dd>
              <dt>Level</dt><dd>{unit.level || '—'}</dd>
              <dt>Unit type</dt><dd>{unit.unit_type || '—'}</dd>
              <dt>Reference</dt><dd>{unit.ref || '—'}</dd>
              <dt>Handover</dt><dd>{fmtDate(unit.handover_date)}</dd>
            </dl>
            {locations.length > 0 && <>
              <h3>Locations</h3>
              <div className="chips">{locations.map((l) => <span className="chip" key={l.id}>{l.name}</span>)}</div>
            </>}
          </section>
        </div>
      </div>
    </>
  );
}
