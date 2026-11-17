import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, req, waitForWorkerJob } from '../../legacy/vc/api/client';
import type { VehicleDetail, AttrValue, RunRow } from '../../legacy/vc/api/types';
import { vehicleName, timeAgo } from '../../legacy/vc/lib/format';
import { Drawer } from '../../legacy/vc/ui/Drawer';
import { Fold } from '../../legacy/vc/ui/Fold';
import { Term } from '../../legacy/vc/ui/Term';
import type { GlossaryKey } from '../../legacy/vc/lib/glossary';
import { useT } from '../../legacy/vc/ui/strings';
import { SourceValue } from './SourceValue';
import { Lightbox } from '../../legacy/vc/ui/Lightbox';
import RemoteImg from '../../kit/ui/RemoteImg';
import { copyText } from '../../kit/clipboard';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Bolt, Car, Refresh, Copy, ExtLink, History } from '../../legacy/vc/ui/icons';
import { AiPanel } from '../vcai/AiPanel';
import { useModules } from '../../legacy/vc/ui/layout';
import { useLang } from '../../legacy/vc/ui/lang';
import { useAuth } from '../../legacy/vc/auth/AuthContext';
import type { ResolvedModule } from '../../legacy/vc/ui/modules';

/**
 * One drawer module: a plain card, or a fold.
 *
 * Which of the two is the whole of what `open` means here. A module configured
 * open is a card with its contents on show — there is nothing to reveal, so
 * there is no chevron. A module configured closed is a fold, and then the hint
 * earns its place: a heading on its own makes you open a block to find out
 * whether you needed to, which is worse than leaving it open.
 *
 * `title` overrides the module's label for the attribute groups, where one
 * module produces several cards and each names its own kind.
 */
function DrawerBlock({
  mod,
  icon,
  badge,
  title,
  children,
}: {
  mod: ResolvedModule;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  const { lang } = useLang();
  const label = title ?? mod.label(lang);

  if (!mod.open) {
    return (
      <Fold title={label} hint={mod.hint(lang)} icon={icon} badge={badge}>
        {children}
      </Fold>
    );
  }

  return (
    <div className="block">
      <h4>
        {icon} {label}
        {badge != null && <span className="muted"> · {badge}</span>}
      </h4>
      {children}
    </div>
  );
}

const KIND_ORDER = ['market', 'specs', 'history', 'other'] as const;
const KIND_LABEL: Record<string, string> = {
  market: 'Market & auction', specs: 'Specifications', history: 'History', other: 'Other',
};
const KIND_LABEL_KA: Record<string, string> = {
  market: 'ბაზარი და აუქციონი', specs: 'მახასიათებლები', history: 'ისტორია', other: 'სხვა', // [native]
};
const RUN_LABEL_KA: Record<string, string> = {
  collect_vin: 'ყველა წყარო შეგროვდა', collect_carfax: 'CarFax ანგარიში', collect_autohelperbot: 'AutoHelperBot-ის შეგროვება',
  import_copart: 'Copart CSV იმპორტი', import_iaai: 'IAAI CSV იმპორტი', scrape_copart: 'Copart-ის შეგროვება', scrape_iaai: 'IAAI-ის შეგროვება',
}; // [native]
const RUN_STATUS_KA: Record<string, string> = {
  success: 'წარმატებით', error: 'შეცდომა', running: 'მიმდინარეობს', partial: 'ნაწილობრივ', pending: 'რიგშია',
}; // [native]
const RUN_LABEL: Record<string, string> = {
  // collect_vin has run all four per-VIN sources since the collection change;
  // the old label named only the two it used to do.
  collect_vin: 'Collected every source',
  collect_carfax: 'CarFax report',
  collect_autohelperbot: 'AutoHelperBot scrape',
  import_copart: 'Copart CSV import',
  import_iaai: 'IAAI CSV import',
  scrape_copart: 'Copart scrape',
  scrape_iaai: 'IAAI scrape',
};
const humanizeEn = (n: string) => n.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
/** Attribute names as a reader says them. Georgian drafts are [native]; an unknown key falls back to the English words. */
const FIELD_EN: Record<string, string> = {
  primary_damage: 'Main damage', secondary_damage: 'Other damage', title: 'Title (paperwork)', sale_date: 'Sale date',
  current_bid: 'Current bid', market_value: 'Market value (auction estimate)', cost_of_repair: 'Repair cost (auction estimate)',
  carfax_report: 'CarFax report', displacement: 'Engine (litres)',
};
const FIELD_KA: Record<string, string> = {
  year: 'წელი', make: 'მარკა', model: 'მოდელი', location: 'ადგილმდებარეობა', title: 'საბუთი (ტიტული)',
  sale_date: 'აუქციონის თარიღი', mileage: 'გარბენი', primary_damage: 'ძირითადი დაზიანება', secondary_damage: 'სხვა დაზიანება',
  fuel: 'საწვავი', market_value: 'საბაზრო ღირებულება (აუქციონის შეფასება)', current_bid: 'მიმდინარე ფსონი',
  body: 'ძარა', color: 'ფერი', auction: 'აუქციონი', displacement: 'ძრავი (ლიტრი)', manufacturer: 'მწარმოებელი',
  plant: 'ქარხანა', drive: 'წამყვანი თვლები', cost_of_repair: 'შეკეთების ღირებულება (აუქციონის შეფასება)',
  transmission: 'გადაცემათა კოლოფი', carfax_report: 'CarFax ანგარიში', seller: 'გამყიდველი', consignor: 'გამყიდველი',
}; // [native]
const humanize = (n: string, ka = false) => (ka ? FIELD_KA[n] : FIELD_EN[n]) ?? humanizeEn(n);

/** Copart writes makes as 4-letter codes (TOYT); the Car page says TOYOTA. */
const MAKE_CODES: Record<string, string> = {
  TOYT: 'Toyota', NISS: 'Nissan', CHEV: 'Chevrolet', HOND: 'Honda', HYUN: 'Hyundai', MERZ: 'Mercedes-Benz',
  VOLK: 'Volkswagen', LEXS: 'Lexus', MAZD: 'Mazda', SUBA: 'Subaru', MITS: 'Mitsubishi', CHRY: 'Chrysler',
  DODG: 'Dodge', INFI: 'Infiniti', ACUR: 'Acura', CADI: 'Cadillac', LINC: 'Lincoln', JAGU: 'Jaguar',
  PORS: 'Porsche', VOLV: 'Volvo', LNDR: 'Land Rover', LAND: 'Land Rover', BUIC: 'Buick', TESL: 'Tesla',
  MASE: 'Maserati', GENS: 'Genesis', FIAT: 'Fiat', RAM: 'Ram', MINI: 'Mini',
};

/** The make as a person writes it: the manufacturer record's make, else the decoded Copart code. */
function makeWord(make: string | null | undefined, attrs: Record<string, { source: string; value: string | null }[]>): string | null {
  const nhtsa = (attrs.make ?? []).find((v) => v.source?.toLowerCase() === 'nhtsa')?.value;
  if (nhtsa) return nhtsa;
  return make ? (MAKE_CODES[make.trim().toUpperCase()] ?? make) : null;
}

/** D13: the sale day (Copart '07/20/2026 ...' or ISO) is before today (UTC). Returns that day, or null. */
function pastSaleDay(text: string | null | undefined): string | null {
  if (!text) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
  let t: number | null = null;
  if (m) t = Date.UTC(+m[3], +m[1] - 1, +m[2]);
  else if ((m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text))) t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if (t == null || t >= today) return null;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Attribute names that are trade jargon rather than plain words. The rest are
 * self-explanatory ("Colour", "Year") and get no underline — an interface where
 * everything is annotated is one where nothing is.
 */
const FIELD_TERM: Record<string, GlossaryKey> = {
  primary_damage: 'primaryDamage',
  secondary_damage: 'secondaryDamage',
  title: 'salvageTitle',
  mileage: 'odometerRollback',
  seller: 'consignor',
  consignor: 'consignor',
};

/**
 * Turn a run's raw message into something a non-engineer can act on.
 *
 * This list previously showed users `Page.goto: net::ERR_NAME_NOT_RESOLVED at
 * https://autohelperbot.com/en/login`, `Scraper exited 3.` and
 * `report saved (666318 bytes)`. Each pattern below is a failure actually seen
 * in this table; anything unmatched falls through unchanged rather than being
 * hidden, because an unexplained message still beats no message.
 */
const RUN_MESSAGE_RULES: { match: RegExp; text: (m: RegExpMatchArray, ka: boolean) => string }[] = [
  { match: /ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i,
    text: (_m, ka) => (ka ? 'საიტს ვერ დავუკავშირდით — სამუშაოს ოფისის VPN სჭირდება.' : 'Could not reach the site — the worker needs the office VPN.') },
  { match: /ERR_CONNECTION_REFUSED|ECONNREFUSED/i,
    text: (_m, ka) => (ka ? 'საიტმა კავშირი უარყო — შეიძლება გათიშულია, ან VPN არ მუშაობს.' : 'The site refused the connection — it may be down, or the VPN is off.') },
  { match: /Scraper exited (\d+)/i,
    text: (m, ka) => (ka ? `შეგროვება მოულოდნელად შეჩერდა (კოდი ${m[1]}) — იხილეთ ადმინი → Workers.` : `The scraper stopped unexpectedly (code ${m[1]}) — see Admin → Workers.`) },
  { match: /Timed out waiting for CarFax/i,
    text: (_m, ka) => (ka ? 'CarFax-მა ანგარიში დროულად არ დააბრუნა — სცადეთ მოგვიანებით.' : 'CarFax did not return a report in time — try again later.') },
  { match: /CarFax reported status: Failed/i,
    text: (_m, ka) => (ka ? 'CarFax-ს ამ VIN-ზე ანგარიში არ აქვს.' : 'CarFax has no report for this VIN.') },
  { match: /report saved \((\d+) bytes\)/i,
    text: (m, ka) => (ka ? `CarFax ანგარიში შენახულია (${Math.round(Number(m[1]) / 1024)} KB).` : `CarFax report saved (${Math.round(Number(m[1]) / 1024)} KB).`) },
  { match: /^status: (ready|partial|error|pending|gathering)$/i,
    text: (m, ka) => ((ka
      ? { ready: 'ყველა წყარო შეგროვდა.', partial: 'შეგროვდა, მაგრამ ზოგი წყარო ვერ მოვიდა.', error: 'ვერცერთი წყარო ვერ შეგროვდა.', pending: 'რიგშია.', gathering: 'გროვდება…' }
      : { ready: 'All sources collected.', partial: 'Collected, but some sources failed.', error: 'No source could be collected.', pending: 'Queued.', gathering: 'Collecting…' }
    ) as Record<string, string>)[m[1].toLowerCase()] ?? m[0] },
  { match: /served from database \(no fetch\)/i,
    text: (_m, ka) => (ka ? 'ყველაფერი უკვე გვქონდა — თავიდან არაფერი წამოღებულა.' : 'Already had everything — nothing re-fetched.') },
  { match: /cached (record|report) reused/i,
    text: (_m, ka) => (ka ? 'უკვე შენახულია — თავიდან არ წამოღებულა.' : 'Already on file — not fetched again.') },
  { match: /scraped \((\d+) photos?\)/i,
    text: (m, ka) => (m[1] === '0'
      ? (ka ? 'შეგროვდა, მაგრამ ფოტოები ვერ მოიძებნა.' : 'Scraped, but no photos were found.')
      : (ka ? `შეგროვდა ${m[1]} ფოტო.` : `Scraped ${m[1]} photo(s).`)) },
  { match: /spend cap/i,
    text: (_m, ka) => (ka ? 'თვის ხარჯის ლიმიტი ამოიწურა — გაზარდეთ ადმინი → პარამეტრებში.' : 'Monthly spend cap reached — raise it in Admin → Settings.') },
]; // Georgian: [native] drafts

/**
 * Paid sources (API Auctions, CarFax) need a provider key on the backend. An instance without
 * one (the stage/demo host) answers "... is not configured". There is no status route for it
 * yet, so the drawer learns it from the first answer or run row that says so and, for the rest
 * of the session, shows the paid buttons as switched off instead of as an error.
 */
const NOT_CONFIGURED = /not configured|is not set|_TOKEN|CARFAX_USER/i;
let paidOffForSession = false;

/** True when the newest collection run in `rs` (newest first) failed for want of a provider key. */
function keyMissing(rs: RunRow[]): boolean {
  const last = rs.find((r) => r.source === 'collect_vin' || r.source === 'collect_carfax');
  return !!last && NOT_CONFIGURED.test(`${last.message ?? ''} ${JSON.stringify(last.details ?? {})}`);
}
/** What GET /api/collect/status says per source (false = switched off on this instance). */
type CollectAvail = { paidOff: boolean; carfax: boolean; autohelperbot: boolean };
/**
 * One look per page load, so the buttons are off before anyone clicks: GET /api/collect/status (every role); an older
 * backend without it falls back to the run log (admins).
 */
let paidProbe: Promise<CollectAvail> | null = null;
/** Per source: CarFax without its key, AutoHelperBot on an instance that runs no scrapers (the demo). */
let carfaxOffForSession = false;
let ahbOffForSession = false;

function runMessage(raw: string, ka = false): string {
  if (NOT_CONFIGURED.test(raw)) return ka ? 'ეს წყარო ამ სერვერზე გამორთულია (მომწოდებლის გასაღები არ არის).' /* [native] */ : 'This source is switched off on this instance (no provider key).';
  for (const r of RUN_MESSAGE_RULES) {
    const m = raw.match(r.match);
    if (m) return r.text(m, ka);
  }
  return raw;
}

export function VehicleDrawer({ vin, onClose, inline = false }: {
  vin: string; onClose: () => void;
  /** The body of a page (the Facts page), not a drawer over a list (fefix1). */
  inline?: boolean;
}) {
  const toast = useToast();
  const modules = useModules('drawer');
  const t = useT();
  const { lang } = useLang();
  const [data, setData] = useState<VehicleDetail | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [err, setErr] = useState<unknown>(null);
  // fefix1: the VIN this drawer shows now. A slow answer for the VIN before it (a quick click on another car) is dropped.
  const current = useRef(vin);
  current.current = vin;
  const [busy, setBusy] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [paidOff, setPaidOff] = useState(paidOffForSession);
  const [carfaxOff, setCarfaxOff] = useState(carfaxOffForSession);
  const [ahbOff, setAhbOff] = useState(ahbOffForSession);
  // The run log (GET /api/runs) is admin and up on the backend; an expert gets no history block.
  const seesRuns = useAuth().atLeast('admin');

  const load = useCallback(() => {
    const mine = vin;
    const still = () => current.current === mine;
    api.getVehicle(vin).then((d) => { if (still()) setData(d); }, (e) => { if (still()) setErr(e); });
    if (seesRuns) api.runs(vin).then((rs) => {
      if (!still()) return;
      setRuns(rs);
      // The newest collection run decides: an older "not configured" row is history if a later run worked.
      if (keyMissing(rs)) { paidOffForSession = true; setPaidOff(true); }
    }).catch(() => {});
  }, [vin, seesRuns]);
  useEffect(() => { setData(null); setErr(null); load(); }, [load]);
  useEffect(() => {
    if (paidOffForSession && ahbOffForSession) return;
    let live = true;
    // GET /api/collect/status (every role) says it outright; an older backend without it falls back to the run log (admins).
    (paidProbe ??= req<{ paid_off?: boolean; apiauctions?: boolean; carfax?: boolean; autohelperbot?: boolean; scrapers?: boolean }>('/collect/status')
      .then((s) => ({
        paidOff: !!s.paid_off || (!s.apiauctions && !s.carfax),
        carfax: s.carfax !== false,
        autohelperbot: s.autohelperbot !== false && s.scrapers !== false,
      }))
      .catch(() => (seesRuns ? api.runs().then(keyMissing).catch(() => false) : Promise.resolve(false))
        .then((off) => ({ paidOff: off, carfax: !off, autohelperbot: true })))).then((a) => {
      if (!live) return;
      if (a.paidOff) { paidOffForSession = true; setPaidOff(true); }
      if (!a.carfax) { carfaxOffForSession = true; setCarfaxOff(true); }
      if (!a.autohelperbot) { ahbOffForSession = true; setAhbOff(true); }
    });
    return () => { live = false; };
  }, [seesRuns]);

  async function copyVin() {
    // fefix1: works over plain http too (kit/clipboard falls back to the copy command there).
    if (await copyText(vin)) toast.ok(t('vinCopied'));
    else toast.err(lang === 'ka' ? `კოპირება ვერ მოხერხდა. VIN: ${vin}` : `Could not copy. The VIN is ${vin}`);
  }

  // Georgian drafts below are [native].
  const ka = lang === 'ka';
  const L = (en: string, kaS: string) => (ka ? kaS : en);
  const offMsg = () => L('Paid sources are switched off on this instance.', 'ფასიანი წყაროები ამ სერვერზე გამორთულია.');

  async function run(kind: string, label: string, fn: () => Promise<unknown>) {
    setBusy(kind);
    toast.info(`${label}…`);
    try {
      await fn();
      toast.ok(L(`${label} — done.`, `${label} — დასრულდა.`));
      load();
    } catch (e) {
      if (e instanceof ApiError && NOT_CONFIGURED.test(`${e.message} ${e.code ?? ''}`)) {
        paidOffForSession = true;
        setPaidOff(true);
        toast.info(offMsg());
      } else if (e instanceof ApiError && e.status >= 500 && seesRuns
                 && keyMissing(await api.runs(vin).catch(() => [] as RunRow[]))) {
        // The backend answers a missing key with a bare 500; its run row names the cause.
        paidOffForSession = true;
        setPaidOff(true);
        toast.info(offMsg());
        load();
      } else {
        toast.err(e instanceof ApiError && e.status >= 500
          ? L(`${label} failed. Paid sources may be switched off on this instance.`, `${label} ვერ მოხერხდა. ფასიანი წყაროები შეიძლება ამ სერვერზე გამორთულია.`)
          : errorText(e, { en: `${label} failed.`, ka: `${label} ვერ მოხერხდა.` }));
      }
    } finally {
      setBusy(null);
    }
  }

  /** AutoHelperBot runs on the worker fleet: enqueue, then watch the job. */
  async function runAutohelperbot() {
    setBusy('ahb');
    try {
      const r = await api.collectAutohelperbot(vin);
      if (r.cached) {
        toast.ok(L('AutoHelperBot — already on file.', 'AutoHelperBot — უკვე შენახულია.'));
        load();
        return;
      }
      if (!r.queued || !r.jobId) {
        toast.info((lang !== 'ka' && r.message) || L('An AutoHelperBot job is already running.', 'AutoHelperBot-ის სამუშაო უკვე მიმდინარეობს.'));
        return;
      }
      toast.info(L('Queued — a worker is scraping AutoHelperBot…', 'რიგშია — AutoHelperBot-ს ვაგროვებთ…'));
      const job = await waitForWorkerJob(r.jobId);
      if (job.status === 'success') {
        toast.ok(L('AutoHelperBot — done.', 'AutoHelperBot — დასრულდა.'));
        load();
      } else {
        toast.err((lang !== 'ka' && job.message) || L('AutoHelperBot failed — see Admin → Workers.', 'AutoHelperBot ვერ მოხერხდა — იხილეთ ადმინი → Workers.'));
      }
    } catch (e) {
      toast.err(errorText(e, { en: 'AutoHelperBot failed.', ka: 'AutoHelperBot ვერ მოხერხდა.' }));
    } finally {
      setBusy(null);
    }
  }

  /**
   * The PDF route needs the session; it is fetched with the cookie and handed
   * to the tab as a blob URL (kept from vin-central, where it needed a header).
   * Fetch it, then hand the tab a blob URL.
   */
  async function openCarfaxPdf() {
    setBusy('pdf');
    // Opened before the await: a window.open() that follows one is unsolicited
    // as far as the popup blocker is concerned.
    const tab = window.open('', '_blank');
    let url: string | null = null;
    try {
      url = URL.createObjectURL(await api.carfaxPdf(vin));
      if (tab) {
        tab.location.href = url;
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `CarFax_${vin}.pdf`;
        a.click();
      }
      // Late revoke: the tab still needs the URL after we stop looking at it.
      window.setTimeout(() => URL.revokeObjectURL(url as string), 60_000);
    } catch (e) {
      tab?.close();
      if (url) URL.revokeObjectURL(url);
      toast.err(errorText(e, { en: 'Could not open the CarFax PDF.', ka: 'CarFax PDF ვერ გაიხსნა.' }));
    } finally {
      setBusy(null);
    }
  }

  const api1 = (data?.apiAuctions as any)?.raw?.[0];
  const hasCarfax = (data?.carfax as any)?.status === 'Success';
  const photos: string[] = [
    ...(api1?.car_photo?.photo ?? []),
    ...(((data?.autohelperbot as any)?.raw?.photos) ?? []),
  ].filter((p, i, a) => p && a.indexOf(p) === i);

  const attrs = data?.attributes ?? {};
  // D13: once the sale day has passed, Copart's current_bid is the last bid seen, not a live bid.
  const soldDay = pastSaleDay(((attrs as any).sale_date ?? []).map((v: AttrValue) => v.value).find(Boolean) ?? null);
  const groups = KIND_ORDER.map((kind) => ({
    kind,
    items: Object.entries(attrs)
      .filter(([, vals]) => (vals[0]?.fieldKind ?? 'other') === kind)
      .sort((a, b) => a[0].localeCompare(b[0])),
  })).filter((g) => g.items.length);

  const copartLots = data?.copartLots ?? [];
  const iaaiLots = data?.iaaiLots ?? [];
  const ahbLink = (data?.autohelperbot as any)?.raw?.auction_link as string | undefined;

  return (
    <Drawer
      title={data ? vehicleName({ ...data.vehicle, make: makeWord(data.vehicle.make, attrs as any) }) : (lang === 'ka' ? 'იტვირთება…' : 'Loading…')}
      subtitle={
        <span className="vincopy">
          <span className="mono">{vin}</span>
          <button className="copybtn" onClick={copyVin} title={t('copyVin')} aria-label={t('copyVin')}><Copy size={13} /></button>
        </span>
      }
      inline={inline}
      actions={inline ? undefined :
        <>
          {/* D22: the Car page IS the full VIN report. */}
          <a className="btn btn-primary" href={`#/car/vin/${encodeURIComponent(vin)}`}>
            {lang === 'ka' ? 'სრული ანგარიში' : 'Full report'}
          </a>
          <a className="btn ghost" href={`#/car/vin/${encodeURIComponent(vin)}/facts`}>
            {lang === 'ka' ? 'ფაქტები და წყაროები' : 'Facts and sources'}
          </a>
        </>
      }
      onClose={onClose}
    >
      {err != null && <LoadFailed what={lang === 'ka' ? 'მანქანის მონაცემები' /* [native] */ : 'the car'} error={err} onRetry={() => { setErr(null); load(); }} />}
      {!data && err == null && <div className="empty"><span className="spin" /> {lang === 'ka' ? 'მანქანის მონაცემების ჩატვირთვა…' : 'Loading the car…'}</div>}

      {data && (
        <>
          {modules.map((m) => {
            if (!m.show) return null;

            // The assessment renders its own card and is the reason the drawer
            // opens, so it is placed rather than wrapped.
            if (m.id === 'ai_panel') return <AiPanel key={m.id} vin={vin} />;

            if (m.id === 'collect') {
              return (
                <DrawerBlock key={m.id} mod={m} icon={<Refresh size={14} />}>
            <div className="actions">
              <button className="btn btn-primary" disabled={!!busy || paidOff}
                onClick={() => run('collect', L('Collecting every source', 'ყველა წყაროს შეგროვება'), () => api.collectVin(vin, true))}
                title={paidOff ? L('Not configured on this instance', 'ამ სერვერზე არ არის გამართული') : L('Re-fetches API Auctions, NHTSA, CarFax and AutoHelperBot even if we already hold them. CarFax is billed per report.', 'თავიდან იღებს API Auctions-ს, NHTSA-ს, CarFax-ს და AutoHelperBot-ს, მაშინაც კი, თუ უკვე გვაქვს. CarFax ყოველ ანგარიშზე ფასიანია.')}>
                {busy === 'collect'
                  ? <><span className="spin" /> {lang === 'ka' ? 'მიმდინარეობს შეგროვება…' : 'Collecting…'}</>
                  : <>{lang === 'ka' ? 'ყველა წყაროს შეგროვება' : 'Collect all sources'} <span className="btn-cost">~$1</span></>}
              </button>
              <button className="btn ghost" disabled={!!busy || paidOff || ahbOff} onClick={runAutohelperbot}
                title={ahbOff ? L('AutoHelperBot is a scrape; no scraper runs on this instance.', 'AutoHelperBot სკრეპერია; ამ სერვერზე სკრეპერები არ მუშაობს.') : undefined}>
                {busy === 'ahb' ? <><span className="spin" /> AutoHelperBot…</> : 'AutoHelperBot'}
              </button>
              {hasCarfax ? (
                <button className="btn ghost" disabled={!!busy} onClick={openCarfaxPdf}>
                  {busy === 'pdf' ? <><span className="spin" /> {lang === 'ka' ? 'იხსნება…' : 'Opening…'}</> : 'CarFax PDF'}
                </button>
              ) : (
                <button className="btn ghost" disabled={!!busy || paidOff || carfaxOff}
                  title={paidOff || carfaxOff ? L('Not configured on this instance', 'ამ სერვერზე არ არის გამართული') : L('CarFax charges about $1 per report.', 'CarFax-ის ერთი ანგარიში დაახლოებით $1 ღირს.')}
                  onClick={() => run('carfax', L('Getting CarFax report', 'CarFax ანგარიშის აღება'), () => api.collectCarfax(vin))}>
                  {busy === 'carfax'
                    ? <><span className="spin" /> CarFax…</>
                    : <>{lang === 'ka' ? 'CarFax-ის აღება' : 'Get CarFax'} <span className="btn-cost">~$1</span></>}
                </button>
              )}
            </div>
            {paidOff ? (
              lang === 'ka'
                ? <p className="block-hint"><b>შეგროვება ამ სერვერზე გამორთულია</b> (სკრეპერები და API Auctions / CarFax გასაღები არ არის). ყველაფერი, რაც უკვე გვაქვს, ქვემოთ ჩანს; არსებული CarFax ანგარიშის PDF მაინც იხსნება.</p>
                : <p className="block-hint"><b>Collection is switched off on this instance</b> (no scrapers, no API Auctions / CarFax key). Everything already on file is shown below; the CarFax PDF of a held report still opens.</p>
            ) : ahbOff ? (
              lang === 'ka'
                ? <p className="block-hint"><b>AutoHelperBot ამ სერვერზე გამორთულია</b> (სკრეპერები არ არის). ყველა წყაროს შეგროვება უშვებს API Auctions-ს, NHTSA-ს{carfaxOff ? '' : ' და CarFax-ს'}, AutoHelperBot კი მიუწვდომლად აღინიშნება.</p>
                : <p className="block-hint"><b>AutoHelperBot is switched off on this instance</b> (no scrapers). Collect all sources runs API Auctions, NHTSA{carfaxOff ? '' : ' and CarFax'} and records AutoHelperBot as not available.</p>
            ) : <p className="block-hint">{t('collectHint')}</p>}
                </DrawerBlock>
              );
            }

            if (m.id === 'auction_links') {
              if (!copartLots.length && !iaaiLots.length && !ahbLink) return null;
              return (
                <DrawerBlock key={m.id} mod={m} icon={<ExtLink size={14} />}>
            <div className="actions">
              {copartLots.map((l: any) => (
                <a key={`c${l.id}`} className="btn ghost" target="_blank" rel="noreferrer"
                  href={l.lotUrl || `https://www.copart.com/lot/${l.lotNumber}`}>
                  <ExtLink size={14} /> Copart · {lang === 'ka' ? 'ლოტი' : 'lot'} {l.lotNumber}
                </a>
              ))}
              {iaaiLots.map((l: any) => (
                <a key={`i${l.id}`} className="btn ghost" target="_blank" rel="noreferrer"
                  href={`https://www.iaai.com/VehicleDetail/${l.stockNumber}~US`}>
                  <ExtLink size={14} /> IAAI · {lang === 'ka' ? 'ლოტი' : 'stock'} {l.stockNumber}
                </a>
              ))}
              {ahbLink && (
                <a className="btn ghost" target="_blank" rel="noreferrer" href={ahbLink}>
                  <ExtLink size={14} /> {lang === 'ka' ? 'წყარო აუქციონი' : 'Source auction'}
                </a>
              )}
            </div>
                </DrawerBlock>
              );
            }

            if (m.id === 'photos') {
              if (!photos.length) return null;
              return (
                <DrawerBlock key={m.id} mod={m} icon={<Car size={14} />} badge={photos.length}>
            <div className="photos">
              {photos.slice(0, 9).map((p, i) => (
                <RemoteImg key={i} src={p} alt="" onClick={() => setLightbox(i)} style={{ cursor: 'zoom-in' }} />
              ))}
            </div>
                </DrawerBlock>
              );
            }

            // One card per group, so folding this module folds each group
            // separately rather than burying four of them behind one chevron.
            if (m.id === 'attributes') {
              return groups.map((g) => (
                <DrawerBlock
                  key={`${m.id}:${g.kind}`}
                  mod={m}
                  icon={<Bolt size={14} />}
                  title={(lang === 'ka' ? KIND_LABEL_KA : KIND_LABEL)[g.kind]}
                >
                {g.items.map(([name, vals]) => (
                  <div className="attr" key={name}>
                    <div className="attr-name">
                      {name === 'current_bid' && soldDay ? (
                        <>{lang === 'ka' ? `ბოლოს ნანახი შეთავაზება (აუქციონი ${soldDay})` : `Last bid seen (sale ${soldDay})`}</>
                      ) : FIELD_TERM[name] ? (
                        <Term k={FIELD_TERM[name]}>{humanize(name, lang === 'ka')}</Term>
                      ) : (
                        humanize(name, lang === 'ka')
                      )}
                    </div>
                    <div className="attr-vals">
                      <SourceValue values={vals as AttrValue[]} />
                    </div>
                  </div>
                ))}
                </DrawerBlock>
              ));
            }

            if (m.id === 'history') {
              if (!seesRuns) return null;
              return (
                <DrawerBlock key={m.id} mod={m} icon={<History size={14} />} badge={runs.length || undefined}>
          {runs.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{t('noChecks')}</p>}
          {runs.map((r) => (
            <div className="run" key={r.id}>
              <div className="head">
                <span className={`status ${r.status}`}>{r.status === 'skipped' ? (lang === 'ka' ? 'უკვე გვქონდა' : 'already had it') : (lang === 'ka' ? RUN_STATUS_KA[r.status] ?? r.status : r.status)}</span>
                <b style={{ fontSize: 13 }}>{(lang === 'ka' ? RUN_LABEL_KA[r.source] : undefined) ?? RUN_LABEL[r.source] ?? r.source}</b>
                <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{timeAgo(r.startedAt)}</span>
              </div>
              {r.message && (
                <div className="muted" style={{ fontSize: 12, marginTop: 3 }} title={r.message}>
                  {runMessage(r.message, lang === 'ka')}
                </div>
              )}
            </div>
          ))}
                </DrawerBlock>
              );
            }

            return null;
          })}
        </>
      )}

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </Drawer>
  );
}
