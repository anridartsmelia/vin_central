import { useCallback, useEffect, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import type { AiAssessment, AiReadiness, SourceState } from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Spark, Doc, Warn, Check } from '../../legacy/vc/ui/icons';
import { ReportModal } from './ReportModal';
import { useLang } from '../../legacy/vc/ui/lang';
import { VERDICT_EN, VERDICT_KA, VERDICT_TONE, cents, humanCode, pct, stamp } from './labels';

const POLL_MS = 2500;

/** One status probe per page load — every drawer would otherwise re-ask. */
let statusProbe: Promise<{ configured: boolean }> | null = null;
const probeStatus = () => (statusProbe ??= api.aiStatus().catch(() => ({ configured: false })));

/**
 * The AI block inside the vehicle drawer: trigger, live progress, the standing
 * verdict, and every earlier run for this VIN. A run outlives the drawer — it
 * is a database row, so closing and reopening picks the progress back up.
 */
export function AiPanel({ vin }: { vin: string }) {
  const toast = useToast();
  // Georgian drafts in this panel are [native].
  const { ka } = useLang();
  const L = (en: string, kaS: string) => (ka ? kaS : en);
  const VERDICT = ka ? VERDICT_KA : VERDICT_EN;
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [rows, setRows] = useState<AiAssessment[] | null>(null);
  // fefix1: a failed history is said (with Try again). It used to read as "never assessed" and offer Run, and a VIN
  // is assessed once: running it again on a read failure could buy a second assessment.
  const [histErr, setHistErr] = useState<unknown>(null);
  const [open, setOpen] = useState<AiAssessment | null>(null);
  const [starting, setStarting] = useState(false);
  const [ready, setReady] = useState<AiReadiness | null>(null);

  useEffect(() => { probeStatus().then((s) => setConfigured(s.configured)); }, []);

  // Per VIN, not cached: a collection run finishing should unblock the trigger
  // without a page reload, so this is refetched whenever the drawer reopens.
  const loadReadiness = useCallback(
    () => api.aiReadiness(vin).then(setReady).catch(() => setReady(null)),
    [vin],
  );
  useEffect(() => { setReady(null); loadReadiness(); }, [loadReadiness]);

  const load = useCallback(() => {
    let live = true;
    setHistErr(null);
    api.aiHistory(vin).then((r) => { if (live) setRows(r); }, (e) => { if (live) { setRows(null); setHistErr(e); } });
    return () => { live = false; };
  }, [vin]);
  useEffect(() => { setRows(null); return load(); }, [load]);

  const current = rows?.[0] ?? null;
  const running = current?.status === 'running';
  // An assessment is bought once and never re-run, so it must not be spent on a
  // VIN nobody finished collecting. The backend refuses either way; disabling
  // the button is so nobody has to discover that by clicking it.
  const blocked = !!ready && !ready.ready;
  // A damage failure still leaves a valid guarantee verdict on the row — show it
  // rather than hiding a decision we already paid for.
  const readable = !!current && !running && !!current.guarantee;
  // A VIN is assessed once. Only an attempt that produced no verdict at all
  // leaves anything to run — the backend refuses the rest.
  const settled = !!current?.verdict;

  // Poll only while something is in flight; a chained timeout keeps requests
  // from stacking up on a slow connection.
  useEffect(() => {
    if (!running || !current) return;
    let live = true;
    let timer: number;
    const tick = async () => {
      try {
        const fresh = await api.aiAssessment(current.id);
        if (!live) return;
        setRows((prev) => (prev ? prev.map((r) => (r.id === fresh.id ? fresh : r)) : [fresh]));
        if (fresh.status === 'running') timer = window.setTimeout(tick, POLL_MS);
        else if (fresh.status === 'done') toast.ok(L('Assessment complete', 'შეფასება დასრულდა') + (fresh.verdict ? ` — ${VERDICT[fresh.verdict] ?? fresh.verdict.replace(/_/g, ' ')}` : ''));
        else toast.err((!ka && fresh.error) || L('The assessment failed.', 'შეფასება ვერ მოხერხდა.'));
      } catch {
        if (live) timer = window.setTimeout(tick, POLL_MS * 2);
      }
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [running, current, toast]);

  async function start() {
    setStarting(true);
    try {
      const row = await api.aiAssess(vin);
      setRows((prev) => [row, ...(prev ?? [])]);
      toast.info(L('Assessment started — this takes a couple of minutes.', 'შეფასება დაიწყო — რამდენიმე წუთს გასტანს.'));
    } catch (e) {
      toast.err(errorText(e, { en: 'Could not start the assessment.', ka: 'შეფასების დაწყება ვერ მოხერხდა.' }));
    } finally {
      setStarting(false);
    }
  }


  return (
    <div className="block">
      <h4>
        <Spark size={14} /> {L('AI assessment', 'AI შეფასება')}
        {rows && rows.length > 0 && <span className="muted">· {ka ? `${rows.length} გაშვება` : `${rows.length} run${rows.length > 1 ? 's' : ''}`}</span>}
      </h4>

      {configured === false && (
        <div className="ai-callout">
          <Warn size={15} />
          <div>
            <b>{L('AI assessment is switched off on this instance.', 'AI შეფასება ამ სერვერზე გამორთულია.')}</b>
            <div>{L('No AI provider key is set on the backend, so a new guarantee decision cannot be run here. Reports already on file can still be opened.',
              'სერვერზე AI მომწოდებლის გასაღები არ არის, ამიტომ ახალი საგარანტიო გადაწყვეტილება აქ ვერ გაეშვება. უკვე შენახული ანგარიშები მაინც იხსნება.')}</div>
          </div>
        </div>
      )}

      {histErr != null && (
        <LoadFailed what={L('the earlier assessments of this car', 'ამ მანქანის წინა შეფასებები')} error={histErr} onRetry={() => { load(); }} />
      )}

      {!current && rows !== null && (
        <p className="muted ai-intro">
          {ka ? (
            <>კითხულობს ამ VIN-ზე ყველა წყაროს, კუკლის კრიტერიუმებით წყვეტს, ეკუთვნის თუ არა გარანტია, შემდეგ
              აუქციონის ფოტოებში ეძებს დაზიანებას და ძველი შეკეთების კვალს. VIN ფასდება <b>ერთხელ</b> — გადაწყვეტილება
              ინახება ჩანაწერად, ამიტომ გაშვებამდე ყველა წყარო უნდა იყოს შეგროვებული.</>
          ) : (
            <>Reads every source we hold for this VIN, decides guarantee eligibility against the
              doll criteria, then reads the auction photographs for damage and signs of prior repair.
              A VIN is assessed <b>once</b> — the verdict is kept as the record of the decision,
              so every source has to have been collected before it runs.</>
          )}
        </p>
      )}

      {/* With AI off on this instance the checklist would only ask for a collection nobody can run. */}
      {ready && !settled && configured !== false && <SourceChecklist ready={ready} onRecheck={loadReadiness} />}

      <div className="actions">
        {!settled && rows !== null && (
          <button
            className="btn btn-primary"
            disabled={starting || running || configured !== true || blocked}
            title={
              blocked
                ? L(`Collect ${ready?.sources.filter((s) => s.state === 'missing').map((s) => s.label).join(', ')} first.`,
                    `ჯერ შეაგროვეთ: ${ready?.sources.filter((s) => s.state === 'missing').map((s) => s.label).join(', ')}.`)
                : configured === false ? L('Not configured on this instance', 'ამ სერვერზე არ არის გამართული') : undefined
            }
            onClick={start}
          >
            {running ? <><span className="spin" /> {L('Assessing…', 'ფასდება…')}</>
              : starting ? <><span className="spin" /> {L('Starting…', 'იწყება…')}</>
              : current ? <>{L('Retry assessment', 'შეფასების თავიდან ცდა')} <span className="btn-cost">~$0.40</span></>
              : <><Spark size={15} /> {L('Run AI assessment', 'AI შეფასების გაშვება')} <span className="btn-cost">~$0.40</span></>}
          </button>
        )}
        {readable && current && (
          <button className="btn btn-primary" onClick={() => setOpen(current)}>
            <Doc size={15} /> {L('Open report', 'ანგარიშის გახსნა')}
          </button>
        )}
      </div>

      {/* live progress */}
      {running && current && (
        <ol className="ai-steps live">
          {current.steps.map((s, i) => (
            <li key={i} className={s.state}>
              <span className="ai-dot" />
              <span className="ai-step-lbl">{s.label}</span>
              <span className="ai-step-det">{s.detail}</span>
            </li>
          ))}
          {current.steps.length === 0 && (
            <li className="running"><span className="ai-dot" /><span className="ai-step-lbl">{L('Starting…', 'იწყება…')}</span></li>
          )}
        </ol>
      )}

      {/* standing verdict */}
      {readable && current?.verdict && (
        <button className={`ai-strip ${VERDICT_TONE[current.verdict]}`} onClick={() => setOpen(current)}>
          <span className="ai-strip-main">
            <b>{VERDICT[current.verdict]}</b>
            {!ka && <span className="ai-ka">{VERDICT_KA[current.verdict]}</span>}
          </span>
          <span className="ai-strip-facts">
            <span>{L('doll', 'კუკლა')} {pct(current.dollConfidence)}</span>
            {current.damage && <span>{ka ? `${current.damage.findings.length} მიგნება` : `${current.damage.findings.length} finding(s)`}</span>}
            <span className="muted">{cents(current.costCents)}</span>
          </span>
        </button>
      )}

      {current?.status === 'error' && (
        <div className="ai-callout bad">
          <Warn size={15} />
          <div>
            <b>{current.guarantee ? L('The run stopped early.', 'გაშვება ადრე შეჩერდა.') : L('Assessment failed.', 'შეფასება ვერ მოხერხდა.')}</b>
            <div>{current.error}</div>
            {current.guarantee && (
              <div>
                {L('The verdict above stands. A VIN is assessed once, so the damage pass is not re-bought — order it manually if this vehicle needs one.',
                  'ზემოთ მოცემული გადაწყვეტილება ძალაშია. VIN ფასდება ერთხელ, ამიტომ დაზიანების შემოწმება თავიდან არ იყიდება — საჭიროების შემთხვევაში შეუკვეთეთ ხელით.')}
              </div>
            )}
          </div>
        </div>
      )}

      {readable && current && current.reasonCodes.length > 0 && (
        <div className="ai-codes">
          {current.reasonCodes.map((c) => <span className="ai-code" key={c} title={c}>{humanCode(c)}</span>)}
        </div>
      )}

      {/* earlier runs */}
      {rows && rows.length > 1 && (
        <div className="ai-history">
          <span className="ai-history-lbl">{L('Earlier runs', 'წინა გაშვებები')}</span>
          {rows.slice(1).map((r) => (
            <button key={r.id} className="ai-hrow" onClick={() => setOpen(r)}>
              <span className={`ai-hbar ${r.verdict ? VERDICT_TONE[r.verdict] : ''}`} />
              <span className="ai-hverdict">{r.verdict ? VERDICT[r.verdict] : r.status}</span>
              <span className="muted">{stamp(r.createdAt)}</span>
              <span className="muted mono">{cents(r.costCents)}</span>
            </button>
          ))}
        </div>
      )}

      {open && <ReportModal a={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const STATE_TONE: Record<SourceState, string> = {
  collected: 'good',
  attempted: 'warn',
  missing: 'bad',
};

/**
 * What has and has not been collected for this VIN.
 *
 * `attempted` is deliberately not a failure: CarFax has no report for plenty of
 * VINs and AutoHelperBot needs a worker on the office VPN. Both are answers the
 * report can state honestly, so they inform the reader without blocking the
 * run — only a source nobody has run does that.
 */
function SourceChecklist({
  ready,
  onRecheck,
}: {
  ready: AiReadiness;
  onRecheck: () => void;
}) {
  const { ka } = useLang();
  return (
    <div className={`ai-ready ${ready.ready ? '' : 'blocked'}`}>
      <ul>
        {ready.sources.map((s) => (
          <li key={s.source} className={STATE_TONE[s.state]}>
            <span className="ai-ready-mark">
              {s.state === 'collected' ? <Check size={12} /> : s.state === 'attempted' ? '!' : '·'}
            </span>
            <b>{s.label}</b>
            <span className="muted">{ka && s.detail === 'not run' ? 'არ გაშვებულა' /* [native] */ : s.detail}</span>
          </li>
        ))}
      </ul>
      {!ready.ready && (
        <p className="ai-ready-note">
          {ka ? 'ჯერ არ შეგროვებულა:' : 'Not collected yet:'}{' '}
          <b>
            {ready.sources.filter((s) => s.state === 'missing').map((s) => s.label).join(', ')}
          </b>
          {ka ? '. გაუშვით სრული შეგროვება ამ VIN-ზე, შემდეგ ' : '. Run a full collection for this VIN, then '}
          <button className="linkbtn" onClick={onRecheck}>{ka ? 'კვლავ შეამოწმეთ' : 'check again'}</button>.
        </p>
      )}
    </div>
  );
}
