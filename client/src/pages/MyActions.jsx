import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useApi } from '../hooks.js';
import { fmtDate } from '../api.js';
import { PageHead, Loading, ErrorBox, StatusPill, Tabs, Empty } from '../components/ui.jsx';

export default function MyActions() {
  const { data, error, loading } = useApi('/my-actions');
  const [tab, setTab] = useState('approve');
  const rows = (data || []).filter((r) => r.kind === tab);
  const count = (k) => (data || []).filter((r) => r.kind === k).length;
  return (
    <>
      <PageHead title="My actions" sub="Forms waiting for you, based on your Novade approval groups" />
      <Tabs value={tab} onChange={setTab} options={[{ value: 'approve', label: `To approve (${count('approve')})` }, { value: 'draft', label: `My drafts (${count('draft')})` }]} />
      <section className="card">
        <ErrorBox error={error} />
        {loading ? <Loading /> : rows.length === 0 ? <Empty text={tab === 'approve' ? 'Nothing is waiting for you.' : 'No drafts.'} /> : (
          <table className="tbl">
            <thead><tr><th>No.</th><th>Project</th><th>Checklist</th><th>Unit</th><th>Status</th><th>Raised by</th><th>Updated</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/forms/${r.id}`}><b>{r.form_no || '—'}</b></Link></td>
                  <td className="small">{r.project_name}</td>
                  <td>{r.template_name}<div className="muted small">{r.template_group}</div></td>
                  <td>{r.unit_name}<div className="muted small">{[r.block, r.level].filter(Boolean).join(' · ')}</div></td>
                  <td><StatusPill row={r} /></td>
                  <td className="small">{r.owner_company || r.owner_name}</td>
                  <td className="small">{fmtDate(r.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
