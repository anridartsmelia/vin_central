import type { ReactNode } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import { useExplain } from '../../kit/explain';
import { date, dateTime, snapshotDate } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import { FailState, LoadingState } from '../../kit/ui';
import { api } from '../../api/client';
import { metaShared } from '../market/load';
import type { Meta, VinPriceMeta } from '../../api/client';
import { LearnShell, Reg, useScreenName } from './common';
import { useTerms } from './Glossary';

/**
 * #/learn/data (spec 4.20): where the data comes from. Each source is a registry term of
 * kind "source" (WP7), shown with its one-line description, opening its term sheet, and,
 * where the API says so, how recent it is. Dates only where the app actually knows them:
 * a source without a date says nothing rather than guessing one.
 */
export default function DataSources() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const { open, source } = useExplain();
  const { terms, error, retry } = useTerms();
  // One shared /api/m/lab/meta request per session (features/market/load), not one per page.
  const meta = useApi<Meta>(() => metaShared(), []);
  // Optional: the car-database copy date. Not in a baked copy.
  const vp = useApi<VinPriceMeta>(() => api.vinpriceMeta(), [], { enabled: !source.baked() });
  const title = useScreenName()('dl.learn.data');
  const back = { path: '/learn', label: t('Learn') };

  if (!terms) {
    return (
      <LearnShell page="data" title={title} back={back}>
        {error ? <FailState what={t('the list of data sources')} onRetry={retry} error={error} />
          : <LoadingState what={t('the list of data sources')} lines={5} />}
      </LearnShell>
    );
  }

  const sources = terms.filter((x) => x.kind === 'source' && !x.alias_of);
  const m = meta.data;
  const central = vp.data?.inputs?.central ? snapshotDate(vp.data.inputs.central) : null;
  const snap = m?.snapshot ? snapshotDate(m.snapshot) : null;

  return (
    <LearnShell page="data" title={title} back={back}
                lede={t('Each source below says what it holds and, where we know it, how recent it is. Tap a source for the longer explanation.')}>
      <DatedList>
        {sources.map((s) => {
          const when: string[] = [];
          if (s.id === 'our_sales' && m) {
            when.push(tp('Sales from {from} to {to}.', { from: date(m.coverage_start, lang), to: date(m.asof, lang) }));
          }
          if (s.id === 'car_database' && central) {
            when.push(tp('This copy was taken on {date}.', { date: dateTime(central.toISOString(), lang) }));
          }
          if (s.id === 'saved_copy' && snap) {
            when.push(tp('The figures on screen come from the copy taken on {date}.', { date: dateTime(snap.toISOString(), lang) }));
          }
          return (
            <li key={s.id} className="dl-learn-term">
              <button type="button" className="dl-learn-term-name" onClick={(e) => open(`term:${s.id}`, e.currentTarget)}>
                <Reg b={s.term} />
              </button>
              <p className="dl-learn-term-short"><Reg b={s.short} /></p>
              {when.map((w, i) => <p key={i} className="dl-learn-term-when">{w}</p>)}
            </li>
          );
        })}
      </DatedList>
      {!sources.length && <p role="status">{t('The list of data sources is not available yet.')}</p>}
      {meta.error && <FailState what={t('the data dates')} onRetry={meta.retry} error={meta.error} />}
    </LearnShell>
  );
}

function DatedList({ children }: { children: ReactNode }) {
  return <ul className="dl-learn-terms">{children}</ul>;
}
