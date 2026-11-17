#!/usr/bin/env node
/**
 * Explanation rules the type checker cannot see (spec docs/ux-redesign.md 5.2).
 *
 *   npm run tips:check            redesign code fails, legacy code warns
 *   npm run tips:check -- --strict   legacy code fails too (use on files a package adopts)
 *   node scripts/tips-check.mjs --src <dir>   another source tree (VIN Oracle)
 *
 * Fails on:
 *   1. a native `title=` attribute on an HTML/SVG element. Hover-only text: no touch, no
 *      keyboard, no screen reader. Use <InfoTip> (the SVG <title> ELEMENT is fine).
 *   2. a <Num> without `explain=`. Every number explains itself. (The type makes `explain`
 *      required, so tsc catches it too; this catches a spread that hides it.)
 *   3. an <input>, <select> or <textarea> that is not inside a <Field> in the same file.
 *      A component that renders the raw control for a caller's <Field> (NumberInput,
 *      Segmented) carries the pragma  `tips-check: field-inside`  in a comment.
 *      <input type="hidden"> is exempt.
 *
 * 4. a direct `localStorage` / `sessionStorage` anywhere but kit/storage.ts (one wrapper,
 *      one try/catch, one vp.* key set; the session is a cookie and never in storage).
 *
 * Redesign code (kit/**, auth/**, shell/**, i18n/**, features/{car,carmodel,market,signals}/**,
 * features/learn/** except ModelGuide.tsx) is held to these now; everything else is legacy
 * until a stage-B package adopts it, and only warns unless --strict.
 * Runs on the host only (spec 11.1).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const argv = process.argv.slice(2);
const STRICT = argv.includes('--strict');
const si = argv.indexOf('--src');
const SRC = resolve(si >= 0 && argv[si + 1] ? argv[si + 1] : new URL('../src', import.meta.url).pathname);
const rel = (p) => relative(SRC, p);

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(SRC).filter((f) => f.endsWith('.tsx'));
const REDESIGN = /^(kit|auth|shell|i18n)\/|^features\/(car|carmodel|market|signals)\/|^features\/learn\/(?!ModelGuide\.tsx)/;

/** Strip comments, keeping offsets (replaced by spaces) so line numbers stay right. */
function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
          .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p) => p + ' '.repeat(m.length - p.length));
}

/**
 * Every JSX opening tag: { name, attrs, start, selfClosing }. A tag starts at `<Name` where
 * the previous non-space character cannot end an expression (so `a < b` and `Map<K, V>`
 * are skipped). Attributes are scanned with brace / string depth, so `onClick={() => a > b}`
 * does not end the tag early.
 */
function openTags(src) {
  const out = [];
  const re = /<([A-Za-z][\w.]*)(?=[\s/>])/g;
  let m;
  while ((m = re.exec(src))) {
    // `Map<K` / `useState<T>` / `f()<x`: an identifier glued to `<` is a generic or a
    // comparison, never JSX. With a space before it, it is treated as a tag.
    const prev = src[m.index - 1] ?? '';
    if (/[\w)\]]/.test(prev)) continue;
    let i = m.index + m[0].length, depth = 0, quote = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const attrs = src.slice(m.index + m[0].length, i);
    out.push({ name: m[1], attrs, start: m.index, selfClosing: attrs.trimEnd().endsWith('/') });
    re.lastIndex = i;
  }
  return out;
}

/** Attribute names at brace depth 0 (so props inside nested JSX/objects are not counted). */
function topLevelAttrs(attrs) {
  const names = [];
  let depth = 0, quote = null, buf = '';
  for (let i = 0; i < attrs.length; i++) {
    const c = attrs[i];
    if (quote) { if (c === '\\') { i++; continue; } if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') { depth--; continue; }
    if (depth === 0) buf += c; else buf += ' ';
  }
  for (const m of buf.matchAll(/(?:^|\s)([A-Za-z_][\w-]*)(?==|\s|$|\/)/g)) names.push(m[1]);
  return { names, spread: /\{\s*\.\.\./.test(attrs) };
}

const lineOf = (src, pos) => src.slice(0, pos).split('\n').length;
const problems = [];

for (const f of files) {
  const raw = readFileSync(f, 'utf8');
  const src = stripComments(raw);
  const redesign = REDESIGN.test(rel(f));
  const sev = redesign || STRICT ? 'ERROR' : 'WARN';
  const fieldInside = /tips-check:\s*field-inside/.test(raw);
  const tags = openTags(src);

  const fieldOpens = tags.filter((t) => t.name === 'Field' && !t.selfClosing).map((t) => t.start);
  const fieldCloses = [...src.matchAll(/<\/Field\s*>/g)].map((m) => m.index);
  const insideField = (pos) => fieldOpens.filter((p) => p < pos).length > fieldCloses.filter((p) => p < pos).length;

  for (const t of tags) {
    const { names, spread } = topLevelAttrs(t.attrs);
    const line = lineOf(src, t.start);
    if (/^[a-z]/.test(t.name) && names.includes('title')) {
      problems.push([sev, f, line, `native title= on <${t.name}>: use <InfoTip> (hover-only text reaches no one on touch)`]);
    }
    if (t.name === 'Num' && !names.includes('explain') && !spread) {
      problems.push([sev, f, line, '<Num> without explain=: every number explains itself']);
    }
    if (['input', 'select', 'textarea'].includes(t.name) && !fieldInside && !insideField(t.start)) {
      if (/type\s*=\s*["']hidden["']/.test(t.attrs)) continue;
      problems.push([sev, f, line, `<${t.name}> outside a <Field>: every control has a label, a hint and a tip`]);
    }
  }
}

// 4. Browser storage is touched in ONE file, kit/storage.ts: every read and write inside try/catch,
// one key set (vp.*), and the session never in it. Looks at every .ts and
// .tsx under src, not only the .tsx files above; comments are ignored.
for (const f of walk(SRC).filter((p) => /\.tsx?$/.test(p))) {
  if (rel(f) === 'kit/storage.ts') continue;
  const code = stripComments(readFileSync(f, 'utf8'));
  for (const m of code.matchAll(/\b(localStorage|sessionStorage)\b/g)) {
    problems.push(['ERROR', f, lineOf(code, m.index), `direct ${m[1]}: use kit/storage (one try/catch wrapper, one vp.* key set)`]);
  }
}

const errors = problems.filter((p) => p[0] === 'ERROR');
const warns = problems.filter((p) => p[0] === 'WARN');
const show = (list, head) => {
  if (!list.length) return;
  console.log(head);
  for (const [, f, line, msg] of list) console.log(`  ${rel(f)}:${line}  ${msg}`);
  console.log('');
};
console.log(`\nExplanation rules: ${files.length} files checked${STRICT ? ' (strict)' : ''}.\n`);
show(errors, `ERROR ${errors.length} problem(s):`);
show(warns, `WARN ${warns.length} problem(s) in legacy files (fail with --strict; fix when a package adopts the file):`);
if (errors.length) { console.log('FAILED.\n'); process.exit(1); }
console.log('No errors.\n');
