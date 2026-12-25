'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  fontScale: number;
  setFontScale: (scale: number) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('light');
  const [fontScale, setFontScaleState] = useState<number>(1);

  // 同步 DOM 上由 ThemeScript 預先設定的值，避免 SSR/CSR 不一致
  useEffect(() => {
    const current = (document.documentElement.getAttribute('data-theme') as Theme) || 'light';
    setThemeState(current);
    try {
      const storedFs = parseFloat(localStorage.getItem('indoc-fs') || '1');
      if (storedFs >= 0.9 && storedFs <= 1.2) setFontScaleState(storedFs);
    } catch {
      // 瀏覽器封鎖站台資料時，光是讀取就會丟例外；整個網站包在這裡面，不接住就整站當掉
    }
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('indoc-theme', next);
    } catch {}
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const setFontScale = useCallback((next: number) => {
    setFontScaleState(next);
    document.documentElement.style.setProperty('--reading-scale', String(next));
    try {
      localStorage.setItem('indoc-fs', String(next));
    } catch {}
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme, fontScale, setFontScale }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
