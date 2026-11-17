import { useMemo } from 'react';
import { useTx } from '../i18n';
import { useCardIndex, useExplain, useVocabulary } from './context';
import ModelSheet from './ModelSheet';
import NumberSheet from './NumberSheet';
import { pick } from './registry';
import ScreenSheet from './ScreenSheet';
import Sheet from './Sheet';
import TermSheet from './TermSheet';
import type { SheetKind, SheetRef } from './types';

function split(ref: SheetRef): [SheetKind, string] {
  const i = ref.indexOf(':');
  return [ref.slice(0, i) as SheetKind, ref.slice(i + 1)];
}

/** The title of any sheet ref, for the header and the breadcrumb. */
function useTitles(stack: SheetRef[]): string[] {
  const x = useTx();
  const { numberEntry, screenEntry, registry, _version } = useExplain();
  const index = useCardIndex();
  const vocab = useVocabulary();
  return useMemo(() => stack.map((ref) => {
    const [kind, id] = split(ref);
    if (kind === 'number') {
      const e = numberEntry(id);
      if (e) { try { return e.spec.sheet(e.data, x).title; } catch { /* fall through */ } }
      return x.t('Why this number?');
    }
    if (kind === 'model') {
      const e = index?.find((c) => c.id === id);
      return e ? pick(e.name, x.lang).text : id;
    }
    if (kind === 'term') {
      const term = registry.terms?.get(id);
      return term ? pick(term.term, x.lang).text : id.replace(/_/g, ' ');
    }
    const def = screenEntry(id);
    if (def) return def.title;
    const info = vocab?.screens?.[id];
    return info ? pick(info.name, x.lang).text : x.t('About this screen');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [stack, x, index, vocab, registry, _version]);
}

/** Renders the top of the sheet stack. Mounted once by ExplainProvider. */
export default function SheetHost() {
  const { stack, back, closeAll, numberEntry } = useExplain();
  const x = useTx();
  const titles = useTitles(stack);
  if (!stack.length) return null;
  const top = stack[stack.length - 1];
  const [kind, id] = split(top);
  let body;
  if (kind === 'number') {
    const e = numberEntry(id);
    body = e ? <NumberSheet spec={e.spec} data={e.data} />
      : <p>{x.t('This number is not on the page any more. Open the car again to see it.')}</p>;
  } else if (kind === 'model') body = <ModelSheet id={id} />;
  else if (kind === 'term') body = <TermSheet id={id} />;
  else body = <ScreenSheet id={id} />;
  return (
    <Sheet kind={kind} title={titles[titles.length - 1]} breadcrumb={titles.slice(0, -1)}
           onBack={stack.length > 1 ? back : undefined} onClose={closeAll}>
      <div key={top}>{body}</div>
    </Sheet>
  );
}
