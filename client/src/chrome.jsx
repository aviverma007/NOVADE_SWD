/* Page "chrome" registry: every screen declares its top-bar buttons and blue tab bar,
   exactly where Novade shows them. Layout renders them. */
import { createContext, useContext, useEffect, useState } from 'react';

const Ctx = createContext(null);

export function ChromeProvider({ children }) {
  const [chrome, setChrome] = useState({});
  return <Ctx.Provider value={{ chrome, setChrome }}>{children}</Ctx.Provider>;
}

export const useChromeState = () => useContext(Ctx).chrome;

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
