/**
 * Splits a SQL script into single statements, honouring everything that can hide a semicolon:
 * line comments, nested block comments, 'strings' (with '' and E'\' escapes), "quoted identifiers"
 * and $tag$ dollar-quoted bodies (function bodies, DO blocks).
 *
 * Used for two things only: executing a "-- no-transaction" migration one statement at a time
 * (CREATE INDEX CONCURRENTLY cannot run inside a multi-statement simple query, which is one implicit
 * transaction), and the additive-migration lint. Ordinary migrations are sent to the server whole.
 */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  const n = sql.length;
  let cur = '';
  let meaningful = false;
  let i = 0;

  const flush = (): void => {
    if (meaningful) out.push(cur.trim());
    cur = '';
    meaningful = false;
  };

  while (i < n) {
    const c = sql[i];
    const d = i + 1 < n ? sql[i + 1] : '';

    // -- line comment
    if (c === '-' && d === '-') {
      const j = sql.indexOf('\n', i);
      const end = j === -1 ? n : j;
      cur += sql.slice(i, end);
      i = end;
      continue;
    }

    // /* block comment */ (PostgreSQL nests them)
    if (c === '/' && d === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (sql[j] === '*' && sql[j + 1] === '/') {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      cur += sql.slice(i, j);
      i = j;
      continue;
    }

    // 'string'   (E'...' also understands backslash escapes)
    if (c === "'") {
      const prev = i > 0 ? sql[i - 1] : '';
      const prev2 = i > 1 ? sql[i - 2] : '';
      const isEscapeString = (prev === 'E' || prev === 'e') && !/[A-Za-z0-9_]/.test(prev2);
      let j = i + 1;
      while (j < n) {
        if (isEscapeString && sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      cur += sql.slice(i, j + 1);
      meaningful = true;
      i = j + 1;
      continue;
    }

    // "quoted identifier"
    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      cur += sql.slice(i, j + 1);
      meaningful = true;
      i = j + 1;
      continue;
    }

    // $tag$ ... $tag$   (a tag never starts with a digit, so $1 parameters are not mistaken for one)
    if (c === '$') {
      const m = /^\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/.exec(sql.slice(i, i + 80));
      if (m) {
        const tag = m[0];
        const close = sql.indexOf(tag, i + tag.length);
        const end = close === -1 ? n : close + tag.length;
        cur += sql.slice(i, end);
        meaningful = true;
        i = end;
        continue;
      }
    }

    if (c === ';') {
      flush();
      i++;
      continue;
    }

    cur += c;
    if (!/\s/.test(c)) meaningful = true;
    i++;
  }
  flush();
  return out;
}

/** The statement with comments, string literals and dollar-quoted bodies blanked out, lower-cased, whitespace collapsed. For lint only. */
export function skeleton(statement: string): string {
  let out = '';
  const n = statement.length;
  let i = 0;
  while (i < n) {
    const c = statement[i];
    const d = i + 1 < n ? statement[i + 1] : '';
    if (c === '-' && d === '-') {
      const j = statement.indexOf('\n', i);
      i = j === -1 ? n : j;
      continue;
    }
    if (c === '/' && d === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (statement[j] === '/' && statement[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (statement[j] === '*' && statement[j + 1] === '/') {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      i = j;
      out += ' ';
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (statement[j] === "'") {
          if (statement[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out += " '' ";
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(statement.slice(i, i + 80));
      if (m) {
        const close = statement.indexOf(m[0], i + m[0].length);
        out += ' $$ ';
        i = close === -1 ? n : close + m[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out.toLowerCase().replace(/\s+/g, ' ').trim();
}
