import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import {
  IconNo,
  IconRing,
  IconSpin,
  IconUnknown,
  IconYes,
  Photo,
  Pill,
  Section,
  Sources,
} from '../components';
import {
  CHECK_LABEL,
  DAMAGE_LABEL,
  DOLL_LABEL,
  GUARANTEE,
  KUKLA,
  OPERATION_LABEL,
  SEVERITY,
  SOURCE,
  VIN_HINT,
  VIN_OK,
  cleanVin,
  errorText,
  kaDateTime,
  runLine,
  runSourceText,
  vehicleLine,
} from '../ka';
import { go } from '../router';
import type { CheckView, HistoryItem } from '../types';
import { Feedback } from './Feedback';
import { HistoryTags } from './History';

const POLL_MS = 3000;
const RUNNING = new Set(['collecting', 'assessing', 'photos']);

/** The answer of a start request, handed to the page it navigates to so the first paint needs no second request. */
const handed = new Map<number, CheckView>();

function useStart() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (raw: string) => {
    const vin = cleanVin(raw);
    if (!VIN_OK.test(vin)) {
      setError(VIN_HINT);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const view = await api.start(vin);
      handed.set(view.id, view);
      go(`/c/${view.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, start };
}

function VinForm({ initial, big }: { initial?: string; big?: boolean }) {
  const [vin, setVin] = useState(initial ?? '');
  const { busy, error, start } = useStart();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void start(vin);
  };
  return (
    <form className="stack-s" style={{ gap: big ? 12 : 8 }} onSubmit={submit} noValidate>
      {big && <h1 style={{ marginBottom: 4 }}>შეიყვანეთ VIN კოდი</h1>}
      <label className="label" htmlFor="vin">{big ? 'VIN კოდი · 17 სიმბოლო' : 'VIN კოდი'}</label>
      {big ? (
        <>
          <input
            id="vin"
            className="field vin strong"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="4T1BF1FK2EU336816"
            value={vin}
            onChange={(e) => setVin(e.target.value)}
          />
          <button className="btn big" type="submit" disabled={busy}>{busy ? 'იწყება…' : 'შემოწმება'}</button>
        </>
      ) : (
        <div className="vin-row">
          <input
            id="vin"
            className="field vin"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            value={vin}
            onChange={(e) => setVin(e.target.value)}
          />
          <button className="btn" type="submit" disabled={busy}>შემოწმება</button>
        </div>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
      {big && <p className="small">მონაცემები თავისით გროვდება და პასუხი თავისით მოდის.</p>}
    </form>
  );
}

export function Search({ id }: { id: number | null }) {
  return id === null ? <Start /> : <Check id={id} />;
}

// ---------------------------------------------------------------------------------------------- the start

function Start() {
  const [recent, setRecent] = useState<HistoryItem[] | null>(null);
  useEffect(() => {
    document.title = 'ექსპერტიზა';
    api.history(3).then(setRecent, () => setRecent([]));
  }, []);
  return (
    <main className="page" style={{ paddingTop: 48 }}>
      <VinForm big />
      {recent && recent.length > 0 && (
        <section aria-label="ბოლო შემოწმებები" className="stack-s" style={{ gap: 4 }}>
          <div className="row">
            <h2 className="label">ბოლო შემოწმებები</h2>
            <a href="/history" className="t-label" style={{ padding: '12px 0' }} onClick={(e) => { e.preventDefault(); go('/history'); }}>ყველა</a>
          </div>
          <div className="list">
            {recent.map((h) => (
              <a key={h.id} className="item" href={`/c/${h.id}`} onClick={(e) => { e.preventDefault(); go(`/c/${h.id}`); }}>
                <span className="who stack-s" style={{ gap: 4 }}>
                  <span className="name">{h.vehicle ?? h.vin}</span>
                  <span className="mono small">{h.vin}</span>
                </span>
                <HistoryTags h={h} />
              </a>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------------------------- one check

function Check({ id }: { id: number }) {
  const [view, setView] = useState<CheckView | null>(() => handed.get(id) ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<'answer' | 'feedback'>('answer');
  const [thanks, setThanks] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    handed.delete(id);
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
          if (e instanceof ApiError && (e.status === 404 || e.status === 401)) {
            setLoadError(errorText(e));
            return;
          }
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

  useEffect(() => {
    if (view) document.title = `${view.vehicle.title ?? view.vin} · ექსპერტიზა`;
  }, [view]);

  if (loadError) {
    return (
      <main className="page">
        <VinForm />
        <p className="error-box" role="alert">{loadError}</p>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="page">
        <p className="sub" role="status">იტვირთება…</p>
      </main>
    );
  }

  if (mode === 'feedback') {
    return (
      <Feedback
        view={view}
        onCancel={() => { setMode('answer'); window.scrollTo(0, 0); }}
        onSent={(v) => { setView(v); setMode('answer'); setThanks(true); window.scrollTo(0, 0); }}
      />
    );
  }

  return (
    <main className="page">
      <div className="stack" style={{ gap: 32 }}>
        <VinForm initial={view.vin} />
        <div className="stack-s">
          <h1>{view.vehicle.title ?? view.vin}</h1>
          <p className="sub">{vehicleLine(view.vehicle) || <span className="mono">{view.vin}</span>}</p>
        </div>
      </div>

      {(view.status === 'collecting' || view.status === 'assessing') && <Progress view={view} />}
      {view.status === 'error' && <Failed view={view} />}
      {view.answer && view.answerFrom != null && (
        <p className="note-box" role="status" data-same-answer={view.answerFrom}>
          ახალი მონაცემი არ მოვიდა — პასუხი იგივეა, რაც წინა შემოწმებისას. AI ხელახლა არ გამოყენებულა.
        </p>
      )}
      <Answer view={view} />
      {view.answer && <MainChecks view={view} />}
      {view.answer && <KuklaSigns view={view} />}
      <Sources sources={view.sources} answered={!!view.answer} collecting={view.status === 'collecting'} />
      {view.answer && <Damage view={view} />}
      {view.photos.urls.length > 0 && <AllPhotos urls={view.photos.urls} />}
      {view.status === 'done' && view.canRecheck && <AskAgain view={view} />}
      <Runs view={view} />
      {view.feedback.allowed && (
        <section aria-label="უკუკავშირი" className="card pad stack">
          {thanks && <p className="done-box" role="status">მადლობა! უკუკავშირი გაიგზავნა.</p>}
          <div className="stack-s">
            <h2>პასუხში შეცდომაა?</h2>
            <p className="small">
              {view.feedback.sent
                ? `თქვენ უკვე მონიშნეთ ${view.feedback.wrong.length ? `${view.feedback.wrong.length} შეცდომა` : 'რომ ყველაფერი სწორია'}. შეგიძლიათ შეცვალოთ.`
                : 'არ არის აუცილებელი. თუ რამე არასწორია, მონიშნეთ და მოგვწერეთ.'}
            </p>
          </div>
          <button type="button" className="btn line" onClick={() => { setThanks(false); setMode('feedback'); window.scrollTo(0, 0); }}>
            {view.feedback.sent ? 'შეცვლა' : 'შეცდომის მონიშვნა'}
          </button>
        </section>
      )}
    </main>
  );
}

function Progress({ view }: { view: CheckView }) {
  const ready = view.sources.filter((s) => s.state !== 'waiting').length;
  const collecting = view.status === 'collecting';
  return (
    <section aria-label="მიმდინარეობა" className="progress">
      <div className="stack-s" style={{ gap: 8 }}>
        <h2 className="t-h2">{collecting ? 'მონაცემებს ვაგროვებთ' : 'პირველი პასუხი მზადდება'}</h2>
        <p className="sub">რამდენიმე წუთი სჭირდება. ლოდინი არ არის საჭირო: პასუხი ისტორიაში შეინახება.</p>
      </div>
      <ol className="steps">
        <li>
          {collecting ? <IconSpin /> : <IconYes />}
          <div className="stack-s" style={{ gap: 2 }}>
            <span className="t">1. მონაცემების შეგროვება</span>
            <span className="small">
              {collecting ? `ახლა მიმდინარეობს · 4 წყაროდან ${ready} მზადაა` : 'დასრულდა'}
            </span>
          </div>
        </li>
        <li className={collecting ? 'later' : undefined}>
          {collecting ? <IconRing /> : <IconSpin />}
          <div className="stack-s" style={{ gap: 2 }}>
            <span className="t">2. პირველი პასუხი</span>
            <span className="small">გარანტია და კუკლა</span>
          </div>
        </li>
        <li className="later">
          <IconRing />
          <div className="stack-s" style={{ gap: 2 }}>
            <span className="t">3. ფოტოების ანალიზი</span>
            <span className="small">დაზიანებები და საბოლოო პასუხი</span>
          </div>
        </li>
      </ol>
    </section>
  );
}

/**
 * "Check again": a new check of the same car that asks only the sources that failed or did not have it. Against a backend
 * that does not answer canRecheck (before check again existed), a new search of the VIN does what it can.
 */
function useRecheck(view: CheckView) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const v = view.canRecheck === undefined ? await api.start(view.vin) : await api.recheck(view.id);
      handed.set(v.id, v);
      go(`/c/${v.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/**
 * A check that ended without an answer. "Car not found" (every source answered, none has it) is an answer, shown
 * plainly; anything else is a failure. Both can be checked again: a new car may appear in the sources later.
 */
function Failed({ view }: { view: CheckView }) {
  const again = useRecheck(view);
  const notFound = view.errorCode === 'not_found';
  return (
    <section aria-label={notFound ? 'მანქანა ვერ მოიძებნა' : 'შეცდომა'} className="stack" data-outcome={view.errorCode ?? 'error'}>
      {notFound ? (
        <div className="note-box stack-s" role="status">
          <strong>ამ VIN კოდით მანქანა ვერ მოიძებნა</strong>
          <span>
            API Auctions, CarFax და AutoHelperBot შემოწმდა და არცერთს არ აქვს ჩანაწერი. ახალი მანქანის მონაცემები შეიძლება
            მოგვიანებით გამოჩნდეს — მაშინ შეამოწმეთ თავიდან.
          </span>
        </div>
      ) : (
        <p className="error-box" role="alert">{view.error}</p>
      )}
      {again.error && <p className="error-box" role="alert">{again.error}</p>}
      {view.canRecheck !== false && (
        <button type="button" className="btn" disabled={again.busy} onClick={() => void again.run()}>
          {again.busy ? 'იწყება…' : 'თავიდან შემოწმება'}
        </button>
      )}
    </section>
  );
}

/** A finished answer where some source failed or did not have the car: it can be checked again later. */
function AskAgain({ view }: { view: CheckView }) {
  const again = useRecheck(view);
  return (
    <section aria-label="თავიდან შემოწმება" className="card pad stack">
      <div className="stack-s">
        <h2>თავიდან შემოწმება</h2>
        <p className="small">
          ზოგ წყაროში მანქანა ვერ მოიძებნა ან წყარო ვერ შემოწმდა. მონაცემები შეიძლება მოგვიანებით გამოჩნდეს. თავიდან შემოწმება
          მხოლოდ ამ წყაროებს ჰკითხავს; პასუხი ხელახლა მხოლოდ ახალი მონაცემის მოსვლისას მომზადდება.
        </p>
      </div>
      {again.error && <p className="error-box" role="alert">{again.error}</p>}
      <button type="button" className="btn line" disabled={again.busy} onClick={() => void again.run()}>
        {again.busy ? 'იწყება…' : 'თავიდან შემოწმება'}
      </button>
    </section>
  );
}

/** Every check of this car, newest first: when, who, what each source answered, whether the answer changed. */
function Runs({ view }: { view: CheckView }) {
  const runs = view.runs ?? [];
  if (runs.length < 2) return null;
  return (
    <Section label="შემოწმებების ისტორია" title="შემოწმებების ისტორია" note={`ამ მანქანას ${runs.length}-ჯერ შევამოწმეთ.`}>
      <div className="list runs">
        {runs.map((r) => {
          const here = r.id === view.id;
          const body = (
            <>
              <span className="row">
                <span className="name">{kaDateTime(r.at)}</span>
                {here && <span className="tag muted">ეს შემოწმება</span>}
              </span>
              <span className="small">{r.by}</span>
              <span className="tags">
                {SOURCE_KEYS.map((k) => {
                  const o = r.sources.find((x) => x.key === k);
                  if (!o) return null;
                  const tone = o.check === 'failed' ? 'warn' : o.car === 'found' ? 'good' : 'muted';
                  return <span key={k} className={`tag ${tone}`} data-source={k}>{SOURCE[k].name}: {runSourceText(k, o)}</span>;
                })}
              </span>
              <span className="small">{runLine(r)}</span>
            </>
          );
          return here ? (
            <div key={r.id} className="item" data-run={r.id}>{body}</div>
          ) : (
            <a key={r.id} className="item" data-run={r.id} href={`/c/${r.id}`} onClick={(e) => { e.preventDefault(); go(`/c/${r.id}`); }}>
              {body}
            </a>
          );
        })}
      </div>
    </Section>
  );
}

const SOURCE_KEYS = ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot'] as const;

function Answer({ view }: { view: CheckView }) {
  const a = view.answer;
  if (!a) {
    if (view.status === 'error') return null;
    return (
      <Section label="პასუხი" title="პასუხი">
        <div className="tiles">
          <div className="tile wait"><span className="k">გარანტია</span><span className="v">პასუხი აქ გამოჩნდება</span></div>
          <div className="tile wait"><span className="k">კუკლა</span><span className="v">პასუხი აქ გამოჩნდება</span></div>
        </div>
      </Section>
    );
  }
  const photosRunning = view.status === 'photos';
  return (
    <section aria-label="პასუხი" className="stack">
      <div className="row">
        <h2>პასუხი</h2>
        {a.final ? <Pill tone="good">საბოლოო</Pill> : <Pill tone="warn">წინასწარი</Pill>}
      </div>
      <div className="tiles">
        <div className={`tile ${a.guarantee === 'yes' ? 'good' : 'bad'}`} data-answer="guarantee" data-value={a.guarantee}>
          <span className="k">გარანტია</span>
          <span className="v">{GUARANTEE[a.guarantee]}</span>
          <span className="n">{a.guaranteeNote}</span>
        </div>
        <div className={`tile ${a.kukla === 'no' ? 'good' : 'warn'}`} data-answer="kukla" data-value={a.kukla}>
          <span className="k">კუკლა</span>
          <span className="v">{KUKLA[a.kukla]}</span>
          <span className="n">{a.kuklaNote}</span>
        </div>
      </div>
      <div className="note">
        <span className="k">რეკომენდაცია</span>
        <p className="big">{a.recommendation}</p>
        {a.verdictChangedReason && <p className="small">ფოტოების შემდეგ პასუხი შეიცვალა: {a.verdictChangedReason}</p>}
        {a.dataGaps.length > 0 && (
          <>
            <span className="k" style={{ marginTop: 6 }}>რა ვერ შევამოწმეთ</span>
            <ul className="gaps">{a.dataGaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
          </>
        )}
      </div>
      {photosRunning && (
        <div className="note" style={{ gap: 12 }} aria-live="polite">
          <div className="row" style={{ alignItems: 'baseline' }}>
            <span className="t-h4">ფოტოები მოწმდება</span>
            {view.photos.urls.length > 0 && <span className="small">{view.photos.urls.length} ფოტო</span>}
          </div>
          <div className="bar" role="progressbar" aria-label="ფოტოების ანალიზი"><i /></div>
          <p className="small">ფოტოების შემდეგ პასუხი შეიძლება შეიცვალოს. გვერდი თავისით განახლდება.</p>
        </div>
      )}
    </section>
  );
}

function MainChecks({ view }: { view: CheckView }) {
  return (
    <Section label="მთავარი შემოწმებები" title="მთავარი შემოწმებები">
      <div className="rows">
        {view.answer!.checks.map((c) => (
          <div className="check-row" key={c.key} data-check={c.key} data-result={c.result}>
            {c.result === 'pass' ? <IconYes /> : c.result === 'fail' ? <IconNo /> : <IconUnknown />}
            <div className="stack-s">
              <span className="t">{CHECK_LABEL[c.key] ?? c.key}</span>
              {c.detail && <span className="small">{c.detail}</span>}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function KuklaSigns({ view }: { view: CheckView }) {
  return (
    <Section label="კუკლას ნიშნები" title="კუკლას ნიშნები">
      <div className="rows">
        {view.answer!.dollSignals.map((s) => (
          <div className="sign-row" key={s.key} data-signal={s.key} data-state={s.state}>
            <span>{DOLL_LABEL[s.key] ?? s.key}</span>
            {s.state === 'yes' ? <Pill tone="bad">დიახ</Pill> : s.state === 'no' ? <Pill tone="good">არა</Pill> : <Pill tone="muted">მოწმდება</Pill>}
          </div>
        ))}
      </div>
    </Section>
  );
}

function Damage({ view }: { view: CheckView }) {
  const d = view.damage;
  const urls = view.photos.urls;
  if (view.status === 'photos') {
    return (
      <Section label="დაზიანებები ფოტოებიდან" title="დაზიანებები ფოტოებიდან">
        <div className="placeholder">
          <p className="sub">აქ გამოჩნდება, როცა ფოტოების ანალიზი დასრულდება.</p>
          <div className="stack-s" aria-hidden="true" style={{ gap: 14 }}>
            <div className="ph strong" style={{ width: '52%' }} />
            <div className="ph" style={{ width: '78%' }} />
            <div className="ph" style={{ width: '64%' }} />
          </div>
        </div>
      </Section>
    );
  }
  if (!d) {
    return (
      <Section label="დაზიანებები ფოტოებიდან" title="დაზიანებები ფოტოებიდან">
        <p className="sub">{view.photos.note ?? 'ფოტოები ვერ შემოწმდა.'}</p>
      </Section>
    );
  }
  const count = d.findings.length;
  return (
    <Section
      label="დაზიანებები ფოტოებიდან"
      title="დაზიანებები ფოტოებიდან"
      note={count ? `ნაპოვნია ${count} დაზიანება. თითოეულთან არის ფოტო, რომელზეც ის ჩანს.` : 'ფოტოებზე დაზიანება არ ჩანს.'}
    >
      {(count > 0 || d.restorationSigns.length > 0) && (
        <div className="cards">
          {d.findings.map((f, i) => {
            const sev = SEVERITY[f.severity] ?? { text: f.severity, tone: 'muted' as const };
            return (
              <article className="damage" key={`f${i}`} data-finding={i}>
                <Photo url={f.photo !== null ? urls[f.photo] : null} n={f.photo} label={f.part} />
                <div className="body">
                  <h3>{f.part}</h3>
                  <dl>
                    <div><dt>დაზიანება</dt><dd>{DAMAGE_LABEL[f.damage] ?? f.damage}</dd></div>
                    <div><dt>სიმძიმე</dt><dd className={`pill ${sev.tone}`}>{sev.text}</dd></div>
                    <div><dt>რა გავაკეთოთ</dt><dd>{OPERATION_LABEL[f.operation] ?? f.operation}</dd></div>
                  </dl>
                </div>
              </article>
            );
          })}
          {d.restorationSigns.map((s, i) => (
            <article className="damage repair" key={`r${i}`} data-restoration={i}>
              <Photo url={s.photo !== null ? urls[s.photo] : null} n={s.photo} label={s.location} />
              <div className="body" style={{ gap: 8 }}>
                <span className="t-label">ძველი შეკეთების კვალი</span>
                <h3>{s.location}</h3>
                <p>{s.sign}</p>
              </div>
            </article>
          ))}
        </div>
      )}
      {d.viewsMissing.length > 0 && <p className="small">ფოტოებზე არ ჩანს: {d.viewsMissing.join(', ')}.</p>}
      {view.photos.note && <p className="small">{view.photos.note}</p>}
    </Section>
  );
}

function AllPhotos({ urls }: { urls: string[] }) {
  return (
    <Section label="ყველა ფოტო" title="ყველა ფოტო">
      <div className="photos">
        {urls.map((u, i) => (
          <a key={u} href={u} target="_blank" rel="noreferrer noopener" aria-label={`ფოტო ${i + 1}, ახალ ფანჯარაში`}>
            <Photo url={u} n={i} label="" />
          </a>
        ))}
      </div>
    </Section>
  );
}
