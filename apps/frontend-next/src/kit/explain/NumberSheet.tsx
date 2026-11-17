import { useMemo, useState } from 'react';
import { date as fmtDate, formatValue } from '../fmt';
import { useTx } from '../i18n';
import Fold from '../ui/Fold';
import { WarnBox } from '../ui/WarnBox';
import ConfidenceBadge from './ConfidenceBadge';
import { useCard, useExplain } from './context';
import MethodChip from './MethodChip';
import { pick } from './registry';
import { SheetSection } from './Sheet';
import Trail from './Trail';
import type { MethodMention, NumberSheetModel, NumberSpec } from './types';

/**
 * "Why this number?" (spec 4.5, 5.3). Fixed order, so a reader learns where to look:
 *   1 number + date + badge   2 what it is, why this date   3 how it is built (trail)
 *   4 how sure (badge, reasons, printed rule, ranges)   5 which methods   6 what data
 *   7 when not to trust it (never folded)   8 ask in plain words (narrator only)
 * Also exported as WhyThisNumber.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default function NumberSheet({ spec, data }: { spec: NumberSpec<any>; data: unknown }) {
  const x = useTx();
  const model: NumberSheetModel | null = useMemo(() => {
    try { return spec.sheet(data, x); } catch { return null; }
  }, [spec, data, x]);
  const cardIds = useMemo(() => { try { return spec.cards(data); } catch { return []; } }, [spec, data]);
  if (!model) return <p>{x.t('This explanation could not be built from the answer on screen.')}</p>;
  return <NumberSheetBody m={model} cardIds={cardIds} />;
}

export function NumberSheetBody({ m, cardIds }: { m: NumberSheetModel; cardIds: string[] }) {
  const x = useTx();
  const { narrator } = useExplain();
  const methods = m.methods ?? [];
  const role = (r: MethodMention['role']) => methods.filter((mm) => mm.role === r);
  return (
    <div className="dl-numsheet">
      <div className="dl-numsheet-head">
        <span className="dl-numsheet-value">{formatValue(m.value, m.fmt, x, m.missing ? x.t(m.missing) : undefined)}</span>
        {m.date && <span className="dl-numsheet-date">{fmtDate(m.date, x.lang)}</span>}
        <ConfidenceBadge level={m.confidence.level} reasons={m.confidence.reasons} rule={m.confidence.rule} />
      </div>
      <p className="dl-numsheet-what">{m.what}</p>
      {m.why && <p className="dl-numsheet-why">{m.why}</p>}
      {m.figure}

      {m.trail && m.trail.length > 0 && (
        <SheetSection title={x.t('How it is built')}><Trail steps={m.trail} /></SheetSection>
      )}
      {m.settings && <SheetSection title={x.t('Your settings')}>{m.settings}</SheetSection>}

      <SheetSection title={x.t('How sure')}>
        <ConfidenceBadge level={m.confidence.level} reasons={m.confidence.reasons} rule={m.confidence.rule} size="md" />
        {(m.howSure ?? []).map((s, i) => <p key={i}>{s}</p>)}
      </SheetSection>

      {methods.length > 0 && (
        <SheetSection title={x.t('Which methods')}>
          {role('made_by').length > 0 && (
            <p className="dl-methods-line">{x.t('Made by')} {role('made_by').map((mm) => <MethodChip key={mm.id} id={mm.id} showAccuracy />)}</p>
          )}
          {role('next_best').map((mm) => (
            <p key={mm.id} className="dl-methods-line">
              {x.t('Next best')} <MethodChip id={mm.id} />{' '}
              {mm.toldApart === false ? x.t('could not be told apart')
                : mm.toldApart === true ? x.t('clearly behind') : ''}
            </p>
          ))}
          {role('other').length > 0 && (
            <p className="dl-methods-line">
              {x.t('Other methods said')}{' '}
              {role('other').map((mm) => (
                <span key={mm.id} className="dl-method-said">
                  <MethodChip id={mm.id} />{mm.value != null ? ` ${formatValue(mm.value, m.fmt, x)}` : ''}
                </span>
              ))}
            </p>
          )}
        </SheetSection>
      )}

      {m.data && m.data.length > 0 && (
        <SheetSection title={x.t('What data')}>{m.data.map((s, i) => <p key={i}>{s}</p>)}</SheetSection>
      )}

      <WhenNotToTrust own={m.warnings ?? []} cardIds={cardIds} />

      {m.extra}

      {narrator && m.ask && <Ask run={m.ask} />}

      {m.technical && m.technical.length > 0 && (
        <Fold title={x.t('For technical readers')}>
          {m.technical.map((s, i) => <p key={i} className="dl-mono">{s}</p>)}
        </Fold>
      )}
    </div>
  );
}

/** Section 7: this answer's own flags first, then each card's when_not_to_trust. Never folded. */
function WhenNotToTrust({ own, cardIds }: { own: string[]; cardIds: string[] }) {
  const x = useTx();
  return (
    <SheetSection title={x.t('When not to trust it')} tone="warn">
      {own.length > 0 && <WarnBox><ul>{own.map((s, i) => <li key={i}>{s}</li>)}</ul></WarnBox>}
      {cardIds.map((id) => <CardWarning key={id} id={id} />)}
      {own.length === 0 && cardIds.length === 0 && <p>{x.t('Nothing specific to this answer.')}</p>}
    </SheetSection>
  );
}

function CardWarning({ id }: { id: string }) {
  const x = useTx();
  const c = useCard(id, { live: false });
  if (!c.data) return null;
  const p = pick(c.data.when_not_to_trust, x.lang);
  return (
    <WarnBox title={pick(c.data.name, x.lang).text}>
      <p lang={p.lang}>{p.text}{p.fallback && <EnglishOnly />}</p>
    </WarnBox>
  );
}

export function EnglishOnly() {
  const x = useTx();
  return <span className="dl-english-only"> ({x.t('English only')})</span>;
}

function Ask({ run }: { run: () => Promise<string> }) {
  const x = useTx();
  const [s, setS] = useState<{ state: 'idle' | 'busy' | 'done' | 'fail'; text?: string }>({ state: 'idle' });
  if (s.state === 'done') return <SheetSection title={x.t('In plain words')}><p>{s.text}</p></SheetSection>;
  return (
    <div className="dl-ask">
      <button type="button" className="dl-btn" disabled={s.state === 'busy'}
              onClick={() => {
                setS({ state: 'busy' });
                run().then((text) => setS({ state: 'done', text }), () => setS({ state: 'fail' }));
              }}>
        {s.state === 'busy' ? x.t('Writing…') : x.t('Ask in plain words')}
      </button>
      {s.state === 'fail' && <p role="status">{x.t('The plain-words answer could not be written just now.')}</p>}
    </div>
  );
}
