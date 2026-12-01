import { Link, useParams } from 'react-router-dom';
import { useApi } from '../hooks.js';
import { fmtDate, qs } from '../api.js';
import { PageHead, Loading, ErrorBox, Empty } from '../components/ui.jsx';

const dur = (m) => {
  const a = Math.abs(m || 0);
  if (a < 60) return `${a} min`;
  if (a < 1440) return `${Math.round(a / 60)} h`;
  return `${Math.round(a / 1440)} d`;
};

export default function Alerts() {
  const { pid } = useParams();
  const head = useApi(`/projects/${pid}`, [pid]);
  const { data, error, loading } = useApi(`/alerts${qs({ project: pid })}`, [pid]);
  return (
    <>
      <PageHead title="Time mismatch alerts" sub="Actions recorded with a device time that differs from server time"
        crumbs={[{ label: 'Projects', to: '/' }, { label: head.data?.project.name || pid, to: `/p/${pid}` }, { label: 'Time alerts' }]} />
      <section className="card">
        <ErrorBox error={error} />
        {loading ? <Loading /> : data.length === 0 ? <Empty text="No alerts for this project." /> : (
          <table className="tbl compact">
            <thead><tr><th>User</th><th>Action</th><th>Unit</th><th>Device time</th><th>Server time</th><th className="r">Difference</th></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id}>
                  <td>{a.owner}</td><td>{a.action}</td>
                  <td>{a.unit_name ? <Link to={`/units/${a.record_id}`}>{a.unit_name}</Link> : <span className="muted">—</span>}</td>
                  <td className="small">{fmtDate(a.mismatch_at, true)}</td><td className="small">{fmtDate(a.expected_at, true)}</td>
                  <td className="r">{dur(a.diff_minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
