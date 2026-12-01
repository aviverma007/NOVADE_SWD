import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useApi, useDebounced } from '../hooks.js';
import { n, qs } from '../api.js';
import { PageHead, Loading, ErrorBox, Pager, Progress, Tabs, Empty } from '../components/ui.jsx';

export default function Units() {
  const { pid } = useParams();
  const [sp, setSp] = useSearchParams();
  const block = sp.get('block') || '';
  const level = sp.get('level') || '';
  const page = Number(sp.get('page') || 1);
  const [search, setSearch] = useState(sp.get('search') || '');
  const dsearch = useDebounced(search);
  const head = useApi(`/projects/${pid}`, [pid]);
  const { data, error, loading } = useApi(`/projects/${pid}/units${qs({ block, level, search: dsearch, page, size: 50 })}`);
  const set = (patch) => setSp({ ...Object.fromEntries(sp), page: '1', ...patch });

  const blocks = head.data?.blocks || [];
  return (
    <>
      <PageHead title="Units" sub="Flats, plots, common areas and work zones"
        crumbs={[{ label: 'Projects', to: '/' }, { label: head.data?.project.name || pid, to: `/p/${pid}` }, { label: 'Units' }]} />
      <div className="card">
        <Tabs value={block} onChange={(v) => set({ block: v, level: '' })}
          options={[{ value: '', label: 'All blocks' }, ...blocks.filter((b) => b.block !== '(none)').map((b) => ({ value: b.block, label: `${b.block} (${b.units})` }))]} />
        <div className="filters">
          <input placeholder="Search unit, block, type…" value={search} onChange={(e) => { setSearch(e.target.value); set({ search: e.target.value }); }} />
          <select value={level} onChange={(e) => set({ level: e.target.value })}>
            <option value="">All levels</option>
            {(data?.levels || []).map((l) => <option key={l}>{l}</option>)}
          </select>
        </div>
        <ErrorBox error={error} />
        {loading ? <Loading /> : data.rows.length === 0 ? <Empty text="No units match." /> : (
          <>
            <table className="tbl">
              <thead><tr><th>Unit</th><th>Block</th><th>Level</th><th>Type</th><th className="r">Forms</th>
                <th className="r">Pending</th><th className="r">Closed</th><th className="r">Defects</th><th style={{ width: 120 }}>Progress</th></tr></thead>
              <tbody>
                {data.rows.map((u) => (
                  <tr key={u.unit_id}>
                    <td><Link to={`/units/${u.unit_id}`}><b>{u.name}</b></Link></td>
                    <td>{u.block}</td><td>{u.level}</td><td className="muted small">{u.unit_type}</td>
                    <td className="r">{n(u.forms_total)}</td><td className="r">{n(u.forms_in_progress)}</td>
                    <td className="r">{n(u.forms_closed)}</td><td className="r">{u.defects_archived ? n(u.defects_archived) : '—'}</td>
                    <td><Progress done={u.forms_closed} mid={u.forms_in_progress} total={u.forms_total} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} size={50} total={data.total} onPage={(p) => setSp({ ...Object.fromEntries(sp), page: String(p) })} />
          </>
        )}
      </div>
    </>
  );
}
