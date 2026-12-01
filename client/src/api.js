const TOKEN_KEY = 'swdq.token';
const USER_KEY = 'swdq.user';

export const session = {
  get token() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  get user() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; } },
  set(token, user) { try { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* ignore */ } },
  clear() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ } },
};

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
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
