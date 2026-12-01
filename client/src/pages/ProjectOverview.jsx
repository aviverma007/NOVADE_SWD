import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '../hooks.js';
import { n, qs } from '../api.js';
import { PageHead, Kpi, Loading, ErrorBox, Progress, Tabs } from '../components/ui.jsx';

const C = { closed: '#2f9e6f', progress: '#e0a526', draft: '#9aa4b2', raised: '#3d6fd6', rejected: '#d64545' };

export default function ProjectOverview() {
  const { pid } = useParams();
  const head = useApi(`/projects/${pid}`, [pid]);
  const dash = useApi(`/projects/${pid}/dashboard`, [pid]);
  const [group, setGroup] = useState('All');

  const groups = useMemo(() => ['All', ...new Set((dash.data?.byTemplate || []).map((t) => t.template_group || '(ungrouped)'))], [dash.data]);
  const tracker = (dash.data?.byTemplate || []).filter((t) => group === 'All' || (t.template_group || '(ungrouped)') === group);
  const months = (dash.data?.byMonth || []).slice(-18);

  if (head.loading) return <Loading />;
  if (head.error) return <ErrorBox error={head.error} />;
  const { project, kpi, blocks } = head.data;

  return (
    <>
      <PageHead title={project.name} sub={`${project.code || ''} · ${project.address || ''}`}
        crumbs={[{ label: 'Projects', to: '/' }, { label: project.name }]}
        actions={<Link className="btn primary" to={`/p/${pid}/forms`}>Open forms</Link>} />

      <div className="kpis">
        <Kpi label="Units" value={n(kpi.units)} hint={`${blocks.length} blocks`} />
        <Kpi label="Forms raised" value={n(kpi.forms_total)} />
        <Kpi label="Pending approval" value={n(kpi.forms_in_progress)} tone="amber" />
        <Kpi label="Closed" value={n(kpi.forms_closed)} tone="green"
          hint={kpi.forms_total ? `${Math.round((kpi.forms_closed / kpi.forms_total) * 100)}% of raised` : ''} />
        <Kpi label="Drafts" value={n(kpi.forms_draft)} tone="grey" />
        {project.use_defects && <Kpi label="Defects (archived)" value={n(kpi.defects_archived)} tone="red" hint={`${n(kpi.cases_archived)} cases`} />}
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>Forms raised vs closed, by month</h2>
          {dash.loading ? <Loading /> : (
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e8ebf0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="raised" name="Raised" fill={C.raised} radius={[3, 3, 0, 0]} />
                <Line dataKey="closed" name="Closed" stroke={C.closed} strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </section>
        <section className="card">
          <h2>Top contractors by forms</h2>
          {dash.loading ? <Loading /> : (
            <table className="tbl compact">
              <thead><tr><th>Contractor</th><th className="r">Forms</th><th className="r">Pending</th><th className="r">Closed</th><th style={{ width: 110 }} /></tr></thead>
              <tbody>
                {dash.data.byCompany.slice(0, 9).map((c) => (
                  <tr key={c.company}>
                    <td><Link to={`/p/${pid}/forms${qs({ company: c.company })}`}>{c.company}</Link></td>
                    <td className="r">{n(c.total)}</td><td className="r">{n(c.pending)}</td><td className="r">{n(c.closed)}</td>
                    <td><Progress done={c.closed} mid={c.pending} total={c.total} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Checklist tracker</h2>
          <Tabs value={group} options={groups} onChange={setGroup} />
        </div>
        {dash.loading ? <Loading /> : (
          <>
            <ResponsiveContainer width="100%" height={Math.max(160, Math.min(tracker.length, 12) * 26 + 40)}>
              <BarChart data={tracker.slice(0, 12)} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e8ebf0" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="template_name" width={300} tick={{ fontSize: 11 }}
                  tickFormatter={(v) => (v.length > 46 ? `${v.slice(0, 45)}…` : v)} />
                <Tooltip />
                <Legend />
                <Bar dataKey="closed" stackId="a" name="Closed" fill={C.closed} />
                <Bar dataKey="in_progress" stackId="a" name="In progress" fill={C.progress} />
                <Bar dataKey="draft" stackId="a" name="Draft" fill={C.draft} />
                <Bar dataKey="rejected" stackId="a" name="Rejected" fill={C.rejected} />
              </BarChart>
            </ResponsiveContainer>
            <table className="tbl">
              <thead><tr><th>Template</th><th>Group</th><th className="r">Total</th><th className="r">Draft</th>
                <th className="r">In progress</th><th className="r">Closed</th><th style={{ width: 140 }}>Progress</th></tr></thead>
              <tbody>
                {tracker.map((t) => (
                  <tr key={t.template_id}>
                    <td><Link to={`/p/${pid}/forms${qs({ template: t.template_id })}`}>{t.template_name}</Link></td>
                    <td className="muted">{t.template_group}</td>
                    <td className="r">{n(t.total)}</td><td className="r">{n(t.draft)}</td>
                    <td className="r">{n(t.in_progress)}</td><td className="r">{n(t.closed)}</td>
                    <td><Progress done={t.closed} mid={t.in_progress} total={t.total} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="card">
        <h2>Blocks</h2>
        <div className="chips">
          {blocks.map((b) => (
            <Link key={b.block} className="chip" to={`/p/${pid}/units${qs({ block: b.block === '(none)' ? '' : b.block })}`}>
              {b.block} <b>{n(b.units)}</b>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
