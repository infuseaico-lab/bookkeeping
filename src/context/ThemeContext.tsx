import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AppTheme } from '../lib/types';

const STORAGE_KEY = 'ledgerly-theme';

interface ThemeState {
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
}

const ThemeContext = createContext<ThemeState>({ theme: 'standard', setTheme: () => {} });

function readStored(): AppTheme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dog' ? 'dog' : 'standard';
  } catch {
    return 'standard';
  }
}

/**
 * Applies the theme as data-app-theme on <html> (CSS variables in index.css do the rest).
 * The account's saved theme wins once loaded; the last one used is remembered in this
 * browser only so the sign-in screen matches before the account is known.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(readStored);

  useEffect(() => {
    document.documentElement.dataset.appTheme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* storage unavailable: theme still applies for this visit */
    }
  }, [theme]);

  const setTheme = useCallback((t: AppTheme) => setThemeState(t === 'dog' ? 'dog' : 'standard'), []);
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useAppTheme(): ThemeState {
  return useContext(ThemeContext);
}
