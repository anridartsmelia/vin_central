import { SqlClient } from './migrator';

/**
 * Reads the catalog of the schemas the platform owns and compares it with db/expected.json (the committed, reviewed picture of
 * what the base migrations create). "information_schema matches db/expected.json" is their acceptance check.
 *
 *   ops, models  STRICT: the actual database must equal the expected file (nothing missing, nothing extra).
 * public SUBSET: every expected table, column, view and grant must exist; additions of later packages (adds views and a
 *                table) are allowed.
 *
 * The same check, run as vin_core or a superuser, is `node dist/platform-db/cli.js expected`. After an intended change of the SQL
 * files the file is regenerated with `node dist/platform-db/cli.js gen-expected --out src/platform-db/db/expected.json` on a
 * database that has the new migrations, and the diff is reviewed like any other change.
 */
export const EXPECTED_VERSION = 1;
export const STRICT_SCHEMAS = ['ops', 'models'];
export const SUBSET_SCHEMAS = ['public'];
const GRANT_ROLES = ['vin_models', 'vin_batch', 'vin_backup'];

export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
  identity: boolean;
}
export interface TableInfo {
  kind: 'table' | 'view';
  columns: ColumnInfo[];
  constraints: string[];
  indexes: string[];
  triggers: string[];
}
export interface FunctionInfo {
  signature: string;
  securityDefiner: boolean;
  owner: string;
  config: string[];
}
export interface SchemaInfo {
  tables: Record<string, TableInfo>;
  functions: string[];
  functionDetails: Record<string, FunctionInfo>;
  /** "role|object|PRIVILEGE" for the platform roles and PUBLIC; objects are tables, views and functions */
  grants: string[];
}
export interface CatalogSnapshot {
  version: number;
  note: string;
  schemas: Record<string, SchemaInfo>;
}

const SCHEMAS = [...STRICT_SCHEMAS, ...SUBSET_SCHEMAS];

export async function readCatalog(client: SqlClient): Promise<CatalogSnapshot> {
  const schemas: Record<string, SchemaInfo> = {};
  for (const s of SCHEMAS) schemas[s] = { tables: {}, functions: [], functionDetails: {}, grants: [] };

  const cols = await client.query(
    `SELECT c.table_schema AS s, c.table_name AS t, t.table_type AS tt, c.column_name AS c,
            CASE WHEN c.data_type = 'ARRAY' THEN c.udt_name
                 WHEN c.data_type IN ('character varying', 'character') AND c.character_maximum_length IS NOT NULL
                   THEN c.data_type || '(' || c.character_maximum_length || ')'
                 ELSE c.data_type END AS type,
            c.is_nullable = 'YES' AS nullable, c.column_default AS def, c.is_identity = 'YES' AS ident, c.ordinal_position AS pos
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = ANY ($1)
      ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    [SCHEMAS],
  );
  for (const r of cols.rows) {
    const tbl = (schemas[r.s].tables[r.t] ??= { kind: r.tt === 'VIEW' ? 'view' : 'table', columns: [], constraints: [], indexes: [], triggers: [] });
    tbl.columns.push({ name: r.c, type: r.type, nullable: r.nullable, default: r.def, identity: r.ident });
  }

  const cons = await client.query(
    `SELECT n.nspname AS s, c.relname AS t, k.conname AS name, pg_catalog.pg_get_constraintdef(k.oid) AS def
       FROM pg_catalog.pg_constraint k
       JOIN pg_catalog.pg_class c ON c.oid = k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ANY ($1) AND k.contype IN ('p', 'u', 'f', 'c') ORDER BY 1, 2, 3`,
    [SCHEMAS],
  );
  for (const r of cons.rows) schemas[r.s].tables[r.t]?.constraints.push(`${r.name}: ${r.def}`);

  const idx = await client.query(
    `SELECT schemaname AS s, tablename AS t, indexname AS name, indexdef AS def FROM pg_catalog.pg_indexes WHERE schemaname = ANY ($1) ORDER BY 1, 2, 3`,
    [SCHEMAS],
  );
  for (const r of idx.rows) schemas[r.s].tables[r.t]?.indexes.push(`${r.name}: ${String(r.def).replace(/\s+/g, ' ')}`);

  const trg = await client.query(
    `SELECT n.nspname AS s, c.relname AS t, g.tgname AS name FROM pg_catalog.pg_trigger g
       JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT g.tgisinternal AND n.nspname = ANY ($1) ORDER BY 1, 2, 3`,
    [SCHEMAS],
  );
  for (const r of trg.rows) schemas[r.s].tables[r.t]?.triggers.push(r.name);

  const fns = await client.query(
    `SELECT n.nspname AS s, p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS sig,
            p.prosecdef AS secdef, pg_catalog.pg_get_userbyid(p.proowner) AS owner, coalesce(p.proconfig, '{}') AS config
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = ANY ($1) AND p.prokind IN ('f', 'p') ORDER BY 1, 2`,
    [STRICT_SCHEMAS],
  );
  for (const r of fns.rows) {
    schemas[r.s].functions.push(r.sig);
    schemas[r.s].functionDetails[r.sig] = { signature: r.sig, securityDefiner: r.secdef, owner: r.owner, config: r.config };
  }

  const tg = await client.query(
    `SELECT n.nspname AS s, c.relname AS obj, a.privilege_type AS priv,
            CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END AS grantee
       FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
            LATERAL pg_catalog.aclexplode(c.relacl) a
      WHERE n.nspname = ANY ($1) AND c.relkind IN ('r', 'v', 'm', 'p')
        AND (a.grantee = 0 OR pg_catalog.pg_get_userbyid(a.grantee) = ANY ($2))`,
    [SCHEMAS, GRANT_ROLES],
  );
  for (const r of tg.rows) schemas[r.s].grants.push(`${r.grantee}|${r.obj}|${r.priv}`);

  const fg = await client.query(
    `SELECT n.nspname AS s, p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS obj, a.privilege_type AS priv,
            CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END AS grantee
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace,
            LATERAL pg_catalog.aclexplode(p.proacl) a
      WHERE n.nspname = ANY ($1) AND p.prokind IN ('f', 'p') AND (a.grantee = 0 OR pg_catalog.pg_get_userbyid(a.grantee) = ANY ($2))`,
    [STRICT_SCHEMAS, GRANT_ROLES],
  );
  for (const r of fg.rows) schemas[r.s].grants.push(`${r.grantee}|${r.obj}|${r.priv}`);

  // functions with a NULL proacl carry the built-in default (EXECUTE to PUBLIC): make that visible as a grant
  const open = await client.query(
    `SELECT n.nspname AS s, p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS obj
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = ANY ($1) AND p.prokind IN ('f', 'p') AND p.proacl IS NULL`,
    [STRICT_SCHEMAS],
  );
  for (const r of open.rows) schemas[r.s].grants.push(`PUBLIC|${r.obj}|EXECUTE`);

  for (const s of SCHEMAS) {
    schemas[s].grants.sort();
    schemas[s].functions.sort();
    for (const t of Object.values(schemas[s].tables)) {
      t.constraints.sort();
      t.indexes.sort();
      t.triggers.sort();
    }
  }
  return {
    version: EXPECTED_VERSION,
    note: 'Generated by `node dist/platform-db/cli.js gen-expected` from information_schema and the catalog; reviewed like code. ops and models are compared strictly, public as a subset.',
    schemas,
  };
}

/** Differences between the expected snapshot and the actual one; empty = match. */
export function compareCatalog(expected: CatalogSnapshot, actual: CatalogSnapshot): string[] {
  const diffs: string[] = [];
  if (expected.version !== EXPECTED_VERSION) diffs.push(`expected.json version ${expected.version} is not understood (this code reads ${EXPECTED_VERSION})`);

  for (const s of SCHEMAS) {
    const strict = STRICT_SCHEMAS.includes(s);
    const e = expected.schemas[s];
    const a = actual.schemas[s];
    if (!e) {
      diffs.push(`${s}: schema missing in expected.json`);
      continue;
    }
    for (const [tn, et] of Object.entries(e.tables)) {
      const at = a.tables[tn];
      if (!at) {
        diffs.push(`${s}.${tn}: missing in the database`);
        continue;
      }
      if (et.kind !== at.kind) diffs.push(`${s}.${tn}: is a ${at.kind}, expected a ${et.kind}`);
      const aCols = new Map(at.columns.map((c) => [c.name, c]));
      for (const ec of et.columns) {
        const ac = aCols.get(ec.name);
        if (!ac) {
          diffs.push(`${s}.${tn}.${ec.name}: column missing`);
          continue;
        }
        for (const k of ['type', 'nullable', 'default', 'identity'] as const) {
          if (ec[k] !== ac[k]) diffs.push(`${s}.${tn}.${ec.name}: ${k} is ${JSON.stringify(ac[k])}, expected ${JSON.stringify(ec[k])}`);
        }
      }
      if (strict) {
        const eNames = new Set(et.columns.map((c) => c.name));
        for (const ac of at.columns) if (!eNames.has(ac.name)) diffs.push(`${s}.${tn}.${ac.name}: extra column`);
        const eOrder = et.columns.map((c) => c.name).join(',');
        const aOrder = at.columns.map((c) => c.name).join(',');
        if (eOrder !== aOrder && eNames.size === at.columns.length) diffs.push(`${s}.${tn}: column order differs (${aOrder})`);
      }
      if (et.kind === 'table') {
        diffs.push(...setDiff(`${s}.${tn} constraints`, et.constraints, at.constraints, strict));
        diffs.push(...setDiff(`${s}.${tn} indexes`, et.indexes, at.indexes, strict));
        diffs.push(...setDiff(`${s}.${tn} triggers`, et.triggers, at.triggers, strict));
      }
    }
    if (strict) {
      for (const tn of Object.keys(a.tables)) if (!e.tables[tn]) diffs.push(`${s}.${tn}: extra ${a.tables[tn].kind} in the database, not in expected.json`);
      diffs.push(...setDiff(`${s} functions`, e.functions, a.functions, true));
      for (const sig of e.functions) {
        const ed = e.functionDetails[sig];
        const ad = a.functionDetails[sig];
        if (ed && ad) {
          if (ed.securityDefiner !== ad.securityDefiner) diffs.push(`${s}.${sig}: security definer is ${ad.securityDefiner}, expected ${ed.securityDefiner}`);
          if (ed.owner !== ad.owner) diffs.push(`${s}.${sig}: owner is ${ad.owner}, expected ${ed.owner}`);
          if (JSON.stringify(ed.config) !== JSON.stringify(ad.config)) diffs.push(`${s}.${sig}: function settings ${JSON.stringify(ad.config)}, expected ${JSON.stringify(ed.config)}`);
        }
      }
    }
    diffs.push(...setDiff(`${s} grants`, e.grants, a.grants, strict));
  }
  return diffs;
}

function setDiff(label: string, expected: string[], actual: string[], strict: boolean): string[] {
  const out: string[] = [];
  const a = new Set(actual);
  const e = new Set(expected);
  for (const x of expected) if (!a.has(x)) out.push(`${label}: missing ${x}`);
  if (strict) for (const x of actual) if (!e.has(x)) out.push(`${label}: extra ${x}`);
  return out;
}
