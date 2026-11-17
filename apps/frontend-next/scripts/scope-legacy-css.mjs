#!/usr/bin/env node
/**
 * Put vin-central's stylesheet under a `.vc-legacy` scope (plan section 6 "Design
 * system merge").
 *
 * vin-central's screens survive as modules, ported screen by screen. Their CSS is written
 * for a page of their own (`body`, `.card`, `:root` tokens), so dropped into the unified app
 * as it is, it would restyle the Lab shell. This tool rewrites it so that every rule can only
 * affect a subtree that carries the class `vc-legacy`:
 *
 *   .card { ... }                              ->  .vc-legacy .card { ... }
 *   body { ... }          html { ... }         ->  .vc-legacy { ... }  (the scope element stands in for the page)
 *   [data-theme='dark'] .card                  ->  :root[data-theme='dark'] .vc-legacy .card
 *   :root[data-lang='ka'] .x                   ->  :root:lang(ka) .vc-legacy .x
 *   :root { --bg: ...; }  (a token block)      ->  dropped: the tokens come from src/legacy/vc-alias.css,
 *                                                 which maps the 29 colour, shape and shadow tokens onto
 *                                                 the Lab's, so dark mode and the shared palette apply
 *   @media / @supports { rules }               ->  the same, scoped inside
 *   @font-face, @keyframes, @page              ->  kept as they are (global by nature; names are vc-*)
 *   @import                                    ->  dropped (reported)
 *
 * Usage (host only):
 *   node scripts/scope-legacy-css.mjs <in.css> [--out <out.css>] [--scope .vc-legacy] [--report]
 * Library: `import { scopeCss } from './scope-legacy-css.mjs'` -> { css, report }.
 *
 * The scoper is a small tokenizer, not a regex over text: comments, strings, parentheses and
 * brackets are respected, so `a:not(.b, .c)` and `[data-x='a,b']` are not split at their commas.
 */
import { readFileSync, writeFileSync } from 'node:fs';

export const DEFAULT_SCOPE = '.vc-legacy';

/** Remove /* ... *\/ comments (outside strings). */
export function stripComments(css) {
  let out = '', i = 0, q = null;
  while (i < css.length) {
    const c = css[i];
    if (q) { out += c; if (c === '\\') { out += css[i + 1] ?? ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'") { q = c; out += c; i++; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? css.length : e + 2; continue; }
    out += c; i++;
  }
  return out;
}

/** Split `s` at top-level occurrences of `sep` (not inside (), [], {} or a string). */
export function splitTop(s, sep = ',') {
  const parts = []; let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') { cur += s[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    if (c === sep && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

/**
 * Parse a stylesheet into a list of nodes:
 *   { kind: 'rule', selector, body }                    a style rule; body is the text between the braces
 *   { kind: 'at', name, prelude, block: Node[] | string | null }   an at-rule; `block` is parsed rules for
 *       @media/@supports/@layer/@container, raw text for @font-face/@keyframes/@page, null for @import/@charset
 */
export function parse(css) {
  const src = stripComments(css);
  let i = 0;
  function readBlock() { // at '{': returns the text inside the matching '}' and moves past it
    let depth = 0, q = null, start = i + 1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { const body = src.slice(start, i); i++; return body; } }
    }
    return src.slice(start);
  }
  function readNodes() {
    const nodes = [];
    for (;;) {
      // the prelude runs to the next top-level '{' or ';'
      let q = null, depth = 0, p = i;
      for (; p < src.length; p++) {
        const c = src[p];
        if (q) { if (c === '\\') { p++; continue; } if (c === q) q = null; continue; }
        if (c === '"' || c === "'") { q = c; continue; }
        if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') depth--;
        else if ((c === '{' || c === ';') && depth === 0) break;
      }
      const prelude = src.slice(i, p).trim();
      if (p >= src.length) { if (prelude) nodes.push({ kind: 'junk', text: prelude }); break; }
      if (src[p] === ';') { i = p + 1; if (prelude) nodes.push({ kind: 'at', name: (/^@([\w-]+)/.exec(prelude) ?? [])[1] ?? '', prelude, block: null }); continue; }
      i = p; // at '{'
      const body = readBlock();
      if (prelude.startsWith('@')) {
        const name = /^@([\w-]+)/.exec(prelude)[1].toLowerCase();
        const nested = ['media', 'supports', 'layer', 'container', 'document'].includes(name);
        nodes.push({ kind: 'at', name, prelude, block: nested ? parse(body) : body });
      } else {
        nodes.push({ kind: 'rule', selector: prelude, body });
      }
    }
    return nodes;
  }
  return readNodes();
}

const ROOT = /^(?::root|html)\b/;

/** True when every declaration in a rule body is a custom property (`--x: ...`). */
export function onlyCustomProps(body) {
  const decls = splitTop(body, ';').map((d) => d.trim()).filter(Boolean);
  return decls.length > 0 && decls.every((d) => d.startsWith('--'));
}

/**
 * Scope one selector (no commas). Returns { selector } or { drop: reason } when it cannot be scoped
 * (a bare `html`, or an `html`-only attribute selector).
 */
export function scopeSelector(sel, scope = DEFAULT_SCOPE) {
  let s = sel.trim();
  if (!s) return { drop: 'empty' };
  if (s.includes(scope)) return { selector: s };                      // already scoped: leave it
  // vin-central keeps the language in data-lang; the unified app sets <html lang>.
  s = s.replace(/(:root|html)\[data-lang=(['"]?)(\w+)\2\]/g, '$1:lang($3)');
  // `[data-theme='dark'] body` / `[data-theme='dark'] .card`: the attribute lives on <html>.
  const theme = /^(\[data-theme=(?:'[^']*'|"[^"]*")\])\s*(.*)$/.exec(s);
  if (theme) s = ':root' + theme[1] + (theme[2] ? ' ' + theme[2] : '');
  if (ROOT.test(s)) {
    // `:root...` and `html...` carry global state (theme, lang); what follows is the scoped part.
    const m = /^((?::root|html)(?:\[[^\]]*\]|:[\w-]+(?:\([^)]*\))?)*)\s*(.*)$/.exec(s);
    const head = m[1].startsWith('html') ? ':root' + m[1].slice(4) : m[1];
    const rest = m[2];
    if (!rest) return { selector: head === ':root' ? scope : `${head} ${scope}` , note: 'root-state' };
    return { selector: `${head} ${scopeTail(rest, scope)}` };
  }
  return { selector: scopeTail(s, scope) };
}

function scopeTail(s, scope) {
  // `body` is the scope element itself
  if (/^body\b/.test(s)) return (scope + s.slice(4)).trim();
  if (s === '*' || s.startsWith('*')) return `${scope} ${s}`;
  return `${scope} ${s}`;
}

/** Scope a list of nodes; `report` collects what was dropped or left global. */
function scopeNodes(nodes, scope, report) {
  const out = [];
  for (const n of nodes) {
    if (n.kind === 'junk') { report.junk.push(n.text.slice(0, 60)); continue; }
    if (n.kind === 'at') {
      if (n.block === null) {
        if (n.name === 'import' || n.name === 'charset') { report.droppedAt.push(n.prelude); continue; }
        out.push(`${n.prelude};`); continue;
      }
      if (Array.isArray(n.block)) { out.push(`${n.prelude} {\n${scopeNodes(n.block, scope, report)}\n}`); continue; }
      report.globalAt.push(n.prelude.slice(0, 60));
      out.push(`${n.prelude} {${n.block}}`);
      continue;
    }
    // a style rule
    const sels = splitTop(n.selector).map((x) => x.trim()).filter(Boolean);
    const keep = [];
    for (const sel of sels) {
      const r = scopeSelector(sel, scope);
      if (r.drop) { report.droppedSelectors.push(sel); continue; }
      keep.push(r.selector);
    }
    if (!keep.length) continue;
    // a token block (`:root { --x: ... }`): the tokens are mapped in vc-alias.css, not copied
    if (sels.every((x) => ROOT.test(x) && !/\s/.test(x.replace(/\[[^\]]*\]|\([^)]*\)/g, ''))) && onlyCustomProps(n.body)) {
      report.tokenBlocks.push(n.selector.trim()); continue;
    }
    out.push(`${[...new Set(keep)].join(',\n')} {${n.body}}`);
    report.rules++;
  }
  return out.join('\n');
}

/** Scope a whole stylesheet. Returns { css, report }. */
export function scopeCss(css, scope = DEFAULT_SCOPE) {
  const report = { rules: 0, tokenBlocks: [], droppedAt: [], droppedSelectors: [], globalAt: [], junk: [] };
  const nodes = parse(css);
  return { css: scopeNodes(nodes, scope, report) + '\n', report };
}

/**
 * Self-check on a scoped stylesheet: every selector of every style rule (outside the kept-global
 * at-rules) must contain the scope or be a `:root...` state selector followed by it. Returns the
 * offending selectors (empty = fine).
 */
export function unscopedSelectors(scopedCss, scope = DEFAULT_SCOPE) {
  const bad = [];
  function walk(nodes) {
    for (const n of nodes) {
      if (n.kind === 'at' && Array.isArray(n.block)) walk(n.block);
      if (n.kind !== 'rule') continue;
      for (const s of splitTop(n.selector)) if (!s.includes(scope)) bad.push(s.trim());
    }
  }
  walk(parse(scopedCss));
  return bad;
}

// ---- CLI -------------------------------------------------------------------------------------------------
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const argv = process.argv.slice(2);
  const input = argv.find((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--out' && argv[argv.indexOf(a) - 1] !== '--scope');
  const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  if (!input) { console.error('usage: scope-legacy-css.mjs <in.css> [--out out.css] [--scope .vc-legacy] [--report]'); process.exit(2); }
  const scope = arg('--scope', DEFAULT_SCOPE);
  const { css, report } = scopeCss(readFileSync(input, 'utf8'), scope);
  const out = arg('--out', null);
  if (out) writeFileSync(out, css); else if (!argv.includes('--report')) process.stdout.write(css);
  const bad = unscopedSelectors(css, scope);
  console.error(`scoped ${report.rules} rule(s) under ${scope}; ${report.tokenBlocks.length} token block(s) dropped; `
    + `${report.droppedSelectors.length} selector(s) dropped; ${report.globalAt.length} global at-rule(s) kept; ${bad.length} unscoped selector(s)`);
  if (argv.includes('--report')) {
    for (const k of ['tokenBlocks', 'droppedAt', 'droppedSelectors', 'globalAt', 'junk']) {
      if (report[k].length) console.error(`${k}:\n  ` + report[k].join('\n  '));
    }
  }
  if (bad.length) { console.error('UNSCOPED:\n  ' + bad.join('\n  ')); process.exit(1); }
}
