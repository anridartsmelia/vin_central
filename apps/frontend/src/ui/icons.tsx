// Minimal inline icon set (stroke = currentColor).
type P = { size?: number };
const s = (n = 18) => ({ width: n, height: n, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });

export const Search = ({ size }: P) => (<svg {...s(size)}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>);
export const Car = ({ size }: P) => (<svg {...s(size)}><path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13" /><path d="M4 17h16v-4H4z" /><circle cx="7.5" cy="17.5" r="1.5" /><circle cx="16.5" cy="17.5" r="1.5" /></svg>);
export const Chevron = ({ size }: P) => (<svg {...s(size)}><path d="m9 18 6-6-6-6" /></svg>);
export const Close = ({ size }: P) => (<svg {...s(size)}><path d="M18 6 6 18M6 6l12 12" /></svg>);
export const Bolt = ({ size }: P) => (<svg {...s(size)}><path d="M13 2 3 14h7l-1 8 10-12h-7z" /></svg>);
export const Doc = ({ size }: P) => (<svg {...s(size)}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>);
export const Activity = ({ size }: P) => (<svg {...s(size)}><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>);
export const Wrench = ({ size }: P) => (<svg {...s(size)}><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-2.5z" /></svg>);
export const Check = ({ size }: P) => (<svg {...s(size)}><path d="M20 6 9 17l-5-5" /></svg>);
export const Down = ({ size }: P) => (<svg {...s(size)}><path d="M12 5v14M5 12l7 7 7-7" /></svg>);
export const ListIcon = ({ size }: P) => (<svg {...s(size)}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>);
export const GridIcon = ({ size }: P) => (<svg {...s(size)}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>);
export const Sun = ({ size }: P) => (<svg {...s(size)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
export const Moon = ({ size }: P) => (<svg {...s(size)}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>);
export const Refresh = ({ size }: P) => (<svg {...s(size)}><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v5h-5" /></svg>);
export const ZoomIn = ({ size }: P) => (<svg {...s(size)}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3M11 8v6M8 11h6" /></svg>);
export const ZoomOut = ({ size }: P) => (<svg {...s(size)}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3M8 11h6" /></svg>);
export const Copy = ({ size }: P) => (<svg {...s(size)}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>);
export const ExtLink = ({ size }: P) => (<svg {...s(size)}><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>);
export const History = ({ size }: P) => (<svg {...s(size)}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>);
export const Spark = ({ size }: P) => (<svg {...s(size)}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></svg>);
export const Printer = ({ size }: P) => (<svg {...s(size)}><path d="M6 9V3h12v6" /><path d="M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="7" rx="1" /></svg>);
export const Warn = ({ size }: P) => (<svg {...s(size)}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></svg>);
