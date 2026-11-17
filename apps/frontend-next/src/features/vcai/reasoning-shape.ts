import type { GlossaryKey } from '../../legacy/vc/lib/glossary';

/**
 * Turning the model's reasoning into something a person can read.
 *
 * This paragraph is the most important text in the report — it is the argument
 * behind the verdict, the part someone rereads before spending money — and it
 * arrived as the least readable thing on the page: fifteen hundred characters
 * in a single block, running the full width of the panel, with database column
 * names sitting in the middle of English sentences.
 *
 * Nothing here rewrites the model. Words are never added, removed or reordered.
 * All three passes below are typesetting: where the paragraphs break, which
 * clause leads, and which tokens are jargon that can explain itself.
 */

/** A run of prose, a field reference, or a term worth defining. */
export type Chunk =
  | { kind: 'text'; text: string }
  | { kind: 'field'; text: string; raw: string; term?: GlossaryKey }
  | { kind: 'term'; text: string; term: GlossaryKey };

export interface Shaped {
  /** The opening claim — the verdict in one clause. */
  lead: string | null;
  /**
   * Whether the lead is a clause the next sentence completes.
   *
   * "Rejection is driven by mileage." is a sentence and can stand on its own
   * line. "Rejection is driven by a single hard rule:" is not — set apart, it
   * leaves the paragraph below it opening in lower case, which reads as a
   * mistake. Those run on into the text instead.
   */
  leadRunsOn: boolean;
  paragraphs: Chunk[][];
}

/**
 * Field names as a person would say them.
 *
 * The model quotes the profile it was given, and that profile has column names
 * in it. `secondary_damage` is not a word; "secondary damage" is, and it is
 * what the sentence already meant.
 */
const FIELD_NAMES: Record<string, string> = {
  primary_damage: 'primary damage',
  secondary_damage: 'secondary damage',
  damage_codes_raw: 'damage codes',
  odometer_miles: 'odometer',
  'attributes.mileage': 'mileage',
  sale_history: 'sale history',
  title_codes: 'title',
  cost_of_repair: 'repair estimate',
  photo_count: 'number of photos',
  doll_confidence: 'doll confidence',
  reason_codes: 'reason codes',
  data_gaps: 'could not verify',
};

/** Fields the glossary can define, so the chip is also an explanation. */
const FIELD_TERMS: Partial<Record<string, GlossaryKey>> = {
  primary_damage: 'primaryDamage',
  secondary_damage: 'secondaryDamage',
  doll_confidence: 'dollConfidence',
  reason_codes: 'reasonCode',
  data_gaps: 'dataGap',
};

/**
 * Words in ordinary prose worth a definition — kept deliberately short.
 *
 * Only the first appearance of each is marked. A reader who has met "salvage
 * title" once does not need it underlined four more times, and a paragraph
 * where every other phrase is dotted is harder to read than one with none.
 */
const PROSE_TERMS: ReadonlyArray<[RegExp, GlossaryKey]> = [
  [/\bsalvage (?:title|certificate)\b/i, 'salvageTitle'],
  [/\brebuilt titles?\b/i, 'rebuiltTitle'],
  [/\btotal(?:-| )loss\b/i, 'totalLoss'],
  [/\bdoll\b/i, 'doll'],
  [/\bconsign(?:or|ing)\b/i, 'consignor'],
];

const FIELD_RE = /\b(?:attributes|profile)\.[a-z_]+\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** Ends in something that is not the end of a sentence. */
const ABBREV = /(?:\b[A-Z]|\bNo|\bSt|\bMr|\bMrs|\bDr|\bInc|\bLtd|\bCo|\bvs|\betc|\bapprox|\be\.g|\bi\.e)\.$/;

/**
 * Split on sentence ends, then undo the splits that were not sentence ends.
 *
 * Georgian has no letter case, so "the next word is lowercase, keep going" has
 * to be a test on the Latin alphabet specifically — otherwise every Georgian
 * sentence would be glued to the one before it.
 */
function sentences(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev && (ABBREV.test(prev) || /^[a-z]/.test(part))) out[out.length - 1] = `${prev} ${part}`;
    else out.push(part);
  }
  return out.filter(Boolean);
}

/** Sentences that open a new movement in the argument. */
const TURN =
  /^(Separately|Additionally|In addition|However|That said|Note that|Beyond|Aside from|Meanwhile|Finally|Nonetheless|Still|So[,:]|What |It does|Because |Had )/;

const MAX_SENTENCES = 3;

/**
 * A soft ceiling on paragraph length, in characters.
 *
 * Three sentences is the right shape for most of this writing, but the model
 * builds some sentences out of four clauses and a date range, and three of
 * those is an eight-hundred-character paragraph — the wall this pass exists to
 * break up. Whichever limit is reached first wins.
 */
const MAX_CHARS = 450;

/** Below this, a paragraph is a fragment rather than a paragraph. */
const MIN_CHARS = 140;

/**
 * Break a run of sentences where the argument turns.
 *
 * Preferring the turn words over a fixed count is what makes these read as
 * paragraphs rather than as a wall chopped into thirds: "Separately, doll
 * indicators are present" genuinely starts a new thought, and the model writes
 * that signpost reliably. The count is only the backstop for when it does not.
 */
function paragraph(text: string): string[] {
  const all = sentences(text);
  if (all.length <= MAX_SENTENCES && text.length <= MAX_CHARS) return [text];
  const out: string[][] = [[]];
  for (const s of all) {
    const cur = out[out.length - 1];
    // Measured against what the paragraph *would* become, not what it already
    // is: checking afterwards lets one more four-clause sentence in, and one
    // more is the difference between 450 characters and 800.
    const over = cur.length > 0 && cur.join(' ').length + 1 + s.length > MAX_CHARS;
    if (cur.length >= MAX_SENTENCES || over || (cur.length >= 2 && TURN.test(s))) out.push([s]);
    else cur.push(s);
  }
  // A two-line paragraph between two full ones reads as though something went
  // wrong with it. Absorb the short ones — except where the short paragraph is
  // a turn in the argument, because "What pushes this into doll territory is
  // the history" standing on its own line is the writing working, not failing.
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].join(' ').length >= MIN_CHARS || TURN.test(out[i][0])) continue;
    if (i > 0) out[i - 1].push(...out.splice(i, 1)[0]);
    else if (out.length > 1) out[1].unshift(...out.splice(0, 1)[0]);
  }
  return out.map((g) => g.join(' '));
}

/**
 * Mark up one paragraph.
 *
 * `seen` spans the whole block rather than the paragraph, so a term defined in
 * the first paragraph is not underlined again in the third.
 */
function annotate(text: string, seen: Set<GlossaryKey>): Chunk[] {
  const chunks: Chunk[] = [];
  let at = 0;
  for (const m of text.matchAll(FIELD_RE)) {
    const i = m.index ?? 0;
    if (i > at) chunks.push({ kind: 'text', text: text.slice(at, i) });
    const raw = m[0];
    chunks.push({
      kind: 'field',
      text: FIELD_NAMES[raw] ?? raw.replace(/_/g, ' '),
      raw,
      term: FIELD_TERMS[raw],
    });
    at = i + raw.length;
  }
  if (at < text.length) chunks.push({ kind: 'text', text: text.slice(at) });

  // Prose terms are found inside the plain runs only — a field chip already
  // carries its own definition, and nesting one inside the other would give
  // the reader two tooltips fighting over the same three words.
  for (const [re, key] of PROSE_TERMS) {
    if (seen.has(key)) continue;
    const i = chunks.findIndex((c) => c.kind === 'text' && re.test(c.text));
    if (i < 0) continue;
    const c = chunks[i] as { kind: 'text'; text: string };
    const m = re.exec(c.text);
    if (!m) continue;
    seen.add(key);
    const before = c.text.slice(0, m.index);
    const after = c.text.slice(m.index + m[0].length);
    chunks.splice(
      i,
      1,
      ...([
        before && { kind: 'text', text: before },
        { kind: 'term', text: m[0], term: key },
        after && { kind: 'text', text: after },
      ].filter(Boolean) as Chunk[]),
    );
  }
  return chunks;
}

/** The opening clause, if it is short enough to stand on its own line. */
const LEAD_MAX = 150;

function splitLead(text: string): [lead: string | null, rest: string] {
  const stop = /[.:]/.exec(text.replace(/\d[.:]\d/g, 'xxx'));
  if (!stop) return [null, text];
  const end = stop.index + 1;
  if (end > LEAD_MAX) return [null, text];
  const lead = text.slice(0, end).trim();
  // A lead has to be a claim, not a fragment like "So:" or "Note that".
  if (lead.split(/\s+/).length < 3) return [null, text];
  return [lead, text.slice(end).trim()];
}

/** Field names written out, with no other markup. */
export function annotatePlain(text: string): string {
  return text.replace(FIELD_RE, (raw) => FIELD_NAMES[raw] ?? raw.replace(/_/g, ' '));
}

export function shapeReasoning(source: string): Shaped {
  const blocks = source
    .split(/\n{2,}/)
    .map((b) => b.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!blocks.length) return { lead: null, leadRunsOn: false, paragraphs: [] };

  // Where the model broke a paragraph, that break survives — it is a block
  // boundary here, and the model knows its own argument better than the
  // heuristic does. The heuristic only ever adds breaks inside a block, which
  // is still needed: two model paragraphs of six sentences each are two walls
  // rather than one.
  const [lead, first] = splitLead(blocks[0]);
  const bodies = [...(first ? [first] : []), ...blocks.slice(1)].flatMap(paragraph);

  const seen = new Set<GlossaryKey>();
  return {
    lead,
    leadRunsOn: !!lead && lead.endsWith(':'),
    paragraphs: bodies.map((b) => annotate(b, seen)),
  };
}
