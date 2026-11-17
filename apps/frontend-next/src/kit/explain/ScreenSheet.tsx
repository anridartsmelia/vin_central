import { useTx } from '../i18n';
import { useExplain, useVocabulary } from './context';
import { EnglishOnly } from './NumberSheet';
import { pick } from './registry';

/**
 * A screen sheet: "explain this screen" (the header "?"), "Read this chart", "Is this the
 * right car?", "Compare every method". A page registers what it can render with
 * useRegisterScreens({ car_facts: { title, render } }); otherwise the registry's
 * screen_guide for that screen id (WP7) is shown.
 */
export default function ScreenSheet({ id }: { id: string }) {
  const x = useTx();
  const { screenEntry } = useExplain();
  const vocab = useVocabulary();
  const def = screenEntry(id);
  if (def) return <>{def.render()}</>;
  // WP7 serves the guides as vocabulary.screen_guide[id] (an old id already falls back to
  // its successor's guide on the server); a guide on the screen entry is also accepted.
  const old = vocab?.screens?.[id]?.replaced_by;
  const guide = vocab?.screen_guide?.[id] ?? vocab?.screens?.[id]?.screen_guide
    ?? (old ? vocab?.screen_guide?.[old] : undefined);
  if (guide) {
    const p = pick(guide, x.lang);
    return <p lang={p.lang}>{p.text}{p.fallback && <EnglishOnly />}</p>;
  }
  return <p>{x.t('This explanation is not available on this page.')}</p>;
}

/** The title a screen sheet shows in its header and breadcrumb. */
export function useScreenTitle(id: string): string {
  const x = useTx();
  const { screenEntry } = useExplain();
  const vocab = useVocabulary();
  const def = screenEntry(id);
  if (def) return def.title;
  const info = vocab?.screens?.[id];
  if (info) return pick(info.name, x.lang).text;
  return x.t('About this screen');
}
