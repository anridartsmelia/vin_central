import type { ReactNode } from 'react';
import { PageHeader } from '../../../kit/ui';
import { useAuth } from '../auth/AuthContext';
import { useLang } from './lang';
import '../cars-ui.css';

/**
 * UX refactor (cars task): the page header of the All cars area (collected cars, myauto.ge,
 * AI decisions). It follows the kit PageHeader contract (docs/ux/UX-REFACTOR.md section 2):
 * one Barlow Condensed title, a plain one-line sub, "Data as of" + source chip, actions on the
 * right (wrapping under the title below 640 px), tabs, and the tab title "<page> - VIN Central".
 * Renders the kit PageHeader with the area's tabs (Collected cars / myauto.ge / AI decisions).
 */
export type CarsTab = 'cars' | 'myauto' | 'ai';

export function CarsHeader({
  title, sub, dataDate, source, actions, tab,
}: {
  title: string;
  sub?: ReactNode;
  dataDate?: string | null;
  source?: string;
  actions?: ReactNode;
  tab?: CarsTab;
}) {
  const { ka } = useLang();
  const { atLeast } = useAuth();
  const tabs: { id: CarsTab; label: string; href: string; show: boolean }[] = [
    { id: 'cars', label: ka ? 'შეგროვებული მანქანები' : 'Collected cars', href: '#/car/list', show: true }, // [native]
    { id: 'myauto', label: 'myauto.ge', href: '#/market/listings', show: true },
    { id: 'ai', label: ka ? 'AI გადაწყვეტილებები' : 'AI decisions', href: '#/car/ai', show: atLeast('admin') }, // [native]
  ];
  // The kit PageHeader (src/kit/ui/Page.tsx): same title size, data line and tabs as every kit page.
  return (
    <PageHeader
      title={title}
      sub={sub}
      dataDate={dataDate}
      source={source}
      actions={actions}
      tabs={tab ? tabs.filter((x) => x.show).map((x) => ({ id: x.id, label: x.label, href: x.href, active: x.id === tab })) : undefined}
    />
  );
}

/** Kit-look section card: title, optional sub, data date / source, and its body. */
export function CarsSection({
  title, sub, meta, actions, children, flush,
}: {
  title: ReactNode;
  sub?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="cars-sec">
      <div className="cars-sec-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="cars-sec-title">{title}</h2>
          {sub && <p className="cars-sec-sub">{sub}</p>}
        </div>
        {meta && <div className="cars-sec-meta">{meta}</div>}
        {actions && <div className="cars-sec-actions">{actions}</div>}
      </div>
      <div className={flush ? 'cars-sec-body flush' : 'cars-sec-body'}>{children}</div>
    </section>
  );
}

/** Today's date in ISO form (the "Data as of" of a list read live from the database). */
export const todayIso = () => new Date().toISOString().slice(0, 10);
