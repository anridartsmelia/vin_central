import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLang } from '../../legacy/vc/ui/lang';
import { PageHeader, type PageTab } from '../../kit/ui';
import { activeLang } from '../../kit/i18n';
import { date as fmtDate, dateTime as fmtDateTime } from '../../kit/fmt';

/** Pick the reader's language from an inline pair. Dealer copy lives with the feature. */
export function useL() {
  const { lang } = useLang();
  return (en: string, ka: string) => (lang === 'ka' ? ka : en);
}

/* ---------------- number formatting (never invents a value) ---------------- */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/**
 * fefix1: numbers and dates follow the app's language, not the browser's: the same separators in every browser
 * (kit/fmt's rule: "18,001", never "18.001" or "18 001"), dates as "26 Jul 2026" / "26 ივლ 2026", never ISO.
 */
const groupInt = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const num = (v: unknown, d = 0) => {
  if (!isNum(v)) return '—';
  let fixed = Math.abs(v).toFixed(d);
  if (fixed.includes('.')) fixed = fixed.replace(/0+$/, '').replace(/\.$/, '');   // 1.50 -> 1.5, 2.00 -> 2
  const [i, f] = fixed.split('.');
  const out = groupInt(Number(i)) + (f ? '.' + f : '');
  return (v < 0 && Number(fixed) !== 0 ? '−' : '') + out;
};
export const usd = (v: unknown) => (isNum(v) ? `${v < 0 ? '−' : ''}$${groupInt(Math.round(Math.abs(v)))}` : '—');
/** A share stored either as 0..1 or 0..100. */
export const pct = (v: unknown, d = 0) => {
  if (!isNum(v)) return '—';
  const p = Math.abs(v) <= 1 ? v * 100 : v;
  return `${p.toFixed(d)}%`;
};
export const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? fmtDate(v.slice(0, 10), activeLang()) : typeof v === 'string' && v ? v : '—');
export const when = (v: unknown) => {
  if (typeof v !== 'string' || !v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : fmtDateTime(v, activeLang());
};

/**
 * A number (or any words) with its meaning one hover or tap away.
 * Same device and styling as the app's glossary <Term>, but the text is
 * supplied by the caller, because the explanation depends on the value.
 */
export function Tip({ tip, title, children }: { tip: ReactNode; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const w = bubble.current?.offsetWidth ?? 280;
      const h = bubble.current?.offsetHeight ?? 90;
      const flip = a.bottom + h + 10 > window.innerHeight;
      setPos({
        top: flip ? a.top - h - 8 : a.bottom + 8,
        left: Math.min(Math.max(8, a.left - 8), Math.max(8, window.innerWidth - w - 8)),
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || bubble.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`term ${open ? 'on' : ''}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={(e) => {
          const to = e.relatedTarget as Node | null;
          if (!to || !bubble.current?.contains(to)) setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            ref={bubble}
            className="termbubble"
            style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
            onMouseLeave={() => setOpen(false)}
          >
            {title && <b>{title}</b>}
            <p>{tip}</p>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Loading / empty / error / not-yet-computed, in one place so every screen says it the same way. */
export function StateBox({
  kind,
  text,
  detail,
}: {
  kind: 'loading' | 'empty' | 'error' | 'preparing';
  text: string;
  detail?: string;
}) {
  return (
    <div className={`dl-state dl-state-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {kind === 'loading' && <span className="spin" />}
      <div>
        <b>{text}</b>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}

/** Generic fetch hook: {data, error, loading}. */
export function useFetch<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e) => live && setState({ data: null, error: e?.message ?? String(e), loading: false }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** Horizontal bars for a mix (share or count). */
export function MixBars({
  rows,
  format = (v) => pct(v),
  tip,
}: {
  rows: { label: string; value: number }[];
  format?: (v: number) => string;
  tip?: (r: { label: string; value: number }) => string;
}) {
  const max = Math.max(1e-9, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted dl-small">—</p>;
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar-row dl-barrow" key={r.label} title={tip ? tip(r) : `${r.label}: ${format(r.value)}`}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="bar-val">{format(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** Turn {a: 0.3, b: 0.7} or [{key, share}] into bar rows. */
export function toRows(mix: unknown): { label: string; value: number }[] {
  if (!mix) return [];
  if (Array.isArray(mix)) {
    return mix
      .map((m: any) => ({
        label: String(m.label ?? m.name ?? m.key ?? m.value_name ?? m.type ?? m.unit ?? '—'),
        value: Number(m.share ?? m.value ?? m.n ?? m.count ?? m.buys ?? 0),
      }))
      .filter((r) => Number.isFinite(r.value));
  }
  if (typeof mix === 'object') {
    return Object.entries(mix as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'number')
      .map(([k, v]) => ({ label: k, value: v as number }))
      .sort((a, b) => b.value - a.value);
  }
  return [];
}

export const STATUS_WORDS: Record<string, [string, string, string, string]> = {
  // [en, ka, en tooltip, ka tooltip]
  active: ['Active', 'აქტიური', 'Bought recently and keeps buying at a normal pace.', 'ბოლო დროს ყიდულობს ჩვეულ ტემპში.'],
  slowing: ['Slowing', 'ნელდება', 'Still buying, but less than their own usual pace.', 'ყიდულობს, მაგრამ ჩვეულზე ნაკლებს.'],
  dormant: ['Dormant', 'პასიური', 'Has not bought for a long time.', 'დიდი ხანია არაფერი უყიდია.'],
  new: ['New', 'ახალი', 'Started buying recently; there is little history yet.', 'ახლახან დაიწყო ყიდვა; ისტორია ჯერ მცირეა.'],
};

export function StatusPill({ status }: { status: string | null }) {
  const L = useL();
  if (!status) return <span className="dl-status">—</span>;
  const w = STATUS_WORDS[status];
  return (
    <span className={`dl-status dl-status-${status}`} title={w ? L(w[2], w[3]) : status}>
      {w ? L(w[0], w[1]) : status}
    </span>
  );
}

/* ---------------- page frame (UX refactor, spec section 2) ----------------
 * The page header and stat tiles come from the kit (PageHeader, StatRow, StatTile). The status tiles on the list are
 * also filters, which the kit StatTile does not do, so that one stays here (FilterTile).
 */

export type DlTab = PageTab;

/** The kit PageHeader, with the dealers' back link. */
export function DlHeader(props: {
  title: string; sub?: ReactNode; dataDate?: string | null; source?: string; actions?: ReactNode; tabs?: DlTab[];
  back?: { href: string; label: string };
}) {
  return <PageHeader {...props} />;
}

/** A status count that is also the filter for that status (pressed = filtering). */
export function FilterTile({
  label, value, sub, tone = 'neutral', onClick, active,
}: {
  label: string; value: ReactNode; sub?: string; tone?: 'good' | 'warn' | 'bad' | 'neutral'; onClick: () => void; active: boolean;
}) {
  return (
    <button type="button" className={`dlr-filter dlr-filter-${tone} ${active ? 'on' : ''}`} aria-pressed={active} onClick={onClick} title={sub}>
      <span className="dlr-filter-label">{label}</span>
      <span className="dlr-filter-value">{value}</span>
      {sub && <span className="dlr-filter-sub">{sub}</span>}
    </button>
  );
}

export function FilterRow({ children }: { children: ReactNode }) {
  return <div className="dlr-filters">{children}</div>;
}

/** The three dealer screens a reader moves between, as header tabs. */
export function useDealerTabs(kind: 'list' | 'dealer' | 'unit' | 'segments' | 'eval'): DlTab[] {
  const L = useL();
  return [
    { id: 'list', label: L('All dealers', 'ყველა დილერი'), href: '#/dealers', active: kind === 'list' || kind === 'dealer' },
    { id: 'segments', label: L('Dealer groups', 'დილერთა ჯგუფები'), href: '#/dealers/segments', active: kind === 'segments' },
    { id: 'eval', label: L('How good are the recommendations?', 'რამდენად კარგია რეკომენდაციები?'), href: '#/dealers/eval', active: kind === 'eval' },
  ];
}

/** The one-line meaning of the dealer score, shown wherever the score is. */
export function useScoreLine() {
  const L = useL();
  return L(
    'Score 0–100, like a film rating: how profitably and quickly this dealer’s cars sell, how steadily they buy, compared with similar dealers. Higher is better.',
    'ქულა 0–100, ფილმის რეიტინგივით: რამდენად მომგებიანად და სწრაფად იყიდება დილერის მანქანები, რამდენად სტაბილურად ყიდულობს, მსგავს დილერებთან შედარებით. მეტი უკეთესია.', // [native]
  );
}

/** The score's word from the API (English) in the reader's language; an unknown word is shown as it came. */
const SCORE_WORDS: Record<string, [string, string]> = {
  excellent: ['excellent', 'შესანიშნავი'], // [native]
  'very good': ['very good', 'ძალიან კარგი'], // [native]
  good: ['good', 'კარგი'], // [native]
  fair: ['fair', 'საშუალო'], // [native]
  average: ['average', 'საშუალო'], // [native]
  'below average': ['below average', 'საშუალოზე დაბალი'], // [native]
  weak: ['weak', 'სუსტი'], // [native]
  poor: ['poor', 'ცუდი'], // [native]
};
export function scoreWord(label: string | null | undefined, L: (en: string, ka: string) => string): string {
  if (!label) return '';
  const w = SCORE_WORDS[label.trim().toLowerCase()];
  return w ? L(w[0], w[1]) : label;
}
