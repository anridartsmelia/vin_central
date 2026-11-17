import { useCallback, useEffect, useState } from 'react';
import { urlParams } from './i18n';
import { KEYS, storageGet, storageSet } from './storage';

/**
 * Theme: Auto / Light / Dark (spec section 7, "Theme").
 * Stored under `vp.theme` through kit/storage (one try/catch wrapper); `?theme=` overrides
 * for one visit. Applied as `<html data-theme="light|dark">`; Auto removes the attribute and
 * follows the system. index.html applies it before first paint, so there is no flash.
 */
export type ThemeChoice = 'auto' | 'light' | 'dark';
export const THEME_KEY = KEYS.theme;

function valid(s: string | null | undefined): s is ThemeChoice {
  return s === 'auto' || s === 'light' || s === 'dark';
}

export function readTheme(): ThemeChoice {
  const q = urlParams().get('theme');
  if (valid(q)) return q;
  const s = storageGet(THEME_KEY);
  if (valid(s)) return s;
  return 'auto';
}

export function applyTheme(c: ThemeChoice) {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  if (c === 'auto') el.removeAttribute('data-theme');
  else el.setAttribute('data-theme', c);
}

export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  useEffect(() => { applyTheme(choice); }, [choice]);
  const set = useCallback((c: ThemeChoice) => {
    storageSet(THEME_KEY, c);
    setChoice(c);
  }, []);
  return [choice, set];
}

/** Reduced motion, read once per call. */
export function reducedMotion(): boolean {
  try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}
