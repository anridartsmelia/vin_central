import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useT, useTp } from '../../kit/i18n';
import { useExplain } from '../../kit/explain';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import { Back, Chevron } from '../../kit/ui/icons';
import { api } from '../../api/client';
import type { VinPriceMeta } from '../../api/client';
import { LearnShell, useHref, useScreenName } from './common';
import { useAiResult } from './aiResult';

/**
 * #/learn/walk?step=N (spec 4.20, 5.7): six full-width steps in large type, for presenting
 * the app to others. Arrow keys move between steps; the step is in the URL, so a presenter
 * can reload or share any step. Each step links to the live screen it describes. The car
 * step uses a sample VIN from /api/vinprice/meta, so it also works in the baked copy
 * (which falls back to the Car entry page).
 *
 * Step 6 says what we do not know: the early-signal premise, the auction test, and the
 * AI answer, the last composed from the same data as #/learn/ai.
 */

interface Step { title: string; body: ReactNode; link?: { href: string; label: string } }

export default function PresenterWalk() {
  const t = useT();
  const tp = useTp();
  const route = useRoute();
  const href = useHref();
  const { source, stack } = useExplain();
  const meta = useApi<VinPriceMeta>(() => api.vinpriceMeta(), [], { enabled: !source.baked() });
  const ai = useAiResult();
  const sample = meta.data?.sample_vins?.[0] ?? null;
  const carHref = sample ? href(['car', 'vin', sample.vin], { repair: 1500 }) : href('/car');

  const steps: Step[] = [
    {
      title: t('1. The car'),
      body: <p>{t('Paste the VIN from the auction listing and your repair estimate. The app finds the car, its model and its years, and prices it. We never guess repairs: there is no bid without one.')}</p>,
      link: { href: carHref, label: sample ? tp('Open the example car: {car}', { car: sample.label }) : t('Open the Car page') },
    },
    {
      title: t('2. The price and its range'),
      body: (
        <p>{t('The resale price is what the car is likely to sell for in Rustavi on the date it is expected to sell, measured from how long our own cars took from the auction to the sale. Under it sits one range: 8 in 10 such cars sell inside it.')}</p>
      ),
      link: { href: carHref, label: t('See it on the example car') },
    },
    {
      title: t('3. The bid and what it rests on'),
      body: (
        <>
          <p>{t('"Bid up to" is the most you can pay and still keep your profit: the resale price when it sells, minus the cost of getting it here, your repairs and a repair contingency, your profit, and a safety cushion.')}</p>
          <p>{t('The cost of money while the car waits to sell is shown on its own line. It is not taken off the bid.')}</p>
        </>
      ),
      link: { href: sample ? href(['car', 'vin', sample.vin], { repair: 1500, sheet: 'number:max_bid' }) : carHref, label: t('Open "How the bid is built"') },
    },
    {
      title: t('4. The market, next 4 months'),
      body: <p>{t('Will sales rise or fall? One answer for the whole market, then one line per body type. These months have not happened yet, so no test has seen them; the Track record shows how the same methods did on past months.')}</p>,
      link: { href: href('/market'), label: t('Open the Market page') },
    },
    {
      title: t('5. How we test'),
      body: <p>{t('Every method is tested by pretending it is the past: we hide what happened, let it forecast, and compare. That is where "8 in 10", "typical miss" and "could not be told apart" come from.')}</p>,
      link: { href: href('/learn/test'), label: t('Open How we test') },
    },
    {
      title: t('6. What we do not know'),
      body: (
        <ul>
          <li>{t('Early signals: in our own data they have not yet been shown to come before a real rise. They are leads, not facts.')}</li>
          <li>{t('The auction price: its test is not valid yet, so it is never called the best.')}</li>
          <li>{ai.result ? ai.result.sentence
            : ai.state === 'none' ? t('The AI methods have no test results in this copy of the data.')
            : ai.state === 'error' ? t('The AI result could not be loaded just now.')
            : t('Loading the AI result…')}</li>
        </ul>
      ),
      link: { href: href('/learn/ai'), label: t('Open the AI result') },
    },
  ];

  const n = steps.length;
  const raw = Number(route.query.get('step') ?? '1');
  const i = Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 1), n) - 1 : 0;
  const go = (k: number) => route.setQuery({ step: Math.min(Math.max(k, 0), n - 1) + 1 }, true);
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = useScreenName();

  // Arrow keys move between steps, unless a sheet is open or the reader is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (stack.length) return;
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(i + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(i - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const s = steps[i];
  return (
    <LearnShell page="walk" title={screen('dl.learn.walk')} back={{ path: '/learn', label: t('Learn') }}>
      <section className="dl-learn-walk" aria-roledescription={t('slide')} aria-labelledby="walk-step">
        <p className="dl-learn-walk-count">{tp('{i} of {n}', { i: i + 1, n })}</p>
        <h2 id="walk-step" ref={heading} tabIndex={-1} aria-live="polite">{s.title}</h2>
        <div className="dl-learn-walk-body">{s.body}</div>
        {s.link && <p><a className="dl-btn dl-btn--ghost" href={s.link.href}>{s.link.label}</a></p>}
      </section>
      <nav className="dl-learn-walk-nav dl-learn-noprint" aria-label={t('Steps')}>
        <button type="button" className="dl-btn dl-btn--ghost" disabled={i === 0} onClick={() => go(i - 1)}>
          <Back size={18} /> {t('Back')}
        </button>
        <button type="button" className="dl-btn" disabled={i === n - 1} onClick={() => go(i + 1)}>
          {t('Next')} <Chevron size={18} />
        </button>
      </nav>
      <p className="dl-learn-note dl-learn-noprint">{t('Use the left and right arrow keys to move between steps.')}</p>
    </LearnShell>
  );
}
