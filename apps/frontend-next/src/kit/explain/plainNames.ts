/**
 * Plain names for outside providers in registry text (#/learn/methods, the "?" sheets, the glossary).
 *
 * The method registry is written by the price engine and names the company behind the outside language
 * model. Readers of VIN Central do not need a vendor name: they need to know it is an outside AI service
 * that is paid per question and that the recent numbers leave our servers. The registry keeps its own
 * text (it is not ours to edit); the web app swaps the names when it reads it, in English and Georgian.
 *
 * Only display text changes: ids such as `claude` are lower case and the rules are case-sensitive,
 * so links and lookups by id keep working.
 */

type Rule = [RegExp, string];

/* Order matters: the longer phrases first. A replacement at the start of a sentence is capitalised. */
const EN: Rule[] = [
  [/Claude \(language model\)/g, 'Outside AI service (language model)'],
  [/Anthropic['’]s Claude/g, 'an outside AI service'],
  [/Anthropic['’]s API/g, "the outside AI service's API"],
  [/Anthropic['’]s/g, "the outside AI service's"],
  [/\bAnthropic\b/g, 'the outside AI service'],
  [/\bClaude\b/g, 'the outside AI service'],
  [/\bVIN Oracle\b/g, 'the car price engine'],
  [/\bthe Demand Lab\b/g, 'the market forecast engine'],
  [/\bDemand Lab\b/g, 'the market forecast engine'],
];

/* Georgian drafts, flagged for the native check like the catalog drafts. */
const KA: Rule[] = [
  [/Claude \(ენობრივი მოდელი\)/g, 'გარე AI სერვისი (ენობრივი მოდელი)'], // [native]
  [/Anthropic-ის Claude/g, 'გარე AI სერვისი'], // [native]
  [/Anthropic-ის/g, 'გარე AI სერვისის'], // [native]
  [/Anthropic-ს/g, 'გარე AI სერვისს'], // [native]
  [/Claude-ის/g, 'გარე AI სერვისის'], // [native]
];

const sentenceStart = (s: string, at: number): boolean => {
  const before = s.slice(0, at).replace(/["“(«\s]+$/, '');
  return before === '' || /[.!?:;]$/.test(before);
};

/** One string with the provider names replaced. Non-strings and strings without a name come back unchanged. */
export function plainNames(s: string): string {
  if (!/Anthropic|Claude|VIN Oracle|Demand Lab/.test(s)) return s;
  let out = s;
  for (const [re, to] of KA) out = out.replace(re, to);
  for (const [re, to] of EN) {
    out = out.replace(re, (_m: string, ...rest: unknown[]) => {
      const at = rest.find((x) => typeof x === 'number') as number;
      return sentenceStart(out, at) ? to.charAt(0).toUpperCase() + to.slice(1) : to;
    });
  }
  return out;
}

/* Machine fields: kept as sent (kit/explain/appNames.ts reads `app` to map old app names to menu entries). */
const KEEP = new Set(['app', 'id', 'code', 'key', 'tab', 'route', 'replaced_by', 'related', 'approach', 'family']);

/** The same, through a whole registry response (cards, vocabulary, glossary). Returns a new object. */
export function plainNamesDeep<T>(v: T): T {
  if (typeof v === 'string') return plainNames(v) as unknown as T;
  if (Array.isArray(v)) return v.map((x) => plainNamesDeep(x)) as unknown as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = KEEP.has(k) ? x : plainNamesDeep(x);
    return o as T;
  }
  return v;
}
