import { Link } from 'react-router-dom';
import { useApi } from '../hooks.js';
import { n } from '../api.js';
import { PageHead, Loading, ErrorBox, Progress } from '../components/ui.jsx';

export default function Projects() {
  const { data, error, loading } = useApi('/projects');
  return (
    <>
      <PageHead title="Projects" sub="Select a project to see its units, forms and approvals" />
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="project-grid">
          {data.map((p) => (
            <Link key={p.project_id} to={`/p/${p.project_id}`} className="project-card">
              <div className="project-top">
                <span className="code">{p.code || p.project_id}</span>
                {p.forms_total === 0 && <span className="pill grey">No forms</span>}
              </div>
              <h3>{p.name}</h3>
              <div className="muted small">{p.address || 'Sector 89, Gurugram'}</div>
              <div className="project-stats">
                <div><b>{n(p.units)}</b><span>Units</span></div>
                <div><b>{n(p.forms_total)}</b><span>Forms</span></div>
                <div><b>{n(p.forms_in_progress)}</b><span>Pending</span></div>
                <div><b>{n(p.forms_closed)}</b><span>Closed</span></div>
              </div>
              <Progress done={p.forms_closed} mid={p.forms_in_progress} total={p.forms_total} />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
