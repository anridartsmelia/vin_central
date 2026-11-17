import type { EmergingTrackRecord } from '../../api/client';
import { SheetSection } from '../../kit/explain/Sheet';
import { count, date as fmtDate, ratio } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import Fold from '../../kit/ui/Fold';
import { WarnBox } from '../../kit/ui/WarnBox';

/**
 * Screen sheets of the Signals page (spec 4.14), registered by SignalsPage:
 *   signals_record        "How well has this worked so far?" (the premise, in full)
 *   signals_grid          "How the 9 combinations look"   (features/emerging/CombinationGrid)
 *   read_detector_chart   "Read this chart" for the two detector strips
 */

/**
 * What happened when this detector was replayed over the past two years.
 *
 * The honest summary of this list is that its central assumption is not visible in our own
 * data. A page that showed the flags and filed that away would present an unvalidated signal
 * as a finding, so the short version is the first card on the page and this is the long one.
 * Everything the old trends tab said about it is kept here.
 */
export function TrackRecordSheet({ r }: { r: EmergingTrackRecord }) {
  const x = useTx();
  const shown = r.premise_p < 0.05;
  return (
    <div className="sig-record">
      <p>
        {x.tp('Over the last {m} months, a model was checked {tests} times. {flags} of those checks raised a flag. Chance alone would have raised about {chance}: fewer real flags than that means the test is cautious, not that it is finding things.',
              { m: count(r.months), tests: count(r.tests), flags: count(r.flags), chance: count(r.expected_from_chance) })}
      </p>
      <WarnBox>
        <p>
          {x.t('We could not score those flags. All of them fall in the last four months of the data, and judging whether a trend materialised needs nine months of what happened next. That window has not happened yet, so there is no success rate to show — not a bad one, none at all.')}
        </p>
      </WarnBox>

      <SheetSection title={x.t('The assumption underneath all of this')}>
        <p>
          {x.t('This page only makes sense if selling fast now comes before selling more later. We tested exactly that, across every model checked rather than only the flagged ones, so there were hundreds of observations instead of four.')}
        </p>
        <div className="dl-table-wrap">
          <table className="dl-table">
            <tbody>
              <tr><th scope="row">{x.t('later growth, fastest-selling third')}</th>
                  <td className="num" data-label={x.t('growth')}>{ratio(r.growth_fastest_third)}</td></tr>
              <tr><th scope="row">{x.t('later growth, slowest-selling third')}</th>
                  <td className="num" data-label={x.t('growth')}>{ratio(r.growth_slowest_third)}</td></tr>
              <tr><th scope="row">{x.t('model-months compared')}</th>
                  <td className="num" data-label={x.t('count')}>{count(r.premise_n)}</td></tr>
            </tbody>
          </table>
        </div>
        {shown ? (
          <p>{x.t('The faster-selling models did go on to grow more, by a margin larger than chance explains.')}</p>
        ) : (
          <WarnBox>
            <p>
              {x.t('That difference is too small to tell apart from chance. So the link this page depends on is not visible in our own data — which is not the same as it being untrue, because a few hundred observations cannot settle it either way. Treat what follows as a place to look, never as a reason to buy on its own.')}
            </p>
          </WarnBox>
        )}
      </SheetSection>

      <SheetSection title={x.t('How a car gets onto this list')}>
        <p>{x.t('Every listing of a model is compared against how fast cars of the same price sold in the very same months. Cars still sitting on the lot count too: they are evidence that the model is not fast, and leaving them out would make every model look quick.')}</p>
        <p>{x.t('Selling fast is not enough on its own, because a car sells fast when someone wants it and also when it is cheap. So the discount from the asking price is checked against the same group of cars. A model that is fast only because it is being cleared out is named as that rather than listed as a trend.')}</p>
        <p>{x.t('Because hundreds of models are checked every month, the bar is raised to keep the share of wrong answers at the level the setting names. That is why a model can look striking on its own and still not appear: with enough models, striking happens.')}</p>
        <p>{x.t('Two cars of the same price do not sell at the same speed even when nothing is happening — measured across this market, models vary by about a fifth around their price group. The bar allows for that, so a model has to stand out from the spread between models, not merely from the average of them.')}</p>
        <p>{x.t('Nothing here is trained or learned. It is counts of cars and two standard statistical tests, which is why it can be re-run over past months at all. What that re-run showed is set out above, and it is not a good result.')}</p>
      </SheetSection>

      <Fold title={x.t('For technical readers')}>
        <p className="dl-mono">
          {`Spearman ${r.premise_spearman} (p ${r.premise_p}, n ${r.premise_n}) . flag precision ${r.flag_precision ?? 'not scored'} . replayed ${r.months} months on snapshot ${r.snapshot}, measured ${r.measured_on}`}
        </p>
        <p>{x.tp('Measured on {date}.', { date: fmtDate(r.measured_on, x.lang) })}</p>
      </Fold>
    </div>
  );
}

/** "Read this chart" for the detector strips (spec 5.2: every chart has one). */
export function ReadDetectorSheet() {
  const x = useTx();
  return (
    <div className="sig-read">
      <p>{x.t('The top line is the share for each month. Shaded months are the ones where the detector suspected a shift (amber) or was confident of one (red).')}</p>
      <p>{x.t('The lower two lines are the evidence building up: one for a rise, one for a fall, each named at its end. When one crosses the first dashed line, the detector raises an alert; at the second dashed line, it confirms. The numbers at the left of those lines are the two bars.')}</p>
      <p>{x.t('The upright dashed line marks the break we already know about, in late 2022, so you can see how long the detector took to notice it.')}</p>
      <p>{x.t('The lower track is the reason this is not just a line going down. One bad month proves nothing, so the detector adds up small deviations until they amount to a case. That is what lets it catch a slow shift no single month would flag — and also why it is late rather than instant.')}</p>
      <p>{x.t('A hollow last point is a month that is not over yet: its counts are partial.')}</p>
      <p>{x.t('“Read as a table” under each chart lists every month: the share, the detector state and both kinds of evidence.')}</p>
    </div>
  );
}
