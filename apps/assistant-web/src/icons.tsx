/**
 * The chat's icons: small stroked glyphs in currentColor, 24-unit grid, the same family as the main app's
 * (apps/frontend-next shell/Brand.tsx CarMark). Always decorative: the button around them carries the words.
 */
import type { ReactNode } from 'react';

type P = { size?: number };

function Svg({ size = 18, children }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** The VIN Central mark's car (the main app's Brand). */
export function CarMark({ size = 17 }: P) {
  return (
    <Svg size={size}>
      <path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13" />
      <path d="M4 17h16v-4H4z" />
      <circle cx="7.5" cy="17.5" r="1.5" />
      <circle cx="16.5" cy="17.5" r="1.5" />
    </Svg>
  );
}

export const IconSend = (p: P) => <Svg {...p}><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></Svg>;
export const IconStop = (p: P) => <Svg {...p}><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" /></Svg>;
export const IconMenu = (p: P) => <Svg {...p}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Svg>;
export const IconPlus = (p: P) => <Svg {...p}><path d="M12 5v14" /><path d="M5 12h14" /></Svg>;
export const IconMore = (p: P) => <Svg {...p}><circle cx="5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="19" cy="12" r="1.2" fill="currentColor" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12" /><path d="M18 6L6 18" /></Svg>;
export const IconChevron = ({ open, ...p }: P & { open?: boolean }) => <Svg {...p}><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></Svg>;
export const IconExternal = (p: P) => <Svg {...p}><path d="M14 5h5v5" /><path d="M19 5l-8 8" /><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" /></Svg>;
export const IconDown = (p: P) => <Svg {...p}><path d="M12 5v14" /><path d="M5 12l7 7 7-7" /></Svg>;
export const IconRetry = (p: P) => <Svg {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4h4" /></Svg>;
export const IconBack = (p: P) => <Svg {...p}><path d="M15 6l-6 6 6 6" /></Svg>;
export const IconSearch = (p: P) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></Svg>;
