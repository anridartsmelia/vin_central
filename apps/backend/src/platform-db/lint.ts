import { skeleton, splitSql } from './sql-split';

/**
 * The additive-migration rule: "Every change before P6 is additive and idempotent: no DROP, RENAME, type
 * change, foreign key or unique constraint on an existing table." The runner applies this lint to every PENDING file and
 * refuses the file when it fails, unless the operator sets ALLOW_DESTRUCTIVE_MIGRATIONS=true (does).
 *
 * What it knows. A table is "ours" when it is qualified ops. or models., or created by the same file. Every other table
 * (unqualified, public., dealers.) is a LEGACY table whatever directory the file lives in: the directory says who owns the file,
 * the target says what is at risk. It reads statements (comments, strings and dollar-quoted bodies are blanked first), plus the
 * body of DO blocks, which run at migration time. It does NOT read the bodies of CREATE FUNCTION (they run later) and it cannot
 * see what a function a file merely CALLS does.
 *
 * It is a guard against accidents and against the obvious, not a security boundary and not proof of additivity: review of every
 * migration file is the real control. A reviewed exception is written as a comment line
 *     -- lint-allow: <key>[, <key>]      keys: do-block, dml, drop
 * which shows up in the diff and is reported by lintAllowances().
 */
export interface LintIssue {
  rule: string;
  statement: string;
}

const OURS_SCHEMAS = ['ops', 'models'];
const NAME = '((?:"[^"]+"|[a-z_][a-z0-9_$]*)(?:\\.(?:"[^"]+"|[a-z_][a-z0-9_$]*))?)';

interface Rule {
  name: string;
  /** schemas (directories) the rule applies to; undefined = all */
  schemas?: string[];
  test: RegExp;
}

/** Statement-shape rules that do not depend on the target table. */
const RULES: Rule[] = [
  { name: 'no TRUNCATE', test: /^truncate\b/ },
  { name: 'no RENAME', test: /^alter .* rename\b/ },
  { name: 'no DROP inside ALTER TABLE (column with or without the COLUMN keyword, constraint, not null, default, identity)', test: /^alter (table|foreign table) .*\bdrop\b/ },
  { name: 'no column type change (with or without the COLUMN keyword)', test: /^alter table .* alter (column )?\S+ (set data )?type\b/ },
  { name: 'no OWNER TO (ownership moves at cutover)', test: /\bowner to\b/ },
  { name: 'no role, system or database changes in a migration (bootstrap does that)', test: /^(alter|create|drop) (role|user|group)\b|^alter (system|database)\b/ },
  { name: 'no SET ROLE / SET SESSION AUTHORIZATION in a migration', test: /^(set|reset) (session |local )?(role|session authorization)\b/ },
  { name: 'no foreign key on legacy schemas', schemas: ['public', 'dealers'], test: /\b(foreign key|references)\b/ },
  { name: 'no unique constraint or unique index on legacy schemas', schemas: ['public', 'dealers'], test: /^(create unique index\b|alter table .* add (constraint .* )?(unique|primary key)\b)/ },
  { name: 'no ALTER TABLE ... ADD CONSTRAINT on legacy schemas (use a NOT VALID form at cutover)', schemas: ['public', 'dealers'], test: /^alter table .* add constraint\b/ },
];

function strip(name: string): string {
  return name.replace(/"/g, '').replace(/^public\./, '');
}

/** The lower-case names of the tables, views and sequences a file creates itself (so DML and ALTER on them in the same file are fine). */
function createdHere(sks: string[]): Set<string> {
  const out = new Set<string>();
  const re = new RegExp(`^create (?:or replace )?(?:global |local )?(?:temp |temporary |unlogged )?(?:materialized )?(?:table|view|sequence) (?:if not exists )?${NAME}`);
  for (const sk of sks) {
    const m = re.exec(sk);
    if (m) out.add(strip(m[1]));
  }
  return out;
}

function isOurs(rawName: string, created: Set<string>): boolean {
  const n = rawName.replace(/"/g, '');
  const dot = n.indexOf('.');
  if (dot > -1 && OURS_SCHEMAS.includes(n.slice(0, dot))) return true;
  return created.has(strip(rawName));
}

/** `drop function|procedure|routine|view|trigger|index|policy [concurrently] [if exists] NAME[, NAME] [on TABLE] [cascade]` where EVERY name is qualified ops. or models. */
function dropsOnlyOurCode(sk: string): boolean {
  const m = /^drop (function|procedure|routine|view|trigger|index|policy)\b(?: concurrently)?(?: if exists)? (.*)$/.exec(sk);
  if (!m) return false;
  let rest = m[2].replace(/\s+(cascade|restrict)\s*$/, '').replace(/\([^)]*\)/g, '');
  if (m[1] === 'trigger' || m[1] === 'policy') {
    const on = /^\S+ on (\S+)$/.exec(rest.trim());
    if (!on) return false;
    rest = on[1];
  }
  const names = rest.split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean);
  return names.length > 0 && names.every((n) => /^(ops|models)\.[a-z_][a-z0-9_$]*$/.test(n));
}

function dollarBody(statement: string): string {
  const m = /\$([A-Za-z_][A-Za-z0-9_]*)?\$([\s\S]*)\$\1\$/.exec(statement);
  const body = m ? m[2] : statement;
  return body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').toLowerCase().replace(/\s+/g, ' ');
}

/** `-- lint-allow: key, key` comment lines of a file. */
export function lintAllowances(sql: string): string[] {
  const keys: string[] = [];
  for (const m of sql.matchAll(/^[ \t]*--[ \t]*lint-allow:[ \t]*([a-z0-9, -]+)$/gim)) {
    for (const k of m[1].split(',')) if (k.trim()) keys.push(k.trim().toLowerCase());
  }
  return keys;
}

/** Lints the SQL of one migration file living in directory `schema` (ops, models, public, dealers). */
export function lintMigration(schema: string, sql: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const allow = new Set(lintAllowances(sql));
  const statements = splitSql(sql);
  const sks = statements.map((s) => skeleton(s));
  const created = createdHere(sks);
  const add = (rule: string, sk: string): void => {
    issues.push({ rule, statement: sk.slice(0, 160) });
  };

  statements.forEach((stmt, idx) => {
    const sk = sks[idx];
    if (!sk) return;

    for (const rule of RULES) {
      if (rule.schemas && !rule.schemas.includes(schema)) continue;
      if (rule.test.test(sk)) add(rule.name, sk);
    }
    if (/^(begin|start transaction|commit|end|rollback|abort|savepoint|release savepoint)\b/.test(sk)) {
      add('the runner owns the transaction: no BEGIN, COMMIT, ROLLBACK or SAVEPOINT in a migration file', sk);
    }

    // DROP: everything except the objects of our own schemas that are code, not data (functions, views, triggers, indexes, policies)
    if (/^drop\b/.test(sk) && !allow.has('drop')) {
      if (!(OURS_SCHEMAS.includes(schema) && dropsOnlyOurCode(sk))) {
        add('no DROP (additive until cutover; only functions, views, triggers and indexes of ops and models may be dropped, from ops/models files)', sk);
      }
    }

    // ALTER TABLE on a table that is not ours
    const alt = new RegExp(`^alter (?:table|foreign table) (?:if exists )?(?:only )?${NAME}`).exec(sk);
    if (alt && !isOurs(alt[1], created)) {
      const legacy = (rule: string, re: RegExp): void => {
        if (re.test(sk)) add(`${rule} (legacy table ${strip(alt[1])})`, sk);
      };
      legacy('no SET NOT NULL', /\balter (column )?\S+ set not null\b/);
      for (const seg of sk.matchAll(/\badd (?:column )?(?:if not exists )?[^,]*/g)) {
        if (/\bnot null\b/.test(seg[0]) && !/\bdefault\b/.test(seg[0])) add(`no ADD COLUMN ... NOT NULL without a DEFAULT (legacy table ${strip(alt[1])})`, sk);
      }
      legacy('no inline UNIQUE, PRIMARY KEY, REFERENCES, CHECK or GENERATED on ADD COLUMN', /\badd (column )?(if not exists )?\S+ [^,]*\b(unique|primary key|references|check|generated)\b/);
      legacy('no ADD constraint (unique, primary key, foreign key, check, exclude)', /\badd (constraint \S+ )?(unique|primary key|foreign key|check|exclude)\b/);
      legacy('no ENABLE/DISABLE/FORCE of triggers, rules or row level security', /\b(enable|disable|force|no force)( always| replica)? (trigger|rule|row level security)\b/);
      legacy('no SET LOGGED/UNLOGGED/SCHEMA/TABLESPACE', /\bset (logged|unlogged|schema|tablespace)\b/);
    }

    // CREATE UNIQUE INDEX / TRIGGER / RULE / POLICY on a table that is not ours
    const idx2 = new RegExp(`^create (unique )?index (?:concurrently )?(?:if not exists )?(?:\\S+ )?on (?:only )?${NAME}`).exec(sk);
    if (idx2 && idx2[1] && !isOurs(idx2[2], created)) add(`no unique index on a legacy table (${strip(idx2[2])})`, sk);
    const trg = new RegExp(`^create (?:or replace )?(?:constraint )?(?:trigger|rule|policy) \\S+ (?:.* )?on (?:only )?${NAME}`).exec(sk);
    if (trg && !isOurs(trg[1], created)) add(`no trigger, rule or policy on a legacy table (${strip(trg[1])})`, sk);

    // data changes: DELETE, UPDATE, INSERT, MERGE, COPY on a table that is not ours (also inside a WITH ... statement)
    if (!allow.has('dml')) {
      const dml: [string, RegExp][] = [
        ['DELETE', new RegExp(`\\bdelete from (?:only )?${NAME}`, 'g')],
        ['UPDATE', new RegExp(`(?<!do )\\bupdate (?:only )?${NAME}(?: (?:as )?(?!set\\b)[a-z_][a-z0-9_]*)? set\\b`, 'g')],
        ['INSERT', new RegExp(`\\binsert into ${NAME}`, 'g')],
        ['MERGE', new RegExp(`\\bmerge into (?:only )?${NAME}`, 'g')],
        ['COPY', new RegExp(`^copy ${NAME}`, 'g')],
      ];
      for (const [verb, re] of dml) {
        for (const m of sk.matchAll(re)) {
          if (!isOurs(m[1], created)) add(`no ${verb} on a legacy table (${strip(m[1])}): only tables of ops, models or created in the same file (-- lint-allow: dml for a reviewed backfill)`, sk);
        }
      }
    }

    // REVOKE: functions are fine (tightening what the file itself creates); anything else only on our own objects
    if (/^revoke\b/.test(sk)) {
      const on = /\bon (.*?) from\b/.exec(sk);
      const target = on ? on[1] : '';
      const isFn = /^(all )?(functions|procedures|routines|function|procedure|routine)\b/.test(target);
      const names = target.replace(/^(all )?(tables|sequences) in schema /, '').replace(/^(table|sequence|schema|database) /, '').split(',').map((s) => s.trim()).filter(Boolean);
      const ours = names.length > 0 && names.every((n) => OURS_SCHEMAS.includes(n.replace(/"/g, '')) || isOurs(n.split(' ')[0], created));
      if (!isFn && !ours) add('no REVOKE on legacy objects (REVOKE on functions, and on tables, views and schemas of ops, models or created in the same file, is fine)', sk);
    }

    // DO blocks run at migration time and hide statements from the rules above
    if (/^do\b/.test(sk)) {
      if (schema === 'public' || schema === 'dealers') {
        if (!allow.has('do-block')) add('no DO block in a public or dealers file (-- lint-allow: do-block for a reviewed one)', sk);
      } else if (!allow.has('do-block')) {
        const body = dollarBody(stmt);
        if (/\b(drop (table|schema|column|constraint|index|view|function|trigger|type|extension|database|role)|truncate|delete from|rename (to|column|constraint)|owner to|revoke|alter table [^;]* (drop|alter column|rename)|alter (role|system|database))\b/.test(body)) {
          add('a DO block that drops, deletes, renames, revokes or alters ownership/roles (-- lint-allow: do-block for a reviewed one)', sk);
        }
      }
    }
  });
  return issues;
}
