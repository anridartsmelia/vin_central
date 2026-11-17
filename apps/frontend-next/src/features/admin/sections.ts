import type { Role } from '../../legacy/vc/api/types';

/** The admin sections, in tab order. `ops` is features/ops (#/admin/ops), framed by the same header. */
export type Section =
  | 'overview' | 'users' | 'settings' | 'spend' | 'workers' | 'discovery' | 'layout'
  | 'collect' | 'tools' | 'activity' | 'history';

export type Tab = Section | 'ops';

/* i18n:keys */
export const SECTIONS: { id: Section; label: string; min: Role }[] = [
  { id: 'overview', label: 'Overview', min: 'admin' },
  { id: 'users', label: 'Users', min: 'admin' },
  { id: 'workers', label: 'Workers', min: 'admin' },
  { id: 'discovery', label: 'Candidates', min: 'admin' },
  { id: 'collect', label: 'Collect a VIN', min: 'expert' },
  { id: 'tools', label: 'Tools', min: 'admin' },
  { id: 'activity', label: 'Activity', min: 'admin' },
  { id: 'history', label: 'Search history', min: 'admin' },
  { id: 'spend', label: 'Spend', min: 'admin' },
  { id: 'settings', label: 'Settings', min: 'admin' },
  { id: 'layout', label: 'Layout', min: 'admin' },
];
/* i18n:end */

export const TABS: { id: Tab; label: string; min: Role; href: string }[] = [
  ...SECTIONS.slice(0, 3).map((s) => ({ ...s, href: s.id === 'overview' ? '#/admin' : `#/admin/${s.id}` })),
  { id: 'ops', label: 'Ops', min: 'admin', href: '#/admin/ops' },
  ...SECTIONS.slice(3).map((s) => ({ ...s, href: `#/admin/${s.id}` })),
];
