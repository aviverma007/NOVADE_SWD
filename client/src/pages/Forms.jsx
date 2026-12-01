import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useApi, useDebounced } from '../hooks.js';
import { fmtDate, qs } from '../api.js';
import { PageHead, Loading, ErrorBox, Pager, StatusPill, Tabs, Empty } from '../components/ui.jsx';

export default function Forms() {
  const { pid } = useParams();
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp);
  const page = Number(f.page || 1);
  const [search, setSearch] = useState(f.search || '');
  const dsearch = useDebounced(search);
  const templates = useApi(`/templates${qs({ project: pid })}`, [pid]);
  const head = useApi(`/projects/${pid}`, [pid]);
  const params = { project: pid, template: f.template || '', state: f.state || '', company: f.company || '',
                   from: f.from || '', to: f.to || '', search: dsearch, page, size: 50 };
  const { data, error, loading } = useApi(`/forms${qs(params)}`);
  const set = (patch) => setSp(Object.fromEntries(Object.entries({ ...f, page: '1', ...patch }).filter(([, v]) => v)));

  return (
    <>
      <PageHead title="Forms" sub="Inspection requests, checklists and NCRs"
        crumbs={[{ label: 'Projects', to: '/' }, { label: head.data?.project.name || pid, to: `/p/${pid}` }, { label: 'Forms' }]} />
      <div className="card">
        <Tabs value={f.state || ''} onChange={(v) => set({ state: v })}
          options={[{ value: '', label: 'All' }, { value: 'draft', label: 'Draft' }, { value: 'open', label: 'Pending approval' },
                    { value: 'closed', label: 'Closed' }, { value: 'rejected', label: 'Rejected' }]} />
        <div className="filters">
          <input placeholder="Search number, unit, contractor…" value={search}
            onChange={(e) => { setSearch(e.target.value); set({ search: e.target.value }); }} />
          <select value={f.template || ''} onChange={(e) => set({ template: e.target.value })} style={{ maxWidth: 380 }}>
            <option value="">All checklists</option>
            {(templates.data || []).filter((t) => t.forms > 0).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.forms})</option>)}
          </select>
          <input type="date" value={f.from || ''} onChange={(e) => set({ from: e.target.value })} title="Raised from" />
          <input type="date" value={f.to || ''} onChange={(e) => set({ to: e.target.value })} title="Raised to" />
          {f.company && <button className="chip on" onClick={() => set({ company: '' })}>{f.company} ✕</button>}
        </div>
        <ErrorBox error={error} />
        {loading ? <Loading /> : data.rows.length === 0 ? <Empty text="No forms match these filters." /> : (
          <>
            <table className="tbl">
              <thead><tr><th>No.</th><th>Checklist</th><th>Unit</th><th>Status</th><th>Next action</th><th>Raised by</th><th>Raised</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link to={`/forms/${r.id}`}><b>{r.form_no || '—'}</b></Link></td>
                    <td>{r.template_name}<div className="muted small">{r.template_group}</div></td>
                    <td><Link to={`/units/${r.unit_id}`}>{r.unit_name}</Link><div className="muted small">{[r.block, r.level].filter(Boolean).join(' · ')}</div></td>
                    <td><StatusPill row={r} /></td>
                    <td className="small muted">{r.is_closed ? '—' : r.next_action}</td>
                    <td className="small">{r.owner_company || r.owner_name}</td>
                    <td className="small">{fmtDate(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} size={50} total={data.total} onPage={(p) => setSp({ ...f, page: String(p) })} />
          </>
        )}
      </div>
    </>
  );
}
