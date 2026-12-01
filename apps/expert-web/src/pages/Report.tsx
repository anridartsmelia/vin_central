import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import {
  Alert,
  Empty,
  RUNNING,
  RunsSection,
  SkeletonRows,
  SourcesSection,
  Tag,
  Thumb,
  cssUrl,
  handOver,
  takeHanded,
} from '../components';
import { Icon } from '../icons';
import {
  AGREEMENT,
  CHECK_LABEL,
  DOLL_LABEL,
  FACT_GROUP,
  GUARANTEE,
  KUKLA,
  SOURCE,
  agoText,
  errorText,
  factLabel,
  factValue,
  findingLine,
  kaDateTime,
  sourceName,
  vehicleLine,
} from '../ka';
import { go } from '../router';
import type { CheckView, SourceKey } from '../types';

const POLL_MS = 3000;
type TabKey = 'chk' | 'ph' | 'dat' | 'his';

/** One check: polled while it runs, then the verdict strip and the four tabs. */
export function Report({ id, onChanged }: { id: number; onChanged: () => void }) {
  const [view, setView] = useState<CheckView | null>(() => takeHanded(id));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('chk');
  const timer = useRef<number | null>(null);
  const wasRunning = useRef<boolean | null>(null);

  useEffect(() => {
    let stop = false;
    const tick = (delay: number) => {
      timer.current = window.setTimeout(async () => {
        try {
          const v = await api.check(id);
          if (stop) return;
          setView(v);
          setLoadError(null);
          if (RUNNING.has(v.status)) tick(POLL_MS);
        } catch (e) {
          if (stop) return;
          if (e instanceof ApiError && (e.status === 404 || e.status === 401)) return setLoadError(errorText(e));
          tick(POLL_MS * 2);
        }
      }, delay);
    };
    tick(view ? POLL_MS : 0);
    return () => {
      stop = true;
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [id]);

  // The rail's row of this check changes when it finishes.
  useEffect(() => {
    if (!view) return;
    const running = RUNNING.has(view.status);
    if (wasRunning.current === true && !running) onChanged();
    wasRunning.current = running;
    document.title = `${view.vehicle.title ?? view.vin} · ექსპერტიზა`;
  }, [view, onChanged]);

  if (loadError) return <div className="a-col"><div className="a-sec"><Alert tone="bad" icon="alert" title={loadError} /></div></div>;
  if (!view) return <div className="a-col"><p className="sr" role="status">იტვირთება</p><div className="a-sec"><SkeletonRows n={4} /></div></div>;

  const notFound = view.errorCode === 'not_found';
  return (
    <div className="a-col">
      <CarHead view={view} />
      {notFound ? (
        <NotFound view={view} />
      ) : (
        <>
          <VerdictStrip view={view} />
          {view.status === 'error' && <Failed view={view} />}
          {view.answer && view.missingSources.length > 0 && <Partial view={view} />}
          {view.answer && view.answerFrom != null && <SameAnswer view={view} />}
          {!view.answer ? (
            <Collecting view={view} />
          ) : (
            <>
              <Tabs view={view} tab={tab} onTab={setTab} />
              <div className="b-pane" role="tabpanel">
                {tab === 'chk' && <ChecksPane view={view} />}
                {tab === 'ph' && <PhotosPane view={view} />}
                {tab === 'dat' && <FactsPane view={view} />}
                {tab === 'his' && <HistoryPane view={view} />}
              </div>
            </>
          )}
        </>
      )}
      <RunsSection view={view} />
      <div className="a-foot" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- check again

function useRecheck(view: CheckView) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const v = await api.recheck(view.id);
      handOver(v);
      go(`/c/${v.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

// ---------------------------------------------------------------------------------------------- head

function CarHead({ view }: { view: CheckView }) {
  const [copied, setCopied] = useState(false);
  const again = useRecheck(view);
  const running = RUNNING.has(view.status);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.vin);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      const r = document.createRange();
      const el = document.getElementById('vin-text');
      if (el) {
        r.selectNodeContents(el);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(r);
      }
    }
  };
  if (view.errorCode === 'not_found') {
    return (
      <div className="a-rh">
        <span className="th" aria-hidden="true"><Icon name="help" size={22} /></span>
        <h1 className="a-car mono" style={{ fontFamily: 'var(--f-mono)', letterSpacing: '.04em' }}>{view.vin}</h1>
        <button type="button" className="a-btn sec sm" onClick={() => go('/')}><Icon name="search" size={16} /><span className="hide-n">VIN-ის შეცვლა</span></button>
        <div className="a-meta"><span>VIN კოდი</span></div>
      </div>
    );
  }
  const line = vehicleLine(view.vehicle);
  return (
    <div className="a-rh">
      <Thumb url={view.thumb} title={view.vehicle.title} vin={view.vin} />
      <h1 className="a-car">{view.vehicle.title ?? view.vin}</h1>
      {view.canRecheck && (
        <button type="button" className="a-btn sec sm" disabled={again.busy} onClick={() => void again.run()} aria-label="თავიდან შემოწმება">
          <Icon name="refresh" size={16} spin={again.busy} /><span className="hide-n">თავიდან შემოწმება</span>
        </button>
      )}
      <div className="a-meta">
        {line && <span>{line}</span>}
        <span>
          <span className="mono" id="vin-text">{view.vin}</span>
          <button type="button" className={`a-cp${copied ? ' done' : ''}`} aria-label="VIN-ის კოპირება" onClick={() => void copy()}>
            <Icon name={copied ? 'check' : 'copy'} size={14} />
          </button>
        </span>
        {running && <Tag tone="sm" icon="load" spin>მოწმდება</Tag>}
        {view.status === 'done' && (
          <span className="known"><Icon name="check" size={14} />შემოწმებულია · {agoText(view.finishedAt)}</span>
        )}
        {again.error && <span className="a-hint"><span className="er"><Icon name="alert" size={14} />{again.error}</span></span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- verdict strip

function VerdictStrip({ view }: { view: CheckView }) {
  const a = view.answer;
  const cell = (tone: string, icon: 'shield' | 'layers', label: string, value: string, key: string) => (
    <div className={`b-v ${tone}`} data-answer={key}>
      <span className="sq"><Icon name={icon} size={16} /></span>
      <span className="v-h">{label}</span>
      <b>{value}</b>
    </div>
  );
  if (!a) {
    if (view.status === 'error') return null;
    return (
      <div className="b-vs">
        <div className="b-vs-r">
          {cell('wait', 'shield', 'გარანტია', 'მოწმდება', 'guarantee')}
          {cell('wait', 'layers', 'კუკლა', 'მოწმდება', 'kukla')}
        </div>
      </div>
    );
  }
  const noPhotos = view.status === 'done' && view.photos.urls.length === 0;
  const partial = view.missingSources.length > 0;
  const status = view.status === 'photos'
    ? <><Icon name="scan" size={14} />წინასწარი · ფოტოები მოწმდება</>
    : partial
      ? <><Icon name="alert" size={14} />ნაწილობრივ · {missingTitle(view.missingSources)}</>
      : noPhotos
        ? <><Icon name="check" size={14} />საბოლოო · ამ ლოტს ფოტო არ აქვს</>
        : <><Icon name="check" size={14} />საბოლოო</>;
  return (
    <div className="b-vs">
      <div className="b-vs-r">
        {cell(a.guarantee === 'yes' ? 'ok' : 'bad', 'shield', 'გარანტია', GUARANTEE[a.guarantee], 'guarantee')}
        {cell(a.kukla === 'no' ? 'ok' : 'warn', 'layers', 'კუკლა', KUKLA[a.kukla], 'kukla')}
      </div>
      <p>{a.recommendation}</p>
      <div className="st" data-final={a.final}>
        <span>{status}</span>
        <span>{agoText(view.finishedAt ?? view.firstAnswerAt)}</span>
      </div>
    </div>
  );
}

const missingTitle = (keys: SourceKey[]) =>
  keys.length === 1 ? `${SOURCE[keys[0]].name} ვერ შემოწმდა` : `${keys.length} წყარო ვერ შემოწმდა`;

function Partial({ view }: { view: CheckView }) {
  const again = useRecheck(view);
  const answered = 4 - view.missingSources.length;
  return (
    <div style={{ marginTop: 12 }}>
      <Alert
        tone="warn"
        icon="alert"
        title={missingTitle(view.missingSources)}
        action={view.canRecheck ? (
          <button type="button" className="a-btn sec md" disabled={again.busy} onClick={() => void again.run()}>
            <Icon name="refresh" size={16} spin={again.busy} />თავიდან შემოწმება
          </button>
        ) : undefined}
      >
        <p>
          პასუხი {answered} წყაროს მონაცემზეა. თავიდან შემოწმება ხელახლა ჰკითხავს იმ წყაროებს, რომლებიც ვერ შემოწმდა ან
          რომლებშიც მანქანა ვერ მოიძებნა; პასუხი მხოლოდ ახალი მონაცემის მოსვლისას განახლდება.
        </p>
        {again.error && <p>{again.error}</p>}
      </Alert>
    </div>
  );
}

/** A check again that found nothing new: the earlier answer stands, and nothing was paid for it. */
function SameAnswer({ view }: { view: CheckView }) {
  const from = view.runs?.find((r) => r.id === view.answerFrom);
  return (
    <div style={{ marginTop: 12 }} data-same-answer={view.answerFrom}>
      <Alert tone="" icon="refresh" title="ახალი მონაცემი არ მოვიდა — პასუხი იგივეა">
        <p>{from ? `პასუხი ${kaDateTime(from.at)}-ის შემოწმებიდანაა.` : 'პასუხი წინა შემოწმებიდანაა.'} AI ხელახლა არ გამოყენებულა.</p>
      </Alert>
    </div>
  );
}

function Failed({ view }: { view: CheckView }) {
  const again = useRecheck(view);
  return (
    <div style={{ marginTop: 16 }}>
      <Alert
        tone="bad"
        icon="alert"
        title={view.error ?? 'შემოწმება ვერ დასრულდა.'}
        action={view.canRecheck ? (
          <button type="button" className="a-btn sec md" disabled={again.busy} onClick={() => void again.run()}>
            <Icon name="refresh" size={16} spin={again.busy} />თავიდან შემოწმება
          </button>
        ) : undefined}
      >
        {again.error && <p>{again.error}</p>}
      </Alert>
    </div>
  );
}

/** Every source answered and none has the car: an answer, not a fault. A new car may appear later, so it can be checked again. */
function NotFound({ view }: { view: CheckView }) {
  const again = useRecheck(view);
  return (
    <>
      <section className="a-sec" data-outcome="not_found">
        <Empty
          icon="search"
          cls="wide"
          title="ამ VIN კოდით მანქანა ვერ მოიძებნა"
          text="API Auctions, CarFax და AutoHelperBot შემოწმდა და არცერთს არ აქვს ჩანაწერი. ახალი მანქანის მონაცემები შეიძლება მოგვიანებით გამოჩნდეს — მაშინ შეამოწმეთ თავიდან."
        >
          <span className="acts">
            <button type="button" className="a-btn sec md" onClick={() => go('/')}>VIN-ის შეცვლა</button>
            {view.canRecheck && (
              <button type="button" className="a-btn ghost md" disabled={again.busy} onClick={() => void again.run()}>
                <Icon name="refresh" size={16} spin={again.busy} />თავიდან შემოწმება
              </button>
            )}
          </span>
          {again.error && <span className="a-hint"><span className="er"><Icon name="alert" size={14} />{again.error}</span></span>}
        </Empty>
      </section>
      <SourcesSection view={view} />
    </>
  );
}

function Collecting({ view }: { view: CheckView }) {
  if (view.status === 'error') return <SourcesSection view={view} />;
  return (
    <>
      <div style={{ paddingTop: 20 }}>
        <SourcesSection view={view} note="მონაცემები თავისით გროვდება და პასუხი თავისით მოდის." />
      </div>
      <section className="a-sec">
        <h2 className="a-h2">მთავარი შემოწმებები</h2>
        <SkeletonRows n={5} />
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------- tabs

function Tabs({ view, tab, onTab }: { view: CheckView; tab: TabKey; onTab: (t: TabKey) => void }) {
  const conflicts = view.facts.some((g) => g.rows.some((r) => r.agreement === 'conflict'));
  const list: [TabKey, string, string | null, boolean][] = [
    ['chk', 'შემოწმებები', String(view.answer?.checks.length ?? 0), false],
    ['ph', 'ფოტოები', String(view.photos.urls.length), false],
    ['dat', 'მონაცემები', null, conflicts],
    ['his', 'ისტორია', view.timeline?.events.length ? String(view.timeline.events.length) : null, false],
  ];
  return (
    <div className="tabs" role="tablist">
      {list.map(([k, label, cnt, dot]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => onTab(k)} data-tab={k}>
          {label}
          {cnt !== null && <span className="cnt">{cnt}</span>}
          {dot && <span className="dot" title="წყაროები არ ემთხვევა" />}
        </button>
      ))}
    </div>
  );
}

function ChecksPane({ view }: { view: CheckView }) {
  const a = view.answer!;
  const photosRunning = view.status === 'photos';
  return (
    <>
      <section className="a-sec">
        <div className="a-rec" style={{ marginTop: 0 }}>
          <span className="lb">რეკომენდაცია</span>
          <p style={{ fontSize: 14, fontWeight: 400 }}>{a.guaranteeNote} {a.kuklaNote}</p>
          {a.verdictChangedReason && <p style={{ fontSize: 13, fontWeight: 400 }}>ფოტოების შემდეგ პასუხი შეიცვალა: {a.verdictChangedReason}</p>}
          {a.dataGaps.length > 0 && (
            <details className="a-miss">
              <summary>რა ვერ შევამოწმეთ · {a.dataGaps.length} <Icon name="chev" size={16} /></summary>
              <ul>{a.dataGaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </details>
          )}
        </div>
      </section>
      <section className="a-sec" aria-label="მთავარი შემოწმებები">
        <h2 className="a-h2">მთავარი შემოწმებები</h2>
        <div className="a-card a-ck">
          {a.checks.map((c) => (
            <div key={c.key} data-check={c.key} data-result={c.result}>
              <span className={`st ${c.result === 'pass' ? 'ok' : c.result === 'fail' ? 'bad' : 'unk'}`}>
                <Icon name={c.result === 'pass' ? 'check' : c.result === 'fail' ? 'x' : 'help'} size={14} />
              </span>
              <span className="hd">
                {CHECK_LABEL[c.key] ?? c.key}
                {c.conflict && <Tag tone="warn sm" icon="alert">არ ემთხვევა</Tag>}
                {c.sources.length > 0 && (
                  <span className="srcs">
                    {c.sources.map((s, i) => (
                      <span key={s} className="src">{i > 0 ? '· ' : ''}{sourceName(s)}</span>
                    ))}
                  </span>
                )}
              </span>
              <p>{c.detail}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="a-sec" aria-label="კუკლას ნიშნები">
        <h2 className="a-h2">კუკლას ნიშნები</h2>
        <div className="a-card a-ks">
          {a.dollSignals.map((s) => (
            <div key={s.key} data-signal={s.key} data-state={s.state === 'checking' ? 'checking' : !s.known ? 'unknown' : s.state}>
              <span>{DOLL_LABEL[s.key] ?? s.key}</span>
              <span className="rt">
                {s.source && <span className="src">{sourceName(s.source)}</span>}
                {s.state === 'checking' || (photosRunning && s.key === 'LOOKS_RESTORED') ? (
                  <Tag tone="sm">მოწმდება</Tag>
                ) : !s.known ? (
                  <Tag tone="ln sm" icon="help">უცნობია</Tag>
                ) : s.state === 'yes' ? (
                  <Tag tone="bad sm">დიახ</Tag>
                ) : (
                  <Tag tone="ok sm">არა</Tag>
                )}
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function PhotosPane({ view }: { view: CheckView }) {
  const urls = view.photos.urls;
  const d = view.damage;
  const running = view.status === 'photos';
  if (!running && urls.length === 0) {
    return (
      <section className="a-sec">
        <h2 className="a-h2">ყველა ფოტო<small>0</small></h2>
        <Empty icon="camoff" cls="wide" title="ამ ლოტს ფოტო არ აქვს" text={view.photos.note ?? 'კუკლის ნიშანი „ფოტოზე აღდგენილი ჩანს“ ვერ შემოწმდება.'} />
      </section>
    );
  }
  const marks = new Map<number, { x: number; y: number; w: number; h: number }[]>();
  for (const f of [...(d?.findings ?? []), ...(d?.restorationSigns ?? [])]) {
    if (f.photo !== null && f.box) marks.set(f.photo, [...(marks.get(f.photo) ?? []), f.box]);
  }
  return (
    <>
      {running && (
        <section className="a-sec">
          <Alert tone="" icon="scan" title="ფოტოები მოწმდება" aside={urls.length ? `${urls.length} ფოტო` : undefined}>
            <div className="bar" role="progressbar" aria-label="ფოტოების ანალიზი"><i style={{ width: '38%' }} /></div>
            <p>ფოტოების შემდეგ პასუხი შეიძლება შეიცვალოს. გვერდი თავისით განახლდება.</p>
          </Alert>
        </section>
      )}
      <section className="a-sec" aria-label="ფოტოები">
        <h2 className="a-h2">ყველა ფოტო<small>{urls.length} ფოტო</small></h2>
        {urls.length > 0 && (
          <div className="a-ph">
            {urls.map((u, i) => (
              <a key={u} className="a-pt" href={u} target="_blank" rel="noreferrer noopener" style={{ backgroundImage: cssUrl(u) }} aria-label={`ფოტო ${i + 1}, ახალ ფანჯარაში`} data-photo={i}>
                <span className="n">ფოტო {i + 1}</span>
                {(marks.get(i) ?? []).map((b, j) => (
                  <i key={j} className="mkx" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
                ))}
              </a>
            ))}
          </div>
        )}
        <h2 className="a-h2" style={{ marginTop: 20 }}>დაზიანებები ფოტოებიდან</h2>
        {!d ? (
          running ? (
            <div className="a-ph-ph">
              <span>აქ გამოჩნდება, როცა ფოტოების ანალიზი დასრულდება.</span>
              <span className="sk" style={{ width: '62%' }} />
              <span className="sk" style={{ width: '84%', height: 8 }} />
            </div>
          ) : (
            <p className="a-dm-miss">{view.photos.note ?? 'ფოტოები ვერ შემოწმდა.'}</p>
          )
        ) : d.findings.length + d.restorationSigns.length === 0 ? (
          <p className="a-dm-miss">ფოტოებზე დაზიანება არ ჩანს.</p>
        ) : (
          <div className="a-card a-dm">
            {d.findings.map((f, i) => (
              <div key={`f${i}`} data-finding={i}>
                {f.photo !== null ? <span className="tn" style={{ backgroundImage: cssUrl(urls[f.photo]) }} /> : <span className="tn" />}
                <span className="tx">
                  <b>{f.photo !== null ? `ფოტო ${f.photo + 1} — ` : ''}{f.part}</b>
                  <span>{findingLine(f)}</span>
                </span>
              </div>
            ))}
            {d.restorationSigns.map((s, i) => (
              <div key={`r${i}`} data-restoration={i}>
                {s.photo !== null ? <span className="tn" style={{ backgroundImage: cssUrl(urls[s.photo]) }} /> : <span className="tn" />}
                <span className="tx">
                  <b>{s.photo !== null ? `ფოტო ${s.photo + 1} — ` : ''}ძველი შეკეთების კვალი: {s.location}</b>
                  <span>{s.sign}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        {d && d.viewsMissing.length > 0 && <p className="a-dm-miss">ფოტოებზე არ ჩანს: {d.viewsMissing.join(', ')}.</p>}
      </section>
    </>
  );
}

function FactsPane({ view }: { view: CheckView }) {
  if (!view.facts.length) {
    return <section className="a-sec"><Empty icon="inbox" title="მონაცემები ჯერ არ არის" cls="wide" /></section>;
  }
  return (
    <section className="a-sec" aria-label="მონაცემები წყაროების მიხედვით">
      <h2 className="a-h2">მონაცემები წყაროების მიხედვით<small>რა მოგვცა თითოეულმა წყარომ.</small></h2>
      <div className="a-card a-ft">
        {view.facts.map((g) => (
          <div key={g.key} style={{ display: 'contents' }}>
            <div className="a-fg">{FACT_GROUP[g.key] ?? g.key}</div>
            {g.rows.map((r) => (
              <div key={r.key} className={`a-fr${r.agreement === 'conflict' ? ' cf' : ''}`} data-fact={r.key} data-agreement={r.agreement}>
                <span className="k">{factLabel(r.key)}</span>
                <span className="v">
                  {factValue(r.key, r.value)}
                  {r.others.map((o) => <small key={o.source}>{sourceName(o.source)}: {factValue(r.key, o.value)}</small>)}
                </span>
                <span className={`ag ${r.agreement === 'all' ? 'ok' : r.agreement === 'conflict' ? 'warn' : ''}`} title={r.sources.map(sourceName).join(', ')}>
                  {r.agreement === 'all' && <Icon name="check" size={14} />}
                  {r.agreement === 'conflict' && <Icon name="alert" size={14} />}
                  {AGREEMENT[r.agreement]}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function HistoryPane({ view }: { view: CheckView }) {
  const t = view.timeline;
  return (
    <>
      <section className="a-sec" aria-label="CarFax">
        <h2 className="a-h2">
          CarFax
          <small>მანქანის ისტორია{t?.owners != null ? ` · მფლობელების რაოდენობა ${t.owners}` : ''}</small>
        </h2>
        {t && t.events.length > 0 ? (
          <div className="a-card a-tl">
            {t.events.map((e, i) => (
              <div key={i} className={e.tone === 'info' ? '' : e.tone}>
                <span className="d">{e.date}</span>
                <span className="e">{e.event}</span>
              </div>
            ))}
          </div>
        ) : (
          <Empty icon="inbox" cls="sm" title="CarFax-ის ისტორია არ არის" />
        )}
      </section>
      <SourcesSection view={view} />
    </>
  );
}
