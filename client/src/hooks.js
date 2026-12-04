import { useCallback, useEffect, useState } from 'react';
import { api, apiCache, cacheKey } from './api.js';

/** const { data, error, loading, reload } = useApi('/projects', [deps]) */
export function useApi(path, deps = []) {
  const [state, setState] = useState(() => {
    const hit = path ? apiCache.get(cacheKey(path)) : undefined;
    return { data: hit ?? null, error: null, loading: !hit };
  });
  const load = useCallback((fresh = false) => {
    if (!path) { setState({ data: null, error: null, loading: false }); return; }
    // show what we had for this screen right away (no blank page), then refresh it in the background
    const hit = fresh ? undefined : apiCache.get(cacheKey(path));
    setState((s) => ({ data: hit ?? s.data, error: null, loading: true }));
    let live = true;
    api(path, { fresh })
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error: error.message, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => load(), [load]);
  // ⋮ → Refresh / Retry re-fetch every list on the page without reloading the browser
  useEffect(() => {
    const h = () => load(true);
    window.addEventListener('nv-refresh', h);
    return () => window.removeEventListener('nv-refresh', h);
  }, [load]);
  return { ...state, reload: () => load(true) };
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
    const clr = () => setErr(null);
    window.addEventListener('api-error', h);
    window.addEventListener('nv-refresh', clr);
    return () => { window.removeEventListener('api-error', h); window.removeEventListener('nv-refresh', clr); };
  }, []);
  return err;
}
