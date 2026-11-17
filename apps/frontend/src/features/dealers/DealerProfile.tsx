import { useState } from 'react';
import { dealersApi, type DealerProfile, type LotRec, type Recommendation } from './api';
import { MixBars, StateBox, StatusPill, Tip, day, num, pct, toRows, usd, useFetch, useL, when } from './ui';
import type { Nav } from './DealersPage';
import { useLang } from '../../ui/lang';
import { ExtLink } from '../../ui/icons';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const prettyKey = (k: string) => k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function DealerProfileView({ id, nav }: { id: string; nav: Nav }) {
  const L = useL();
  const res = useFetch(() => dealersApi.profile(id), [id]);

  if (res.loading) return <StateBox kind="loading" text={L('Loading the dealer…', 'იტვირთება…')} />;
  if (res.error)
    return (
      <StateBox
        kind="error"
        text={L('Could not load this dealer.', 'დილერის ჩატვირთვა ვერ მოხერხდა.')}
        detail={res.error}
      />
    );
  const d = res.data!;
  if (!d.available)
    return (
      <StateBox
        kind="preparing"
        text={L('Dealer profiles are being prepared.', 'დილერების პროფილები მზადდება.')}
        detail={d.reason}
      />
    );

  const p = d.profile ?? {};
  return (
    <div className="dl-profile">
      <Header d={d} />
      <ScoreCard d={d} />
      <BriefCard id={d.dealer_id} />
      <RecsCard id={d.dealer_id} nav={nav} />
      <LotsCard id={d.dealer_id} />
      <div className="grid2 dl-grid">
        <TasteCard taste={p.taste} nav={nav} />
        <BehaviourCard b={p.behaviour} />
        <ResultsCard results={p.results} reason={p.results_reason ?? p.results_missing_reason ?? p.results_note} />
        <RisksCard risks={p.risks} />
        <PeersCard peers={p.peers} />
      </div>
      <p className="muted dl-small">
        {L('Profile computed', 'პროფილი გამოითვალა')} {when(d.computed_at)}
      </p>
    </div>
  );
}

function Header({ d }: { d: DealerProfile }) {
  const L = useL();
  const facts: [string, React.ReactNode, string][] = [
    [L('City', 'ქალაქი'), d.city || '—', ''],
    [L('Group', 'ჯგუფი'), d.group_name ? `${d.group_name}${d.n_in_group ? ` (${d.n_in_group})` : ''}` : '—',
      L('Dealer group from the company records; the number is how many dealers are in it.', 'დილერთა ჯგუფი კომპანიის ჩანაწერებიდან; რიცხვი — ჯგუფში დილერების რაოდენობა.')],
    [L('Tariff', 'ტარიფი'), d.tariff || '—', ''],
    [L('Manager', 'მენეჯერი'), d.manager_login || '—', ''],
    [L('Registered', 'რეგისტრაცია'), day(d.registered_at), ''],
    [L('First / last purchase', 'პირველი / ბოლო შესყიდვა'), `${day(d.first_buy)} / ${day(d.last_buy)}`, ''],
    [L('Cars in 90 days', '90 დღეში'), num(d.buys_90d), L('Cars bought in the last 90 days.', 'ბოლო 90 დღეში ნაყიდი მანქანები.')],
    [L('Cars in a year', 'წელიწადში'), num(d.buys_365d), L('Cars bought in the last 365 days.', 'ბოლო 365 დღეში ნაყიდი მანქანები.')],
  ];
  return (
    <div className="card pad dl-head">
      <div className="dl-head-top">
        <div>
          <h1 className="dl-title">{d.name || d.dealer_id}</h1>
          <div className="muted mono dl-small">{d.dealer_id}{d.country ? ` · ${d.country}` : ''}</div>
        </div>
        <StatusPill status={d.status} />
      </div>
      <dl className="dl-facts">
        {facts.map(([k, v, tip]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{tip ? <Tip tip={tip}>{v}</Tip> : v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** score_parts may be {name: number} or {name: {value, weight, en, ka, ...}} or [{part, value, ...}]. */
function partsList(sp: unknown): { key: string; value: unknown; weight?: unknown; en?: string; ka?: string }[] {
  if (Array.isArray(sp))
    return sp.map((x: any) => ({ key: String(x.part ?? x.name ?? x.key ?? '—'), value: x.value ?? x.score ?? x.points, weight: x.weight, en: x.en ?? x.explain_en, ka: x.ka ?? x.explain_ka }));
  if (isObj(sp))
    return Object.entries(sp).map(([k, v]) =>
      isObj(v)
        ? { key: k, value: v.value ?? v.score ?? v.points, weight: v.weight, en: v.en ?? v.explain_en ?? v.label_en, ka: v.ka ?? v.explain_ka ?? v.label_ka }
        : { key: k, value: v },
    );
  return [];
}

function ScoreCard({ d }: { d: DealerProfile }) {
  const L = useL();
  const { lang } = useLang();
  const [open, setOpen] = useState(false);
  const parts = partsList(d.profile?.score_parts);
  return (
    <div className="card pad dl-score-card">
      <div className="dl-score-row">
        <div className="dl-score-big">
          <Tip tip={L('Internal performance score, 0–100. It combines how profitably and how quickly this dealer’s cars sell in Georgia, how steadily they buy, and how they compare with dealers like them. Higher is better. It is for managers only.', 'შიდა შედეგიანობის ქულა 0–100. აერთიანებს, რამდენად მომგებიანად და სწრაფად იყიდება დილერის მანქანები, რამდენად სტაბილურად ყიდულობს და როგორ გამოიყურება მსგავსებთან შედარებით. მხოლოდ მენეჯერებისთვის.')}>
            <span className="dl-score-num">{d.score == null ? '—' : num(d.score)}</span>
          </Tip>
          <span className="muted">/100</span>
        </div>
        <div className="grow">
          <div className="dl-score-label">{d.score_label || (d.score == null ? L('No score yet', 'ქულა ჯერ არ არის') : '')}</div>
          {d.score == null && (
            <p className="muted dl-small">
              {L('Too little sales history to score fairly. The dealer still gets a profile and recommendations.', 'ქულისთვის საკმარისი ისტორია არ არის. პროფილი და რეკომენდაციები მაინც არის.')}
            </p>
          )}
          {parts.length > 0 && (
            <button className="linkbtn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? L('Hide why', 'დამალვა') : L('Why this score?', 'რატომ ეს ქულა?')}
            </button>
          )}
        </div>
      </div>
      {open && (
        <ul className="dl-parts">
          {parts.map((x) => (
            <li key={x.key}>
              <span className="dl-part-name">{prettyKey(x.key)}</span>
              <span className="mono">{typeof x.value === 'number' ? num(x.value, 2) : String(x.value ?? '—')}</span>
              {x.weight != null && <span className="muted dl-small">{L('weight', 'წონა')} {typeof x.weight === 'number' ? pct(x.weight) : String(x.weight)}</span>}
              {(x.en || x.ka) && <span className="dl-part-why">{lang === 'ka' ? x.ka || x.en : x.en || x.ka}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BriefCard({ id }: { id: string }) {
  const L = useL();
  const { lang } = useLang();
  const [bl, setBl] = useState<'en' | 'ka'>(lang === 'ka' ? 'ka' : 'en');
  const res = useFetch(() => dealersApi.brief(id), [id]);
  const b = res.data?.brief;
  return (
    <div className="card pad">
      <div className="dl-cardhead">
        <h3 className="cardtitle">{L('This week’s brief', 'კვირის მიმოხილვა')}{b?.week ? <span className="muted dl-small"> · {L('week of', 'კვირა')} {day(b.week)}</span> : null}</h3>
        <div className="seg" role="group" aria-label={L('Brief language', 'ენა')}>
          <button className={bl === 'en' ? 'active' : ''} onClick={() => setBl('en')}>English</button>
          <button className={bl === 'ka' ? 'active' : ''} onClick={() => setBl('ka')}>ქართული</button>
        </div>
      </div>
      {res.loading ? (
        <StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} />
      ) : res.error ? (
        <StateBox kind="error" text={L('Could not load the brief.', 'ვერ ჩაიტვირთა.')} detail={res.error} />
      ) : !res.data?.available || !b ? (
        <StateBox kind="preparing" text={L('This week’s brief is being prepared.', 'კვირის მიმოხილვა მზადდება.')} detail={L('Briefs are written from templates; every number in them comes from the models. No text is generated by a language model.', 'მიმოხილვა შაბლონით იწერება; ყველა რიცხვი მოდელებიდან მოდის.')} />
      ) : (
        <div className={`dl-brief ${bl === 'ka' ? 'ka' : ''}`} lang={bl}>
          {((bl === 'ka' ? b.text_ka || b.text_en : b.text_en || b.text_ka) || '').split(/\n{2,}/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      )}
    </div>
  );
}

const PART_WORDS: Record<string, [string, string, string, string]> = {
  fit: ['Fit', 'შესაბამისობა', 'How close this is to what the dealer already buys (price, age, body, damage).', 'რამდენად ჰგავს დილერის ჩვეულ შესყიდვებს.'],
  value: ['Value', 'ღირებულება', 'Expected profit and speed of sale for this kind of car in Georgia.', 'მოსალოდნელი მოგება და გაყიდვის სისწრაფე საქართველოში.'],
  risk: ['Risk', 'რისკი', 'How uncertain the outcome is (few past sales, wide price spread). Higher means riskier.', 'შედეგის გაურკვევლობა. მეტი = უფრო სარისკო.'],
  crowding: ['Crowding', 'გადატვირთვა', 'How many dealers are already buying this. Cars compete with each other: when too many buy the same model, it sells slower and cheaper.', 'რამდენი დილერი ყიდულობს უკვე ამას. როცა ბევრი ყიდულობს ერთსა და იმავეს, ის ნელა და იაფად იყიდება.'],
};

function Explain({ r }: { r: Recommendation }) {
  const L = useL();
  const parts = r.parts ?? {};
  const keys = ['fit', 'value', 'risk', 'crowding'].filter((k) => parts[k] != null);
  const tip = (
    <span className="dl-explain">
      {keys.map((k) => (
        <span key={k}>
          <b>{L(PART_WORDS[k][0], PART_WORDS[k][1])}: {num(parts[k], 2)}</b> — {L(PART_WORDS[k][2], PART_WORDS[k][3])}
          <br />
        </span>
      ))}
      {r.method && <span className="muted">{L('Method', 'მეთოდი')}: {r.method}</span>}
    </span>
  );
  return (
    <Tip title={L('Why this is suggested', 'რატომ ვთავაზობთ')} tip={tip}>
      {L('Explain', 'ახსნა')}
    </Tip>
  );
}

function RecsCard({ id, nav }: { id: string; nav: Nav }) {
  const L = useL();
  const { lang } = useLang();
  const res = useFetch(() => dealersApi.recommendations(id), [id]);
  const items = res.data?.items ?? [];
  const groups: [string, string, string, Recommendation[]][] = [
    ['new_option', L('New options', 'ახალი შესაძლებლობები'), L('Models this dealer has not bought yet, but that fit their taste and sell well.', 'მოდელები, რომლებიც დილერს ჯერ არ უყიდია, მაგრამ მის გემოვნებას შეესაბამება და კარგად იყიდება.'), items.filter((x) => x.kind === 'new_option')],
    ['more_of', L('More of', 'მეტი იგივე'), L('Models this dealer already buys that are still worth buying more of.', 'მოდელები, რომლებსაც დილერი უკვე ყიდულობს და ღირს მეტის ყიდვა.'), items.filter((x) => x.kind !== 'new_option')],
  ];
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('What to source', 'რა შევიძინოთ')}</h3>
      {res.loading ? (
        <StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} />
      ) : res.error ? (
        <StateBox kind="error" text={L('Could not load recommendations.', 'ვერ ჩაიტვირთა.')} detail={res.error} />
      ) : !res.data?.available || items.length === 0 ? (
        <StateBox kind="preparing" text={L('Recommendations are being prepared.', 'რეკომენდაციები მზადდება.')} detail={res.data?.reason} />
      ) : (
        <div className="dl-recgroups">
          {groups.map(([k, title, hint, rows]) => (
            <div key={k}>
              <h4 className="dl-subtitle">{title} <span className="muted dl-small">· {rows.length}</span></h4>
              <p className="muted dl-small">{hint}</p>
              {rows.length === 0 ? (
                <p className="muted dl-small">—</p>
              ) : (
                <ol className="dl-recs">
                  {rows.map((r) => (
                    <li key={r.rank}>
                      <div className="dl-rec-top">
                        <button className="linkbtn dl-unit" onClick={() => nav.go({ kind: 'unit', unit: r.unit })}>
                          {[r.make, r.model].filter(Boolean).join(' ') || r.unit}
                          {r.generation ? <span className="muted"> · {r.generation}</span> : null}
                        </button>
                        <span className="dl-rec-score">
                          <Tip tip={L('Overall match, higher is better. Combines fit, value, risk and crowding.', 'საერთო შეფასება; მეტი უკეთესია.')}>{num(r.score, 2)}</Tip>
                        </span>
                        <Explain r={r} />
                      </div>
                      {(r.reason_en || r.reason_ka) && (
                        <p className="dl-reason">{lang === 'ka' ? r.reason_ka || r.reason_en : r.reason_en || r.reason_ka}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function lotUrl(l: LotRec): string | null {
  const ev = l.evidence;
  if (ev && typeof ev.url === 'string') return ev.url;
  if (!l.lot_ref) return null;
  if (l.source === 'copart') return `https://www.copart.com/lot/${encodeURIComponent(l.lot_ref)}`;
  if (l.source === 'iaai') return `https://www.iaai.com/Search?Keyword=${encodeURIComponent(l.lot_ref)}`;
  return null;
}

/**
 * The lot reasons quote the auction-price forecast, expected profit and chance of
 * profit. That forecast is under review (it looks far too low on IAAI lots), so the
 * sentence is cut here and only the max bid, which does not depend on it, is kept.
 */
function stripUnverified(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .replace(/Expected auction price \$[\d,]+ against a maximum bid of (\$[\d,]+) before repair \(repair cost unknown\); expected profit [^.]*?chance of profit\./, 'Maximum bid $1 before repair (repair cost unknown).')
    .replace(/მოსალოდნელი აუქციონის ფასი \$[\d,]+, მაქსიმალური ფსონი (\$[\d,]+) შეკეთებამდე \(შეკეთების ხარჯი უცნობია\); მოსალოდნელი მოგება [^.]*?მოგების ალბათობა [\d.]+%\./, 'მაქსიმალური ფსონი $1 შეკეთებამდე (შეკეთების ხარჯი უცნობია).');
}

function LotsCard({ id }: { id: string }) {
  const L = useL();
  const { lang } = useLang();
  const res = useFetch(() => dealersApi.lots(id), [id]);
  const items = res.data?.items ?? [];
  return (
    <div className="card pad">
      <h3 className="cardtitle">
        {L('Lots this week', 'ამ კვირის ლოტები')}
        {res.data?.lots_as_of && <span className="muted dl-small"> · {L('as of', 'მდგომარეობით')} {when(res.data.lots_as_of)}</span>}
      </h3>
      <p className="muted dl-small">
        {L('Copart and IAAI lots that fit this dealer. Each lot is offered to at most 5 dealers. The max bid is before repair costs, which are not recorded anywhere. The auction-price forecast is still being checked, so expected auction price, expected profit and chance of profit are not shown.', 'Copart და IAAI ლოტები, რომლებიც დილერს შეესაბამება. ერთი ლოტი მაქსიმუმ 5 დილერს ეთავაზება. მაქსიმალური ფსონი რემონტის ხარჯამდეა — ის არსად არ ფიქსირდება. აუქციონის ფასის პროგნოზი ჯერ მოწმდება, ამიტომ მოსალოდნელი ფასი, მოგება და მოგების ალბათობა არ არის ნაჩვენები.')}
      </p>
      {items.some((l) => typeof l.sale_date === 'string' && new Date(l.sale_date).getTime() < Date.now()) && (
        <p className="dl-small dl-neg">
          <b>{L('PAST auctions, shown as a demo.', 'წარსული აუქციონები, საჩვენებლად.')}</b>{' '}
          {L('These lots were already sold; fresh lots could not be fetched this week (the auction sites asked the server for a CAPTCHA).', 'ეს ლოტები უკვე გაიყიდა; ახალი ლოტები ამ კვირაში ვერ ჩამოიტვირთა (აუქციონის საიტებმა CAPTCHA მოითხოვეს).')}
        </p>
      )}
      {res.loading ? (
        <StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} />
      ) : res.error ? (
        <StateBox kind="error" text={L('Could not load lots.', 'ვერ ჩაიტვირთა.')} detail={res.error} />
      ) : !res.data?.available ? (
        <StateBox kind="preparing" text={L('This week’s lots are being prepared.', 'ამ კვირის ლოტები მზადდება.')} detail={res.data?.reason} />
      ) : items.length === 0 ? (
        <StateBox kind="empty" text={L('No lots matched this dealer this week.', 'ამ კვირაში დილერს ლოტი არ დაემთხვა.')} detail={L('Each lot goes to the dealers it fits best, at most 5 per lot, so not every dealer gets one.', 'ყოველი ლოტი მიდის ყველაზე შესაფერის დილერებთან, მაქსიმუმ 5-თან, ამიტომ ყველა დილერი ლოტს არ იღებს.')} />
      ) : (
        <div className="dl-tablewrap">
          <table className="dl-table dl-lots">
            <thead>
              <tr>
                <th>{L('Lot', 'ლოტი')}</th>
                <th>{L('Sale date', 'აუქციონი')}</th>
                <th className="dl-r"><Tip tip={L('The highest bid that still leaves a profit after shipping, customs and fees, from the expected Georgian resale price. Before repair costs, which are not recorded.', 'მაქსიმალური ფსონი, რომელიც ტრანსპორტირების, განბაჟებისა და მოსაკრებლების შემდეგ მოგებას ტოვებს (რემონტამდე).')}>{L('Max bid (before repair)', 'მაქს. ფსონი (რემონტამდე)')}</Tip></th>
                <th className="dl-r"><Tip tip={L('How many dealers this lot is offered to (at most 5).', 'რამდენ დილერს ეთავაზება ლოტი (მაქს. 5).')}>{L('Offered to', 'ეთავაზება')}</Tip></th>
              </tr>
            </thead>
            <tbody>
              {items.map((l) => {
                const u = lotUrl(l);
                return (
                  <tr key={l.rank}>
                    <td>
                      <div className="dl-name">{l.unit || '—'}</div>
                      <div className="dl-small muted">
                        <span className="dl-src">{l.source}</span>{' '}
                        {u ? (
                          <a href={u} target="_blank" rel="noreferrer" className="mono">#{l.lot_ref} <ExtLink size={12} /></a>
                        ) : (
                          <span className="mono">#{l.lot_ref}</span>
                        )}
                      </div>
                      {(l.reason_en || l.reason_ka) && <div className="dl-small dl-reason">{stripUnverified(lang === 'ka' ? l.reason_ka || l.reason_en : l.reason_en || l.reason_ka)}</div>}
                    </td>
                    <td className="mono">{day(l.sale_date)}</td>
                    <td className="dl-r mono">{usd(l.max_bid)}{l.current_bid != null && <div className="muted dl-small">{L('bid seen', 'ფსონი')} {usd(l.current_bid)}</div>}</td>
                    <td className="dl-r mono">{num(l.crowd_count)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TasteCard({ taste, nav }: { taste: any; nav: Nav }) {
  const L = useL();
  if (!taste) return <Empty title={L('What they buy', 'რას ყიდულობს')} />;
  const top: any[] = Array.isArray(taste.top_units) ? taste.top_units : [];
  const band = (b: any, f: (v: unknown) => string) =>
    isObj(b) ? `${f(b.p25)} – ${f(b.p75)} (${L('typical', 'ტიპური')} ${f(b.p50)})` : '—';
  const mixes: [string, unknown][] = [
    [L('Body type', 'ძარა'), taste.body_mix],
    [L('Damage', 'დაზიანება'), taste.damage_mix],
    [L('Title', 'სტატუსი (title)'), taste.title_mix],
    [L('Auction', 'აუქციონი'), taste.auction_mix],
    [L('Destination', 'დანიშნულება'), taste.destination_mix],
  ];
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('What they buy', 'რას ყიდულობს')}</h3>
      {top.length > 0 && (
        <ol className="dl-topunits">
          {top.slice(0, 10).map((u) => (
            <li key={u.unit}>
              <button className="linkbtn" onClick={() => nav.go({ kind: 'unit', unit: u.unit })}>
                {[u.make, u.model].filter(Boolean).join(' ') || u.unit}
                {u.generation ? <span className="muted"> · {u.generation}</span> : null}
              </button>
              <span className="mono muted" title={L('cars bought · share of all their purchases', 'ნაყიდი · წილი')}>
                {num(u.buys)} · {pct(u.share)}
              </span>
            </li>
          ))}
        </ol>
      )}
      <dl className="dl-facts dl-facts-2">
        <div><dt><Tip tip={L('Purchase price range: the middle half of what they pay at auction.', 'შესყიდვის ფასის დიაპაზონი: გადახდილის შუა ნახევარი.')}>{L('Price paid', 'ფასი')}</Tip></dt><dd>{band(taste.price_band, usd)}</dd></div>
        <div><dt>{L('Car age (years)', 'ასაკი (წ)')}</dt><dd>{band(taste.age_band, (v) => num(v, 1))}</dd></div>
        {taste.mileage_band && <div><dt>{L('Mileage', 'გარბენი')}</dt><dd>{band(taste.mileage_band, (v) => num(v))}</dd></div>}
        {isObj(taste.diversity) && (
          <div>
            <dt><Tip tip={L('How many different models they buy. Concentration near 1 means they buy almost one model; near 0, a wide range.', 'რამდენ სხვადასხვა მოდელს ყიდულობს. კონცენტრაცია 1-თან ახლოს — თითქმის ერთი მოდელი.')}>{L('Variety', 'მრავალფეროვნება')}</Tip></dt>
            <dd>{num(taste.diversity.distinct_units)} {L('models', 'მოდელი')} · {L('concentration', 'კონცენტრაცია')} {num(taste.diversity.hhi, 2)}</dd>
          </div>
        )}
      </dl>
      {mixes.map(([t, m]) => {
        const rows = toRows(m);
        return rows.length ? (
          <div key={t} className="dl-mix">
            <h4 className="dl-subtitle">{t}</h4>
            <MixBars rows={rows.slice(0, 6)} format={(v) => (v <= 1 ? pct(v) : num(v))} />
          </div>
        ) : null;
      })}
    </div>
  );
}

function BehaviourCard({ b }: { b: any }) {
  const L = useL();
  if (!b) return <Empty title={L('Buying over time', 'შესყიდვები დროში')} />;
  const monthly: { month: string; buys: number }[] = Array.isArray(b.monthly) ? b.monthly.slice(-24) : [];
  const max = Math.max(1, ...monthly.map((m) => m.buys || 0));
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('Buying over time', 'შესყიდვები დროში')}</h3>
      {monthly.length ? (
        <div className="cols dl-cols" role="img" aria-label={L('Cars bought per month', 'თვიური შესყიდვები')}>
          {monthly.map((m) => (
            <div className="col" key={m.month} title={`${m.month}: ${m.buys} ${L('cars', 'მანქანა')}`}>
              <span className="col-fill" style={{ height: `${((m.buys || 0) / max) * 100}%` }} />
              <span className="col-lbl">{String(m.month).slice(5, 7)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted dl-small">—</p>
      )}
      <p className="muted dl-small">{L('Cars bought per month, last 24 months. Hover a bar for the number.', 'ნაყიდი მანქანები თვეში, ბოლო 24 თვე.')}</p>
      <dl className="dl-facts dl-facts-2">
        {b.trend != null && (
          <div>
            <dt><Tip tip={L('Direction of their buying lately compared with before.', 'ბოლოდროინდელი შესყიდვების მიმართულება.')}>{L('Trend', 'ტენდენცია')}</Tip></dt>
            <dd>{typeof b.trend === 'number' ? (b.trend > 0 ? '↑ ' : b.trend < 0 ? '↓ ' : '') + num(b.trend, 2) : isObj(b.trend) ? trendText(b.trend, L) : String(b.trend)}</dd>
          </div>
        )}
        {b.calc_to_buy != null && (
          <div>
            <dt><Tip tip={L('Purchases divided by price calculations they ran in our calculator. Low means they check many cars but buy few.', 'შესყიდვები გაყოფილი კალკულატორში გაკეთებულ გათვლებზე. დაბალი — ბევრს ამოწმებს, ცოტას ყიდულობს.')}>{L('Buys per calculation', 'შესყიდვა / გათვლა')}</Tip></dt>
            <dd>{num(b.calc_to_buy, 2)}</dd>
          </div>
        )}
        {isObj(b.calc_counts) &&
          Object.entries(b.calc_counts).map(([k, v]) => (
            <div key={k}><dt>{prettyKey(k)}</dt><dd>{typeof v === 'number' ? num(v) : String(v)}</dd></div>
          ))}
      </dl>
    </div>
  );
}

// The trend arrives as raw counters; a manager needs one sentence, not field names.
const TREND_WORD: Record<string, [string, string]> = {
  stable: ['Steady', 'სტაბილური'], steady: ['Steady', 'სტაბილური'],
  rising: ['Rising', 'მზარდი'], growing: ['Rising', 'მზარდი'], up: ['Rising', 'მზარდი'],
  falling: ['Falling', 'კლებადი'], declining: ['Falling', 'კლებადი'], down: ['Falling', 'კლებადი'],
  new: ['New buyer', 'ახალი მყიდველი'], stopped: ['Stopped buying', 'შეწყვიტა ყიდვა'],
};
function trendText(t: Record<string, any>, L: (en: string, ka: string) => string): string {
  const w = TREND_WORD[String(t.label ?? '').toLowerCase()];
  const head = w ? L(w[0], w[1]) : String(t.label ?? '');
  const parts: string[] = [];
  if (t.buys_90d != null) {
    const usual = typeof t.ratio_90 === 'number' ? L(` (${num(t.ratio_90 * 100)}% of their usual pace)`, ` (ჩვეული ტემპის ${num(t.ratio_90 * 100)}%)`) : '';
    parts.push(L(`${num(t.buys_90d)} cars in the last 90 days`, `${num(t.buys_90d)} მანქანა ბოლო 90 დღეში`) + usual);
  }
  if (t.buys_365d != null && t.buys_prev_365d != null) {
    parts.push(L(`${num(t.buys_365d)} in the last 12 months vs ${num(t.buys_prev_365d)} the year before`, `${num(t.buys_365d)} ბოლო 12 თვეში, წინა წელს — ${num(t.buys_prev_365d)}`));
  }
  return [head, parts.join('; ')].filter(Boolean).join(' — ');
}

// Percentiles against all Georgian dealers and against the dealer's own group, as "better than X of 100".
function PeersTable({ v }: { v: Record<string, any> }) {
  const L = useL();
  const cell = (x: unknown) => (typeof x === 'number' ? L(`better than ${num(x)} of 100`, `100-დან ${num(x)}-ზე უკეთესი`) : '—');
  const rows: [string, string, string][] = [
    [L('Margin (before repair)', 'მარჟა (რემონტამდე)'), 'margin_pct_all', 'margin_pct_segment'],
    [L('Speed of sale', 'გაყიდვის სისწრაფე'), 'faster_than_pct_all', 'faster_than_pct_segment'],
    [L('Share of cars sold', 'გაყიდული მანქანების წილი'), 'sold_share_pct_all', 'sold_share_pct_segment'],
  ];
  return (
    <>
      <div className="dl-tablewrap">
        <table className="dl-table">
          <thead>
            <tr>
              <th></th>
              <th>{L(`vs all ${num(v.n_peers_all)} Georgian dealers`, `ყველა ${num(v.n_peers_all)} ქართველ დილერთან`)}</th>
              <th>{L(`vs ${num(v.n_peers_segment)} in their group`, `მათი ჯგუფის ${num(v.n_peers_segment)} დილერთან`)}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, all, seg]) => (
              <tr key={all}><td>{label}</td><td>{cell(v[all])}</td><td>{cell(v[seg])}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {v.min_sales != null && (
        <p className="muted dl-small">{L(`Only dealers with at least ${num(v.min_sales)} sales we can see are compared.`, `შედარდება მხოლოდ დილერები, რომელთაც მინიმუმ ${num(v.min_sales)} ხილული გაყიდვა აქვთ.`)}</p>
      )}
    </>
  );
}

function ResultsCard({ results, reason }: { results: any; reason?: string }) {
  const L = useL();
  const missingReason = !results ? reason : results.reason && results.linked_sales == null ? results.reason : null;
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('How their cars sell', 'როგორ იყიდება მათი მანქანები')}</h3>
      {!results || missingReason ? (
        <StateBox
          kind="empty"
          text={L('No sale results for this dealer.', 'გაყიდვის შედეგები არ არის.')}
          detail={missingReason || L('We only see sales at the Rustavi market linked to this dealer’s imports. None were found.', 'ვხედავთ მხოლოდ რუსთავის ბაზრის გაყიდვებს, რომლებიც დილერის იმპორტს უკავშირდება. ასეთი ვერ მოიძებნა.')}
        />
      ) : (
        <>
          <dl className="dl-facts dl-facts-2">
            <div><dt><Tip tip={L('Their imported cars that we later saw sold at the Rustavi market.', 'მათი იმპორტირებული მანქანები, რომლებიც რუსთავის ბაზარზე გაიყიდა.')}>{L('Sales we can see', 'ხილული გაყიდვები')}</Tip></dt><dd>{num(results.linked_sales)}</dd></div>
            <div><dt><Tip tip={L('Typical sale price minus everything paid to land the car in Georgia. Repair costs are NOT included — they are not recorded anywhere.', 'ტიპური გასაყიდი ფასი მინუს ჩამოყვანის ხარჯი. რემონტი არ შედის — ის არსად ფიქსირდება.')}>{L('Typical margin (before repair)', 'ტიპური მარჟა (რემონტამდე)')}</Tip></dt><dd>{usd(results.median_margin_before_repair)}</dd></div>
            <div><dt><Tip tip={L('Typical days from listing at the market to sale.', 'ტიპური დღეები განცხადებიდან გაყიდვამდე.')}>{L('Days to sell', 'გაყიდვის დღეები')}</Tip></dt><dd>{num(results.median_days_to_sell)}</dd></div>
            <div><dt><Tip tip={L('Share of their listed cars that sold.', 'გაყიდული მანქანების წილი.')}>{L('Sold share', 'გაყიდული წილი')}</Tip></dt><dd>{pct(results.sold_share)}</dd></div>
          </dl>
          {isObj(results.vs_peers) && (
            <>
              <h4 className="dl-subtitle">{L('Compared with similar dealers', 'მსგავს დილერებთან შედარებით')}</h4>
              <PeersTable v={results.vs_peers} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function RisksCard({ risks }: { risks: any }) {
  const L = useL();
  const { lang } = useLang();
  const list: any[] = Array.isArray(risks) ? risks : [];
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('Things to watch', 'საყურადღებო')}</h3>
      {list.length === 0 ? (
        <p className="muted dl-small">{L('Nothing flagged.', 'არაფერია მონიშნული.')}</p>
      ) : (
        <ul className="dl-risks">
          {list.map((r, i) => (
            <li key={r.code ?? i}>
              {/* The sentence already carries the numbers; the raw evidence object is for the API, not for a manager. */}
              <b>{lang === 'ka' ? r.ka || r.en : r.en || r.ka || r.code}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PeersCard({ peers }: { peers: any }) {
  const L = useL();
  if (!isObj(peers)) return <Empty title={L('Similar dealers', 'მსგავსი დილერები')} />;
  return (
    <div className="card pad">
      <h3 className="cardtitle">{L('Similar dealers', 'მსგავსი დილერები')}</h3>
      <p className="muted dl-small">
        {L('Group', 'ჯგუფი')}: <b>{peers.segment ?? '—'}</b> · {num(peers.n)} {L('dealers', 'დილერი')}.{' '}
        {L('Typical values for the group:', 'ჯგუფის ტიპური მაჩვენებლები:')}
      </p>
      {isObj(peers.medians) && (
        <dl className="dl-facts dl-facts-2">
          {Object.entries(peers.medians).map(([k, v]) => (
            <div key={k}>
              <dt>{prettyKey(k)}</dt>
              <dd>{typeof v === 'number' ? (/margin|price|profit|cost/i.test(k) ? usd(v) : num(v, 1)) : String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Empty({ title }: { title: string }) {
  const L = useL();
  return (
    <div className="card pad">
      <h3 className="cardtitle">{title}</h3>
      <p className="muted dl-small">{L('Not available for this dealer.', 'ამ დილერისთვის არ არის.')}</p>
    </div>
  );
}
