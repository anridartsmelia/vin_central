import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { useLang } from '../../legacy/vc/ui/lang';
import type { SubmitResult } from '../../legacy/vc/api/types';
import { vinCheck, vehicleName } from '../../legacy/vc/lib/format';
import { useToast } from '../../legacy/vc/ui/Toast';
import { useT } from '../../legacy/vc/ui/strings';
import { useT as useKitT, useTp } from '../../kit/i18n';
import { OffNote, useOffReason, useSourceStatus } from './sourceStatus';
import { Term } from '../../legacy/vc/ui/Term';
import { Search, Car, Check, Warn } from '../../legacy/vc/ui/icons';

const EXAMPLE = '1N4AL3AP8EN388880';

/** How often to ask the backend how a queued lookup is getting on. */
const POLL_MS = 2500;

/**
 * What each terminal state should say once the gathering finishes. The backend
 * owns the vocabulary (gathering/status.ts); this is only how it reads here.
 */
/* i18n:keys */
const DONE_COPY: Record<string, { tone: 'ok' | 'warn' | 'bad'; text: string }> = {
  ready: { tone: 'ok', text: 'every source collected' },
  partial: { tone: 'warn', text: 'collected, but some sources failed' },
  error: { tone: 'bad', text: 'could not be collected' },
};
/* i18n:end */

/** The three structural blocks of a VIN, by character position. */
const VIN_SEGMENTS: { label: string; length: number }[] = [
  { label: 'WMI', length: 3 },
  { label: 'VDS', length: 6 },
  { label: 'VIS', length: 8 },
];

/**
 * Live position ruler under the input: one cell per VIN character, grouped
 * into WMI / VDS / VIS. Cells fill as you type; the tone tracks the same
 * validity state as the hint text below it.
 */
function VinRuler({ filled, tone }: { filled: number; tone: string }) {
  let offset = 0;
  return (
    <div className={`vinruler ${tone}`} aria-hidden="true">
      {VIN_SEGMENTS.map((seg) => {
        const start = offset;
        offset += seg.length;
        return (
          <div className="vr-seg" key={seg.label}>
            <div className="vr-cells">
              {Array.from({ length: seg.length }, (_, i) => (
                <span key={i} className={`vr-cell ${start + i < filled ? 'fill' : ''}`} />
              ))}
            </div>
            <span className="vr-lbl">{seg.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function CollectHero({ onCollected }: { onCollected: (vin: string) => void }) {
  const toast = useToast();
  const t = useT();
  const kt = useKitT();
  const tp = useTp();
  const { lang } = useLang();
  // GET /api/collect/status: the per-VIN collection starts with the paid API Auctions lookup; without its key the
  // backend refuses it (503), so the button is off with the reason.
  const paidOff = useSourceStatus()?.apiauctions === false;
  const offReason = useOffReason();
  const [vin, setVin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);
  /** Live gathering status for the VIN in `result`, once it has been queued. */
  const [live, setLive] = useState<{ status: string; terminal: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const check = vinCheck(vin, lang);
  const clean = vin.trim().toUpperCase();

  /**
   * Follow a queued lookup to its end.
   *
   * The result bar used to render whatever `submitVin` returned and never look
   * again, so a new VIN showed "gathering…" with a spinner permanently — long
   * after the backend had finished and "Recent lookups" below it said Ready.
   * `/vehicles/:vin/status` existed for exactly this and had never been called
   * from the frontend.
   *
   * A chained timeout rather than an interval: on a slow connection intervals
   * stack up requests faster than they complete.
   */
  const follow = useCallback((vinToWatch: string) => {
    window.clearTimeout(timer.current);
    let stopped = false;
    const tick = async () => {
      try {
        const st = await api.vinStatus(vinToWatch);
        if (stopped) return;
        setLive({ status: st.status, terminal: !!st.terminal });
        if (!st.terminal) timer.current = window.setTimeout(tick, POLL_MS);
      } catch {
        // A failed poll is not a failed lookup — back off and try again.
        if (!stopped) timer.current = window.setTimeout(tick, POLL_MS * 2);
      }
    };
    timer.current = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer.current);
    };
  }, []);

  // Never leave a timer running behind an unmounted hero.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function lookup() {
    // fefix1: Enter in the box goes through the same checks as the (disabled) button: no look-up of a VIN that is not
    // valid yet, and none while the paid lookup it starts with is not set up here.
    if (busy) return;
    if (!check.ok) {
      toast.err(kt('Enter a full VIN to collect.'));
      return;
    }
    if (paidOff) {
      toast.err(offReason);
      return;
    }
    setBusy(true);
    toast.info(tp('Looking up {vin}…', { vin: clean }));
    try {
      const res = await api.submitVin(clean);
      setResult(res);
      setLive(null);
      // Anything not already complete gets followed to a terminal state.
      if (!res.existing) follow(clean);
      if (res.existing) {
        toast.ok(tp('{car}: already on file, shown from our database.', { car: vehicleName(res.vehicle) }));
        // Nothing to wait for: the car is on file, so it opens straight away.
        onCollected(clean);
      } else if (res.accepted) {
        toast.info(tp('{vin} queued: collecting API Auctions, NHTSA, CarFax and AutoHelperBot in the background. Watch “Recent lookups”.', { vin: clean }));
      } else {
        toast.info(tp('{vin} is already being gathered.', { vin: clean }));
      }
      // fefix1: a queued look-up stays on this page, so the progress bar below follows it to the end ("Open anyway"
      // opens the car at any time). It used to jump to the car page at once, and nobody ever saw the progress.
    } catch (e) {
      toast.err(errorText(e, { en: kt('Lookup failed. Please try again.'), ka: kt('Lookup failed. Please try again.') }));
    } finally {
      setBusy(false);
    }
  }

  const rulerTone = busy ? 'busy' : !clean ? '' : check.ok ? 'ok' : 'bad';

  return (
    <section className="hero">
      <p className="eyebrow">Copart · IAAI · myauto.ge</p>
      <h1>{t('heroTitle')}</h1>
      {/* Names the thing the reader has in hand (a VIN) and what happens
          next, rather than listing the systems we happen to call. */}
      <p className="lead">
        {t('heroLead').split('VIN')[0]}
        <Term k="vin">VIN</Term>
        {t('heroLead').split('VIN')[1]}
      </p>

      <div className="searchcard">
        <div className="searchrow">
          <Search size={22} />
          <input
            value={vin}
            onChange={(e) => setVin(e.target.value.toUpperCase())}
            placeholder={t('heroPlaceholder')}
            maxLength={17}
            spellCheck={false}
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void lookup(); } }}
          />
          {/* Disabled until the VIN is actually valid: a click starts a paid
              collection (~$1 for a new VIN), so "click and find out" is the
              wrong affordance. */}
          <button
            className="btn btn-primary btn-lg"
            onClick={lookup}
            disabled={busy || !check.ok || paidOff}
            title={
              paidOff
                ? offReason
                : check.ok
                  ? t('costHint')
                  : t('needFullVin')
            }
          >
            {busy ? <><span className="spin" /> {t('lookingUp')}…</> : t('lookUp')}
          </button>
        </div>
        <VinRuler filled={clean.length} tone={rulerTone} />
        {(check.hint || !vin) && (
          <div className={`hint ${check.hint ? (check.ok ? 'ok' : 'bad') : 'neutral'}`}>
            {check.hint || <button className="example-link" onClick={() => setVin(EXAMPLE)}>{t('tryExample')}</button>}
          </div>
        )}
        {paidOff && (
          <OffNote what={kt('Collecting a new VIN starts with the paid auction lookup, and its key is not set on this instance. Cars already on file still open from All cars.')} />
        )}
      </div>

      {result && !busy && <ResultBar result={result} live={live} onOpen={onCollected} />}
    </section>
  );
}

/**
 * The outcome strip under the search box.
 *
 * Three states, and it must be able to reach the third: queued (spinner),
 * running (spinner, live status), finished (icon + what happened). It reports
 * the backend's own status rather than inferring one, so "partial" reads as
 * partial instead of quietly looking like success.
 */
function ResultBar({
  result,
  live,
  onOpen,
}: {
  result: SubmitResult;
  live: { status: string; terminal: boolean } | null;
  onOpen: (vin: string) => void;
}) {
  const t = useKitT();
  const done = result.existing
    ? { tone: 'ok' as const, text: t('already on file') }
    : live?.terminal
      ? (DONE_COPY[live.status] ? { ...DONE_COPY[live.status], text: t(DONE_COPY[live.status].text) } : { tone: 'ok' as const, text: live.status })
      : null;

  const name = result.existing ? vehicleName(result.vehicle) : result.vin;

  return (
    <div className={`resultbar ${done ? done.tone : ''}`}>
      {!done ? (
        <span className="spin" />
      ) : done.tone === 'ok' ? (
        <Check size={16} />
      ) : (
        <Warn size={16} />
      )}
      <b>{name}</b>
      <span className="muted">
        {done ? done.text : live?.status === 'gathering' ? t('collecting…') : t('queued…')}
      </span>
      <button className="btn btn-soft" onClick={() => onOpen(result.vin)}>
        <Car size={16} /> {done ? t('View report') : t('Open anyway')}
      </button>
    </div>
  );
}
