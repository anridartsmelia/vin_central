#!/usr/bin/env node
/**
 * One-off, already applied (2026-10-20), kept so the copy can be reproduced from the Lab.
 *
 * The Demand Lab frontend keeps its kit in src/shared. The unified app names it src/kit
 *. Renaming a directory means rewriting about 290 import specifiers in
 * about 100 files, which is a mechanical job, so it was done by this script on the host
 * (nothing runs on the laptop) and the result was copied back.
 *
 *   node scripts/codemod-lab-copy.mjs [--dry-run]     (cwd: apps/frontend-next)
 *
 * What it does, and nothing else:
 *   1. git-less rename of src/shared -> src/kit (only when src/shared exists and src/kit does not)
 *   2. in every .ts .tsx .css file under src: a relative import, re-export, dynamic import or
 *      CSS @import whose path has a segment `shared` (right after the leading ./ ../ run)
 *      gets `kit` instead.
 * It prints every file it changed and every line that still says "shared" afterwards, so a
 * human can read the leftovers (comments, prose).
 */
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DRY = process.argv.includes('--dry-run');
const SRC = 'src';

if (existsSync(join(SRC, 'shared')) && !existsSync(join(SRC, 'kit'))) {
  console.log(`rename ${SRC}/shared -> ${SRC}/kit${DRY ? ' (dry run: skipped)' : ''}`);
  if (!DRY) renameSync(join(SRC, 'shared'), join(SRC, 'kit'));
}

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// from '../shared/x'   import '../shared/x'   import('../shared/x')   @import './shared/x'   export * from '../shared'
const SPEC = /((?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|@import\s+(?:url\()?)['"])((?:\.{1,2}\/)+)shared(?=[\/'"])/g;

let changed = 0;
const left = [];
for (const f of walk(SRC)) {
  if (!/\.(tsx?|css)$/.test(f)) continue;
  const before = readFileSync(f, 'utf8');
  const after = before.replace(SPEC, '$1$2kit');
  if (after !== before) {
    changed++;
    console.log(`rewrote ${f}`);
    if (!DRY) writeFileSync(f, after);
  }
  after.split('\n').forEach((line, i) => { if (/\bshared\b/.test(line)) left.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`); });
}
console.log(`\n${changed} file(s) rewritten${DRY ? ' (dry run)' : ''}`);
console.log(`\nlines that still mention "shared" (${left.length}), for a human to read:`);
for (const l of left) console.log('  ' + l);
