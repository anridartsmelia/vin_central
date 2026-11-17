import { dealersApi } from './api';
import { DlHeader, StateBox, STATUS_WORDS, num, pct, usd, useDealerTabs, useFetch, useL } from './ui';
import type { Nav } from './DealersPage';
import { useLang } from '../../legacy/vc/ui/lang';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The group medians in plain words (typical = the middle dealer of the group). Unknown keys keep their name. */
const MEDIAN_WORDS: Record<string, [string, string]> = {
  hhi: ['Model concentration (0 = wide range, 1 = one model)', 'მოდელების კონცენტრაცია (0 — ფართო არჩევანი, 1 — ერთი მოდელი)'], // [native]
  n_ok: ['Cars with a known result', 'მანქანები ცნობილი შედეგით'], // [native]
  age_p50: ['Typical car age (years)', 'მანქანის ტიპური ასაკი (წ)'], // [native]
  body_suv: ['SUV share', 'SUV-ების წილი'], // [native]
  buys_365d: ['Cars a year', 'მანქანები წელიწადში'], // [native]
  buys_90d: ['Cars in 90 days', 'მანქანები 90 დღეში'], // [native]
  price_p50: ['Typical price paid', 'ტიპური გადახდილი ფასი'], // [native]
};
function medianWord(k: string, L: (en: string, ka: string) => string): string {
  const w = MEDIAN_WORDS[k];
  return w ? L(w[0], w[1]) : k.replace(/_/g, ' ');
}

export function SegmentsPage(_: { nav: Nav }) {
  const L = useL();
  const { lang } = useLang();
  const tabs = useDealerTabs('segments');
  const res = useFetch(() => dealersApi.segments(), []);
  const head = (
    <DlHeader
      title={L('Dealer groups', 'დილერთა ჯგუფები')}
      tabs={tabs}
      sub={L('Dealers are grouped by how they buy, so each one is compared with dealers like them.', 'დილერები დაჯგუფებულია შესყიდვის მანერით, რომ თითოეული მსგავსებს შევადაროთ.')}
      source={L('Company purchase records, nightly update', 'კომპანიის შესყიდვების ჩანაწერები, ღამის განახლება')} /* [native] */
    />
  );
  if (res.loading) return <>{head}<StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} /></>;
  if (res.error) return <>{head}<StateBox kind="error" text={L('Could not load the groups.', 'ვერ ჩაიტვირთა.')} detail={res.error} /></>;
  const d = res.data!;
  if (!d.available || !d.items.length)
    return <>{head}<StateBox kind="preparing" text={L('Dealer groups are being prepared.', 'ჯგუფები მზადდება.')} detail={d.reason} /></>;

  return (
    <>
      {head}
      <div className="cards dl-segcards">
        {d.items.map((s) => {
          const desc = s.description;
          const text = typeof desc === 'string' ? desc : isObj(desc) ? (lang === 'ka' ? desc.ka || desc.en : desc.en || desc.ka) : null;
          return (
            <div className="card pad dl-segcard" key={s.segment}>
              <h3 className="cardtitle">{(lang === 'ka' ? s.name_ka : s.name_en) || s.name_en || s.segment}</h3>
              <div className="dl-score-num dl-seg-n">{num(s.live?.by_status ? Object.values(s.live.by_status).reduce((a, b) => a + (Number(b) || 0), 0) : s.live?.n_profiles ?? s.n_dealers)}</div>
              <div className="muted dl-small">{L('dealers', 'დილერი')}</div>
              {text && <p className="dl-small">{text}</p>}
              {isObj(desc) && isObj(desc.medians) && (
                <dl className="dl-facts dl-facts-2">
                  {Object.entries(desc.medians).slice(0, 6).map(([k, v]) => (
                    <div key={k}><dt>{medianWord(k, L)}</dt><dd>{typeof v === 'number' ? (k.startsWith('price') ? usd(v) : k.startsWith('body_') ? pct(v) : num(v, 1)) : String(v)}</dd></div>
                  ))}
                </dl>
              )}
              {s.live?.by_status && (
                <div className="chips-row" style={{ marginTop: 8 }}>
                  {Object.entries(s.live.by_status).map(([k, n]) => (
                    <span key={k} className={`dl-status dl-status-${k}`}>{STATUS_WORDS[k] ? L(STATUS_WORDS[k][0], STATUS_WORDS[k][1]) : k} · {num(n)}</span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
