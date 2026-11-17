import { useLang, useT, useTp } from '../../kit/i18n';
import type { Lang } from '../../kit/i18n';
import { TermSheet, pick, useExplain, useVocabulary } from '../../kit/explain';
import type { Term } from '../../kit/explain';
import { useRoute } from '../../kit/route';
import { FailState, Field, LoadingState } from '../../kit/ui';
import { LearnShell, Reg, useHref, useScreenName } from './common';

/**
 * #/learn/words?q=  and  #/learn/words/<term id>  (spec 4.18, 5.1 L3).
 *
 * The glossary lists only canonical terms (alias_of == null), grouped by kind
 * (vocabulary.term_kinds: words, numbers on screen, data sources). Search covers the term
 * and its short line in both languages, the technical names (aka) and alias ids, so typing
 * "CRPS" finds "overall error (also called CRPS)". Each row opens the term sheet; the
 * /<term id> route is the same text as a full page.
 */

export interface TermHit {
  term: Term;
  /** The technical name or alias the search matched, shown as "also called ...". */
  via: string | null;
  score: number;
}

const norm = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** Every canonical term matching `q`, best first. Aliases resolve to their canonical term. */
export function searchTerms(all: Term[], q: string, lang: Lang): TermHit[] {
  const needle = norm(q);
  const byId = new Map(all.map((t) => [t.id, t]));
  const canonical = (t: Term) => (t.alias_of && byId.get(t.alias_of)) || t;
  const hits = new Map<string, TermHit>();
  const put = (t: Term, score: number, via: string | null) => {
    const c = canonical(t);
    const prev = hits.get(c.id);
    if (!prev || score > prev.score) hits.set(c.id, { term: c, via: c.id !== t.id && !via ? t.id.replace(/_/g, ' ') : via, score });
  };
  for (const t of all) {
    if (!needle) { if (!t.alias_of) put(t, 0, null); continue; }
    const names = [t.term.en, t.term.ka ?? ''].map(norm).filter(Boolean);
    if (names.some((n) => n === needle)) { put(t, 100, null); continue; }
    if (names.some((n) => n.startsWith(needle))) { put(t, 80, null); continue; }
    const aka = t.aka.find((a) => norm(a) === needle) ?? t.aka.find((a) => norm(a).includes(needle));
    if (aka) { put(t, norm(aka) === needle ? 90 : 60, aka); continue; }
    if (names.some((n) => n.includes(needle))) { put(t, 50, null); continue; }
    if (norm(t.id.replace(/_/g, ' ')).includes(needle)) { put(t, 40, t.id); continue; }
    const short = [t.short.en, t.short.ka ?? ''].map(norm);
    if (short.some((s) => s.includes(needle))) put(t, 10, null);
  }
  const label = (t: Term) => pick(t.term, lang).text;
  return [...hits.values()].sort((a, b) => b.score - a.score || label(a.term).localeCompare(label(b.term)));
}

/** All glossary terms, from the registry the ExplainProvider fetched at boot. */
export function useTerms(): { terms: Term[] | null; error: string | null; retry: () => void } {
  const { registry, retryRegistry } = useExplain();
  return {
    terms: registry.terms ? [...registry.terms.values()] : null,
    error: registry.terms ? null : registry.error,
    retry: retryRegistry,
  };
}

/** One search result line: the term (opens its sheet), "also called ...", its short line. */
export function TermLine({ hit, short = true }: { hit: TermHit; short?: boolean }) {
  const tp = useTp();
  const { open } = useExplain();
  return (
    <li className="dl-learn-term">
      <button type="button" className="dl-learn-term-name" onClick={(e) => open(`term:${hit.term.id}`, e.currentTarget)}>
        <Reg b={hit.term.term} />
      </button>
      {hit.via && <span className="dl-learn-term-aka"> {tp('(also called {name})', { name: hit.via })}</span>}
      {short && <p className="dl-learn-term-short"><Reg b={hit.term.short} /></p>}
    </li>
  );
}

export default function Glossary({ termId }: { termId?: string }) {
  if (termId) return <TermPage id={termId} />;
  return <GlossaryList />;
}

function GlossaryList() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const route = useRoute();
  const vocab = useVocabulary();
  const { terms, error, retry } = useTerms();
  const q = route.query.get('q') ?? '';
  const title = useScreenName()('dl.learn.words');
  const back = { path: '/learn', label: t('Learn') };

  if (!terms) {
    return (
      <LearnShell page="words" title={title} back={back}>
        {error ? <FailState what={t('the glossary')} onRetry={retry} error={error} />
          : <LoadingState what={t('the glossary')} lines={5} />}
      </LearnShell>
    );
  }

  const hits = searchTerms(terms, q, lang);
  const kinds = Object.keys(vocab?.term_kinds ?? { word: null, number: null, source: null });
  for (const h of hits) { const k = h.term.kind ?? 'word'; if (!kinds.includes(k)) kinds.push(k); }

  return (
    <LearnShell page="words" title={title} back={back}
                lede={t('Every word this app uses, in one sentence. Tap a word for the longer explanation.')}>
      <div className="dl-learn-search dl-learn-noprint">
        <Field label={t('Search')} hint={t('In English or Georgian, or by the technical name, for example CRPS or MAPE.')}>
          <input type="search" value={q} autoComplete="off" spellCheck={false}
                 onChange={(e) => route.setQuery({ q: e.target.value || null }, true)} />
        </Field>
      </div>
      {q && (
        <p role="status" className="dl-learn-note">
          {hits.length ? tp('{n} words match.', { n: hits.length }) : t('No word matches. Try fewer letters, or the English name.')}
        </p>
      )}
      {q ? (
        <ul className="dl-learn-terms">{hits.map((h) => <TermLine key={h.term.id} hit={h} />)}</ul>
      ) : kinds.map((k) => {
        const list = hits.filter((h) => (h.term.kind ?? 'word') === k);
        if (!list.length) return null;
        const heading = vocab?.term_kinds?.[k];
        return (
          <section key={k} aria-labelledby={`kind-${k}`}>
            <h2 id={`kind-${k}`}>{heading ? <Reg b={heading} /> : k}</h2>
            <ul className="dl-learn-terms">{list.map((h) => <TermLine key={h.term.id} hit={h} />)}</ul>
          </section>
        );
      })}
    </LearnShell>
  );
}

function TermPage({ id }: { id: string }) {
  const t = useT();
  const { lang } = useLang();
  const href = useHref();
  const { terms, error, retry } = useTerms();
  const words = useScreenName()('dl.learn.words');
  const back = { path: '/learn/words', label: words };
  if (!terms) {
    return (
      <LearnShell page="words" title={words} back={back}>
        {error ? <FailState what={t('the glossary')} onRetry={retry} error={error} />
          : <LoadingState what={t('the glossary')} lines={4} />}
      </LearnShell>
    );
  }
  const raw = terms.find((x) => x.id === id);
  const term = raw?.alias_of ? terms.find((x) => x.id === raw.alias_of) ?? raw : raw;
  if (!term) {
    return (
      <LearnShell page="words" title={words} back={back}>
        <p role="status">{t('There is no word with this name in the glossary.')}</p>
        <a className="dl-link" href={href('/learn/words', { q: id.replace(/_/g, ' ') })}>{t('Search the glossary for it')}</a>
      </LearnShell>
    );
  }
  return (
    <LearnShell page="words" title={pick(term.term, lang).text} back={back}>
      <TermSheet id={term.id} />
    </LearnShell>
  );
}
