#!/usr/bin/env node
/**
 * What the Georgian dictionaries are still missing, and what in them is wrong.
 *
 * Keying translations on the English sentence has one real weakness: change the English and
 * its translation silently stops matching. This walks the source, pulls out the strings that
 * reach a reader, and lists the ones no dictionary has.
 *
 *   npm run i18n:check                       Demand Lab (src/, lib/ka.ts + i18n/ka/*.ts)
 *   node <dl>/scripts/i18n-check.mjs --src src \
 *        --dict ../../vin-demand-lab/frontend/src/i18n/ka/shared.ts \
 *        --dict ../../vin-demand-lab/frontend/src/i18n/ka/car.ts \
 *        --dict src/i18n/ka.oracle.ts      VIN Oracle (paths relative to the cwd)
 *
 * It runs on the host only (spec 11.1). Exit 1 on any ERROR below; WARN lines do not fail.
 *
 * ERROR  a keyed string with no entry in any dictionary
 * ERROR  a template literal in a translated prop (it can never match a key)
 * ERROR  3+ words of bare JSX prose not wrapped in t()                  (everywhere)
 * ERROR  2+ words of bare JSX prose not wrapped in t()                  (redesign code*)
 * ERROR  a file with reader-facing label:/hint: strings that never calls t() (redesign code*)
 * ERROR  the same key in two package dictionaries (legacy excluded)
 * ERROR  `}-` or `)-` in a package dictionary value: a case suffix glued after a name (9.2)
 * WARN   the same checks in legacy code / lib/ka.ts (WP11 cleans those in stage D)
 * INFO   every package key that overrides a legacy key (only 8.3 terminology fixes may)
 *
 * ERROR  a retired Georgian word in a package dictionary value (docs/ka-terms-binding.md section 4;
 * WARN in the legacy dictionary)
 *
 * (*) redesign code: kit/**, auth/**, shell/**, i18n/**, features/{car,carmodel,market,signals}/**,
 *     features/learn/** except ModelGuide.tsx. Everything else is legacy until stage B moves it.
 *
 * Mark a block of string constants that are passed to t() through a variable with
 *   /* i18n:keys *\/ ... /* i18n:end *\/
 * and every single-quoted string with a letter in it inside the block is treated as a key.
 *
 * Ported screens (a file that imports legacy/vc): only their calls of the app's own t()/tp() are read, and their
 * i18n:keys blocks (fefix1; see "ported screens" below). Their inline `ka ? '…' : '…'` pairs carry their own Georgian.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

// ---- arguments
const argv = process.argv.slice(2);
const arg = (name) => {
  const out = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1]) out.push(argv[++i]);
  return out;
};
const HERE = new URL('..', import.meta.url).pathname;
const SRC = resolve(arg('--src')[0] ?? join(HERE, 'src'));
let DICTS = arg('--dict').map((p) => resolve(p));
if (!DICTS.length) {
  DICTS = [join(SRC, 'lib/ka.ts')];
  const kaDir = join(SRC, 'i18n/ka');
  if (existsSync(kaDir)) {
    for (const f of readdirSync(kaDir).sort()) {
      if (f.endsWith('.ts') && f !== 'legacy.ts') DICTS.push(join(kaDir, f));
    }
  }
  // Feature folders bring their own: src/features/<name>/i18n/<name>.ka.ts (merged at runtime
  // by src/i18n/index.ts through import.meta.glob).
  const featDir = join(SRC, 'features');
  if (existsSync(featDir)) {
    for (const d of readdirSync(featDir).sort()) {
      const dir = join(featDir, d, 'i18n');
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).sort()) if (f.endsWith('.ka.ts')) DICTS.push(join(dir, f));
    }
  }
}
const isLegacyDict = (p) => p.endsWith('lib/ka.ts');
const rel = (p) => relative(SRC, p) || p;

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const dictSet = new Set(DICTS);
const files = walk(SRC).filter((f) => ['.tsx', '.ts'].includes(extname(f)))
  .filter((f) => !dictSet.has(f) && !f.endsWith('i18n.tsx') && !f.includes('/i18n/ka/')
                 && !f.endsWith('/kit/i18n/index.tsx') && !f.endsWith('.d.ts')
                 && !/\/features\/[^/]+\/i18n\/[^/]+\.ka\.ts$/.test(f)
                 && !f.includes('/legacy/vc/') && !readFileSync(f, 'utf8').includes('/legacy/vc/'));

const REDESIGN = /^(kit|auth|shell|i18n)\/|^features\/(car|carmodel|market|signals)\/|^features\/learn\/(?!ModelGuide\.tsx)/;
const isRedesign = (f) => REDESIGN.test(rel(f));

/** Which package dictionary a source file's strings belong in (spec 9.1, 11.2). */
function ownerDict(f) {
  const r = rel(f);
  if (/^auth\//.test(r) || /^kit\/ui\/(JobPending|ApiProblem|Toast|DataTable|Lightbox)/.test(r) || /^shell\/(UserMenu|menu)/.test(r)) return 'i18n/ka/auth.ts';
  if (/^kit\//.test(r) || /^ui\/(Card|Section|MethodNote|Legend|Tooltip|FlagList)/.test(r)) return 'i18n/ka/shared.ts';
  const feat = /^features\/([^/]+)\//.exec(r);
  if (feat && existsSync(join(SRC, 'features', feat[1], 'i18n', `${feat[1]}.ka.ts`))) return `features/${feat[1]}/i18n/${feat[1]}.ka.ts`;
  if (/^(shell\/|App\.tsx|main\.tsx|ui\/LangToggle)/.test(r)) return 'i18n/ka/shell.ts';
  if (/^features\/(car|vinprice)\//.test(r)) return 'i18n/ka/car.ts';
  if (/^(features\/(carmodel|unit|price|decide)\/|ui\/(SurvivalChart|CarPicker)|lib\/car)/.test(r)) return 'i18n/ka/carmodel.ts';
  if (/^(features\/(market|volume|compare|simulate|explain)\/|ui\/(ReplayChart|PathFan|HorizonChart|RolloutStrip)|lib\/words)/.test(r)) return 'i18n/ka/market.ts';
  if (/^(features\/(signals|emerging)\/|ui\/(DetectorStrip|SignalBadge))/.test(r)) return 'i18n/ka/signals.ts';
  if (/^features\/(learn|ai)\//.test(r)) return 'i18n/ka/learn.ts';
  // Another app (--dict given): its own dictionary is the last one listed.
  return arg('--dict').length ? rel(DICTS[DICTS.length - 1]) : 'lib/ka.ts (legacy)';
}

// ---- dictionaries
const STRQ = String.raw`'((?:[^'\\]|\\.)*)'`;
const ENTRY = new RegExp(String.raw`^\s*${STRQ}\s*:\s*${STRQ}`, 'gm');
const unq = (s) => s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
const norm = (s) => s.replace(/\s+/g, ' ').trim();

const dicts = DICTS.filter(existsSync).map((p) => {
  const src = readFileSync(p, 'utf8');
  const entries = new Map();
  for (const m of src.matchAll(ENTRY)) entries.set(norm(unq(m[1])), unq(m[2]));
  return { path: p, legacy: isLegacyDict(p), entries };
});
const missingDicts = DICTS.filter((p) => !existsSync(p));
const have = new Set(dicts.flatMap((d) => [...d.entries.keys()]));

// ---- keyed strings in the source
const STR = String.raw`'(?:[^'\\]|\\.)*'`;
const CONCAT = String.raw`(?:${STR}\s*\+\s*)*${STR}`;
const PROPS = 'title|note|lede|label|hint|kicker|summary|what';
const PATTERNS = [
  new RegExp(String.raw`\bt\(\s*(${CONCAT})`, 'g'),
  new RegExp(String.raw`\btp\(\s*(${CONCAT})`, 'g'),
  new RegExp(String.raw`(?:${PROPS})=\{\s*(${CONCAT})\s*\}`, 'g'),
  new RegExp(String.raw`(?:${PROPS})=("(?:[^"\\]|\\.){4,}")`, 'g'),
  // Object fields that carry reader-facing prose, passed through t() by the component.
  new RegExp(String.raw`(?:label|hint|lede|learns|good|bad|cost|kicker):\s*(${CONCAT})`, 'g'),
];
const ARRAY_PROP = new RegExp(String.raw`(?:reasons|steps)=\{\[([^\]]*)\]\}`, 'g');
const TEMPLATE = new RegExp(String.raw`(?:${PROPS}|reasons)=\{\`([^\`]{12,})\`\}`, 'g');

const joinKey = (raw) => norm(unq(raw.replace(/'\s*\+\s*'/g, '').replace(/"\s*\+\s*"/g, '')
  .replace(/^['"]|['"]$/g, '')));
const keep = (k) => k.length > 3 && /[A-Za-z]/.test(k) && !/^[\d\s%$.,-]+$/.test(k);

const found = new Map();   // key -> first file
const templates = [];
const unwrapped = [];      // [text, file, severity]
const silentFiles = [];    // [file, example, severity]

for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const add = (k) => { if (keep(k) && !found.has(k)) found.set(k, f); };
  for (const re of PATTERNS) for (const m of src.matchAll(re)) add(joinKey(m[1]));
  for (const m of src.matchAll(ARRAY_PROP)) for (const s of m[1].matchAll(new RegExp(STR, 'g'))) add(joinKey(s[0]));
  for (const block of src.matchAll(/\/\*\s*i18n:keys\s*\*\/([\s\S]*?)\/\*\s*i18n:end\s*\*\//g)) {
    const body = block[1].replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    // Object keys (`'GPU host': ...`) are lookups, not text: skip a string followed by a colon.
    for (const s of body.matchAll(new RegExp(STR, 'g'))) {
      if (/^\s*:/.test(body.slice(s.index + s[0].length))) continue;
      add(joinKey(s[0]));
    }
  }
  for (const m of src.matchAll(TEMPLATE)) {
    if (m[1].includes('${')) templates.push([norm(m[1]), f]);
  }

  // Reader-facing object strings in a file that never translates anything.
  const translates = /\buse(T|Tp|Tx)\b|\btp?\(|\.tp?\(/.test(src);
  const prose = src.match(/(?:label|hint):\s*'([A-Za-z][^']{6,})'/);
  if (!translates && prose) silentFiles.push([f, prose[1], isRedesign(f) ? 'ERROR' : 'WARN']);

  // Bare JSX text.
  if (!f.endsWith('.tsx')) continue;
  const body = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\bt\(\s*(?:'[^']*'\s*\+?\s*)+\)/g, 'T()');
  for (const m of body.matchAll(/>\s*([A-Za-z][^<>{}]*?)\s*</g)) {
    const txt = norm(m[1]);
    if (/[;=`\[\]]|\bconst\b|\breturn\b|=>|&&|\|\|/.test(txt)) continue;
    const tokens = txt.split(/\s+/);
    const words = tokens.filter((w) => /^[A-Za-z][a-z']*[.,…:!?]?$/.test(w));
    if (words.length >= 3) unwrapped.push([txt, f, 'ERROR']);
    else if (words.length === 2 && tokens.length === 2) unwrapped.push([txt, f, isRedesign(f) ? 'ERROR' : 'WARN']);
    else if (words.length === 1 && tokens.length === 1 && /…$/.test(txt)) {
      unwrapped.push([txt, f, isRedesign(f) ? 'ERROR' : 'WARN']);
    }
  }
}

// ---- ported screens (fefix1)
// A file that imports from legacy/vc is skipped above: it mostly speaks through vin-central's own [en, ka] tables and
// inline `ka ? '…' : '…'` pairs, which carry their Georgian with them. But many ported screens (the admin area, the
// report, the vehicles page) ALSO call the app's t()/tp(), and a key missing from the dictionary there is English on a
// Georgian page that nothing reported ('Loading…' and 'Saving…' were). Here only the calls are read that provably go
// through the app's i18n: the functions bound to kit/i18n's (or lib/i18n's) useT / useTp / useTx in that file, under
// whatever name, plus the file's i18n:keys blocks. vin-central's own `t('heroTitle')` (legacy/vc/ui/strings) is a
// different function and is left alone.
const KIT_I18N_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'[^']*\/(?:kit|lib)\/i18n'/g;
const portedFiles = walk(SRC).filter((f) => ['.tsx', '.ts'].includes(extname(f)) && !files.includes(f) && !dictSet.has(f)
  && !f.includes('/i18n/') && !f.endsWith('.d.ts') && !f.endsWith('i18n.tsx'));
let portedCount = 0;
for (const f of portedFiles) {
  const src = readFileSync(f, 'utf8');
  const hooks = new Set();
  for (const m of src.matchAll(KIT_I18N_IMPORT)) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig === 'useT' || orig === 'useTp' || orig === 'useTx') hooks.add(alias ?? orig);
    }
  }
  if (!hooks.size) continue;
  portedCount++;
  const add = (k) => { if (keep(k) && !found.has(k)) found.set(k, f); };
  // The same name can be bound to the app's hook in one component and to vin-central's in another (`const t = useT()`
  // twice in one file). Such a name is read only for keys that are sentences, never for vin-central's camelCase ids.
  const bound = new Map();   // name -> the hooks it is assigned from in this file
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*(\w+)\(\s*\)/g)) {
    if (!bound.has(m[1])) bound.set(m[1], new Set());
    bound.get(m[1]).add(m[2]);
  }
  for (const [fn, hs] of bound) {
    if (![...hs].some((h) => hooks.has(h))) continue;
    const amb = [...hs].some((h) => !hooks.has(h));
    const ok = (k) => !amb || /[\s…?.!,:{]/.test(k);
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])${fn}\(\s*(${CONCAT})`, 'g'))) { const k = joinKey(m[1]); if (ok(k)) add(k); }
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])${fn}\.tp?\(\s*(${CONCAT})`, 'g'))) add(joinKey(m[1]));
  }
  // i18n:keys blocks; a value under key/id/tone/kind/name (an id or a proper name) is not prose.
  for (const block of src.matchAll(/\/\*\s*i18n:keys\s*\*\/([\s\S]*?)\/\*\s*i18n:end\s*\*\//g)) {
    const body = block[1].replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const s of body.matchAll(new RegExp(STR, 'g'))) {
      if (/^\s*:/.test(body.slice(s.index + s[0].length))) continue;
      if (/\b(?:key|id|tone|kind|name)\s*:\s*$/.test(body.slice(Math.max(0, s.index - 24), s.index))) continue;
      // a member of a string-literal union type ('ok' | 'warn' | 'bad') is a type, not text
      if (/\|\s*$/.test(body.slice(Math.max(0, s.index - 4), s.index)) || /^\s*\|/.test(body.slice(s.index + s[0].length))) continue;
      add(joinKey(s[0]));
    }
  }
}

// ---- dictionary health
const duplicates = [];   // [key, [files]]
const overrides = [];    // [key, file]
const glue = [];         // [key, value, file, severity]
const legacy = dicts.find((d) => d.legacy);
const seen = new Map();
for (const d of dicts) {
  for (const [k, v] of d.entries) {
    if (/\}-|\)-/.test(v)) glue.push([k, v, d.path, d.legacy ? 'WARN' : 'ERROR']);
    if (d.legacy) continue;
    if (legacy?.entries.has(k)) overrides.push([k, d.path]);
    if (seen.has(k)) duplicates.push([k, [seen.get(k), d.path]]);
    else seen.set(k, d.path);
  }
}

// ---- the ban list: retired Georgian words in a dictionary VALUE (docs/ka-terms-binding.md section 4).
// String values only, never comments (a comment may explain why a word is banned). The binding
// document's other rows depend on meaning, not spelling (a lone ტიპი, მოდელი said of a forecasting
// method, ვერდიქტი for the AI report, one სანდოობა for two things): a program cannot tell, so the
// native reader's sheet covers them. A hit in the legacy dictionary is a WARN, in any package
// dictionary an ERROR.
const BANNED = [
  ['ფსონ', 'a bid is შეთავაზება (T1); a wager is not an offer'],
  ['ბიდი', 'შეთავაზება (T1)'],
  ['ფასის ძრავი', 'ფასის ფორმულა (T8): ძრავი is also the car engine'],
  ['GPU სერვერი', 'ჩვენი სავარჯიშო კომპიუტერი (T27)'],
  ['რისკის რეზერვი', 'უსაფრთხოების მარაგი (T11)'],
  ['მარტივთან შედარებით', 'ბოლო თვის გამეორებასთან შედარებით (T30)'],
  ['ავტომობილ', 'მანქანა (R7)'],
];
const bans = [];         // [word, key, value, dictionary path, severity, use instead]
for (const d of dicts) {
  for (const [k, v] of d.entries) {
    const low = v.toLowerCase();
    for (const [w, instead] of BANNED) {
      if (low.includes(w.toLowerCase())) bans.push([w, k, v, d.path, d.legacy ? 'WARN' : 'ERROR', instead]);
    }
  }
}

// ---- report
const missing = [...found].filter(([k]) => !have.has(k));
const total = found.size + templates.length;
const done = found.size - missing.length;
const pct = total ? Math.round((done / total) * 100) : 100;
const errors = [];
const out = (s = '') => console.log(s);
const clip = (s, n = 104) => (s.length > n ? s.slice(0, n) + '…' : s);

out(`\nGeorgian coverage: ${done}/${total} keyed strings (${pct}%)`);
out(`dictionaries: ${dicts.map((d) => rel(d.path)).join(', ')}`);
out(`ported screens whose app t()/tp() keys are checked too: ${portedCount}`);
if (missingDicts.length) { out(`ERROR dictionary file not found: ${missingDicts.join(', ')}`); errors.push('dict'); }
out('');

if (missing.length) {
  errors.push('missing');
  out(`ERROR ${missing.length} string(s) with no Georgian, by the dictionary they belong in:\n`);
  const byDict = new Map();
  for (const [k, f] of missing) {
    const d = ownerDict(f);
    if (!byDict.has(d)) byDict.set(d, []);
    byDict.get(d).push([k, f]);
  }
  for (const [d, list] of byDict) {
    out(`  -> ${d}`);
    for (const [k, f] of list.slice(0, 120)) out(`     ${rel(f)}\n       '${clip(k, 110)}'`);
  }
  out('');
}
if (templates.length) {
  errors.push('templates');
  out(`ERROR ${templates.length} template literal(s) that CANNOT be translated as written.`);
  out("Rewrite with tp('... {x} ...', { x }) so there is a stable key:\n");
  for (const [k, f] of templates) out(`  ${rel(f)}\n    \`${clip(k)}\``);
  out('');
}
for (const sev of ['ERROR', 'WARN']) {
  const list = unwrapped.filter((u) => u[2] === sev);
  if (!list.length) continue;
  if (sev === 'ERROR') errors.push('unwrapped');
  out(`${sev} ${list.length} block(s) of JSX prose NOT wrapped in t(): these render in English whatever the dictionary says:\n`);
  for (const [txt, f] of list.slice(0, 80)) out(`  ${rel(f)}  [${ownerDict(f)}]\n    ${clip(txt, 100)}`);
  out('');
}
for (const sev of ['ERROR', 'WARN']) {
  const list = silentFiles.filter((s) => s[2] === sev);
  if (!list.length) continue;
  if (sev === 'ERROR') errors.push('silent');
  out(`${sev} ${list.length} file(s) with reader-facing label:/hint: strings that never call t():\n`);
  for (const [f, ex] of list) out(`  ${rel(f)}  [${ownerDict(f)}]\n    e.g. '${clip(ex, 90)}'`);
  out('');
}
if (duplicates.length) {
  errors.push('duplicates');
  out(`ERROR ${duplicates.length} key(s) in more than one package dictionary (a shared string goes in ka/shared.ts):\n`);
  for (const [k, fs] of duplicates) out(`  '${clip(k, 90)}'\n    ${fs.map(rel).join('  and  ')}`);
  out('');
}
for (const sev of ['ERROR', 'WARN']) {
  const list = glue.filter((g) => g[3] === sev);
  if (!list.length) continue;
  if (sev === 'ERROR') errors.push('glue');
  out(`${sev} ${list.length} Georgian value(s) with a case suffix glued after a name or number (\`}-\` / \`)-\`; spec 9.2):`);
  out('  write a label construction instead, e.g. "მეთოდი: {name}", "მარკა: {make}"\n');
  for (const [k, v, p] of list.slice(0, sev === 'WARN' ? 15 : 200)) out(`  ${rel(p)}  '${clip(k, 60)}'\n    ${clip(v, 100)}`);
  if (sev === 'WARN' && list.length > 15) out(`  ... and ${list.length - 15} more in the legacy dictionary (WP11, stage D)`);
  out('');
}
for (const sev of ['ERROR', 'WARN']) {
  const list = bans.filter((b) => b[4] === sev);
  if (!list.length) continue;
  if (sev === 'ERROR') errors.push('ban');
  out(`${sev} ${list.length} Georgian value(s) with a retired word (docs/ka-terms-binding.md section 4):\n`);
  for (const [w, k, v, p, , instead] of list.slice(0, sev === 'WARN' ? 15 : 200)) {
    out(`  ${rel(p)}  '${clip(k, 60)}'\n    contains "${w}" -> use ${instead}\n    ${clip(v, 100)}`);
  }
  if (sev === 'WARN' && list.length > 15) out(`  ... and ${list.length - 15} more in the legacy dictionary (WP11, stage D)`);
  out('');
}
if (overrides.length) {
  out(`INFO ${overrides.length} package key(s) override a legacy key (allowed only for the 8.3 terminology fixes):\n`);
  for (const [k, p] of overrides) out(`  ${rel(p)}  '${clip(k, 90)}'`);
  out('');
}

if (!errors.length) {
  out('No errors.\n');
  process.exit(0);
}
out(`FAILED: ${[...new Set(errors)].join(', ')}.`);
out('Add each missing string to the dictionary of the package that owns the file (shown above).\n');
process.exit(1);
