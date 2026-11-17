import { useLang, useT, useTp } from '../../kit/i18n';
import { date as fmtDate, usd } from '../../kit/fmt';
import { VERDICT_LABEL } from './catalog';
import { REPAIR_INPUT } from '../car/carRoute';
import type { Report } from './types';
import { DealerName, NotValidated, aiDecisionWord } from './ReportDocument';
import { statSummary } from './StatPrice';

/**
 * Section 0 (vin-report.md 4.1): one paragraph composed here from the `summary` numbers, so EN and
 * KA read the same figures. A missing part is left out, never guessed; with no repair figure (the repair
 * field is hidden, REPAIR_INPUT=false) the bid is the bid before repairs, as on the answer above.
 * In statistical mode the price figures are the statistical parts' (StatPrice.tsx statSummary).
 */
export default function ExecSummary({ rep, statistical }: { rep: Report; statistical?: boolean }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const s = statistical ? statSummary(rep) : rep.summary;
  if (!s) {
    return (
      <section className="rp-sec rp-exec">
        <h2>{t('Summary')}</h2>
        <p className="rp-meta">{t('No summary: none of the parts it is made from finished.')}</p>
      </section>
    );
  }
  const repair = rep.params.repair_usd;
  // label_key is the headline code (bid_up_to, walk_away ...), richer than the call (bid / no-bid / unknown).
  const code = s.verdict?.label_key ?? s.verdict?.code ?? null;
  const dealers = (s.top_dealers ?? []).slice(0, 3);
  const ai = aiDecisionWord(s.ai?.decision, t);
  const resale = s.resale?.p50 ?? null;
  const months = s.time_to_sell?.months ?? null;
  const bid = s.bid_limit?.usd ?? null;

  return (
    <section className="rp-sec rp-exec" aria-labelledby="rp-exec-h">
      <h2 id="rp-exec-h">{t('Summary')}</h2>
      <p className="rp-exec-p">
        {code && <>{tp('Verdict: {verdict}.', { verdict: t(VERDICT_LABEL[code] ?? code) })} </>}
        {s.bid_limit && (bid != null && s.bid_limit.usable !== false && !(!REPAIR_INPUT && repair == null && typeof s.bid_limit.before_repair === 'number')
          ? <>{repair != null
              ? tp('Bid at most {bid} (repair {repair} included).', { bid: usd(bid), repair: usd(repair) })
              : tp('Bid at most {bid}.', { bid: usd(bid) })} </>
          : !REPAIR_INPUT && repair == null && typeof s.bid_limit.before_repair === 'number'
            ? <>{s.bid_limit.before_repair > 0
                ? tp('Bid at most {bid} before repairs: take your repair cost off it.', { bid: usd(s.bid_limit.before_repair) })
                : t('No bid: even before repairs the costs are above the resale.')} </>
            : REPAIR_INPUT ? <><strong>{t('Enter a repair estimate to get a bid limit.')}</strong> </> : null)}
        {resale != null && (
          <>{months != null
            ? tp('Expected resale {resale} when it sells, in about {months} months.', { resale: usd(resale), months: months.toFixed(1) })
            : tp('Expected resale {resale} when it sells.', { resale: usd(resale) })} </>
        )}
        {resale == null && months != null && (
          <>{tp('It should sell in about {months} months.', { months: months.toFixed(1) })} </>
        )}
        {dealers.length > 0 && (
          <>{t('Most likely buyers:')}{' '}
            {dealers.map((d, i) => (
              <span key={String(d.dealer_id ?? i)}>
                {i > 0 ? ', ' : ''}<DealerName name={String(d.name ?? d.dealer_id ?? '')} rank={i + 1} city={d.city} />
              </span>
            ))}. </>
        )}
        {ai && <>{tp('AI guarantee decision: {ai}.', { ai })}</>}
      </p>
      {statistical && <p className="rp-meta">{t('Statistical mode: the price figures in this summary come from statistical methods only.')}</p>}
      {s.validation?.deal === 'not_validated' && (
        <p className="rp-meta">{t('Expected profit and auction prices in this report are not validated.')} <NotValidated /></p>
      )}
      {s.resale?.expected_sale_date && (
        <p className="rp-meta">{tp('Expected sale date: {date}', { date: fmtDate(s.resale.expected_sale_date, lang) })}</p>
      )}
    </section>
  );
}
