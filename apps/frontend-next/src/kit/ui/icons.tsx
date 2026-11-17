/**
 * Icons, hand-drawn on a 20px grid, stroke = currentColor. Always decorative: the word next to
 * an icon carries the meaning, so every icon is aria-hidden (spec section 10, "Not colour alone").
 */
type P = { size?: number; className?: string };

function Svg({ size = 20, className, children }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor"
         strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
         focusable="false" className={'dl-icon' + (className ? ' ' + className : '')}>
      {children}
    </svg>
  );
}

export const Car = (p: P) => (
  <Svg {...p}><path d="M3 12.5v-2l1.6-4.2A1.5 1.5 0 0 1 6 5.3h8a1.5 1.5 0 0 1 1.4 1L17 10.5v2" />
    <rect x="2.5" y="10.5" width="15" height="4" rx="1.2" /><circle cx="6" cy="14.8" r="1.4" />
    <circle cx="14" cy="14.8" r="1.4" /></Svg>
);
export const Market = (p: P) => (
  <Svg {...p}><path d="M3 16.5h14" /><path d="M4 13l4-4 3 2.5 5-6" /><path d="M13 5.5h3v3" /></Svg>
);
export const Signals = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="1.6" /><path d="M6.6 6.6a4.8 4.8 0 0 0 0 6.8M13.4 6.6a4.8 4.8 0 0 1 0 6.8" />
    <path d="M4.2 4.2a8.2 8.2 0 0 0 0 11.6M15.8 4.2a8.2 8.2 0 0 1 0 11.6" /></Svg>
);
export const Learn = (p: P) => (
  <Svg {...p}><path d="M3 5.5c2.5-1 4.8-1 7 .5 2.2-1.5 4.5-1.5 7-.5v10c-2.5-1-4.8-1-7 .5-2.2-1.5-4.5-1.5-7-.5z" />
    <path d="M10 6v10" /></Svg>
);
/** A speech bubble with a spark: the chat assistant. */
export const Assistant = (p: P) => (
  <Svg {...p}><path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5z" />
    <path d="M10 6.8v4.4M7.8 9h4.4" /></Svg>
);
export const Info = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="7.2" /><path d="M10 9v4.5" /><circle cx="10" cy="6.4" r=".5" fill="currentColor" /></Svg>
);
export const Help = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="7.2" /><path d="M7.9 7.7a2.2 2.2 0 1 1 3 2.1c-.6.3-.9.8-.9 1.4v.4" />
    <circle cx="10" cy="14" r=".5" fill="currentColor" /></Svg>
);
export const Warn = (p: P) => (
  <Svg {...p}><path d="M10 3.2 17.5 16H2.5z" /><path d="M10 8.2v3.6" /><circle cx="10" cy="13.8" r=".5" fill="currentColor" /></Svg>
);
export const Ok = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="7.2" /><path d="m6.8 10.2 2.2 2.2 4.2-4.6" /></Svg>
);
export const Bad = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="7.2" /><path d="m7.4 7.4 5.2 5.2M12.6 7.4l-5.2 5.2" /></Svg>
);
export const Chevron = (p: P) => (<Svg {...p}><path d="m8 5 5 5-5 5" /></Svg>);
export const ChevronDown = (p: P) => (<Svg {...p}><path d="m5 8 5 5 5-5" /></Svg>);
export const Back = (p: P) => (<Svg {...p}><path d="m12 5-5 5 5 5" /></Svg>);
export const Close = (p: P) => (<Svg {...p}><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></Svg>);
export const Link = (p: P) => (
  <Svg {...p}><path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9" />
    <path d="M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9" /></Svg>
);
export const Search = (p: P) => (<Svg {...p}><circle cx="8.8" cy="8.8" r="5" /><path d="m12.6 12.6 4 4" /></Svg>);
export const Settings = (p: P) => (
  <Svg {...p}><circle cx="10" cy="10" r="2.4" />
    <path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" /></Svg>
);
export const Up = (p: P) => (<Svg {...p}><path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" /></Svg>);
export const Down = (p: P) => (<Svg {...p}><path d="M10 4.5v11M5.5 11l4.5 4.5 4.5-4.5" /></Svg>);
export const Flat = (p: P) => (<Svg {...p}><path d="M4 10h12M12 6l4 4-4 4" /></Svg>);
// Added by the unified app's shell: the account menu, a sign-out, a lock, a clock.
export const User = (p: P) => (<Svg {...p}><circle cx="10" cy="7" r="3.2" /><path d="M3.8 16.5c.6-3 3-4.6 6.2-4.6s5.6 1.6 6.2 4.6" /></Svg>);
export const SignOut = (p: P) => (<Svg {...p}><path d="M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3M12 6.5 15.5 10 12 13.5M15.5 10H8" /></Svg>);
export const Lock = (p: P) => (<Svg {...p}><rect x="4.5" y="9" width="11" height="7.5" rx="1.6" /><path d="M7 9V6.6a3 3 0 0 1 6 0V9" /></Svg>);
export const Clock = (p: P) => (<Svg {...p}><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.6 1.6" /></Svg>);
export const ZoomIn = (p: P) => (<Svg {...p}><circle cx="8.8" cy="8.8" r="5" /><path d="m12.6 12.6 4 4M8.8 6.6v4.4M6.6 8.8H11" /></Svg>);
export const ZoomOut = (p: P) => (<Svg {...p}><circle cx="8.8" cy="8.8" r="5" /><path d="m12.6 12.6 4 4M6.6 8.8H11" /></Svg>);
export const SortUp = (p: P) => (<Svg {...p}><path d="M6 12l4-4 4 4" /></Svg>);
export const SortDown = (p: P) => (<Svg {...p}><path d="M6 8l4 4 4-4" /></Svg>);
/* ---- primary menu (UX refactor 2026-10-21) ---- */
export const Cars = (p: P) => (<Svg {...p}><rect x="3" y="4" width="14" height="12" rx="1.6" /><path d="M6 8h8M6 11h8M6 14h5" /></Svg>);
export const Dealers = (p: P) => (<Svg {...p}><path d="M3 8.5 10 4l7 4.5" /><path d="M4.5 8v8.5h11V8" /><path d="M8 16.5v-4h4v4" /></Svg>);
export const Admin = (p: P) => (<Svg {...p}><path d="M10 3 4 5.5v4c0 3.6 2.6 6.4 6 7.5 3.4-1.1 6-3.9 6-7.5v-4z" /><path d="m7.5 10 1.8 1.8 3.2-3.3" /></Svg>);
export const Home = (p: P) => (<Svg {...p}><path d="M3.5 9.5 10 4l6.5 5.5" /><path d="M5 8.5v8h10v-8" /></Svg>);
export const MoreDots = (p: P) => (<Svg {...p}><circle cx="5" cy="10" r="1.2" /><circle cx="10" cy="10" r="1.2" /><circle cx="15" cy="10" r="1.2" /></Svg>);
export const Print = (p: P) => (<Svg {...p}><path d="M6 7.5V3.5h8v4" /><rect x="3.5" y="7.5" width="13" height="6" rx="1.2" /><path d="M6 11.5h8v5H6z" /></Svg>);
