import { dealersApi, type EvalMethod } from './api';
import { DlHeader, StateBox, Tip, num, useDealerTabs, useFetch, useL, when } from './ui';

/** Plain words for the replay metrics we expect; anything else is shown by its key. */
const METRIC_WORDS: [RegExp, string, string, string, string][] = [
  [/^hit|hit_rate|hitrate/i, 'Hit rate', 'მოხვედრა', 'Share of dealers who, in the replayed weeks, actually bought at least one of the models we suggested.', 'დილერების წილი, ვინც რეალურად იყიდა შეთავაზებული მოდელებიდან ერთი მაინც.'],
  [/precision/i, 'Precision', 'სიზუსტე', 'Of the suggestions we made, the share the dealer really bought.', 'შეთავაზებებიდან რა წილი იყიდა დილერმა.'],
  [/recall/i, 'Recall', 'დაფარვა', 'Of what the dealer really bought, the share we had suggested.', 'რაც დილერმა იყიდა, იქიდან რა წილი იყო შეთავაზებული.'],
  [/ndcg/i, 'Ranking quality', 'რანჟირების ხარისხი', 'Did the models they bought appear near the top of our list? 1 is perfect.', 'იყიდა თუ არა დილერმა სიის თავში მყოფი მოდელები? 1 — იდეალური.'],
  [/^map/i, 'Average precision', 'საშუალო სიზუსტე', 'Ranking quality averaged over dealers.', 'რანჟირების ხარისხი დილერებზე საშუალოდ.'],
  [/coverage/i, 'Coverage', 'დაფარვა', 'How many different models the method suggests across all dealers (variety).', 'რამდენ სხვადასხვა მოდელს გვთავაზობს მეთოდი.'],
  [/new|novel/i, 'New-option hits', 'ახალი მოდელის მოხვედრა', 'How often a model the dealer had never bought, which we suggested, was then bought.', 'რამდენად ხშირად იყიდა დილერმა ჩვენ მიერ შეთავაზებული მისთვის ახალი მოდელი.'],
  [/profit|margin/i, 'Profit of suggestions', 'მოგება', 'Typical margin (before repair) of the suggested cars that were bought.', 'ნაყიდი შეთავაზებული მანქანების ტიპური მარჟა (რემონტამდე).'],
  [/days/i, 'Days to sell', 'გაყიდვის დღეები', 'Typical days to sell for the suggested cars that were bought.', 'ტიპური დღეები გაყიდვამდე.'],
  [/^n_|count|dealers|weeks/i, 'Sample size', 'ნიმუში', 'How many cases the test covered.', 'რამდენი შემთხვევა მოიცვა ტესტმა.'],
];

function words(k: string, L: (en: string, ka: string) => string): [string, string] {
  const hit = METRIC_WORDS.find(([re]) => re.test(k));
  return hit ? [`${L(hit[1], hit[2])} (${k})`, L(hit[3], hit[4])] : [k, ''];
}

const isAi = (m: string) => /(^|_)(ai|nn|neural|deep|torch|two_?tower|sasrec|gru|transformer|mlp)(?![a-z])/i.test(m);

type O = Record<string, unknown>;
const obj = (v: unknown): O | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as O) : null);
/** The pipeline nests metrics as lists.<list>.<population>.<metric>.mean */
const LISTS: [string, string, string, number][] = [
  ["all", "All suggestions", "ყველა შეთავაზება", 10],
  ["new", "New options", "ახალი ვარიანტები", 10],
  ["more_of", "More of", "მეტი იგივე", 5],
];
function nested(m: EvalMethod, list: string, metric: string): number | undefined {
  const v = obj(obj(obj(obj(m.metrics)?.lists)?.[list])?.any)?.[metric];
  const mean = obj(v)?.mean;
  return typeof mean === "number" ? mean : typeof v === "number" ? v : undefined;
}

function aiVerdict(methods: EvalMethod[]): { known: boolean; won?: boolean; ai?: string; detail?: string; detailKa?: string } {
  // The pipeline's _summary row: neural_adopted {list: method|null} and per-pair verdicts {beats}.
  const s = obj(methods.find((m) => m.method === '_summary')?.metrics);
  const adopted = obj(s?.neural_adopted);
  const verdicts = obj(s?.verdicts);
  if (adopted || verdicts) {
    const used = Object.values(adopted ?? {}).filter((v) => typeof v === 'string' && v) as string[];
    const beats = Object.values(verdicts ?? {}).some((v) => obj(v)?.beats === true);
    return {
      known: true,
      won: used.length > 0 || (!adopted && beats),
      ai: used.join(', ') || 'SASRec, two-tower',
      detail: typeof s?.verdict_en === 'string' ? s.verdict_en : undefined,
      // The pipeline writes its verdict sentence in English only; a Georgian one is used when present.
      detailKa: typeof s?.verdict_ka === 'string' ? s.verdict_ka : undefined,
    };
  }
  for (const m of methods) {
    const x = m.metrics ?? {};
    for (const key of ['ai_adopted', 'adopted', 'ai_won', 'winner_is_ai']) {
      if (typeof x[key] === 'boolean') return { known: true, won: x[key] as boolean, ai: m.method, detail: typeof x.verdict === 'string' ? x.verdict : typeof x.note === 'string' ? x.note : undefined };
    }
    if (typeof x.verdict === 'string' && (isAi(m.method) || /ai|neural/i.test(x.verdict)))
      return { known: true, won: /adopt|won|beat|wins/i.test(x.verdict) && !/not|lost|did not/i.test(x.verdict), ai: m.method, detail: x.verdict };
  }
  const ai = methods.find((m) => isAi(m.method));
  return ai ? { known: false, ai: ai.method } : { known: false };
}

export function EvalPage() {
  const L = useL();
  const ka = L('en', 'ka') === 'ka';
  const tabs = useDealerTabs('eval');
  const res = useFetch(() => dealersApi.evaluation(), []);

  const head = (
    <>
    <DlHeader
      title={L('How good are the recommendations?', 'რამდენად კარგია რეკომენდაციები?')}
      tabs={tabs}
      sub={L('A replay of past weeks: did dealers really buy what each method suggested?', 'წარსული კვირების გამეორება: იყიდეს თუ არა დილერებმა ის, რასაც თითოეული მეთოდი სთავაზობდა?')} /* [native] */
      dataDate={res.data?.latest?.computed_at ?? null}
      source={L('Replay test on company purchase records', 'გამეორების ტესტი კომპანიის შესყიდვების ჩანაწერებზე')} /* [native] */
    />
      <p className="dl-lead">
        {L(
          'We test the recommenders by replaying the past: we hide what dealers bought in recent weeks, ask each method what it would have suggested, and count how often the dealer then really bought it. The AI recommender is only used if it beats the simple statistical one in this test.',
          'რეკომენდატორებს წარსულის გამეორებით ვამოწმებთ: ვმალავთ ბოლო კვირების შესყიდვებს, ვეკითხებით თითოეულ მეთოდს რას შესთავაზებდა და ვითვლით, რამდენად ხშირად იყიდა დილერმა ის რეალურად. AI რეკომენდატორი გამოიყენება მხოლოდ მაშინ, თუ ამ ტესტში სტატისტიკურს აჯობებს.',
        )}
      </p>
    </>
  );

  if (res.loading) return <>{head}<StateBox kind="loading" text={L('Loading…', 'იტვირთება…')} /></>;
  if (res.error) return <>{head}<StateBox kind="error" text={L('Could not load the test results.', 'შედეგები ვერ ჩაიტვირთა.')} detail={res.error} /></>;
  const d = res.data!;
  if (!d.available || !d.latest)
    return (
      <>
        {head}
        <StateBox kind="preparing" text={L('The replay test has not been run yet.', 'გამეორების ტესტი ჯერ არ ჩატარებულა.')} detail={d.reason} />
      </>
    );

  const methods = d.latest.methods ?? [];
  const keys = Array.from(
    new Set(methods.flatMap((m) => Object.entries(m.metrics ?? {}).filter(([, v]) => typeof v === 'number').map(([k]) => k))),
  ).slice(0, 10);
  const v = aiVerdict(methods);
  const nestedCols = methods.some((m) => obj(m.metrics)?.lists);
  const champion = obj(obj(methods.find((m) => m.method === '_summary')?.metrics)?.champion);

  return (
    <>
      {head}
      <div className={`card pad dl-verdict ${v.known ? (v.won ? 'dl-verdict-won' : 'dl-verdict-lost') : ''}`}>
        <h3 className="cardtitle">{L('Did the AI win?', 'აჯობა AI-მ?')}</h3>
        {v.known ? (
          <p>
            <b>
              {v.won
                ? L('Yes. The AI recommender beat the statistical one in the replay test, so it is used.', 'დიახ. AI რეკომენდატორმა აჯობა სტატისტიკურს და ის გამოიყენება.')
                : L('No. The AI recommender did not beat the statistical one, so the statistical one is used.', 'არა. AI რეკომენდატორმა ვერ აჯობა სტატისტიკურს, ამიტომ სტატისტიკური გამოიყენება.')}
            </b>
            {/* The server's own verdict text is English: in Georgian it is shown only when a Georgian version exists
                (it repeated the English 'beat the statistical...' under the Georgian answer). */}
            {(ka ? v.detailKa : v.detail) && <span className="muted dl-small" style={{ display: 'block', whiteSpace: 'pre-wrap', marginTop: 8, overflowWrap: 'anywhere' }}>{ka ? v.detailKa : v.detail}</span>}
          </p>
        ) : v.ai ? (
          <p>{L(`The AI method (${v.ai}) is in the table below; compare its row with the statistical method. The result did not include an explicit adopt/reject flag.`, `AI მეთოდი (${v.ai}) ქვემოთ ცხრილშია; შეადარეთ სტატისტიკურს.`)}</p>
        ) : (
          <p>{L('The AI recommender has not been scored in this run.', 'ამ გაშვებაში AI რეკომენდატორი არ შეფასებულა.')}</p>
        )}
        <p className="muted dl-small">{L('Test run', 'ტესტი')} {d.latest.run_id} · {when(d.latest.computed_at)}</p>
      </div>

      <div className="card dl-tablecard">
        <div className="dl-tablewrap">
          <table className="dl-table dlr-cards dlr-eval">
            <thead>
              <tr>
                <th>{L('Method', 'მეთოდი')}</th>
                {nestedCols
                  ? LISTS.map(([k, en, ka, n]) => (
                      <th className="dl-r" key={k}>
                        <Tip tip={L(`Ranking quality (ndcg@${n}) over 9 replayed quarters, all dealers: did the units the dealer really bought for Georgia in the next 3 months appear near the top of the list? 1 is perfect. Bold = the method used in production for this list.`, `რანჟირების ხარისხი (ndcg@${n}) 9 გამეორებულ კვარტალზე. 1 — იდეალური. მუქი = წარმოებაში გამოყენებული მეთოდი.`)}>
                          {L(en, ka)}
                        </Tip>
                      </th>
                    ))
                  : keys.map((k) => {
                      const [label, tip] = words(k, L);
                      return <th className="dl-r" key={k}>{tip ? <Tip tip={tip}>{label}</Tip> : label}</th>;
                    })}
              </tr>
            </thead>
            <tbody>
              {methods.filter((m) => m.method !== '_summary').map((m) => (
                <tr key={m.method} className={isAi(m.method) ? 'dl-ai-row' : ''}>
                  <td className="dl-cardtitle">
                    <b className="dlr-method">{m.method}</b>
                    {isAi(m.method) && <span className="dl-src"> AI</span>}
                  </td>
                  {nestedCols
                    ? LISTS.map(([k, en, ka]) => {
                        const val = nested(m, k, 'ndcg');
                        const champ = champion?.[k] === m.method;
                        return <td className="dl-r mono" key={k} data-label={L(en, ka)}>{champ ? <b>{num(val, 3)} ★</b> : num(val, 3)}</td>;
                      })
                    : keys.map((k) => {
                        const val = m.metrics?.[k];
                        return <td className="dl-r mono" key={k} data-label={words(k, L)[0]}>{typeof val === 'number' ? num(val, Math.abs(val) < 10 ? 3 : 0) : '—'}</td>;
                      })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {d.items.length > methods.length && (
        <p className="muted dl-small">
          {L(`${d.items.length} result rows in total across earlier runs; only the latest run is shown.`, `სულ ${d.items.length} შედეგი წინა გაშვებებით; ნაჩვენებია მხოლოდ ბოლო.`)}
        </p>
      )}
    </>
  );
}
