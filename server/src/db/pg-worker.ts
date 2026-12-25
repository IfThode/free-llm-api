import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import pg from 'pg';

interface WorkerInitData {
  connectionString: string;
  signalBuffer: SharedArrayBuffer;
  port: MessagePort;
}

type WorkerRequest =
  | { id: number; type: 'connect' }
  | { id: number; type: 'query'; sql: string; params: unknown[]; mode: 'get' | 'all' | 'run' }
  | { id: number; type: 'exec'; sql: string }
  | { id: number; type: 'close' };

const { connectionString, signalBuffer, port } = workerData as WorkerInitData;
const signal = new Int32Array(signalBuffer);

// Match SQLite's JS types:
// - INT8 (COUNT, SUM, BIGINT) -> number when safe integer
// - NUMERIC / DECIMAL -> float
// - TIMESTAMP / TIMESTAMPTZ -> raw string (do not coerce to Date)
pg.types.setTypeParser(20, (val: string) => {
  const n = Number(val);
  return Number.isSafeInteger(n) ? n : val;
});
pg.types.setTypeParser(1700, (val: string) => parseFloat(val));
pg.types.setTypeParser(1114, (val: string) => val);
pg.types.setTypeParser(1184, (val: string) => val);

let client: pg.Client | null = null;
let inTransaction = false;

function createClient(): pg.Client {
  const c = new pg.Client({
    connectionString,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  });
  c.on('error', (err) => {
    // Prevent unhandled error event from crashing the worker;
    // the next query will reconnect if outside a transaction.
    console.error('[pg-worker] client error:', err.message);
  });
  return c;
}

async function ensureConnected(): Promise<pg.Client> {
  if (!client) {
    client = createClient();
    await client.connect();
  }
  return client;
}

function isConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  const code = e.code ?? '';
  const msg = e.message ?? '';
  return (
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    msg.includes('Connection terminated') ||
    msg.includes('Client has encountered a connection error') ||
    msg.includes('not queryable')
  );
}

async function reconnect(): Promise<pg.Client> {
  if (client) {
    try {
      await client.end();
    } catch {
      // ignore close errors on dead socket
    }
    client = null;
  }
  return ensureConnected();
}

function trackTransactionState(sql: string): void {
  const trimmed = sql.trim().toUpperCase();
  if (trimmed === 'BEGIN' || trimmed.startsWith('BEGIN ')) {
    inTransaction = true;
  } else if (
    trimmed === 'COMMIT' ||
    trimmed.startsWith('COMMIT ') ||
    trimmed === 'ROLLBACK' ||
    trimmed === 'END'
  ) {
    inTransaction = false;
  }
}

async function runWithReconnect<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = await ensureConnected();
  try {
    return await fn(c);
  } catch (err) {
    if (!inTransaction && isConnectionError(err)) {
      const fresh = await reconnect();
      return await fn(fresh);
    }
    throw err;
  }
}

function respond(payload: unknown, ok: boolean): void {
  port.postMessage(payload);
  Atomics.store(signal, 0, ok ? 1 : 2);
  Atomics.notify(signal, 0, 1);
}

parentPort?.on('message', async (req: WorkerRequest) => {
  try {
    if (req.type === 'connect') {
      await ensureConnected();
      respond({ ok: true }, true);
      return;
    }

    if (req.type === 'close') {
      if (client) {
        await client.end();
        client = null;
      }
      respond({ ok: true }, true);
      return;
    }

    if (req.type === 'exec') {
      trackTransactionState(req.sql);
      await runWithReconnect((c) => c.query(req.sql));
      respond({ ok: true }, true);
      return;
    }

    if (req.type === 'query') {
      trackTransactionState(req.sql);
      const res = await runWithReconnect((c) => c.query(req.sql, req.params));
      if (req.mode === 'get') {
        respond({ row: res.rows[0] ?? undefined }, true);
      } else if (req.mode === 'all') {
        respond({ rows: res.rows }, true);
      } else {
        const lastInsertRowid =
          res.rows.length > 0 && res.rows[0] && 'id' in res.rows[0]
            ? Number(res.rows[0].id)
            : 0;
        respond(
          {
            changes: res.rowCount ?? 0,
            lastInsertRowid: Number.isFinite(lastInsertRowid) ? lastInsertRowid : 0,
          },
          true,
        );
      }
      return;
    }
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string; detail?: string; hint?: string };
    respond(
      {
        error: {
          message: e?.message ?? String(err),
          code: e?.code,
          detail: e?.detail,
          hint: e?.hint,
        },
      },
      false,
    );
  }
});
