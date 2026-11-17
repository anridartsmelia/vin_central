import { api, type Row } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import Card, { Failed, Loading } from '../../ui/Card';
import MethodNote from '../../ui/MethodNote';
import Section from '../../ui/Section';
import { methodName, METHOD_HINT } from '../../lib/words';
import { useT, useTp } from '../../lib/i18n';

/**
 * Four families, not two.
 *
 * A yes/no "did the AI win" split would have to put gradient boosting on one
 * side or the other, and either choice misreports the result: it is machine
 * learning, and it won — while the deep-learning models it would be grouped
 * with came eighth, twelfth and thirteenth. Naming the families separately is
 * the only arrangement in which the answer is legible.
 */
type Fam = 'baseline' | 'statistical' | 'ml' | 'neural' | 'foundation' | 'llm';
const FAMILY: Record<string, Fam> = {
  last_value: 'baseline', trailing_mean_3: 'baseline', trailing_mean_6: 'baseline',
  seasonal_naive: 'baseline',
  negbin_glm: 'statistical', hazard: 'statistical',
  mixture: 'statistical', mixture_equal: 'statistical',
  gbm: 'ml',
  nn_nhits: 'neural', nn_nbeats: 'neural', nn_patchtst: 'neural',
  nn_lstm: 'neural', nn_tft: 'neural',
  // Pretrained elsewhere and run here without learning anything about Rustavi.
  // They are the interesting counterweight to the neural tier: if a model
  // trained on millions of other people's series beats one trained on ours,
  // that says the panel is too short rather than the method wrong.
  fm_chronos: 'foundation', fm_timesfm: 'foundation',
  local_llm: 'llm', claude: 'llm',
};
const famOf = (k: string) => FAMILY[k] ?? 'statistical';
const FAM_LABEL: Record<string, string> = {
  baseline: 'simple rule', statistical: 'statistical', ml: 'machine learning',
  neural: 'neural network', foundation: 'pretrained AI', llm: 'language model',
};

/**
 * Did the AI models beat the ordinary ones?
 *
 * The question this tab exists for is not "what is a neural network". It is
 * whether five architectures trained on this market's own history, on a GPU,
 * beat a negative-binomial regression and a three-month average. Every other
 * tab shows a forecast; this one shows a result, and the result is allowed to
 * be no.
 *
 * It reads a separate set of scored cells, because the AI tier cannot be tested
 * on the same months as everything else: a neural model here needs 28 months of
 * history per car before it can be trained at all, and this market's records do
 * not go back far enough for the early origins. So both families are rescored
 * together on the shorter window where the comparison is actually fair, and
 * that difference is stated at the top rather than in a footnote — a reader
 * comparing these numbers with the volume tab's would otherwise be comparing
 * two different sets of months with no way to know.
 */
export default function AiTab() {
  const t = useT();
  const tp = useTp();
  const board = useAsync(() => api.leaderboard({ grain: 'unit', supply: 'ai' }), []);
  // Optional: the ranking stands without it, so a failure here only hides one line.
  const ev = useAsync(() => api.aiEvidence('unit'), []);

  if (board.error) {
    return (
      <Section n={1} title="Did the AI models win?"
               lede="Nothing to compare yet on this set of market data.">
        <Card title="The AI tier has not been scored here">
          <p className="note">
            {t('The neural and pretrained models are built and registered, but this set '
               + 'of market data carries no scored results for them. They run on a '
               + 'separate machine with a graphics card; until that run is published '
               + 'here there is nothing to compare, and this page says so rather than '
               + 'showing an empty table.')}
          </p>
          <Failed error={board.error} />
        </Card>
      </Section>
    );
  }
  if (!board.data) return <Loading what="the AI results" />;

  const rows = [...board.data].sort((a, b) => a.crps - b.crps);
  const rank = (k: string) => rows.findIndex((r) => r.approach === k) + 1;
  const bestNeural = rows.find((r) => famOf(r.approach) === 'neural');
  const bestPre = rows.find((r) => famOf(r.approach) === 'foundation');
  const winner = rows[0];
  const naive = rows.find((r) => r.approach === 'last_value');
  const neuralWon = !!(bestNeural && winner && bestNeural.approach === winner.approach);
  const preWon = !!(bestPre && winner && bestPre.approach === winner.approach);
  const beatsNaive = !!(bestNeural && naive && bestNeural.crps < naive.crps);
  const gap = bestNeural && winner
    ? ((bestNeural.crps - winner.crps) / winner.crps) * 100 : null;

  return (
    <Section n={1} title="Did the AI models win?"
             lede={bestPre
               ? 'Five neural networks were trained on this market’s own sales history on a graphics card, and two pretrained models that have never seen it were asked too. This page sets them against every other method over exactly the same months. The answer is allowed to be no, and it is reported either way.'
               : 'Five neural networks were trained on this market’s own sales history, on a graphics card. This page sets them against every other method over exactly the same months. The answer is allowed to be no, and it is reported either way.'}>

      <Card title={preWon ? 'A pretrained AI model came first'
                   : neuralWon ? 'The neural networks came first'
                   : 'The neural networks did not win'}
            note="Every method below was scored on identical months, which is the only
                  thing that makes the comparison mean anything.">
        <div className="ai-verdict">
          <div className="ai-side win">
            <span className="ai-k">{t('most accurate overall')}</span>
            <b>{winner ? t(methodName(winner.approach)) : '—'}</b>
            <span className="ai-v">{winner ? winner.crps.toFixed(2) : '—'}</span>
            <span className="ai-k">{winner ? t(FAM_LABEL[famOf(winner.approach)]) : ''}</span>
          </div>
          <div className="ai-side">
            <span className="ai-k">{t('best trained here')}</span>
            <b>{bestNeural ? t(methodName(bestNeural.approach)) : '—'}</b>
            <span className="ai-v">{bestNeural ? bestNeural.crps.toFixed(2) : '—'}</span>
            <span className="ai-k">
              {bestNeural ? tp('{n} of {m}', { n: String(rank(bestNeural.approach)),
                                               m: String(rows.length) }) : ''}
            </span>
          </div>
          {/* Only shown once a pretrained model has actually been scored. An
              empty panel for a family that has not run would read as a result. */}
          {bestPre && (
            <div className="ai-side">
              <span className="ai-k">{t('best pretrained AI')}</span>
              <b>{t(methodName(bestPre.approach))}</b>
              <span className="ai-v">{bestPre.crps.toFixed(2)}</span>
              <span className="ai-k">
                {tp('{n} of {m}', { n: String(rank(bestPre.approach)),
                                    m: String(rows.length) })}
              </span>
            </div>
          )}
        </div>
        {ev.data && ev.data.leader === winner?.approach && (
          <p className="note" style={{ marginTop: 11 }}>
            {tp('Measured over {k} units and {o} forecast months.', {
              k: String(ev.data.n_keys ?? '—'), o: String(ev.data.origins) })}{' '}
            {ev.data.leader_vs_last_value.rel_hi != null && ev.data.leader_vs_last_value.rel_hi < 0
              ? tp('{name} is clearly better than repeating last month: {a}% to {b}% less error (95% range).', {
                  name: t(methodName(ev.data.leader)),
                  a: String(Math.round(-100 * (ev.data.leader_vs_last_value.rel_hi ?? 0))),
                  b: String(Math.round(-100 * (ev.data.leader_vs_last_value.rel_lo ?? 0))) })
              : tp('{name} could not be told apart from repeating last month.', {
                  name: t(methodName(ev.data.leader)) })}{' '}
            {ev.data.indistinguishable.length > 0
              ? tp('But first place is not a clear win: {n} other methods could not be told apart from it ({list}).', {
                  n: String(ev.data.indistinguishable.length),
                  list: ev.data.indistinguishable.map((a) => t(methodName(a))).join(', ') })
              : t('No other method came close enough to be confused with it.')}
          </p>
        )}
        {gap != null && gap > 0 && !preWon && (
          <p className="note" style={{ marginTop: 11 }}>
            {tp('The best neural network is {n}% less accurate than the winner. The '
                + 'training ran on a graphics card, all five models fitted, and they '
                + 'did not win.', { n: gap.toFixed(1) })}
          </p>
        )}
        {bestNeural && bestPre && (
          <p className="note" style={{ marginTop: 6 }}>
            {/* Ranked on full precision (the API rounds to 2 decimals, which once
                tied 0.348 with 0.353 and printed the wrong sentence), and neutral
                when the outcomes analysis cannot separate the two. */}
            {ev.data && ((ev.data.leader === bestPre.approach && ev.data.indistinguishable.includes(bestNeural.approach))
                         || (ev.data.leader === bestNeural.approach && ev.data.indistinguishable.includes(bestPre.approach)))
              ? t('The best pretrained model and the best model trained on our own history '
                  + 'could not be told apart.')
              : rank(bestPre.approach) < rank(bestNeural.approach)
              ? t('A model pretrained on other markets and never shown ours beats the '
                  + 'ones trained on our own history. That points at the length of our '
                  + 'records rather than at the method.')
              : t('The models trained on our own history beat the ones pretrained '
                  + 'elsewhere, so the panel is long enough to learn something from.')}
          </p>
        )}
        {bestNeural && naive && !beatsNaive && (
          <p className="note warn-note">
            {tp('It is also worse than simply repeating last month’s sales, which '
                + 'scores {n}.', { n: naive.crps.toFixed(2) })}
          </p>
        )}
      </Card>

      <Card title="Every method, same months"
            note="Best first. Overall error is the main ranking, and the fair comparison with Repeat last month is that column. Against naive divides each miss by how much sales usually move from one month to the next; four months ahead every method is above 1, so compare rows with each other.">
        <div className="grid-scroll">
          <table className="cgrid ai-table">
            <thead><tr>
              <th scope="col">{t('method')}</th><th scope="col">{t('kind')}</th>
              <th scope="col">{t('overall error')}</th><th scope="col">{t('against naive')}</th>
              <th scope="col">{t('typical miss')}</th><th scope="col">{t('direction right')}</th>
            </tr></thead>
            <tbody>
              {rows.map((r: Row) => (
                <tr key={r.approach} className={['neural', 'foundation', 'llm'].includes(famOf(r.approach)) ? 'ai-row' : ''}>
                  <th scope="row" title={t(METHOD_HINT[r.approach] ?? '')}>
                    {t(methodName(r.approach))}
                  </th>
                  <td><span className={'pill fam-' + famOf(r.approach)}>
                    {t(FAM_LABEL[famOf(r.approach)])}</span></td>
                  <td>{r.crps.toFixed(2)}</td>
                  <td>{r.mase.toFixed(3)}</td>
                  <td>{(r.wape * 100).toFixed(1)}%</td>
                  <td>{r.dir_hit != null ? (r.dir_hit * 100).toFixed(0) + '%' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <MethodNote title="Why these months are not the months on the other tabs">
        <p>
          {t('A neural network here needs 28 months of history for every car before it '
             + 'can be trained at all: eighteen months to look back over, four to '
             + 'forecast, and six held aside so it can check itself. This market’s '
             + 'records begin in mid-2022, so for the earliest months there is simply '
             + 'not enough past to train on. The ordinary methods need far less and can '
             + 'be tested much further back.')}
        </p>
        <p>
          {t('So this page rescores every method over the shorter window where the AI '
             + 'models can run, while the other tabs use the longer one. The numbers '
             + 'here are therefore not the same numbers as those tabs show, and reading '
             + 'across the two would be comparing different months.')}
        </p>
        <p>
          {t('The AI models also only work car by car. Asked about the whole market or '
             + 'one body type there are too few separate histories for them to learn '
             + 'across, and they refuse to fit rather than pretending to.')}
        </p>
      </MethodNote>
    </Section>
  );
}
