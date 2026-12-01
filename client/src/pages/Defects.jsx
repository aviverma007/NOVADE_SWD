import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '../hooks.js';
import { n, qs } from '../api.js';
import { PageHead, Kpi, Loading, ErrorBox, Tabs, Empty } from '../components/ui.jsx';

export default function Defects() {
  const { pid } = useParams();
  const [tab, setTab] = useState('stats');
  const [filter, setFilter] = useState('');
  const head = useApi(`/projects/${pid}`, [pid]);
  const stats = useApi(`/defects/stats${qs({ project: pid })}`, [pid]);
  const lib = useApi(`/defects/library${qs({ project: pid })}`, [pid]);
  const contractors = useApi(`/contractors${qs({ project: pid })}`, [pid]);

  const totals = Object.fromEntries((stats.data?.totals || []).map((t) => [t.kind, t]));
  const libRows = useMemo(() => (lib.data || []).filter((d) =>
    `${d.type} ${d.subtype} ${d.description}`.toLowerCase().includes(filter.toLowerCase())), [lib.data, filter]);

  return (
    <>
      <PageHead title="Defects" sub="Archived defect history, defect library and contractor responsibility"
        crumbs={[{ label: 'Projects', to: '/' }, { label: head.data?.project.name || pid, to: `/p/${pid}` }, { label: 'Defects' }]} />
      <div className="alert info">
        Individual defect and case records were archived inside Novade and were not part of the export.
        Totals and breakdowns below come from Novade's archive counters. New defects can be logged as forms.
      </div>
      <Tabs value={tab} onChange={setTab} options={[{ value: 'stats', label: 'Statistics' }, { value: 'library', label: `Defect library (${lib.data?.length ?? '…'})` }, { value: 'contractors', label: 'Contractor mapping' }]} />

      {tab === 'stats' && (stats.loading ? <Loading /> : stats.error ? <ErrorBox error={stats.error} /> : (
        <>
          <div className="kpis">
            <Kpi label="Defects (all time)" value={n(totals.defects?.total)} tone="red" hint={`${n(totals.defects?.open_count)} still open`} />
            <Kpi label="Cases" value={n(totals.cases?.total)} hint={`${n(totals.cases?.open_count)} still open`} />
            <Kpi label="Rejected" value={n(totals.rejected?.total)} tone="grey" />
          </div>
          {!stats.data.byType.length ? <Empty text="No archived defects for this project." /> : (
            <div className="grid-2">
              <section className="card">
                <h2>Defects by month</h2>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={stats.data.byMonth}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e8ebf0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip />
                    <Bar dataKey="defects" fill="#d64545" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </section>
              <section className="card">
                <h2>By contractor / assignee</h2>
                <table className="tbl compact">
                  <thead><tr><th>Name</th><th className="r">Closed</th><th className="r">Open</th></tr></thead>
                  <tbody>{stats.data.byContractor.map((c) => <tr key={c.contractor}><td>{c.contractor}</td><td className="r">{n(c.closed_count)}</td><td className="r">{n(c.open_count)}</td></tr>)}</tbody>
                </table>
              </section>
              <section className="card span-2">
                <h2>Most frequent defect types</h2>
                <table className="tbl compact">
                  <thead><tr><th>Trade</th><th>Stage</th><th>Defect</th><th className="r">Count</th></tr></thead>
                  <tbody>{stats.data.byType.map((t, i) => <tr key={i}><td>{t.type}</td><td className="muted">{t.subtype}</td><td>{t.description}</td><td className="r"><b>{t.defects}</b></td></tr>)}</tbody>
                </table>
              </section>
            </div>
          )}
        </>
      ))}

      {tab === 'library' && (
        <section className="card">
          <div className="filters"><input placeholder="Filter defect types…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
          {lib.loading ? <Loading /> : (
            <table className="tbl compact">
              <thead><tr><th>Trade</th><th>Stage</th><th>Description</th></tr></thead>
              <tbody>{libRows.map((d) => <tr key={d.id}><td>{d.type}</td><td className="muted">{d.subtype}</td><td>{d.description}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      )}

      {tab === 'contractors' && (
        <section className="card">
          {contractors.loading ? <Loading /> : !contractors.data.length ? <Empty text="No contractor mapping for this project." /> : (
            <table className="tbl compact">
              <thead><tr><th>Contractor</th><th>Trade</th><th>Stage</th><th>Defect</th></tr></thead>
              <tbody>{contractors.data.map((c) => <tr key={c.id}><td>{c.company}</td><td>{c.defect_type}</td><td className="muted">{c.subtype}</td><td>{c.description}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
