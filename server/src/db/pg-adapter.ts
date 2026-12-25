import {
  MessageChannel,
  Worker,
  receiveMessageOnPort,
} from 'node:worker_threads';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, DbFactory, DbStatement } from './types.js';
import {
  PG_SQLITE_HELPERS_SQL,
  translatePragma,
  translateSql,
} from './pg-sql-translate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Synchronous `Db` adapter backed by PostgreSQL (`pg`) running in a dedicated
 * worker thread, synchronized with `SharedArrayBuffer` + `Atomics.wait`.
 *
 * This lets the entire synchronous `better-sqlite3`-shaped codebase (routes,
 * services, migrations, and transaction callbacks) run against PostgreSQL
 * without rewriting every callsite to async/await.
 */
export const pgDbFactory: DbFactory = (connectionString: string): Db => {
  const signalBuffer = new SharedArrayBuffer(4);
  const signal = new Int32Array(signalBuffer);
  const { port1, port2 } = new MessageChannel();

  // Resolve worker path for both `tsx` (.ts) and compiled `dist` (.js).
  const isTs = import.meta.url.endsWith('.ts');
  const workerFile = path.resolve(
    __dirname,
    isTs ? 'pg-worker.ts' : 'pg-worker.js',
  );

  const worker = new Worker(workerFile, {
    workerData: {
      connectionString,
      signalBuffer,
      port: port2,
    },
    transferList: [port2],
  });
  worker.unref();

  let closed = false;
  let reqId = 0;
  let transactionDepth = 0;
  let savepointSeq = 0;
  let tablesWithId = new Set<string>();

  function callWorker<T>(msg: Record<string, unknown>): T {
    if (closed) {
      throw new Error('PostgreSQL database connection is closed');
    }
    Atomics.store(signal, 0, 0);
    worker.postMessage({ id: ++reqId, ...msg });
    Atomics.wait(signal, 0, 0);
    const received = receiveMessageOnPort(port1);
    if (!received) {
      throw new Error('PostgreSQL worker did not return a response');
    }
    const payload = received.message as { error?: { message: string; code?: string; detail?: string; hint?: string } } & T;
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
      const err = new Error(payload.error.message) as Error & {
        code?: string;
        detail?: string;
        hint?: string;
      };
      if (payload.error.code) err.code = payload.error.code;
      if (payload.error.detail) err.detail = payload.error.detail;
      if (payload.error.hint) err.hint = payload.error.hint;
      throw err;
    }
    return payload;
  }

  function refreshTablesWithId(): void {
    const res = callWorker<{ rows: { table_name: string }[] }>({
      type: 'query',
      sql: "SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id'",
      params: [],
      mode: 'all',
    });
    tablesWithId = new Set(res.rows.map((r) => r.table_name.toLowerCase()));
  }

  function maybeAppendReturningId(pgSql: string): string {
    const trimmed = pgSql.trim().replace(/;+$/, '');
    if (!/^INSERT\s+INTO\s+/i.test(trimmed)) return pgSql;
    if (/\bRETURNING\b/i.test(trimmed)) return pgSql;
    const match = trimmed.match(/^INSERT\s+INTO\s+(?:public\.)?"?([A-Za-z0-9_]+)"?/i);
    if (!match) return pgSql;
    const tableName = match[1].toLowerCase();
    if (!tablesWithId.has(tableName)) return pgSql;
    return `${trimmed} RETURNING id`;
  }

  // Connect and install SQLite compatibility functions
  callWorker({ type: 'connect' });
  callWorker({ type: 'exec', sql: PG_SQLITE_HELPERS_SQL });
  refreshTablesWithId();

  function bindParams(params: unknown[], namedParams: string[]): unknown[] {
    if (
      namedParams.length > 0 &&
      params.length === 1 &&
      typeof params[0] === 'object' &&
      params[0] !== null &&
      !Array.isArray(params[0]) &&
      !Buffer.isBuffer(params[0])
    ) {
      const obj = params[0] as Record<string, unknown>;
      return namedParams.map((name) => obj[name]);
    }
    return params;
  }

  function prepareStatement(rawSql: string): DbStatement {
    const { sql: pgSql, isNoOp, namedParams } = translateSql(rawSql);

    return {
      get: (...params: unknown[]) => {
        if (isNoOp) return undefined;
        const res = callWorker<{ row: unknown }>({
          type: 'query',
          sql: pgSql,
          params: bindParams(params, namedParams),
          mode: 'get',
        });
        return res.row;
      },
      all: (...params: unknown[]) => {
        if (isNoOp) return [];
        const res = callWorker<{ rows: unknown[] }>({
          type: 'query',
          sql: pgSql,
          params: bindParams(params, namedParams),
          mode: 'all',
        });
        return res.rows;
      },
      run: (...params: unknown[]) => {
        if (isNoOp) return { changes: 0, lastInsertRowid: 0 };
        const runSql = maybeAppendReturningId(pgSql);
        const res = callWorker<{ changes: number; lastInsertRowid: number }>({
          type: 'query',
          sql: runSql,
          params: bindParams(params, namedParams),
          mode: 'run',
        });
        return {
          changes: res.changes,
          lastInsertRowid: res.lastInsertRowid,
        };
      },
    };
  }

  const database: Db = {
    name: 'postgresql',
    memory: false,
    prepare: (sql: string) => prepareStatement(sql),
    exec: (sql: string) => {
      const { sql: pgSql, isNoOp } = translateSql(sql);
      if (isNoOp) return;
      callWorker({ type: 'exec', sql: pgSql });
      if (/\b(?:CREATE|DROP|ALTER)\s+TABLE\b/i.test(sql)) {
        refreshTablesWithId();
      }
    },
    pragma: (source: string) => {
      const pgSql = translatePragma(source);
      if (pgSql === null) return [];
      const res = callWorker<{ rows: unknown[] }>({
        type: 'query',
        sql: pgSql,
        params: [],
        mode: 'all',
      });
      return res.rows;
    },
    close: () => {
      if (closed) return;
      try {
        callWorker({ type: 'close' });
      } catch {
        // ignore errors during shutdown
      }
      closed = true;
      port1.close();
      void worker.terminate();
    },
    transaction: <F extends (...args: any[]) => unknown>(fn: F): F => {
      const wrapped = function (this: unknown, ...args: Parameters<F>): ReturnType<F> {
        const outermost = transactionDepth === 0;
        const savepoint = `freellmapi_tx_${++savepointSeq}`;

        callWorker({
          type: 'exec',
          sql: outermost ? 'BEGIN' : `SAVEPOINT ${savepoint}`,
        });
        transactionDepth += 1;

        try {
          const result = fn.apply(this, args) as ReturnType<F>;
          if (result && typeof (result as { then?: unknown }).then === 'function') {
            throw new Error('Database transaction callbacks must be synchronous');
          }
          callWorker({
            type: 'exec',
            sql: outermost ? 'COMMIT' : `RELEASE SAVEPOINT ${savepoint}`,
          });
          return result;
        } catch (error) {
          try {
            if (outermost) {
              callWorker({ type: 'exec', sql: 'ROLLBACK' });
            } else {
              callWorker({ type: 'exec', sql: `ROLLBACK TO SAVEPOINT ${savepoint}` });
              callWorker({ type: 'exec', sql: `RELEASE SAVEPOINT ${savepoint}` });
            }
          } catch {
            // Preserve the original error if rollback itself fails.
          }
          throw error;
        } finally {
          transactionDepth -= 1;
        }
      };

      return wrapped as F;
    },
  };

  return database;
};
