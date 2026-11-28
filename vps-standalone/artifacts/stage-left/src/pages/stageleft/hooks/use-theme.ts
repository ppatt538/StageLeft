import { useCallback, useEffect, useState } from 'react';

export type Theme = 'default' | 'warm' | 'black-gold' | 'ocean' | 'forest' | 'lavender';
const KEY = 'stageleft:theme';

export const THEME_OPTIONS: { id: Theme; label: string; swatches: [string, string, string] }[] = [
  { id: 'default', label: 'Default', swatches: ['#fafaf8', '#f97316', '#242424'] },
  { id: 'warm', label: 'Warm', swatches: ['#f5f2ee', '#7088a4', '#20242b'] },
  { id: 'black-gold', label: 'Black & Gold', swatches: ['#101012', '#d4af37', '#f4efe2'] },
  { id: 'ocean', label: 'Ocean', swatches: ['#0a2235', '#38bdf8', '#e1f7ff'] },
  { id: 'forest', label: 'Forest', swatches: ['#f0f3e9', '#48634c', '#19231b'] },
  { id: 'lavender', label: 'Lavender', swatches: ['#f3eff8', '#896bb1', '#30263b'] },
];

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    return THEME_OPTIONS.some((option) => option.id === saved) ? saved as Theme : 'default';
  } catch { return 'default'; }
}

export function getNextTheme(theme: Theme): Theme {
  const index = THEME_OPTIONS.findIndex((option) => option.id === theme);
  return THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length]!.id;
}

export function getThemeLabel(theme: Theme): string {
  return THEME_OPTIONS.find((option) => option.id === theme)?.label ?? 'Default';
}

/** Applies the selected palette on <html> and persists it on this device. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'default') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  }, [theme]);
  const toggle = useCallback(() => setTheme((current) => getNextTheme(current)), []);
  return { theme, setTheme, toggle };
}
