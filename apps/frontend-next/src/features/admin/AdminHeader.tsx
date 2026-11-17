import type { ReactNode } from 'react';
import { useT } from '../../kit/i18n';
import { PageHeader } from '../../kit/ui';
import { useAuth } from '../../legacy/vc/auth/AuthContext';
import { TABS } from './sections';
import type { Tab } from './sections';
import './admin.css';

/**
 * The one header every admin page shows (#/admin/*, and Ops at #/admin/ops): the kit PageHeader
 * (UX-REFACTOR section 2) with the admin section tabs, hidden by role (never greyed). PageHeader
 * sets the browser tab title "<page> - VIN Central".
 */
export default function AdminHeader({ active, title, sub, source, dataDate, actions }: {
  active: Tab | null;
  /** Already translated. */
  title: string;
  sub?: ReactNode;
  source?: ReactNode;
  dataDate?: string | Date | null;
  actions?: ReactNode;
}) {
  const t = useT();
  const { atLeast } = useAuth();
  const tabs = TABS.filter((s) => atLeast(s.min));
  const current = TABS.find((s) => s.id === active);
  const pageTitle = active && active !== 'overview' && current && tabs.length > 1 ? `${title}: ${t(current.label)}` : title;
  return (
    <div className="adm-head">
      <PageHeader title={pageTitle} sub={sub} source={source} dataDate={dataDate} actions={actions}
        tabs={tabs.length > 1 ? tabs.map((s) => ({ id: s.id, label: t(s.label), href: s.href, active: s.id === active })) : undefined} />
    </div>
  );
}
