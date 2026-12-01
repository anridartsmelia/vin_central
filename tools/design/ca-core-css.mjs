#!/usr/bin/env node
/**
 * CA · Core design tokens (the Figma variable exports in design/ca-core/*.json) -> one CSS file of custom properties.
 *
 *   node tools/design/ca-core-css.mjs --scale compact|comfortable --emphasis neutral|brand --out <file.css> [--lang KA]
 *
 * Every token becomes --ca-<name with / as ->:
 *   Color       Light on :root; Dark under prefers-color-scheme: dark (unless data-theme="light") and on :root[data-theme="dark"]
 *   Emphasis    the chosen mode (Brand: red primary, Neutral: graphite primary), as references to the Color tokens, so the
 *               primary action follows the theme like everything else
 *   Scale       the chosen density: its Mobile mode on :root, its Desktop mode from 760px (only the values that differ)
 *   Typography  the chosen language mode: families with fallbacks, and the style names as font weights
 *   Primitives  space, radius, border width, stroke, motion (colours are used through the semantic Color tokens)
 * The output is generated: change the JSON (a new export from Figma) and run this again, never edit the CSS by hand.
 * Node built-ins only. It reads the JSON as data and runs nothing from it.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(root, 'design', 'ca-core');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const scale = arg('scale', 'compact').toLowerCase();
const emphasis = arg('emphasis', 'neutral').toLowerCase();
const lang = arg('lang', 'KA');
const out = arg('out');
if (!out || !['compact', 'comfortable'].includes(scale) || !['neutral', 'brand'].includes(emphasis)) {
  console.error('usage: ca-core-css.mjs --scale compact|comfortable --emphasis neutral|brand --out <file.css> [--lang KA]');
  process.exit(2);
}

const files = ['Primitives', 'Color', 'Emphasis', 'Scale', 'Typography'];
const raw = Object.fromEntries(files.map((f) => [f, readFileSync(join(SRC, `${f}.json`), 'utf8')]));
const col = Object.fromEntries(files.map((f) => [f, JSON.parse(raw[f])]));
const sha = createHash('sha256').update(files.map((f) => raw[f]).join('\u0000')).digest('hex').slice(0, 12);

const byId = new Map();
for (const c of Object.values(col)) for (const v of c.variables) byId.set(v.id, v);
const cssName = (n) => `--ca-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
const modeId = (c, name) => {
  const hit = Object.entries(c.modes).find(([, n]) => n.toLowerCase() === name.toLowerCase());
  if (!hit) throw new Error(`${c.name}: no mode "${name}" (has ${Object.values(c.modes).join(', ')})`);
  return hit[0];
};
const color = (c) => {
  const h = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return c.a !== undefined && c.a < 1
    ? `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${+c.a.toFixed(3)})`
    : `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
};
/** A number is a length in px, except the counts and the stroke widths, which stay plain numbers. */
const num = (name, n) => (/columns|stroke/.test(name) ? `${n}` : /duration/.test(name) ? `${n}ms` : `${n}px`);
const resolved = (v, m) => v.resolvedValuesByMode?.[m]?.resolvedValue;
const value = (v, m) => {
  const r = resolved(v, m);
  if (r && typeof r === 'object' && 'r' in r) return color(r);
  if (typeof r === 'number') return num(v.name, r);
  return String(r);
};
const block = (sel, lines, indent = '') =>
  `${indent}${sel} {\n${lines.map((l) => `${indent}  ${l}`).join('\n')}\n${indent}}\n`;

// ---- Color: light and dark
const C = col.Color;
const light = C.variables.map((v) => `${cssName(v.name)}: ${value(v, modeId(C, 'Light'))};`);
const dark = C.variables.map((v) => `${cssName(v.name)}: ${value(v, modeId(C, 'Dark'))};`);

// ---- Emphasis: references to the Color tokens it aliases in the chosen mode
const E = col.Emphasis;
const em = E.variables.map((v) => {
  const a = v.valuesByMode[modeId(E, emphasis)];
  const target = a && a.type === 'VARIABLE_ALIAS' ? byId.get(a.id) : null;
  return `${cssName(v.name)}: ${target ? `var(${cssName(target.name)})` : value(v, modeId(E, emphasis))};`;
});

// ---- Scale: Mobile on :root, Desktop from 760px where different
const S = col.Scale;
const label = scale === 'compact' ? 'Compact' : 'Comfortable';
const mob = modeId(S, `${label} · Mobile`);
const desk = modeId(S, `${label} · Desktop`);
const scaleMob = S.variables.map((v) => `${cssName(v.name)}: ${value(v, mob)};`);
const scaleDesk = S.variables.filter((v) => value(v, mob) !== value(v, desk)).map((v) => `${cssName(v.name)}: ${value(v, desk)};`);

// ---- Typography: families with fallbacks; style names as weights
const T = col.Typography;
const tm = modeId(T, lang);
const WEIGHT = { ultrabold: 800, extrabold: 800, bold: 700, semibold: 600, medium: 500, regular: 400, light: 300 };
const typo = T.variables.map((v) => {
  const r = String(resolved(v, tm));
  if (v.name.endsWith('/family')) {
    const other = r === 'Google Sans' ? '"Caucasus"' : '"Google Sans"';
    return `${cssName(v.name)}: "${r}", ${other}, system-ui, -apple-system, "Segoe UI", sans-serif;`;
  }
  if (v.name.endsWith('/style')) {
    const w = WEIGHT[r.toLowerCase().replace(/\s+/g, '')];
    return `${cssName(v.name.replace(/\/style$/, '/weight'))}: ${w ?? 400};`;
  }
  return `${cssName(v.name)}: ${r};`;
});

// ---- Primitives that are not colours
const P = col.Primitives;
const pm = Object.keys(P.modes)[0];
const prim = P.variables
  .filter((v) => /^(space|radius|border\/width|stroke|motion)\//.test(v.name))
  .map((v) => `${cssName(v.name)}: ${value(v, pm)};`);

const head = `/*
 * CA · Core design tokens, GENERATED by tools/design/ca-core-css.mjs from design/ca-core/*.json (sha256 ${sha}).
 * Do not edit: export the variables from Figma into design/ca-core/ and run
 *   node tools/design/ca-core-css.mjs --scale ${scale} --emphasis ${emphasis} --lang ${lang} --out ${relative(root, out)}
 * Scale: ${label} (Mobile, Desktop from 760px) · Emphasis: ${emphasis === 'brand' ? 'Brand' : 'Neutral'} · Typography: ${lang} · Color: Light, Dark by the device or data-theme.
 */
`;
const css =
  head +
  block(':root', [
    '/* Color · Light */', ...light,
    'color-scheme: light;',
    `/* Emphasis · ${emphasis === 'brand' ? 'Brand' : 'Neutral'} */`, ...em,
    `/* Scale · ${label} · Mobile */`, ...scaleMob,
    `/* Typography · ${lang} */`, ...typo,
    '/* Primitives */', ...prim,
  ]) +
  `\n@media (min-width: 760px) {\n${block(':root', [`/* Scale · ${label} · Desktop */`, ...scaleDesk], '  ')}}\n` +
  `\n@media (prefers-color-scheme: dark) {\n${block(':root:not([data-theme="light"])', ['/* Color · Dark */', ...dark, 'color-scheme: dark;'], '  ')}}\n` +
  `\n${block(':root[data-theme="dark"]', ['/* Color · Dark */', ...dark, 'color-scheme: dark;'])}`;
writeFileSync(out, css);
console.log(`wrote ${relative(root, out)}: ${light.length} colours, ${em.length} emphasis, ${scaleMob.length} scale (${scaleDesk.length} desktop), ${typo.length} type, ${prim.length} primitives`);
