import { dealersApi } from './api';
import { MixBars, StateBox, Tip, num, toRows, usd, useFetch, useL, when } from './ui';
import type { Nav } from './DealersPage';

const label = (u: any) => (typeof u === 'string' ? u : u?.unit ?? '—');

export function UnitPageView({ unit, nav }: { unit: string; nav: Nav }) {
  const L = useL();
  const res = useFetch(() => dealersApi.unit(unit), [unit]);
  if (res.loading) return <StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} />;
  if (res.error) return <StateBox kind="error" text={L('Could not load this model.', 'მოდელი ვერ ჩაიტვირთა.')} detail={res.error} />;
  const d = res.data!;
  if (!d.available) return <StateBox kind="preparing" text={L('Model ratings are being prepared.', 'მოდელების რეიტინგი მზადდება.')} detail={d.reason} />;

  const r = d.rating;
  const o = d.outcomes;
  const w = d.who_buys;
  const crowd = o?.crowding ?? r?.crowding;
  const related: string[] = [
    ...(d.related?.same_model ?? []).map(label),
    ...(d.related?.same_make ?? []).map(label),
  ].filter((x, i, a) => x !== unit && a.indexOf(x) === i).slice(0, 12);

  return (
    <div className="dl-profile">
      <div className="card pad dl-head">
        <h1 className="dl-title">{[r?.make, r?.model].filter(Boolean).join(' ') || unit}{r?.generation ? <span className="muted"> · {r.generation}</span> : null}</h1>
        <div className="muted mono dl-small">{unit}</div>
        <div className="dl-score-row" style={{ marginTop: 14 }}>
          <div className="dl-score-big">
            <Tip tip={L('Like a film rating that trusts many reviews more than a few: profit and speed of sale in Georgia, pulled toward the average when there are only a few sales. Higher is better.', 'როგორც ფილმის რეიტინგი, სადაც ბევრი შეფასება უფრო სანდოა: მოგება და გაყიდვის სისწრაფე, ცოტა გაყიდვისას საშუალოსკენ მიწეული. მეტი უკეთესია.')}>
              <span className="dl-score-num">{num(r?.rating ?? o?.rating, 1)}</span>
            </Tip>
          </div>
          <div className="grow muted dl-small">
            {d.rank ? L(`Rank ${d.rank.position} of ${d.rank.of} models`, `${d.rank.of} მოდელიდან ${d.rank.position}-ე`) : ''}
            {r?.computed_at && <div>{L('Computed', 'გამოითვალა')} {when(r.computed_at)}</div>}
          </div>
        </div>
      </div>

      <div className="grid2 dl-grid">
        <div className="card pad">
          <h3 className="cardtitle">{L('How it sells in Georgia', 'როგორ იყიდება საქართველოში')}</h3>
          <dl className="dl-facts dl-facts-2">
            <div><dt><Tip tip={L('Sales we observed at the Rustavi market.', 'რუსთავის ბაზარზე დაფიქსირებული გაყიდვები.')}>{L('Sales seen', 'გაყიდვები')}</Tip></dt><dd>{num(o?.n_sales ?? r?.n_sales)}</dd></div>
            <div><dt><Tip tip={L('Typical sale price minus landed cost. Repair costs are not included — they are not recorded.', 'ტიპური ფასი მინუს ჩამოყვანის ხარჯი. რემონტი არ შედის.')}>{L('Typical margin (before repair)', 'მარჟა (რემონტამდე)')}</Tip></dt><dd>{usd(o?.raw_margin ?? r?.raw_margin)}</dd></div>
            <div><dt><Tip tip={L('Typical days from listing to sale.', 'ტიპური დღეები გაყიდვამდე.')}>{L('Days to sell', 'გაყიდვის დღეები')}</Tip></dt><dd>{num(o?.days_to_sell ?? r?.days_to_sell)}</dd></div>
          </dl>
          {o?.margin_note && <p className="muted dl-small">{o.margin_note}</p>}
        </div>

        <div className="card pad">
          <h3 className="cardtitle">
            <Tip tip={L('Cars compete with each other. When many dealers buy the same model at once, it sells slower and cheaper (example: Bronco Sport purchases rose 2.3×, days on lot went from 23 to 83).', 'მანქანები ერთმანეთს ეჯიბრებიან. როცა ბევრი დილერი ერთდროულად ყიდულობს ერთსა და იმავეს, ის ნელა და იაფად იყიდება (მაგ. Bronco Sport: შესყიდვები 2.3×, დღეები 23 → 83).')}>
              {L('Crowding', 'გადატვირთვა')}
            </Tip>
          </h3>
          {crowd && typeof crowd === 'object' ? (
            <MixBars rows={toRows(crowd)} format={(v) => num(v, 2)} />
          ) : (
            <p className="muted dl-small">{crowd == null ? '—' : String(crowd)}</p>
          )}
        </div>

        <div className="card pad">
          <h3 className="cardtitle">{L('Who buys it', 'ვინ ყიდულობს')}</h3>
          <p className="muted dl-small">{L('Counts only. A dealer counts when this model is among their top models.', 'მხოლოდ რაოდენობები. დილერი ითვლება, თუ ეს მოდელი მის ტოპ მოდელებშია.')}</p>
          <dl className="dl-facts dl-facts-2">
            <div><dt>{L('Dealers with it in their top models', 'დილერები (ტოპ მოდელებში)')}</dt><dd>{num(w?.dealers_with_unit_in_top_units)}</dd></div>
            {(w?.recommended_to ?? []).map((x) => (
              <div key={x.kind}><dt>{x.kind === 'new_option' ? L('Suggested as a new option to', 'შეთავაზებულია როგორც ახალი') : L('Suggested as “more of” to', 'შეთავაზებულია „მეტი“')}</dt><dd>{num(x.n_dealers)} {L('dealers', 'დილერი')}</dd></div>
            ))}
            {w?.lots_this_week && (
              <div><dt>{L('Lots this week', 'ამ კვირის ლოტები')}</dt><dd>{num(w.lots_this_week.n_lots)} → {num(w.lots_this_week.n_dealers)} {L('dealers', 'დილერი')}</dd></div>
            )}
          </dl>
          {toRows(w?.by_segment).length > 0 && <MixBars rows={toRows(w?.by_segment)} format={(v) => num(v)} />}
        </div>

        <div className="card pad">
          <h3 className="cardtitle">{L('Related models', 'მსგავსი მოდელები')}</h3>
          {related.length === 0 && !(d.related?.co_bought ?? []).length && <p className="muted dl-small">—</p>}
          <div className="chips-row">
            {related.map((u) => (
              <button key={u} className="fchip" onClick={() => nav.go({ kind: 'unit', unit: u })}>{u}</button>
            ))}
          </div>
          {(d.related?.co_bought ?? []).length > 0 && (
            <>
              <h4 className="dl-subtitle">{L('Often bought by the same dealers', 'ხშირად იმავე დილერები ყიდულობენ')}</h4>
              <div className="chips-row">
                {d.related!.co_bought.slice(0, 12).map((c) => (
                  <button key={c.unit} className="fchip" onClick={() => nav.go({ kind: 'unit', unit: c.unit })} title={L(`${c.n_dealers} dealers buy both`, `${c.n_dealers} დილერი ყიდულობს ორივეს`)}>
                    {c.unit} · {c.n_dealers}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
