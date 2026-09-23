import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { AiAssessment, AiReadiness, SourceState } from '../../api/types';
import { useToast } from '../../ui/Toast';
import { Spark, Doc, Warn, Check } from '../../ui/icons';
import { ReportModal } from './ReportModal';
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
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [rows, setRows] = useState<AiAssessment[] | null>(null);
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

  const load = useCallback(
    () => api.aiHistory(vin).then(setRows).catch(() => setRows([])),
    [vin],
  );
  useEffect(() => { setRows(null); load(); }, [load]);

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
        else if (fresh.status === 'done') toast.ok(`Assessment complete — ${fresh.verdict?.replace(/_/g, ' ')}`);
        else toast.err(fresh.error || 'The assessment failed.');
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
      toast.info('Assessment started — this takes a couple of minutes.');
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Could not start the assessment.');
    } finally {
      setStarting(false);
    }
  }

  if (configured === false) {
    return (
      <div className="block">
        <h4><Spark size={14} /> AI assessment</h4>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Not configured — set <span className="mono">ANTHROPIC_API_KEY</span> on the backend to
          enable guarantee and damage assessments.
        </p>
      </div>
    );
  }

  return (
    <div className="block">
      <h4>
        <Spark size={14} /> AI assessment
        {rows && rows.length > 0 && <span className="muted">· {rows.length} run{rows.length > 1 ? 's' : ''}</span>}
      </h4>

      {!current && rows !== null && (
        <p className="muted ai-intro">
          Reads every source we hold for this VIN, decides guarantee eligibility against the
          doll criteria, then reads the auction photographs for damage and signs of prior repair.
          A VIN is assessed <b>once</b> — the verdict is kept as the record of the decision,
          so every source has to have been collected before it runs.
        </p>
      )}

      {ready && !settled && <SourceChecklist ready={ready} onRecheck={loadReadiness} />}

      <div className="actions">
        {!settled && (
          <button
            className="btn btn-primary"
            disabled={starting || running || configured === null || blocked}
            title={
              blocked
                ? `Collect ${ready?.sources
                    .filter((s) => s.state === 'missing')
                    .map((s) => s.label)
                    .join(', ')} first.`
                : undefined
            }
            onClick={start}
          >
            {running ? <><span className="spin" /> Assessing…</>
              : starting ? <><span className="spin" /> Starting…</>
              : current ? <>Retry assessment <span className="btn-cost">~$0.40</span></>
              : <><Spark size={15} /> Run AI assessment <span className="btn-cost">~$0.40</span></>}
          </button>
        )}
        {readable && current && (
          <button className="btn btn-primary" onClick={() => setOpen(current)}>
            <Doc size={15} /> Open report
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
            <li className="running"><span className="ai-dot" /><span className="ai-step-lbl">Starting…</span></li>
          )}
        </ol>
      )}

      {/* standing verdict */}
      {readable && current?.verdict && (
        <button className={`ai-strip ${VERDICT_TONE[current.verdict]}`} onClick={() => setOpen(current)}>
          <span className="ai-strip-main">
            <b>{VERDICT_EN[current.verdict]}</b>
            <span className="ai-ka">{VERDICT_KA[current.verdict]}</span>
          </span>
          <span className="ai-strip-facts">
            <span>doll {pct(current.dollConfidence)}</span>
            {current.damage && <span>{current.damage.findings.length} finding(s)</span>}
            <span className="muted">{cents(current.costCents)}</span>
          </span>
        </button>
      )}

      {current?.status === 'error' && (
        <div className="ai-callout bad">
          <Warn size={15} />
          <div>
            <b>{current.guarantee ? 'The run stopped early.' : 'Assessment failed.'}</b>
            <div>{current.error}</div>
            {current.guarantee && (
              <div>
                The verdict above stands. A VIN is assessed once, so the damage pass is not
                re-bought — order it manually if this vehicle needs one.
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
          <span className="ai-history-lbl">Earlier runs</span>
          {rows.slice(1).map((r) => (
            <button key={r.id} className="ai-hrow" onClick={() => setOpen(r)}>
              <span className={`ai-hbar ${r.verdict ? VERDICT_TONE[r.verdict] : ''}`} />
              <span className="ai-hverdict">{r.verdict ? VERDICT_EN[r.verdict] : r.status}</span>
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
  return (
    <div className={`ai-ready ${ready.ready ? '' : 'blocked'}`}>
      <ul>
        {ready.sources.map((s) => (
          <li key={s.source} className={STATE_TONE[s.state]}>
            <span className="ai-ready-mark">
              {s.state === 'collected' ? <Check size={12} /> : s.state === 'attempted' ? '!' : '·'}
            </span>
            <b>{s.label}</b>
            <span className="muted">{s.detail}</span>
          </li>
        ))}
      </ul>
      {!ready.ready && (
        <p className="ai-ready-note">
          Not collected yet:{' '}
          <b>
            {ready.sources.filter((s) => s.state === 'missing').map((s) => s.label).join(', ')}
          </b>
          . Run a full collection for this VIN, then{' '}
          <button className="linkbtn" onClick={onRecheck}>check again</button>.
        </p>
      )}
    </div>
  );
}
