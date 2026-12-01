import { useState } from 'react';
import { useApi, useDebounced } from '../hooks.js';
import { n, qs } from '../api.js';
import { PageHead, Loading, ErrorBox, Tabs } from '../components/ui.jsx';

export default function Directory() {
  const [tab, setTab] = useState('companies');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const ds = useDebounced(search);
  const companies = useApi(tab === 'companies' ? `/companies${qs({ search: ds })}` : null, [tab, ds]);
  const people = useApi(tab === 'people' ? `/people${qs({ search: ds, type })}` : null, [tab, ds, type]);
  const cur = tab === 'companies' ? companies : people;

  return (
    <>
      <PageHead title="Companies & people" sub="Contractors, consultants and staff working on Smart World projects" />
      <Tabs value={tab} onChange={setTab} options={[{ value: 'companies', label: 'Companies' }, { value: 'people', label: 'People' }]} />
      <section className="card">
        <div className="filters">
          <input placeholder={`Search ${tab}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
          {tab === 'people' && (
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Everyone</option><option value="employee">Employees</option><option value="subcon">Contractor staff</option>
            </select>
          )}
        </div>
        <ErrorBox error={cur.error} />
        {cur.loading || !cur.data ? <Loading /> : tab === 'companies' ? (
          <table className="tbl compact">
            <thead><tr><th>Company</th><th>Projects</th><th className="r">People</th><th className="r">Forms raised</th><th>Email</th><th>Phone</th></tr></thead>
            <tbody>{cur.data.map((c) => (
              <tr key={c.id}><td><b>{c.name}</b></td><td className="small muted">{c.projects}</td><td className="r">{n(c.people)}</td>
                <td className="r">{n(c.forms)}</td><td className="small">{c.email}</td><td className="small">{c.phone}</td></tr>
            ))}</tbody>
          </table>
        ) : (
          <table className="tbl compact">
            <thead><tr><th>Name</th><th>Company</th><th>Type</th><th>Job title</th><th>Email</th><th>Mobile</th></tr></thead>
            <tbody>{cur.data.map((p) => (
              <tr key={p.id} className={p.delisted ? 'muted' : ''}><td><b>{p.name}</b></td><td>{p.company}</td>
                <td><span className="pill grey sm">{p.type === 'subcon' ? 'contractor' : p.type}</span></td>
                <td className="small">{p.job_title}</td><td className="small">{p.email}</td><td className="small">{p.mobile}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}
