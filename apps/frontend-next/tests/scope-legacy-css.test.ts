import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error a plain ES module with no type declarations
import { scopeCss, scopeSelector, splitTop, stripComments, unscopedSelectors } from '../scripts/scope-legacy-css.mjs';

/** The .vc-legacy scoper (scripts/scope-legacy-css.mjs): it must never let a vin-central rule reach the Lab shell. */
const S = '.vc-legacy';
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('selectors', () => {
  it.each([
    ['.card', '.vc-legacy .card'],
    ['.a .b > .c', '.vc-legacy .a .b > .c'],
    ['button:hover', '.vc-legacy button:hover'],
    ['body', '.vc-legacy'],
    ['body.dark .x', '.vc-legacy.dark .x'],
    ['*', '.vc-legacy *'],
    ['*::before', '.vc-legacy *::before'],
    ["[data-theme='dark'] .card", ":root[data-theme='dark'] .vc-legacy .card"],
    ["[data-theme='dark'] body", ":root[data-theme='dark'] .vc-legacy"],
    [":root:not([data-theme='light']) .card", ":root:not([data-theme='light']) .vc-legacy .card"],
    [":root[data-theme='dark'] .spin", ":root[data-theme='dark'] .vc-legacy .spin"],
    [":root[data-lang='ka'] .ai-reason", ':root:lang(ka) .vc-legacy .ai-reason'],
    ["html[data-theme='dark'] .x", ":root[data-theme='dark'] .vc-legacy .x"],
    ['.a:not(.b, .c)', '.vc-legacy .a:not(.b, .c)'],
    ["[data-x='a,b']", ".vc-legacy [data-x='a,b']"],
    ['html', '.vc-legacy'],
    [':root', '.vc-legacy'],
  ])('%s -> %s', (from, to) => {
    expect(scopeSelector(from, S).selector).toBe(to);
  });

  it('leaves an already scoped selector alone', () => {
    expect(scopeSelector('.vc-legacy .x', S).selector).toBe('.vc-legacy .x');
  });

  it('splits a list only at top-level commas', () => {
    expect(splitTop(".a:not(.b, .c), [x='1,2'], .d").map((s: string) => s.trim())).toEqual([".a:not(.b, .c)", "[x='1,2']", '.d']);
  });
});

describe('stylesheets', () => {
  it('scopes rules, nested at-rules, and drops token blocks', () => {
    const css = `
      /* tokens: replaced by vc-alias.css */
      :root { --bg: #eceef6; --ink: #12141f; }
      @media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { --bg: #0b0c14; } }
      body { margin: 0; font: 14px sans-serif; }
      .card, .panel { border: 1px solid var(--line); }
      @media (max-width: 600px) { .card { padding: 4px; } body { font-size: 13px; } }
      @media (prefers-color-scheme: dark) { :root:not([data-theme='light']) .card { background: #111; } }
      @supports (display: grid) { .grid { display: grid; } }
      @font-face { font-family: 'IBM Plex Sans'; src: url(x.woff2); }
      @keyframes vc-rise { from { opacity: 0; } to { opacity: 1; } }
      @import url('other.css');
    `;
    const { css: out, report } = scopeCss(css, S);
    expect(report.tokenBlocks).toHaveLength(2);
    expect(report.droppedAt).toEqual(["@import url('other.css')"]);
    expect(report.globalAt.length).toBe(2);   // @font-face and @keyframes stay global
    expect(norm(out)).toContain('.vc-legacy { margin: 0; font: 14px sans-serif; }');
    expect(norm(out)).toContain('.vc-legacy .card, .vc-legacy .panel { border: 1px solid var(--line); }');
    expect(norm(out)).toContain('@media (max-width: 600px) { .vc-legacy .card { padding: 4px; } .vc-legacy { font-size: 13px; } }');
    expect(norm(out)).toContain(":root:not([data-theme='light']) .vc-legacy .card { background: #111; }");
    expect(norm(out)).toContain('@supports (display: grid) { .vc-legacy .grid { display: grid; } }');
    expect(norm(out)).toContain('@font-face {');
    expect(norm(out)).toContain('@keyframes vc-rise {');
    expect(norm(out)).not.toContain('--bg');
    expect(unscopedSelectors(out, S)).toEqual([]);
  });

  it('a comment containing braces or selectors changes nothing', () => {
    const { css } = scopeCss('/* .evil { color: red } */ .a { color: blue }', S);
    expect(norm(css)).toBe('.vc-legacy .a { color: blue }');
  });

  it('strings with braces and semicolons survive', () => {
    const { css } = scopeCss(`.a::after { content: "}{;"; color: red } .b { background: url("data:image/svg+xml;utf8,<svg/>") }`, S);
    expect(css).toContain('content: "}{;"');
    expect(css).toContain('url("data:image/svg+xml;utf8,<svg/>")');
    expect(unscopedSelectors(css, S)).toEqual([]);
  });

  it('strips comments but not look-alikes in strings', () => {
    expect(stripComments('a{content:"/* no */"} /* yes */ b{}')).toBe('a{content:"/* no */"}  b{}');
  });

  it('a :root rule with real declarations (not a token block) is kept, on the scope', () => {
    const { css } = scopeCss(':root { color-scheme: light; --x: 1; }', S);
    expect(norm(css)).toBe('.vc-legacy { color-scheme: light; --x: 1; }');
  });

  const OLD = fileURLToPath(new URL('../../frontend/src/styles.css', import.meta.url));
  it.skipIf(!existsSync(OLD))('scopes vin-central\'s whole stylesheet with no unscoped selector left', () => {
    const src = readFileSync(OLD, 'utf8');
    const { css, report } = scopeCss(src, S);
    expect(report.rules).toBeGreaterThan(200);
    expect(unscopedSelectors(css, S)).toEqual([]);
    expect(report.tokenBlocks.length).toBeGreaterThanOrEqual(4);   // light, dark (x3 forms), motion
    expect(css).not.toMatch(/^\s*body\s*[,{]/m);
    // no vin-central token declaration leaks out of a dropped block
    expect(css).not.toMatch(/--brand-wash\s*:\s*#/);
  });
});
