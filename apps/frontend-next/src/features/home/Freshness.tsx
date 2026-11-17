import { api } from '../../api/client';
import { useLang, useT, useTp } from '../../kit/i18n';
import { age, date, parseDay } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import { useCollectStatus } from '../report/collectStatus';

/**
 * meta.asof is EXCLUSIVE (the day after the snapshot's cutoff), so the last day covered is the
 * day before: the same rule as the header (shell/Header.tsx), so the two always agree.
 */
export function lastDay(asof: string): string {
  const d = new Date(`${asof.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return asof;
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Whole days from an ISO day to today (local), or null when it cannot be read. */
export function daysSince(iso: string | null | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const d = parseDay(iso);
  if (!d) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today.getTime() - d.getTime()) / 86_400_000));
}

export type Freshness = 'fresh' | 'aging' | 'stale';
export function freshnessOf(days: number): Freshness {
  return days <= 3 ? 'fresh' : days <= 14 ? 'aging' : 'stale';
}

/**
 * The data date and how old it is, for every role (plan R8 "freshness banner"). Reads the same
 * /meta the header reads (the Demand Lab snapshot's as-of day), so the two never disagree.
 * The demo runs with the scrapers and the nightly refresh off, and says so: fefix1, only where the server says its
 * scrapers are off (GET /api/collect/status, `scrapers: false`). The sentence used to show on every instance,
 * the stage included, which does run them.
 */
export default function FreshnessBanner({ showAboutLink = true }: { showAboutLink?: boolean }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const meta = useApi(() => api.meta(), []);
  const scrapersOff = useCollectStatus()?.scrapers === false;
  const asof = meta.data?.asof ? lastDay(meta.data.asof) : null;
  const days = daysSince(asof);
  const kind: Freshness | null = days === null ? null : freshnessOf(days);

  if (meta.loading && !meta.data) {
    return <div className="home-fresh home-fresh--off" role="status">{t('Checking how old the data is…')}</div>;
  }
  if (!asof || days === null || !kind) {
    return (
      <div className="home-fresh home-fresh--bad" role="status">
        <strong>{t('The data date could not be read.')}</strong>{' '}
        {t('Numbers may still show, but this page cannot say how old they are.')}
      </div>
    );
  }
  return (
    <div className={`home-fresh home-fresh--${kind}`} role="status" data-testid="freshness">
      <div className="home-fresh-main">
        <span className="home-fresh-dot" aria-hidden="true" />
        <strong>{tp('Data to {date}, {age}', { date: date(asof, lang), age: age(asof, new Date(), tp) })}</strong>
      </div>
      <p>
        {kind === 'fresh' ? t('The data is current.')
          : kind === 'aging' ? t('The data is a few days old: prices and forecasts describe the market on that date.')
          : t('The data is more than two weeks old: prices and forecasts describe the market on that date, not today.')}
        {scrapersOff && <>{' '}{t('In this demo the scrapers and the nightly refresh are off, so this date does not move.')}</>}
        {scrapersOff && showAboutLink && <> <a className="dl-link" href="#/about">{t('What is live and what is off')}</a></>}
      </p>
    </div>
  );
}
