import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ThemePreference } from '../lib/types';

const STORAGE_KEY = 'suitebooks-theme';
const PREFERENCES: ThemePreference[] = ['light', 'dark', 'system'];
/** SuiteBooks opens in dark mode until someone picks otherwise. */
const DEFAULT_PREFERENCE: ThemePreference = 'dark';

interface ThemeState {
  /** What the person chose. */
  preference: ThemePreference;
  /** What is actually showing. */
  resolved: 'light' | 'dark';
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeState>({ preference: DEFAULT_PREFERENCE, resolved: 'dark', setPreference: () => {} });

function readStored(): ThemePreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY) as ThemePreference | null;
    return v && PREFERENCES.includes(v) ? v : DEFAULT_PREFERENCE;
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

const systemQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/**
 * Applies the theme as data-app-theme on <html>; CSS variables in index.css do the rest.
 * The account's saved preference wins once it loads. The last one used is also kept in this
 * browser so the sign-in screen matches before the account is known.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPref] = useState<ThemePreference>(readStored);
  const [systemDark, setSystemDark] = useState(() => systemQuery()?.matches ?? false);

  useEffect(() => {
    const q = systemQuery();
    if (!q) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
  }, []);

  const resolved: 'light' | 'dark' = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;

  useEffect(() => {
    document.documentElement.dataset.appTheme = resolved;
  }, [resolved]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      /* storage unavailable: the theme still applies for this visit */
    }
  }, [preference]);

  const setPreference = useCallback((p: ThemePreference) => setPref(PREFERENCES.includes(p) ? p : DEFAULT_PREFERENCE), []);
  return <ThemeContext.Provider value={{ preference, resolved, setPreference }}>{children}</ThemeContext.Provider>;
}

export function useAppTheme(): ThemeState {
  return useContext(ThemeContext);
}
