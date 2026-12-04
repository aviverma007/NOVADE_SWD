const TOKEN_KEY = 'swdq.token';
const USER_KEY = 'swdq.user';
const ACC_KEY = 'swdq.account';

/* current Novade account (SmartWorldDevelopers, swd2 …): sent with every request */
export const account = {
  get id() { try { return localStorage.getItem(ACC_KEY) || ''; } catch { return ''; } },
  set(id) { try { if (id) localStorage.setItem(ACC_KEY, String(id)); else localStorage.removeItem(ACC_KEY); } catch { /* ignore */ } },
};
/** open another site (Gems, One DXP …): its projects show without reloading the page */
export function switchAccount(id, to) {
  account.set(id);
  apiCache.clear();
  window.dispatchEvent(new CustomEvent('nv-site', { detail: String(id) }));
  if (to) window.dispatchEvent(new CustomEvent('nv-go', { detail: to }));
}

export const session = {
  get token() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  get user() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; } },
  set(token, user) { try { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* ignore */ } },
  clear() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ } },
};

/* requests in flight -> thin progress bar at the top of the page */
let busy = 0;
const setBusy = (d) => { busy = Math.max(0, busy + d); window.dispatchEvent(new CustomEvent('api-busy', { detail: busy })); };

/* last answer of every GET, per account: a screen you open again shows at once and refreshes in the background */
export const apiCache = new Map();
export const cacheKey = (path) => `${account.id || 'main'}|${path}`;

export async function api(path, opts = {}) {
  setBusy(1);
  try {
    const data = await apiCall(path, opts);
    const method = opts.method || 'GET';
    if (method === 'GET' && !opts.raw) {
      if (apiCache.size > 150) apiCache.delete(apiCache.keys().next().value);
      apiCache.set(cacheKey(path), data);
    }
    else if (method !== 'GET') apiCache.clear();
    return data;
  } finally { setBusy(-1); }
}

async function apiCall(path, { method = 'GET', body, raw = false, fresh = false } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(fresh ? { 'Cache-Control': 'no-cache' } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(account.id ? { 'X-Account': account.id } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const msg = 'Cannot reach the server — is it running?';
    window.dispatchEvent(new CustomEvent('api-error', { detail: `${path.split('?')[0]}: ${msg}` }));
    throw new Error(msg);
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    session.clear();
    window.location.href = '/login';
    throw new Error('Session expired');
  }
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 && data.mustChangePassword && window.location.pathname !== '/change-password') {
    window.location.href = '/change-password';
    throw new Error(data.error);
  }
  if (!res.ok) {
    const msg = data.error || `Request failed (${res.status})`;
    window.dispatchEvent(new CustomEvent('api-error', { detail: `${path.split('?')[0]}: ${msg}` }));
    throw new Error(msg);
  }
  return data;
}

export const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== '' && v != null) p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const fmtDate = (d, time = false) => {
  if (!d) return '—';
  const x = new Date(d);
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) });
};

export const n = (v) => Number(v || 0).toLocaleString('en-IN');

export const can = (role, min) =>
  ['viewer', 'contractor', 'engineer', 'admin'].indexOf(role) >= ['viewer', 'contractor', 'engineer', 'admin'].indexOf(min);
