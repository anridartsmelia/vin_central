import { useTx } from '../../kit/i18n';
import DetectorStrip from '../../ui/DetectorStrip';
import SpeedBars from '../emerging/SpeedBars';
import type { RatioData, RegimeData } from './numbers';
import { STAGE, kindWords, unfinishedMonth } from './words';

/**
 * The pictures inside the Signals number sheets (spec 4.14): for a lead, the two speed bars,
 * the three-stage strip in words and the reasons it looks like a trend; for the market, the
 * two detector strips at container width with a table view.
 *
 * The reasons AGAINST a lead are not here: they are warnings, so the sheet prints them in
 * "When not to trust it", never folded (spec 2.5).
 */

/** How early a trend is: three stages, earliest and weakest first, each named and explained. */
export function Stages({ stage }: { stage: number }) {
  const x = useTx();
  const at = STAGE.find((s) => s.n === stage);
  return (
    <div className="sig-stages">
      <ol className="sig-stage-list" aria-label={x.t('how early this trend is')}>
        {STAGE.map((s) => (
          <li key={s.n} className={'sig-stage' + (s.n === stage ? ' on' : s.n < stage ? ' past' : '')}
              aria-current={s.n === stage ? 'step' : undefined}>
            <span className="sig-stage-dot" aria-hidden="true" />
            <span className="sig-stage-label">{x.t(s.label)}</span>
          </li>
        ))}
      </ol>
      {at && <p className="sig-stage-hint">{x.tp('Now: {stage}. {hint}', { stage: x.t(at.label), hint: x.t(at.hint) })}</p>}
    </div>
  );
}

export function RatioFigure({ d }: { d: RatioData }) {
  const x = useTx();
  const { s } = d;
  const kind = kindWords(s.kind, x.t);
  return (
    <div className="sig-figure">
      <p className="sig-kind">
        <span className="dl-pill">{kind.label}</span>{' '}
        <span className="sig-kind-hint">{kind.hint}</span>
      </p>
      <SpeedBars observed={s.observed} expected={s.expected} refClass={s.ref_class} />
      <Stages stage={s.stage} />
      {s.supports.length > 0 && (
        <div className="sig-why">
          <p className="sig-why-head">{x.t('Why it looks like a lead')}</p>
          {/* Server prose, in the reader's language. Two lists, never one: the reasons
              against it are in the warnings below, so neither reads as the other. */}
          <ul>{s.supports.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export function RegimeFigure({ d }: { d: RegimeData }) {
  const { r } = d;
  return (
    <div className="sig-figure sig-regime-figure">
      <DetectorStrip s={r.sell_through} readCard="read_detector_chart"
                     unfinished={unfinishedMonth(r.sell_through, d.asof)}
                     title="Share of cars on the lot that sell each month"
                     note="Correctly stayed quiet through the 2022 supply collapse — that was not a demand problem — and flagged the genuine demand fall in late 2025." />
      <DetectorStrip s={r.funnel_rate} breakAt={r.known_break} readCard="read_detector_chart"
                     title="Share of cars bought at auction that ever reach the market"
                     note="A real collapse happened here in late 2022. The detector caught it six months later, and cried wolf on 18% of the other months." />
    </div>
  );
}
