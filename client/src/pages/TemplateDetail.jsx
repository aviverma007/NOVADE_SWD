import { useParams } from 'react-router-dom';
import { useApi } from '../hooks.js';
import { PageHead, Loading, ErrorBox } from '../components/ui.jsx';

export default function TemplateDetail() {
  const { id } = useParams();
  const { data, error, loading } = useApi(`/templates/${id}`, [id]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const { template: t, fields, states } = data;
  return (
    <>
      <PageHead title={t.name} sub={`${t.group_name || ''} · prefix ${t.prefix || '—'} · ${t.counter} issued`}
        crumbs={[{ label: 'Templates' }, { label: t.name }]} />
      <div className="grid-2 wide-left">
        <section className="card">
          <h2>Fields ({fields.length})</h2>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>Key</th><th>Label</th><th>Type</th><th>Options</th><th>Flags</th></tr></thead>
            <tbody>
              {fields.map((f) => (
                <tr key={f.id} className={f.field_type === 'header' ? 'row-head' : ''}>
                  <td className="muted">{f.rank_no}</td><td className="mono">{f.name}</td><td>{f.label}</td>
                  <td><span className="pill grey sm">{f.field_type}</span></td>
                  <td className="small muted">{(f.select_options || '').split('|').slice(0, 4).join(', ')}</td>
                  <td className="small">{f.is_mandatory ? 'required ' : ''}{f.is_hidden ? 'hidden' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Approval workflow</h2>
          <ol className="steps">
            {states.map((s) => (
              <li key={s.id} className="done">
                <div className="step-name">{s.status_no}. {s.name}</div>
                {s.next_action && <div className="muted small">then: {s.next_action}</div>}
                {s.requires_signature ? <div className="small">✍ signature required</div> : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
