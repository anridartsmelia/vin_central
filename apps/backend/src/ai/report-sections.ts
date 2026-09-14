/**
 * The addressing scheme for reviewer feedback.
 *
 * A report is eleven blocks on screen, but feedback has to survive long after
 * the component that rendered it. So every mark is stored against an RFC 6901
 * JSON pointer into the assessment payload — `/damage/findings/3`, not "the
 * fourth row of the damage table". Index addressing is only safe because
 * assessment rows are immutable: nothing ever renumbers `findings`.
 *
 * The pointer is resolved here, on the server, against the stored row — the
 * client sends an address, never a value. That is what lets the frozen
 * `target_value` be trusted as evidence later.
 */

export interface ReportSection {
  /** Stable key. Appears in exports and in Phase 2 groupings, so never rename. */
  key: string;
  /** Canonical address of the block. Synthetic where the block spans fields. */
  path: string;
  /** Pointers whose values are frozen when the section itself is marked. */
  fields: string[];
  /** Array pointer for item-level marks, or null when the block is indivisible. */
  items: string | null;
  /** Can this block be incomplete? Gates the "missing" verdict. */
  omittable: boolean;
  /**
   * Can "everything here is correct" apply? False for the audit trail, which
   * records what happened rather than asserting anything about the vehicle.
   */
  affirmable: boolean;
}

export const REPORT_SECTIONS: ReportSection[] = [
  {
    key: 'verdict',
    path: '/guarantee/verdict',
    fields: ['/guarantee/verdict', '/guarantee/doll_confidence'],
    items: null,
    omittable: false,
    affirmable: true,
  },
  {
    key: 'reason_codes',
    path: '/guarantee/reason_codes',
    fields: ['/guarantee/reason_codes'],
    items: '/guarantee/reason_codes',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'recommended_action',
    path: '/guarantee/recommended_action',
    fields: ['/guarantee/recommended_action'],
    items: null,
    omittable: false,
    affirmable: true,
  },
  {
    key: 'doll_signals',
    path: '/guarantee/doll_signals',
    fields: ['/guarantee/doll_signals'],
    items: '/guarantee/doll_signals',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'reasoning',
    path: '/guarantee/reasoning_en',
    fields: ['/guarantee/reasoning_en'],
    items: null,
    omittable: false,
    affirmable: true,
  },
  {
    key: 'data_gaps',
    path: '/guarantee/data_gaps',
    fields: ['/guarantee/data_gaps'],
    items: '/guarantee/data_gaps',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'findings',
    path: '/damage/findings',
    fields: ['/damage/findings', '/damage/overall_condition'],
    items: '/damage/findings',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'hidden_damage',
    path: '/damage/hidden_damage',
    fields: ['/damage/hidden_damage_risk', '/damage/hidden_damage_note'],
    items: null,
    omittable: false,
    affirmable: true,
  },
  {
    key: 'restoration_signs',
    path: '/damage/restoration_signs',
    fields: ['/damage/restoration_signs'],
    items: '/damage/restoration_signs',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'implied_parts',
    path: '/damage/implied_parts',
    fields: ['/damage/implied_parts'],
    items: '/damage/implied_parts',
    omittable: true,
    affirmable: true,
  },
  {
    key: 'coverage',
    path: '/damage/coverage',
    fields: ['/damage/views_covered', '/damage/views_missing', '/damage/assessment_note'],
    items: null,
    omittable: true,
    affirmable: true,
  },
  {
    // No truth value — it says what the machine did, not what the car is. It
    // still takes corrections: "coverage says no CarFax and we hold one" is a
    // collection bug, and worth more than a prompt tweak.
    key: 'audit',
    path: '/audit',
    fields: [],
    items: null,
    omittable: false,
    affirmable: false,
  },
];

const BY_PATH = new Map(REPORT_SECTIONS.map((s) => [s.path, s]));
const BY_KEY = new Map(REPORT_SECTIONS.map((s) => [s.key, s]));

export const sectionByPath = (path: string) => BY_PATH.get(path) ?? null;
export const sectionByKey = (key: string) => BY_KEY.get(key) ?? null;

/** RFC 6901 unescaping: `~1` is `/`, `~0` is `~`. Order matters. */
const unescapeToken = (t: string) => t.replace(/~1/g, '/').replace(/~0/g, '~');

/**
 * Resolve a JSON pointer against a document. Returns `undefined` for anything
 * that does not exist, which is how a caller distinguishes "the model said
 * nothing here" from "the model said null".
 */
export function resolvePointer(doc: unknown, pointer: string): unknown {
  if (pointer === '') return doc;
  if (!pointer.startsWith('/')) return undefined;
  let cur: unknown = doc;
  for (const raw of pointer.slice(1).split('/')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    const token = unescapeToken(raw);
    if (Array.isArray(cur)) {
      // Reject '01', '-' and anything non-numeric rather than letting JS
      // coerce it into a property lookup that happens to succeed.
      if (!/^(0|[1-9][0-9]*)$/.test(token)) return undefined;
      cur = cur[Number(token)];
    } else {
      cur = (cur as Record<string, unknown>)[token];
    }
  }
  return cur;
}

/**
 * Split an item pointer into its container and index. Returns null when the
 * pointer does not end in an array index.
 */
export function splitItemPointer(
  pointer: string,
): { container: string; index: number } | null {
  const m = /^(.*)\/(0|[1-9][0-9]*)$/.exec(pointer);
  if (!m) return null;
  return { container: m[1], index: Number(m[2]) };
}
