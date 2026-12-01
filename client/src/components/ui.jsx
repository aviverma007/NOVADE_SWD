import { useLastApiError } from '../hooks.js';
import { Link } from 'react-router-dom';

export const Loading = ({ text = 'Loading…' }) => <div className="muted pad">{text}</div>;
export const ErrorBox = ({ error }) => error ? <div className="alert error">{error}</div> : null;

export function PageHead({ title, sub, crumbs = [], actions }) {
  return (
    <div className="page-head">
      <div>
        {crumbs.length > 0 && (
          <div className="crumbs">
            {crumbs.map((c, i) => (
              <span key={i}>{c.to ? <Link to={c.to}>{c.label}</Link> : c.label}{i < crumbs.length - 1 && ' / '}</span>
            ))}
          </div>
        )}
        <h1>{title}</h1>
        {sub && <div className="muted">{sub}</div>}
      </div>
      {actions && <div className="head-actions">{actions}</div>}
    </div>
  );
}

export function Kpi({ label, value, tone = '', hint }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}

export function StatusPill({ row }) {
  const tone = row.status_no < 0 ? 'red' : row.status_no === 0 ? 'grey' : row.is_closed ? 'green' : 'amber';
  return <span className={`pill ${tone}`} title={row.next_action ? `Next: ${row.next_action}` : ''}>{row.status_name}</span>;
}

export function Progress({ done = 0, mid = 0, total = 0 }) {
  if (!total) return <div className="bar"><div /></div>;
  return (
    <div className="bar" title={`${done} closed · ${mid} in progress · ${total} total`}>
      <div className="bar-done" style={{ width: `${(done / total) * 100}%` }} />
      <div className="bar-mid" style={{ width: `${(mid / total) * 100}%` }} />
    </div>
  );
}

export function Pager({ page, size, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <span className="muted">{total.toLocaleString('en-IN')} records</span>
      <button className="btn ghost sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Prev</button>
      <span>Page {page} of {pages}</span>
      <button className="btn ghost sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next ›</button>
    </div>
  );
}

export function Tabs({ value, options, onChange }) {
  return (
    <div className="tabs">
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        const l = typeof o === 'string' ? o : o.label;
        return <button key={v} className={`tab${value === v ? ' on' : ''}`} onClick={() => onChange(v)}>{l}</button>;
      })}
    </div>
  );
}

export function Empty({ text = 'Nothing here yet.' }) {
  return <div className="empty">{text}</div>;
}

/** Shown while a page's main request is in flight; turns into an error with Retry if any API call fails. */
export function NvWait({ error }) {
  const last = useLastApiError();
  const e = error || last;
  if (e) return <div className="alert error" style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
    <span>Could not load data — {e}</span><button className="btn sm" onClick={() => window.dispatchEvent(new Event('nv-refresh'))}>Retry</button></div>;
  return <div className="muted pad">Loading…</div>;
}
