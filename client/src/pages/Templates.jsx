import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi } from '../hooks.js';
import { n, qs } from '../api.js';
import { PageHead, Loading, ErrorBox } from '../components/ui.jsx';

export default function Templates() {
  const { pid } = useParams();
  const [filter, setFilter] = useState('');
  const head = useApi(`/projects/${pid}`, [pid]);
  const { data, error, loading } = useApi(`/templates${qs({ project: pid })}`, [pid]);
  const groups = useMemo(() => {
    const m = new Map();
    (data || []).filter((t) => t.name.toLowerCase().includes(filter.toLowerCase())).forEach((t) => {
      const g = t.group_name || '(ungrouped)';
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(t);
    });
    return [...m.entries()];
  }, [data, filter]);

  return (
    <>
      <PageHead title="Checklist templates" sub="Form designs with their fields and approval workflow"
        crumbs={[{ label: 'Projects', to: '/' }, { label: head.data?.project.name || pid, to: `/p/${pid}` }, { label: 'Templates' }]} />
      <div className="filters"><input placeholder="Filter templates…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : groups.map(([g, list]) => (
        <section className="card" key={g}>
          <h2>{g} <span className="muted small">{list.length}</span></h2>
          <table className="tbl compact">
            <thead><tr><th>Template</th><th>Prefix</th><th className="r">Fields</th><th className="r">Workflow steps</th><th className="r">Forms here</th></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td><Link to={`/templates/${t.id}`}>{t.name}</Link>{t.disable_new ? <span className="pill grey sm">no new</span> : null}</td>
                  <td className="muted">{t.prefix}</td><td className="r">{t.fields}</td><td className="r">{t.states}</td><td className="r">{n(t.forms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
