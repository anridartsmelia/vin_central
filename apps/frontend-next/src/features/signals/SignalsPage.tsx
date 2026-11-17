import { useMemo } from 'react';
import { api } from '../../api/client';
import type { EmergingScan, EmergingSignal } from '../../api/client';
import { useExplain, useRegisterNumbers, useRegisterScreens } from '../../kit/explain/context';
import type { ScreenDef } from '../../kit/explain/context';
import Tour from '../../kit/explain/Tour';
import { useRegisterTourStarter } from '../../shell/tour';
import { baked } from '../../kit/http';
import { count, ratio } from '../../kit/fmt';
import { modelName as carName } from '../carmodel/generations';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import AnswerRow from '../../kit/ui/AnswerRow';
import FailState from '../../kit/ui/FailState';
import { LoadingState, PageHeader } from '../../kit/ui';
import { lastDataDay, marketTabs, metaShared, regimeShared } from '../market/load';
import Field from '../../kit/ui/Field';
import Fold from '../../kit/ui/Fold';
import MoreDivider from '../../kit/ui/MoreDivider';
import { WarnBox } from '../../kit/ui/WarnBox';
import { Chevron } from '../../kit/ui/icons';
import CombinationGrid from '../emerging/CombinationGrid';
import {
  EMERGING_RATIO, REGIME, REGIME_WORD, premiseShown, ratioConfidence, regimeConfidence, regimeState,
} from './numbers';
import type { RatioData, RegimeData } from './numbers';
import { ReadDetectorSheet, TrackRecordSheet } from './sheets';
import { SIGNALS_TOUR_ID, signalsTour } from './tour';
import {
  LUCK_WORD, NEW_KINDS, kindWords, SETTINGS, SETTING_HELP, SETTING_LABEL, bh, luckWord, oneDecimal,
} from './words';
import type { SettingId } from './words';
import './signals.css';

/** At most this many leads above "more" (spec 4.14). */
const MAX_ROWS = 5;

/**
 * Signals, `#/signals` (WP6; spec 3.2, 4.14): "What is starting to move?"
 *
 * Order is fixed and is the point of the page:
 *   1. "Read this first": the premise behind the list is not shown in our data. Always
 *      first, never folded, and it renders even when the scan cannot load.
 *   2. Show / Kind: how careful the list is, and which kind of new car.
 *   3. Worth a look: at most 5 leads, each "N x its price group . could be luck: <word>",
 *      with how many of them chance alone would produce printed beside the count.
 *   4. more: the closest calls (fold), the nine combinations (sheet), "Has the market
 *      changed?" (number:regime sheet), and how the list is made (the method sheet).
 *
 * State in the URL (spec 2.9): ?setting=loose|balanced|tight&kind=<kind>&tour=1.
 * Server prose (reasons for and against, the reference class) is composed in the reader's
 * language: useApi refetches on a language switch, and the API takes ?lang=.
 */
export default function SignalsPage() {
  const x = useTx();
  const { t, tp } = x;
  const route = useRoute();
  const { open, openNumber } = useExplain();
  const q = route.query;
  const setting: SettingId = (SETTINGS as readonly string[]).includes(q.get('setting') ?? '')
    ? (q.get('setting') as SettingId) : 'balanced';
  const kindQ = q.get('kind') ?? '';
  const kind = (NEW_KINDS as readonly string[]).includes(kindQ) ? kindQ : '';
  const touring = q.get('tour') === '1';
  useRegisterTourStarter('signals', () => route.setQuery({ tour: 1 }, true));
  const isBaked = !!baked();

  const scan = useApi(() => api.emerging({ setting, include_all: 'true', ...(kind ? { kinds: kind } : {}) }),
                      [setting, kind], { enabled: !isBaked, timeoutMs: 30_000 });
  const regime = useApi(() => regimeShared(), []);
  const meta = useApi(() => metaShared(), []);

  // ---- the leads, with "could be luck" always allowing for how many models were checked
  const leads = useMemo(() => {
    const d = scan.data;
    if (!d) return null;
    const qs = d.correction === 'bh' ? d.signals.map((s) => s.q_speed) : bh(d.signals.map((s) => s.p_speed));
    const all: RatioData[] = d.signals.map((s, i) => ({ s, scan: d, q: qs[i] }));
    return { flagged: all.filter((r) => r.s.flagged), rest: all.filter((r) => !r.s.flagged) };
  }, [scan.data]);

  // ---- explanation registrations (so ?sheet= links reopen on reload). EMERGING_RATIO is
  // not registered: each row opens it with its own data (openNumber), and a registered entry
  // would win over that and show the wrong car.
  const regimeData: RegimeData | null = useMemo(
    () => (regime.data ? { r: regime.data, asof: meta.data?.asof ?? null } : null),
    [regime.data, meta.data]);
  useRegisterNumbers(REGIME_SPECS, regimeData);
  const record = scan.data?.track_record ?? null;
  const screens = useMemo<Record<string, ScreenDef>>(() => ({
    signals_grid: { title: t('How the 9 combinations look'), render: () => <CombinationGrid /> },
    read_detector_chart: { title: t('Read this chart'), render: () => <ReadDetectorSheet /> },
    ...(record ? { signals_record: { title: t('How well has this worked so far?'),
                                     render: () => <TrackRecordSheet r={record} /> } } : {}),
  }), [t, record]);
  useRegisterScreens(screens);

  const openLead = (d: RatioData) => openNumber(EMERGING_RATIO, d, document.activeElement as HTMLElement | null);
  const shown = scan.data ? premiseShown(scan.data) : false;

  return (
    <main className="dl-page sig-page" data-page="signals">
      <PageHeader title={t('Signals')} sub={t('What is starting to move?')}
                  dataDate={lastDataDay(meta.data?.asof)} source={t('Our own sales records')}
                  tabs={marketTabs('signals', t)} />

      {/* 1. Read this first: never folded, and shown even when the scan is missing. */}
      <section className="sig-premise" data-tour="signals.premise" aria-label={t('Read this first')}>
        <WarnBox title={t('Read this first')}>
          <p>
            {!scan.data
              ? t('Treat every row on this page as a lead to check, not a fact: the idea behind the list has not been shown to hold in our own data.')
              : shown
                ? t('We tested the idea behind this list on past data, and it held: faster-selling models went on to sell more. The flags themselves cannot be scored yet, so treat the rows as leads.')
                : t('We tested the idea behind this list on past data and could not yet tell it apart from chance. Treat the rows below as leads, not facts.')}
          </p>
          {record && (
            <button type="button" className="dl-link sig-premise-link"
                    onClick={(e) => open('screen:signals_record', e.currentTarget)}>
              {t('Track record')} <Chevron size={14} />
            </button>
          )}
        </WarnBox>
      </section>

      {isBaked ? (
        <WarnBox title={t('Not in this saved copy')}>
          <p>{t('The early-warning list needs the live server: this saved copy does not carry it. Whether the market has changed is still shown below.')}</p>
        </WarnBox>
      ) : (
        <>
          {/* 2. How careful, and which kind of new car */}
          <section className="sig-tools" data-tour="signals.setting" aria-label={t('How careful should this be?')}>
            <Field label={t('Show')} hint={t('How many leads you see against how many are luck')}
                   tip={t(SETTING_HELP[setting])} termId="chance_luck">
              <select value={setting} onChange={(e) => route.setQuery({ setting: e.target.value === 'balanced' ? null : e.target.value }, true)}>
                {SETTINGS.map((k) => <option key={k} value={k}>{t(SETTING_LABEL[k])}</option>)}
              </select>
            </Field>
            <Field label={t('Kind')} hint={t('Which kind of new car to look for')}
                   tip={t('Three ways a car can be new here: never carried before, a new shape of a familiar car, or back after a long absence.')}>
              <select value={kind} onChange={(e) => route.setQuery({ kind: e.target.value || null }, true)}>
                <option value="">{t('all new and returning')}</option>
                {NEW_KINDS.map((k) => <option key={k} value={k}>{kindWords(k, t).label}</option>)}
              </select>
            </Field>
          </section>

          {/* 3. Worth a look */}
          <section className={'sig-list' + (scan.loading && scan.data ? ' sig-busy' : '')}
                   data-tour="signals.list" aria-busy={scan.loading || undefined} aria-labelledby="sig-list-h">
            <h2 id="sig-list-h">{t('Worth a look')}</h2>
            {scan.error ? (
              <FailState what={t('the trend scan')} error={scan.error} onRetry={scan.retry} />
            ) : !scan.data || !leads ? (
              <LoadingState what={t('the trend scan')} lines={4} onRetry={scan.retry} />
            ) : (
              <>
                <ListHead d={scan.data} />
                {leads.flagged.length === 0 ? (
                  <div className="sig-empty">
                    <p className="sig-empty-title">{t('Nothing stands out this month')}</p>
                    <p>{tp('{n} recent arrivals had enough sales to test, and none of them beat cars of their own price by more than luck would explain. That is a real answer, not a missing one — most months in a steady market look like this.',
                           { n: count(scan.data.tested) })}</p>
                    <p>{t('The closest calls are under “more”. A car near the top there is worth watching next month: two unusual months in a row are much harder to get by chance than one.')}</p>
                  </div>
                ) : (
                  <div className="sig-rows">
                    {leads.flagged.slice(0, MAX_ROWS).map((d) => <LeadRow key={d.s.unit} d={d} onOpen={openLead} />)}
                  </div>
                )}
                {scan.loading && <p className="sig-updating" aria-live="polite">{t('Updating…')}</p>}
              </>
            )}
          </section>
        </>
      )}

      {/* 4. more */}
      <section className="sig-more" data-tour="signals.more" aria-label={t('more')}>
        <MoreDivider />
        {leads && leads.flagged.length > MAX_ROWS && (
          <Fold title={t('More leads')} count={leads.flagged.length - MAX_ROWS}>
            <div className="sig-rows">
              {leads.flagged.slice(MAX_ROWS).map((d) => <LeadRow key={d.s.unit} d={d} onOpen={openLead} />)}
            </div>
          </Fold>
        )}
        {leads && (
          <Fold title={t('Closest calls')} count={leads.rest.length}>
            <p className="sig-note">{t('Sorted by how unusual they looked. None of these cleared the bar, but the ones at the top came nearest.')}</p>
            <div className="sig-rows">
              {leads.rest.map((d) => <LeadRow key={d.s.unit} d={d} onOpen={openLead} />)}
            </div>
          </Fold>
        )}
        {!isBaked && (
          <AnswerRow label={t('How the 9 combinations look')} value=""
                     sub={t('Three ways a car can be new, at three levels of caution')}
                     open="screen:signals_grid" />
        )}
        {regime.error ? (
          <FailState what={t('whether the market has changed')} error={regime.error} onRetry={regime.retry} />
        ) : regimeData ? (
          <AnswerRow label={t('Has the market changed?')} value={t(REGIME_WORD[regimeState(regimeData.r)])}
                     level={regimeConfidence().level}
                     tone={regimeState(regimeData.r) === 'quiet' ? 'normal' : 'warn'}
                     sub={t('Watches the share of listed cars that sell, and the share of auction buys that reach the market')}
                     open="number:regime" />
        ) : (
          <LoadingState what={t('whether the market has changed')} lines={1} onRetry={regime.retry} />
        )}
        <AnswerRow label={t('How the list is made')} value="" sub={t('The method, what it reads, and when not to trust it')}
                   open="model:emerging" />
        <button type="button" className="dl-link sig-tour-link" onClick={() => route.setQuery({ tour: 1 }, true)}>
          {t('Show me around this page')}
        </button>
      </section>

      {touring && (
        <Tour id={SIGNALS_TOUR_ID} steps={signalsTour(t)} onEnd={() => route.setQuery({ tour: null }, true)} />
      )}
    </main>
  );
}

const REGIME_SPECS = { REGIME };

/** "1 of 23 checked . about 1.2 of these could be chance alone": never a count without its noise. */
function ListHead({ d }: { d: EmergingScan }) {
  const x = useTx();
  const e = oneDecimal(d.expected_false);
  return (
    <p className="sig-list-head">
      {x.tp('{f} of {n} checked', { f: count(d.flagged), n: count(d.tested) })}
      {d.correction === 'none'
        ? ' . ' + x.tp('about {e} of the {n} checked would look this unusual by chance alone', { e, n: count(d.tested) })
        : d.flagged > 0 ? ' . ' + x.tp('about {e} of these could be chance alone', { e }) : ''}
    </p>
  );
}

/** One lead: the car, how much faster than its price group, the range and the luck word. */
function LeadRow({ d, onOpen }: { d: RatioData; onOpen: (d: RatioData) => void }) {
  const x = useTx();
  const s: EmergingSignal = d.s;
  const kind = kindWords(s.kind, x.t);
  const range = s.ci_low != null && s.ci_high != null
    ? x.tp('could be {lo} to {hi}', { lo: ratio(s.ci_low), hi: ratio(s.ci_high) }) : null;
  const luck = x.tp('could be luck: {word}', { word: x.t(LUCK_WORD[luckWord(d.q)]) });
  return (
    <AnswerRow
      label={carName(s.unit)}
      value={s.ratio == null ? x.t('not measured') : ratio(s.ratio)}
      level={ratioConfidence(d).level}
      tone={s.flagged ? 'normal' : 'muted'}
      sub={(
        <>
          <span className="sig-row-line">
            {x.t('as fast as cars of its price')} . {kind.label}
            {!s.mapped && <> . {x.t('not in our model list')}</>}
          </span>
          <span className="sig-row-line">{range ? range + ' . ' : ''}{luck}</span>
        </>
      )}
      open={() => onOpen(d)}
    />
  );
}
