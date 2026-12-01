import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/** const { data, error, loading, reload } = useApi('/projects', [deps]) */
export function useApi(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(() => {
    if (!path) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState({ data: null, error: error.message, loading: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Last API error broadcast by api.js (cleared when the page path changes). */
export function useLastApiError() {
  const [err, setErr] = useState(null);
  useEffect(() => {
    const h = (e) => setErr(e.detail);
    window.addEventListener('api-error', h);
    return () => window.removeEventListener('api-error', h);
  }, []);
  return err;
}
