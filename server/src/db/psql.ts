// src/db/psql.ts
//
// One pg Pool per Node process. Every query in the app goes through it.
// Size it with PG_POOL_MAX so that (instances x PG_POOL_MAX) stays under the
// database's connection limit. On Neon, DATABASE_URL should be the pooler URL.
import pg from "pg";
import { inspect } from "node:util";
import {
  DATABASE_URL,
  PG_POOL_MAX,
  PG_POOL_IDLE_TIMEOUT_MS,
  PG_CONNECTION_TIMEOUT_MS,
  PG_STATEMENT_TIMEOUT_MS,
} from "../config/env.ts";

const { Pool } = pg;

let createdPool: pg.Pool;
try {
  createdPool = new Pool({
    connectionString: DATABASE_URL,
    max: PG_POOL_MAX,
    idleTimeoutMillis: PG_POOL_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: PG_CONNECTION_TIMEOUT_MS,
    // Server side: Postgres cancels any statement running longer than this.
    statement_timeout: PG_STATEMENT_TIMEOUT_MS,
    // Client side: pg gives up waiting slightly after the server would have cancelled.
    query_timeout: PG_STATEMENT_TIMEOUT_MS + 1000,
    application_name: "far-farm-land-api",
  });
} catch (err) {
  // The URL itself is never logged: it contains the database password.
  process.stderr.write(
    `[PG_POOL] Creating the Postgres pool from DATABASE_URL failed: ${inspect(err, { depth: null })}\n`,
  );
  throw err;
}

export const pool = createdPool;

// An idle client can lose its connection (database restart, network blip).
// Without this listener pg would emit an unhandled "error" event and crash the process.
pool.on("error", (err: Error) => {
  process.stderr.write(
    `[PG_POOL_IDLE_ERROR] An idle Postgres client errored (poolTotal=${pool.totalCount}, poolIdle=${pool.idleCount}, poolWaiting=${pool.waitingCount}): ${inspect(err, { depth: null })}\n`,
  );
});

// Called once at startup. Retries with exponential backoff so a database that is
// still waking up (Neon scales to zero) does not kill the deploy.
export const connectPostgresWithRetry = async (
  maxAttempts: number,
): Promise<void> => {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await pool.query("SELECT 1 AS ok");
      if (result.rows.length === 1) {
        process.stdout.write("[PG] Postgres connected and ready.\n");
        return;
      }
    } catch (err) {
      lastError = err;
      process.stderr.write(
        `[PG_CONNECT_RETRY] Postgres connection attempt ${attempt} of ${maxAttempts} failed: ${inspect(err, { depth: null })}\n`,
      );
    }

    if (attempt < maxAttempts) {
      const delayMs = Math.pow(2, attempt - 1) * 1000;
      try {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      } catch (err) {
        process.stderr.write(
          `[PG_CONNECT_RETRY] Waiting ${delayMs}ms before the next Postgres attempt failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    }
  }

  throw new Error(`Postgres is unreachable after ${maxAttempts} attempts.`, {
    cause: lastError,
  });
};
