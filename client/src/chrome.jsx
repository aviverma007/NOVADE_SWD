/* Page "chrome" registry: every screen declares its top-bar buttons and blue tab bar,
   exactly where Novade shows them. Layout renders them. */
import { createContext, useContext, useEffect, useState } from 'react';

const Ctx = createContext(null);

export function ChromeProvider({ children }) {
  const [chrome, setChrome] = useState({});
  const [globalQ, setGlobalQ] = useState('');
  return <Ctx.Provider value={{ chrome, setChrome, globalQ, setGlobalQ }}>{children}</Ctx.Provider>;
}

export const useChromeState = () => useContext(Ctx).chrome;
/* top search box on screens that have no search of their own: filters the tables on the page (Novade behaviour) */
export function useGlobalSearch() { const c = useContext(Ctx); return c ? [c.globalQ, c.setGlobalQ] : ['', () => {}]; }
export const matchesQ = (q, ...vals) => { const t = String(q || '').trim().toLowerCase(); if (!t) return true;
  const hay = vals.map((v) => (v && typeof v === 'object' ? Object.values(v).join(' ') : String(v ?? ''))).join(' ').toLowerCase();
  return t.split(/\s+/).every((w) => hay.includes(w)); };

/**
 * usePageChrome({
 *   tabs: [{ key, label }], tab, onTab,         // blue tab bar
 *   back: true | fn,                             // ← button
 *   onAdd: fn | null, addLabel,                  // ＋ button
 *   filter: { ... } | null, onFilter: fn,        // funnel button
 *   more: [{ label, onClick }],                  // ⋮ menu (Print / Refresh are always added)
 *   search: { value, onChange, placeholder },    // centre search box
 * }, deps)
 */
export function usePageChrome(cfg, deps = []) {
  const { setChrome } = useContext(Ctx);
  useEffect(() => {
    setChrome(cfg);
    return () => setChrome({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
