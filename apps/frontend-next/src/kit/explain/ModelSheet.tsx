import { count, dateTime } from '../fmt';
import { useTx } from '../i18n';
import Fold from '../ui/Fold';
import { WarnBox } from '../ui/WarnBox';
import { fromAccuracy } from './confidence';
import ConfidenceBadge from './ConfidenceBadge';
import { useCard, useCardIndex, useExplain, useModelStatus, useTerm } from './context';
import InfoTip from './InfoTip';
import { EnglishOnly } from './NumberSheet';
import { pick } from './registry';
import { screenRoute } from './screens';
import { SheetSection } from './Sheet';
import type { Bi, CardFull } from './types';
import { buildHash, navigate } from '../route';
import { oldAppScreen } from './appNames';

/**
 * A method sheet (spec 4.17, 5.4). Fixed order, one-to-one with the registry fields:
 *   header (name, family pill, runs_where pill, live status) . one-liner . HOW SURE .
 *   WARNING (when_not_to_trust, always open) . accordions (how it works, data, logic, good at) .
 *   links (shown on, related, words used) . technical fold.
 * Static text renders at once; live accuracy says "Checking the test results..." meanwhile.
 * Also exported as MethodSheet. `page` renders it as the full-page version (#/learn/method/<id>).
 */
export default function ModelSheet({ id }: { id: string; page?: boolean }) {
  const x = useTx();
  const live = useCard(id, { live: true });
  const text = useCard(id, { live: false });
  const index = useCardIndex();
  const status = useModelStatus(id);
  const { source, open, closeAll } = useExplain();
  const c: CardFull | null = live.data ?? text.data;
  const P = (b: Bi | null | undefined) => {
    const p = pick(b, x.lang);
    return <span lang={p.lang}>{p.text}{p.fallback && <EnglishOnly />}</span>;
  };

  if (!c) {
    if (text.loading || live.loading) return <p role="status">{x.t('Loading')}…</p>;
    return <p>{x.tp('There is no description of {id} yet.', { id })}</p>;
  }

  const acc = live.data?.accuracy ?? null;
  const conf = live.data ? fromAccuracy(acc, status?.has_results ?? null) : null;
  const data = (live.data?.data ?? null) as Record<string, unknown> | null;
  const statusWord = !status ? null
    : status.degraded ? x.tp('fell back to {name}', { name: status.degraded })
    : status.has_results ? x.t('has results')
    : status.installed === false ? x.t('not installed')
    : !status.registered ? x.t('not switched on') : x.t('no results yet');

  return (
    <div className="dl-modelsheet">
      <div className="dl-pills">
        <span className="dl-pill">{P(c.family_name)}</span>
        <span className="dl-pill">
          {x.t(RUNS_LABEL[c.runs_where] ?? c.runs_where)}
          <InfoTip label={x.t('Where it runs')} text={pick(c.runs_where_note, x.lang).text} />
        </span>
        {statusWord && <span className="dl-pill dl-pill--muted">{statusWord}</span>}
        {conf && <ConfidenceBadge level={conf.level} reasons={conf.reasons} rule={conf.rule} />}
      </div>
      <p className="dl-modelsheet-group">{x.t('Used for')}: {P(c.group_name)}</p>
      <p className="dl-modelsheet-lede">{P(c.one_liner)}</p>

      <SheetSection title={x.t('How sure')}>
        {live.loading && !live.data && <p role="status">{x.t('Checking the test results…')}</p>}
        {live.data && acc?.sentence && <p>{P(acc.sentence)}</p>}
        {live.data && !acc && (
          <p>{x.t('Not tested yet')}: {live.data.accuracy_note ? P(live.data.accuracy_note)
            : source.baked() ? x.t('Test results are not in this saved copy.') : x.t('no test results.')}</p>
        )}
        {!live.data && !live.loading && (
          <p>{source.baked() ? x.t('Test results are not in this saved copy.') : x.t('The test results could not be loaded.')}</p>
        )}
        {conf && <ConfidenceBadge level={conf.level} reasons={conf.reasons} rule={conf.rule} size="md" />}
      </SheetSection>

      <SheetSection title={x.t('When not to trust it')} tone="warn">
        <WarnBox>{P(c.when_not_to_trust)}</WarnBox>
      </SheetSection>

      <Fold title={x.t('How it works')}><p>{P(c.how_it_works)}</p></Fold>
      <Fold title={x.t('What data it reads')}>
        <p>{P(c.data_used)}</p>
        {data && <DataLine data={data} />}
      </Fold>
      <Fold title={x.t('The logic')}>
        <p>{P(c.logic)}</p>
        {c.formula && <pre className="dl-formula">{c.formula}</pre>}
      </Fold>
      <Fold title={x.t('Good at')}><p>{P(c.strengths)}</p></Fold>

      <div className="dl-links">
        {c.used_in.length > 0 && (
          <p><span className="dl-links-k">{x.t('Shown on')}</span>{' '}
            {c.used_in.map((s) => {
              const r = screenRoute(s.id);
              const name = pick(s.name, x.lang).text;
              if (r?.app === 'dl' && r.path) {
                return <button key={s.id} type="button" className="dl-chip"
                               onClick={() => { closeAll(); setTimeout(() => navigate(buildHash(r.path!)), 0); }}>{name}</button>;
              }
              { const a = oldAppScreen(s.app); return <span key={s.id} className="dl-chip dl-chip--static">{a ? `${x.t(a)}: ${name}` : name}</span>; }
            })}
          </p>
        )}
        {c.related.length > 0 && (
          <p><span className="dl-links-k">{x.t('Related')}</span>{' '}
            {c.related.map((r) => {
              const e = index?.find((i) => i.id === r);
              return <button key={r} type="button" className="dl-chip"
                             onClick={(ev) => open(`model:${r}`, ev.currentTarget)}>
                {e ? pick(e.name, x.lang).text : r}</button>;
            })}
          </p>
        )}
        {c.glossary.length > 0 && (
          <p><span className="dl-links-k">{x.t('Words used')}</span>{' '}
            {c.glossary.map((g) => <TermChip key={g} id={g} />)}
          </p>
        )}
      </div>

      <Fold title={x.t('For technical readers')}>
        <p className="dl-mono">id: {c.id} . approach: {c.approach}{c.target ? ` . target: ${c.target}` : ''}</p>
        {c.code.length > 0 && <p className="dl-mono">code: {c.code.join(', ')}</p>}
        {live.data?.computed_at && <p className="dl-mono">computed {dateTime(live.data.computed_at, x.lang)}</p>}
        {acc?.source && <p className="dl-mono">source: {String(acc.source)}</p>}
        {live.data?.accuracy_error && <p className="dl-mono">{live.data.accuracy_error}</p>}
      </Fold>
    </div>
  );
}

/* i18n:keys */
const RUNS_LABEL: Record<string, string> = {
  'this server': 'Runs on this server',
  'GPU host': 'Runs on our training computer',
  external: 'Someone else’s service',
};
/* i18n:end */

function TermChip({ id }: { id: string }) {
  const x = useTx();
  const term = useTerm(id);
  const { open } = useExplain();
  return (
    <button type="button" className="dl-chip" onClick={(e) => open(`term:${id}`, e.currentTarget)}>
      {term ? pick(term.term, x.lang).text : id.replace(/_/g, ' ')}
    </button>
  );
}

/** "Reads N sales, Jan 2024 - Oct 2026" from whatever the live data block carries. */
function DataLine({ data }: { data: Record<string, unknown> }) {
  const x = useTx();
  const test = data.test as Record<string, unknown> | undefined;
  const rows = (test?.rows_learned_from ?? data.rows ?? data.n_rows) as number | undefined;
  if (data.error) return <p>{x.t('The data block could not be read.')}</p>;
  if (typeof rows === 'number') return <p>{x.tp('Reads {n} records.', { n: count(rows) })}</p>;
  return null;
}
