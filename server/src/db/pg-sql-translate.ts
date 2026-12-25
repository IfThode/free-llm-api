/**
 * Translates SQLite-flavored SQL (DDL, DML, PRAGMA, built-in date/glob helpers)
 * into PostgreSQL-compatible SQL while preserving string literals and comments.
 */

export const PG_SQLITE_HELPERS_SQL = `
CREATE OR REPLACE FUNCTION sqlite_datetime(ts TEXT, mod TEXT DEFAULT NULL)
RETURNS TEXT AS $$
DECLARE
  base_ts TIMESTAMP;
  num_val NUMERIC;
  unit_str TEXT;
  m TEXT[];
BEGIN
  IF ts IS NULL THEN
    RETURN NULL;
  END IF;
  IF lower(ts) = 'now' THEN
    base_ts := (NOW() AT TIME ZONE 'UTC');
  ELSE
    BEGIN
      base_ts := ts::timestamp;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
  END IF;

  IF mod IS NOT NULL THEN
    m := regexp_match(lower(trim(mod)), '^([+-]?\\d+(?:\\.\\d+)?)\\s*(seconds?|minutes?|hours?|days?|months?|years?)$');
    IF m IS NOT NULL THEN
      num_val := m[1]::numeric;
      unit_str := m[2];
      base_ts := base_ts + (num_val || ' ' || unit_str)::interval;
    ELSIF lower(trim(mod)) = 'start of month' THEN
      base_ts := date_trunc('month', base_ts);
    ELSIF lower(trim(mod)) = 'start of day' THEN
      base_ts := date_trunc('day', base_ts);
    ELSIF lower(trim(mod)) = 'start of year' THEN
      base_ts := date_trunc('year', base_ts);
    END IF;
  END IF;

  RETURN to_char(base_ts, 'YYYY-MM-DD HH24:MI:SS');
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE OR REPLACE FUNCTION sqlite_julianday(ts TEXT)
RETURNS DOUBLE PRECISION AS $$
DECLARE
  base_ts TIMESTAMP;
BEGIN
  IF ts IS NULL THEN
    RETURN NULL;
  END IF;
  IF lower(ts) = 'now' THEN
    base_ts := (NOW() AT TIME ZONE 'UTC');
  ELSE
    BEGIN
      base_ts := ts::timestamp;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
  END IF;
  RETURN EXTRACT(EPOCH FROM base_ts) / 86400.0 + 2440587.5;
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE OR REPLACE FUNCTION sqlite_strftime(fmt TEXT, ts TEXT)
RETURNS TEXT AS $$
DECLARE
  base_ts TIMESTAMP;
  pg_fmt TEXT;
BEGIN
  IF ts IS NULL OR fmt IS NULL THEN
    RETURN NULL;
  END IF;
  IF lower(ts) = 'now' THEN
    base_ts := (NOW() AT TIME ZONE 'UTC');
  ELSE
    BEGIN
      base_ts := ts::timestamp;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
  END IF;

  IF fmt = '%s' THEN
    RETURN floor(EXTRACT(EPOCH FROM base_ts))::bigint::text;
  END IF;

  pg_fmt := replace(fmt, '%Y', 'YYYY');
  pg_fmt := replace(pg_fmt, '%m', 'MM');
  pg_fmt := replace(pg_fmt, '%d', 'DD');
  pg_fmt := replace(pg_fmt, '%H', 'HH24');
  pg_fmt := replace(pg_fmt, '%M', 'MI');
  pg_fmt := replace(pg_fmt, '%S', 'SS');
  RETURN to_char(base_ts, pg_fmt);
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE OR REPLACE FUNCTION sqlite_glob(val TEXT, pat TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  re TEXT := '^';
  i INTEGER := 1;
  len INTEGER;
  ch TEXT;
  in_class BOOLEAN := FALSE;
BEGIN
  IF val IS NULL OR pat IS NULL THEN
    RETURN NULL;
  END IF;
  len := char_length(pat);
  WHILE i <= len LOOP
    ch := substr(pat, i, 1);
    IF in_class THEN
      IF ch = ']' THEN
        in_class := FALSE;
        re := re || ']';
      ELSIF ch = '!' AND i > 1 AND substr(pat, i - 1, 1) = '[' THEN
        re := re || '^';
      ELSE
        re := re || ch;
      END IF;
    ELSE
      IF ch = '*' THEN
        re := re || '.*';
      ELSIF ch = '?' THEN
        re := re || '.';
      ELSIF ch = '[' THEN
        in_class := TRUE;
        re := re || '[';
      ELSIF ch IN ('.', '+', '^', '$', '(', ')', '{', '}', '|', '\\') THEN
        re := re || '\\' || ch;
      ELSE
        re := re || ch;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  re := re || '$';
  RETURN val ~ re;
END;
$$ LANGUAGE plpgsql IMMUTABLE;
`;

interface Segment {
  type: 'code' | 'string' | 'ident' | 'comment';
  text: string;
}

function splitSqlSegments(sql: string): Segment[] {
  const segments: Segment[] = [];
  let i = 0;
  let codeStart = 0;
  const n = sql.length;

  const flushCode = (end: number) => {
    if (end > codeStart) {
      segments.push({ type: 'code', text: sql.slice(codeStart, end) });
    }
  };

  while (i < n) {
    const ch = sql[i];
    const next = i + 1 < n ? sql[i + 1] : '';

    // Line comment
    if (ch === '-' && next === '-') {
      flushCode(i);
      const end = sql.indexOf('\n', i + 2);
      const stop = end === -1 ? n : end + 1;
      segments.push({ type: 'comment', text: sql.slice(i, stop) });
      i = stop;
      codeStart = i;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      flushCode(i);
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      segments.push({ type: 'comment', text: sql.slice(i, stop) });
      i = stop;
      codeStart = i;
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      flushCode(i);
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'") {
          if (j + 1 < n && sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      segments.push({ type: 'string', text: sql.slice(i, j) });
      i = j;
      codeStart = i;
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      flushCode(i);
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '"') {
          if (j + 1 < n && sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      segments.push({ type: 'ident', text: sql.slice(i, j) });
      i = j;
      codeStart = i;
      continue;
    }

    i += 1;
  }

  flushCode(n);
  return segments;
}

/**
 * Rewrite 2-arg SQLite scalar MAX(a, b) / MIN(a, b) -> GREATEST(a, b) / LEAST(a, b).
 * Single-arg MAX(x) / MIN(x) are standard aggregates and left untouched.
 */
function rewriteTwoArgMinMax(sql: string): string {
  const re = /\b(MAX|MIN)\s*\(/gi;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(sql)) !== null) {
    const fnName = match[1].toUpperCase();
    const openParen = match.index + match[0].length - 1;
    let depth = 1;
    let i = openParen + 1;
    let topLevelCommas = 0;
    let inSingle = false;
    let inDouble = false;

    while (i < sql.length && depth > 0) {
      const c = sql[i];
      if (inSingle) {
        if (c === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (c === "'") inSingle = false;
      } else if (inDouble) {
        if (c === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (c === '"') inDouble = false;
      } else {
        if (c === "'") inSingle = true;
        else if (c === '"') inDouble = true;
        else if (c === '(') depth += 1;
        else if (c === ')') depth -= 1;
        else if (c === ',' && depth === 1) topLevelCommas += 1;
      }
      i += 1;
    }

    if (depth === 0 && topLevelCommas >= 1) {
      out += sql.slice(last, match.index);
      out += fnName === 'MAX' ? 'GREATEST(' : 'LEAST(';
      last = openParen + 1;
    }
  }

  out += sql.slice(last);
  return out;
}

/**
 * Rewrite `expr GLOB pattern` -> `sqlite_glob(expr, pattern)`.
 */
function rewriteGlob(sql: string): string {
  return sql.replace(
    /([A-Za-z_][A-Za-z0-9_."]*)\s+GLOB\s+([A-Za-z_][A-Za-z0-9_."]*|'[^']*'|\$\d+)/gi,
    'sqlite_glob($1, $2)',
  );
}

/**
 * Rewrite `INSERT OR IGNORE INTO ...` -> `INSERT INTO ... ON CONFLICT DO NOTHING`.
 * Handles single or multi-statement SQL strings.
 */
function rewriteInsertOrIgnore(sql: string): string {
  const segments = splitSqlSegments(sql);
  // Process statement by statement across code segments
  const full = segments.map((s) => s.text).join('');
  if (!/\bINSERT\s+OR\s+IGNORE\b/i.test(full)) {
    return sql;
  }

  // Split into statements on `;` outside strings/comments
  const statements: string[] = [];
  let current = '';
  for (const seg of segments) {
    if (seg.type !== 'code') {
      current += seg.text;
      continue;
    }
    const parts = seg.text.split(';');
    for (let idx = 0; idx < parts.length; idx++) {
      current += parts[idx];
      if (idx < parts.length - 1) {
        statements.push(current);
        current = '';
      }
    }
  }
  if (current.length > 0) statements.push(current);

  const rewritten = statements.map((stmt) => {
    if (!/\bINSERT\s+OR\s+IGNORE\b/i.test(stmt)) return stmt;
    const replaced = stmt.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    if (/\bON\s+CONFLICT\b/i.test(replaced)) return replaced;
    return `${replaced.trimEnd()} ON CONFLICT DO NOTHING`;
  });

  return rewritten.join(';');
}

/**
 * Translate SQLite PRAGMA statements to PostgreSQL queries (or null for no-op pragmas).
 */
export function translatePragma(pragmaSource: string): string | null {
  const trimmed = pragmaSource.trim().replace(/^PRAGMA\s+/i, '').replace(/;+$/, '').trim();

  const tableInfoMatch = trimmed.match(/^table_info\s*\(\s*["']?([A-Za-z0-9_]+)["']?\s*\)$/i);
  if (tableInfoMatch) {
    const tbl = tableInfoMatch[1].toLowerCase();
    return `
      SELECT
        a.attnum - 1 AS cid,
        a.attname AS name,
        format_type(a.atttypid, a.atttypmod) AS type,
        CASE WHEN a.attnotnull THEN 1 ELSE 0 END AS notnull,
        pg_get_expr(d.adbin, d.adrelid) AS dflt_value,
        CASE WHEN i.indisprimary THEN 1 ELSE 0 END AS pk
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND a.attnum = ANY(i.indkey) AND i.indisprimary
      WHERE a.attrelid = to_regclass('public.${tbl}')
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum
    `;
  }

  const fkListMatch = trimmed.match(/^foreign_key_list\s*\(\s*["']?([A-Za-z0-9_]+)["']?\s*\)$/i);
  if (fkListMatch) {
    const tbl = fkListMatch[1].toLowerCase();
    return `
      SELECT DISTINCT ccu.table_name AS "table"
      FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu
        ON tc.constraint_name = ccu.constraint_name
       AND tc.table_schema = ccu.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND tc.table_name = '${tbl}'
    `;
  }

  // No-op SQLite pragmas: journal_mode, foreign_keys, busy_timeout, wal_checkpoint, synchronous, etc.
  return null;
}

/**
 * Translate a SQLite SQL string (may contain multiple `;`-separated statements)
 * into PostgreSQL SQL, converting `?` placeholders to `$1, $2, ...`.
 */
export function translateSql(sql: string): { sql: string; isNoOp: boolean; namedParams: string[] } {
  const trimmed = sql.trim();
  if (/^PRAGMA\s+/i.test(trimmed)) {
    const pgSql = translatePragma(trimmed);
    if (pgSql === null) {
      return { sql: 'SELECT 1 WHERE FALSE', isNoOp: true, namedParams: [] };
    }
    return { sql: pgSql, isNoOp: false, namedParams: [] };
  }

  // Special-case SQLite trigger in 20260914_000001_key_monthly_usage.ts
  let preprocessed = sql;
  if (/CREATE\s+TRIGGER\s+IF\s+NOT\s+EXISTS\s+requests_key_monthly_usage/i.test(preprocessed)) {
    preprocessed = preprocessed.replace(
      /CREATE\s+TRIGGER\s+IF\s+NOT\s+EXISTS\s+requests_key_monthly_usage[\s\S]*?END\s*;/i,
      () => `
      CREATE OR REPLACE FUNCTION fn_requests_key_monthly_usage()
      RETURNS TRIGGER AS $$
      DECLARE
        m TEXT;
      BEGIN
        IF NEW.key_id IS NOT NULL AND NEW.status = 'success' THEN
          m := sqlite_strftime('%Y-%m', NEW.created_at);
          IF m IS NOT NULL THEN
            INSERT INTO key_monthly_usage (key_id, month, requests, tokens)
            VALUES (NEW.key_id, m, 1, GREATEST(0, NEW.input_tokens) + GREATEST(0, NEW.output_tokens))
            ON CONFLICT (key_id, month) DO UPDATE SET
              requests = key_monthly_usage.requests + 1,
              tokens = key_monthly_usage.tokens + EXCLUDED.tokens;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS requests_key_monthly_usage ON requests;
      CREATE TRIGGER requests_key_monthly_usage
      AFTER INSERT ON requests
      FOR EACH ROW
      EXECUTE FUNCTION fn_requests_key_monthly_usage();
      `,
    );
  }

  // Handle DROP TRIGGER IF EXISTS requests_key_monthly_usage (PG requires ON <table>)
  preprocessed = preprocessed.replace(
    /DROP\s+TRIGGER\s+IF\s+EXISTS\s+requests_key_monthly_usage\s*;/gi,
    'DROP TRIGGER IF EXISTS requests_key_monthly_usage ON requests;',
  );

  // Rewrite INSERT OR IGNORE before placeholder numbering
  preprocessed = rewriteInsertOrIgnore(preprocessed);

  const segments = splitSqlSegments(preprocessed);
  let paramIndex = 0;
  const namedParams: string[] = [];
  const namedParamIndex = new Map<string, number>();

  const translatedSegments = segments.map((seg) => {
    if (seg.type !== 'code') return seg.text;

    let code = seg.text;

    // Placeholders: ? -> $1, $2, ... and @name -> $N
    code = code.replace(/\?|@([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name?: string) => {
      if (name) {
        let idx = namedParamIndex.get(name);
        if (idx === undefined) {
          idx = ++paramIndex;
          namedParamIndex.set(name, idx);
          namedParams.push(name);
        }
        return `$${idx}`;
      }
      return `$${++paramIndex}`;
    });

    // DDL types & autoincrement
    code = code.replace(
      /\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi,
      'BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY',
    );
    code = code.replace(/\bAUTOINCREMENT\b/gi, '');
    code = code.replace(/\bINTEGER\b/gi, 'BIGINT');
    code = code.replace(/\bBLOB\b/gi, 'BYTEA');
    code = code.replace(/\bREAL\b/gi, 'DOUBLE PRECISION');

    // SQLite functions -> PG helper functions
    code = code.replace(/\bdatetime\s*\(/gi, 'sqlite_datetime(');
    code = code.replace(/\bjulianday\s*\(/gi, 'sqlite_julianday(');
    code = code.replace(/\bstrftime\s*\(/gi, 'sqlite_strftime(');
    code = code.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');

    // SQLite system tables
    code = code.replace(
      /\bFROM\s+sqlite_master\b/gi,
      "FROM (SELECT tablename AS name, 'table'::text AS type, ''::text AS sql FROM pg_tables WHERE schemaname = 'public') AS sqlite_master",
    );
    code = code.replace(
      /\bFROM\s+sqlite_sequence\b/gi,
      "FROM (SELECT c.relname AS name, COALESCE(s.last_value, 0) AS seq FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_sequences s ON s.schemaname = n.nspname AND s.sequencename = c.relname || '_id_seq' WHERE n.nspname = 'public' AND c.relkind = 'r') AS sqlite_sequence",
    );

    return code;
  });

  let result = translatedSegments.join('');
  result = rewriteTwoArgMinMax(result);
  result = rewriteGlob(result);

  return { sql: result, isNoOp: false, namedParams };
}
