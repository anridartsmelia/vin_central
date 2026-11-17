import { useTheme as useAppTheme } from '../../../kit/theme';

export type Theme = 'light' | 'dark';

function systemDark(): boolean {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
}

/**
 * vin-central's light/dark hook, bridged to the app's theme (kit/theme.ts: one stored choice,
 * applied as <html data-theme>). Same shape as before: `{ theme, toggle }`.
 */
export function useTheme() {
  const [choice, set] = useAppTheme();
  const theme: Theme = choice === 'auto' ? (systemDark() ? 'dark' : 'light') : choice;
  return { theme, toggle: () => set(theme === 'dark' ? 'light' : 'dark') };
}
