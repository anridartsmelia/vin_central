import { useMemo } from 'react';
import { Term } from '../../legacy/vc/ui/Term';
import { annotatePlain, shapeReasoning, type Chunk } from './reasoning-shape';

/**
 * The argument behind the verdict.
 *
 * This is the one part of the report a person actually reads rather than
 * scans, and it was getting the least care on the page: full-width lines of
 * around 140 characters, no paragraphing, and column names in the middle of
 * sentences. Three things fix that, in descending order of how much they help.
 *
 * **Measure.** Capped near 66 characters. Anything wider and the eye loses the
 * line it was on coming back from the right margin, which is why newspapers
 * print in columns and why this is the single biggest change here.
 *
 * **Paragraphs.** The model writes a consistent argument — what fired, what the
 * caveats are, what the doll pattern is — and the breaks make that shape
 * visible. See `reasoning.ts`; it never edits the words.
 *
 * **The lead.** The opening clause is always the answer: "Rejection is driven
 * by mileage." It is set apart because someone who reads nothing else should
 * still be able to read that.
 */
export function Reasoning({ text }: { text: string }) {
  const { lead, leadRunsOn, paragraphs } = useMemo(() => shapeReasoning(text), [text]);

  return (
    <div className="ai-reason">
      {lead && !leadRunsOn && <p className="ai-reason-lead">{lead}</p>}
      {paragraphs.map((chunks, i) => (
        <p key={i} className={i === 0 && leadRunsOn ? 'ai-para ai-reason-first' : 'ai-para'}>
          {i === 0 && leadRunsOn && <b className="ai-reason-runin">{lead} </b>}
          {chunks.map((c, j) => (
            <Piece key={j} chunk={c} />
          ))}
        </p>
      ))}
    </div>
  );
}

/**
 * One run of the paragraph.
 *
 * Only defined words are marked. A field the glossary has nothing to say about
 * is simply written out in words — `secondary_damage` was never meant to be
 * read as anything but "secondary damage", and giving it a chip or a tooltip
 * would make a decoration out of fixing a typo.
 */
function Piece({ chunk }: { chunk: Chunk }) {
  if (chunk.kind === 'term') return <Term k={chunk.term}>{chunk.text}</Term>;
  if (chunk.kind === 'field' && chunk.term) return <Term k={chunk.term}>{chunk.text}</Term>;
  return <>{chunk.text}</>;
}

/**
 * One line of the model's prose, anywhere else in the report.
 *
 * The reasoning is not the only place column names surface — doll-criteria
 * evidence, the gaps list and the damage notes all quote the same profile. Two
 * inches apart, "secondary damage" in one paragraph and `secondary_damage` in
 * the next is worse than either alone, because now it looks like one of them
 * is a different thing.
 *
 * Only the words are fixed here. Paragraphing and the lead belong to the
 * reasoning, which is the only prose long enough to need them; terms are left
 * to `Reasoning` too, so a table cell does not fill with dotted underlines.
 */
export function Prose({ text }: { text: string }) {
  const chunks = useMemo(() => annotatePlain(text), [text]);
  return <>{chunks}</>;
}
