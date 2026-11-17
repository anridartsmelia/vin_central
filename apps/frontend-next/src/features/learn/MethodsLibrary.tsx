import { useState } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import {
  ConfidenceBadge, InfoTip, fromAccuracy, pick, useCard, useExplain, useModelStatus, useVocabulary,
} from '../../kit/explain';
import type { ModelStatus } from '../../kit/explain';
import { useRoute } from '../../kit/route';
import { FailState, Field, Fold, LoadingState } from '../../kit/ui';
import { Chevron } from '../../kit/ui/icons';
import { LearnShell, Reg, useHref, useIndex } from './common';
import type { IndexEntry } from './common';
import { FAMILY_NOTES } from './families';
import { oldAppScreen } from '../../kit/explain/appNames';

/**
 * #/learn/methods[/<group>]?family=  (spec 4.16): every registry card, grouped by the
 * question it helps answer (vocabulary.groups), with its family, where it runs, its live
 * status badge (volume methods, from /api/models) and its confidence word from the live
 * accuracy block. Replaces ModelGuide (the old "How it works" tab, volume methods only).
 *
 * Counts and groups come from cards_index, never hard-coded. A card opens its method sheet;
 * "Open as a page" goes to #/learn/method/<id>.
 */
export default function MethodsLibrary({ group }: { group?: string }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const route = useRoute();
  const href = useHref();
  const index = useIndex();
  const vocab = useVocabulary();
  const { registry, retryRegistry } = useExplain();
  const family = route.query.get('family') ?? '';

  const groupName = (g: string) => (vocab?.groups?.[g] ? pick(vocab.groups[g], lang).text : g);
  const title = group && vocab?.groups?.[group]
    ? tp('Methods: {question}', { question: groupName(group) })
    : t('Methods, by the question they answer');
  const back = { path: '/learn', label: t('Learn') };

  if (!index) {
    return (
      <LearnShell page="methods" title={title} back={back}>
        {registry.error
          ? <FailState what={t('the list of methods')} onRetry={retryRegistry} error={registry.error} />
          : <LoadingState what={t('the list of methods')} lines={5} />}
      </LearnShell>
    );
  }

  // Group order as the registry lists them; groups no card uses are left out.
  const groups = Object.keys(vocab?.groups ?? {}).filter((g) => index.some((c) => c.group === g));
  for (const c of index) if (!groups.includes(c.group)) groups.push(c.group);
  const unknownGroup = !!group && !groups.includes(group);
  const shownGroups = group && !unknownGroup ? [group] : groups;
  const inScope = index.filter((c) => shownGroups.includes(c.group));
  const families = Object.keys(vocab?.families ?? {}).filter((f) => inScope.some((c) => c.family === f));
  const visible = (g: string) => index.filter((c) => c.group === g && (!family || c.family === family));

  return (
    <LearnShell page="methods" title={title} back={back}
                lede={t('Every method behind the numbers. Tap one to see what it does, how it scored when tested, and when not to trust it.')}>
      <nav className="dl-learn-groups dl-learn-noprint" aria-label={t('Questions')}>
        <a className="dl-chip" href={href('/learn/methods', { family })} aria-current={!group ? 'page' : undefined}>
          {t('All methods')} <span className="dl-learn-count">{index.length}</span>
        </a>
        {groups.map((g) => (
          <a key={g} className="dl-chip" href={href(['learn', 'methods', g], { family })}
             aria-current={group === g ? 'page' : undefined}>
            {groupName(g)} <span className="dl-learn-count">{index.filter((c) => c.group === g).length}</span>
          </a>
        ))}
      </nav>

      {unknownGroup && <p role="status">{t('There is no such group of methods. Showing them all.')}</p>}

      {families.length > 1 && (
        <div className="dl-learn-filter dl-learn-noprint">
          <Field label={t('Kind of method')} hint={t('Show only one kind, for example neural networks.')}>
            <select value={family} onChange={(e) => route.setQuery({ family: e.target.value || null }, true)}>
              <option value="">{t('All kinds')}</option>
              {families.map((f) => <option key={f} value={f}>{pick(vocab!.families[f], lang).text}</option>)}
            </select>
          </Field>
        </div>
      )}

      {shownGroups.map((g) => {
        const cards = visible(g);
        if (!cards.length) return null;
        return (
          <section key={g} aria-labelledby={`grp-${g}`}>
            <h2 id={`grp-${g}`}>{groupName(g)}</h2>
            <div className="dl-learn-cards">
              {cards.map((c) => <MethodCard key={c.id} c={c} />)}
            </div>
          </section>
        );
      })}
      {shownGroups.every((g) => !visible(g).length) && (
        <p role="status">{t('No method of this kind answers this question.')}</p>
      )}

      <section className="dl-learn-kinds-wrap">
        <Fold title={t('What the kinds of method mean')}>
          <KindsOfMethod />
        </Fold>
      </section>
    </LearnShell>
  );
}

/* i18n:keys */
const STATUS_TEXT = {
  has: 'It was tested here, and its scores are shown.',
  fell: 'It could not run as itself, and answered with another method instead, so its scores are not its own.',
  missing: 'Its software is not installed on this server, so it has no results here.',
  off: 'It is built but not switched on here.',
  none: 'It is set up, but no test results are stored for it yet.',
};
/* i18n:end */

/** The live status of a volume method, in words, with what it means. */
function Status({ s }: { s: ModelStatus }) {
  const t = useT();
  const tp = useTp();
  const [word, what] = s.degraded ? [tp('fell back to {name}', { name: s.degraded }), STATUS_TEXT.fell]
    : s.has_results ? [t('has results'), STATUS_TEXT.has]
    : s.installed === false ? [t('not installed'), STATUS_TEXT.missing]
    : !s.registered ? [t('not switched on'), STATUS_TEXT.off]
    : [t('no results yet'), STATUS_TEXT.none];
  return (
    <span className={'dl-pill' + (s.has_results && !s.degraded ? '' : ' dl-pill--muted')}>
      {word}
      <InfoTip label={tp('What "{status}" means', { status: word })} text={t(what)} />
    </span>
  );
}

function MethodCard({ c }: { c: IndexEntry }) {
  const t = useT();
  const { lang } = useLang();
  const vocab = useVocabulary();
  const { open } = useExplain();
  const href = useHref();
  const status = useModelStatus(c.id);
  // The live test score is one /api request per method: asked for only when the reader taps
  // (UX-REFACTOR INSIGHTS P1: the library loads with the list alone, not 64 calls).
  const [score, setScore] = useState(false);
  const runsName = c.runs_where !== 'this server' ? vocab?.runs_where_names?.[c.runs_where] : undefined;
  const runsNote = vocab?.runs_where?.[c.runs_where];
  const shownOn = (c.shown_on ?? c.used_in ?? [])
    .map((id) => vocab?.screens?.[id])
    .filter((s): s is NonNullable<typeof s> => !!s)
    .map((s) => { const a = oldAppScreen(s.app); return a ? `${t(a)}: ${pick(s.name, lang).text}` : pick(s.name, lang).text; });
  const unique = [...new Set(shownOn)];

  return (
    <article className="dl-learn-card">
      <button type="button" className="dl-learn-card-name" onClick={(e) => open(`model:${c.id}`, e.currentTarget)}>
        <span><Reg b={c.name} /></span>
        <Chevron size={18} />
      </button>
      <div className="dl-learn-card-meta">
        {vocab?.families?.[c.family] && <span className="dl-pill"><Reg b={vocab.families[c.family]} /></span>}
        {runsName && (
          <span className="dl-pill dl-pill--muted">
            <Reg b={runsName} />
            {runsNote && <InfoTip label={t('Where it runs')} text={pick(runsNote, lang).text} />}
          </span>
        )}
        {status && <Status s={status} />}
        {score ? <LiveScore id={c.id} hasResults={status?.has_results ?? null} />
          : (
            <button type="button" className="dl-btn dl-btn--ghost dl-btn--small dl-learn-noprint" onClick={() => setScore(true)}>
              {t('How did it score?')}
            </button>
          )}
      </div>
      <p className="dl-learn-card-one"><Reg b={c.one_liner} /></p>
      {unique.length > 0 && (
        <p className="dl-learn-card-foot">{t('Shown on')}: {unique.join(' · ')}</p>
      )}
      <a className="dl-link dl-learn-noprint" href={href(['learn', 'method', c.id])}>{t('Open as a page')}</a>
    </article>
  );
}

/** The confidence word from the method's live test record, loaded on demand. */
function LiveScore({ id, hasResults }: { id: string; hasResults: boolean | null }) {
  const t = useT();
  const live = useCard(id, { live: true });
  if (live.loading && !live.data) return <span className="dl-learn-checking">{t('Checking the test results…')}</span>;
  const conf = live.data ? fromAccuracy(live.data.accuracy ?? null, hasResults) : null;
  if (!conf) return <span className="dl-pill dl-pill--muted">{live.error ? t('not available') : t('no results yet')}</span>;
  return <ConfidenceBadge level={conf.level} reasons={conf.reasons} rule={conf.rule} />;
}

function KindsOfMethod() {
  const t = useT();
  const vocab = useVocabulary();
  const notes = FAMILY_NOTES.filter((n) => vocab?.families?.[n.family]);
  return (
    <dl className="dl-learn-kinds">
      {notes.map((n) => (
        <div key={n.family}>
          <dt><Reg b={vocab!.families[n.family]} /></dt>
          <dd>
            <p>{t(n.what)}</p>
            <p><span className="dl-learn-k">{t('Where it is strong')}:</span> {t(n.strong)}</p>
            <p><span className="dl-learn-k">{t('Where it is weak')}:</span> {t(n.weak)}</p>
          </dd>
        </div>
      ))}
    </dl>
  );
}
