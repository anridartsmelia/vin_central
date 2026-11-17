import { useLang, useT } from '../../kit/i18n';
import { ModelSheet, pick, useExplain, useVocabulary } from '../../kit/explain';
import { FailState, LoadingState } from '../../kit/ui';
import { LearnShell, useIndex, useScreenName } from './common';

/**
 * #/learn/method/<card id> (spec 4.17, 5.1 L3): a method sheet as a full page, printable and
 * shareable. The body is the same ModelSheet the drawer shows, so the two cannot disagree.
 */
export default function MethodPage({ id }: { id: string }) {
  const t = useT();
  const { lang } = useLang();
  const index = useIndex();
  const vocab = useVocabulary();
  const { registry, retryRegistry } = useExplain();
  const screen = useScreenName();
  const entry = index?.find((c) => c.id === id) ?? null;
  const group = entry?.group;
  const back = group
    ? { path: `/learn/methods/${group}`, label: vocab?.groups?.[group] ? pick(vocab.groups[group], lang).text : screen('dl.learn.methods') }
    : { path: '/learn/methods', label: screen('dl.learn.methods') };

  if (!index) {
    return (
      <LearnShell page="method" title={screen('dl.learn.method')} back={back}>
        {registry.error
          ? <FailState what={t('the list of methods')} onRetry={retryRegistry} error={registry.error} />
          : <LoadingState what={t('the list of methods')} lines={5} />}
      </LearnShell>
    );
  }
  if (!entry) {
    return (
      <LearnShell page="method" title={screen('dl.learn.method')} back={back}>
        <p role="status">{t('There is no method with this name. The list of every method is one step back.')}</p>
      </LearnShell>
    );
  }
  return (
    <LearnShell page="method" title={pick(entry.name, lang).text} back={back}>
      <ModelSheet id={id} page />
      <p className="dl-learn-noprint">
        <button type="button" className="dl-btn dl-btn--ghost" onClick={() => window.print()}>{t('Print this page')}</button>
      </p>
    </LearnShell>
  );
}
