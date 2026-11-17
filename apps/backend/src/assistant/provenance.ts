/**
 * "Every number in an answer must come from a tool result", checked after the answer: each number the answer states
 * is looked for in what the engine actually read this question (tool results), the user's own words and the earlier turns.
 * A number that matches none of them, allowing for ordinary rounding and for percentages written as fractions, is reported:
 * the chat page shows a notice under the answer, the audit row lists it, and the eval fails the case.
 *
 * Not checked: small whole numbers up to 12 (counts, list positions, "4 months" of a horizon the tool states in words), and the
 * digits inside VINs, ids, dates written with dashes and links (they are part of a token, not a stated quantity).
 */

const NUM_IN_ANSWER = /(?<![\w./#-])[-−]?\$?(?:\d{1,3}(?:[,  ]\d{3})+|\d+)(?:\.\d+)?(?:\s?%)?(?![\w/-]|\.\d)/g;
const NUM_IN_SOURCE = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi;

export function parseAnswerNumber(raw: string): { value: number; unit: number; percent: boolean } | null {
  const percent = /%\s*$/.test(raw);
  const s = raw.replace(/[$%\s,  ]/g, '').replace('−', '-');
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  const dec = s.includes('.') ? s.split('.')[1].length : 0;
  let unit = Math.pow(10, -dec);
  if (!dec) {
    const z = /0+$/.exec(s.replace(/^-/, ''))?.[0].length ?? 0;
    // "6,400" may be 6,437 rounded to hundreds; "2,000,000" to millions. Keep at least one significant digit.
    const digits = s.replace(/^-/, '').length;
    unit = Math.pow(10, Math.min(z, Math.max(0, digits - 1)));
  }
  return { value, unit, percent };
}

/**
 * Every number written in the source texts (JSON of tool results, the question, earlier turns): read once with comma groups
 * removed ("6,437" in a question) and once as written. The second reading keeps the numbers of a JSON array, where
 * "[683.3,668.4]" or "[655,638]" would otherwise be glued into one number by the comma-group rule and a correctly copied
 * figure would be reported as untraced.
 */
export function sourceNumbers(sources: readonly string[]): number[] {
  const out: number[] = [];
  for (const src of sources) {
    const grouped = src.replace(/(\d),(?=\d{3}\b)/g, '$1');
    for (const text of grouped === src ? [src] : [grouped, src]) {
      for (const m of text.match(NUM_IN_SOURCE) ?? []) {
        const n = Number(m);
        if (Number.isFinite(n)) out.push(n);
      }
    }
  }
  return out;
}

function matches(a: { value: number; unit: number; percent: boolean }, xs: readonly number[]): boolean {
  const tol = a.unit / 2 + 1e-9;
  const abs = Math.abs(a.value);
  for (const x of xs) {
    const ax = Math.abs(x);
    if (Math.abs(abs - ax) <= tol) return true;
    if (a.percent && Math.abs(abs - ax * 100) <= tol) return true;
    // A share written as a percentage in the source but as a fraction in the answer is rare; the other way round is covered above.
  }
  return false;
}

/** The numbers of `answer` that no source supports (as written in the answer, de-duplicated, at most 20). */
export function untracedNumbers(answer: string, sources: readonly string[]): string[] {
  // Links, VINs and dates are tokens, not stated quantities.
  const text = answer
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi, ' ')
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ');
  const xs = sourceNumbers(sources);
  const out: string[] = [];
  for (const raw of text.match(NUM_IN_ANSWER) ?? []) {
    const a = parseAnswerNumber(raw.trim());
    if (!a) continue;
    if (!a.percent && Number.isInteger(a.value) && Math.abs(a.value) <= 12 && !raw.includes('$')) continue;
    if (matches(a, xs)) continue;
    const shown = raw.trim();
    if (!out.includes(shown)) out.push(shown);
    if (out.length >= 20) break;
  }
  return out;
}
