// src/features/auth/auth.cleanup.ts
//
// Deletes auth rows nobody can use anymore, so the tables stay small, and accounts
// whose deletion grace period is over. server.ts runs
// it every hour. With several server instances, pg_try_advisory_lock makes sure only
// one of them does the work; the others skip that round.
//
// Deletes run in batches of CLEANUP_BATCH_SIZE so no single statement locks many rows
// or runs into PG_STATEMENT_TIMEOUT_MS.
import type { PoolClient } from "pg";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { deleteScheduledAccountForGood } from "./auth.service.ts";

// Any fixed number; must differ from the migration runner's lock (727270).
const CLEANUP_ADVISORY_LOCK_KEY = 727271;
const CLEANUP_BATCH_SIZE = 5000;
// Safety stop: at most this many batches per table per run (5000 x 200 = 1M rows).
const CLEANUP_MAX_BATCHES = 200;
// Accounts are deleted one by one (each may also have Cloudinary images to remove).
// At most this many per run; the rest wait for the next hour.
const CLEANUP_MAX_ACCOUNTS = 500;

export const runAuthCleanup = async (): Promise<void> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_CLEANUP] Getting a database connection for the cleanup failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // If the lock can't be released, the connection is destroyed instead of going back
  // to the pool: a session-level advisory lock lives exactly as long as its connection.
  let destroyConnection = false;

  try {
    let gotLock = false;
    try {
      const lockResult = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [CLEANUP_ADVISORY_LOCK_KEY],
      );
      gotLock = lockResult.rows[0]?.locked === true;
    } catch (err) {
      process.stderr.write(
        `[AUTH_CLEANUP] Taking the cleanup lock failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    if (!gotLock) {
      process.stdout.write(
        "[AUTH_CLEANUP] Another instance is running the cleanup, skipping this round.\n",
      );
      return;
    }

    try {
      // 1. Verification codes: useless once expired. One day of slack for support.
      let deletedCodes = 0;
      for (let batch = 1; batch <= CLEANUP_MAX_BATCHES; batch++) {
        let result;
        try {
          result = await client.query(
            `DELETE FROM email_verification_codes
              WHERE user_id IN (
                SELECT user_id FROM email_verification_codes
                 WHERE expires_at < now() - interval '1 day'
                 LIMIT $1
              )`,
            [CLEANUP_BATCH_SIZE],
          );
        } catch (err) {
          process.stderr.write(
            `[AUTH_CLEANUP] Deleting expired verification codes failed (batch ${batch}): ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
        const count = result.rowCount ?? 0;
        deletedCodes = deletedCodes + count;
        if (count < CLEANUP_BATCH_SIZE) {
          break;
        }
      }

      // 2. Reset links: kept 7 days after expiry (who asked for a reset, from which IP).
      let deletedResetTokens = 0;
      for (let batch = 1; batch <= CLEANUP_MAX_BATCHES; batch++) {
        let result;
        try {
          result = await client.query(
            `DELETE FROM password_reset_tokens
              WHERE id IN (
                SELECT id FROM password_reset_tokens
                 WHERE expires_at < now() - interval '7 days'
                 LIMIT $1
              )`,
            [CLEANUP_BATCH_SIZE],
          );
        } catch (err) {
          process.stderr.write(
            `[AUTH_CLEANUP] Deleting old password reset tokens failed (batch ${batch}): ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
        const count = result.rowCount ?? 0;
        deletedResetTokens = deletedResetTokens + count;
        if (count < CLEANUP_BATCH_SIZE) {
          break;
        }
      }

      // 3. Refresh tokens. Rotated rows must be KEPT while their session can still be
      //    used: replaying one of them is how token theft is detected. So we only
      //    delete whole sessions (families) that are finished:
      //    a) past their hard end (family_expires_at), or
      //    b) with no live token left and no activity for 30 days (logged out,
      //       revoked, or idle until expiry).
      let deletedRefreshTokens = 0;
      for (let batch = 1; batch <= CLEANUP_MAX_BATCHES; batch++) {
        let result;
        try {
          result = await client.query(
            `DELETE FROM refresh_tokens
              WHERE id IN (
                SELECT rt.id FROM refresh_tokens rt
                 WHERE rt.family_expires_at < now() - interval '1 day'
                    OR NOT EXISTS (
                      SELECT 1 FROM refresh_tokens recent
                       WHERE recent.family_id = rt.family_id
                         AND (
                           (recent.revoked_at IS NULL AND recent.expires_at > now() - interval '30 days')
                           OR recent.revoked_at > now() - interval '30 days'
                         )
                    )
                 LIMIT $1
              )`,
            [CLEANUP_BATCH_SIZE],
          );
        } catch (err) {
          process.stderr.write(
            `[AUTH_CLEANUP] Deleting finished refresh token sessions failed (batch ${batch}): ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
        const count = result.rowCount ?? 0;
        deletedRefreshTokens = deletedRefreshTokens + count;
        if (count < CLEANUP_BATCH_SIZE) {
          break;
        }
      }

      // 4. Email change requests: useless once expired. One day of slack, like codes.
      let deletedEmailChanges = 0;
      for (let batch = 1; batch <= CLEANUP_MAX_BATCHES; batch++) {
        let result;
        try {
          result = await client.query(
            `DELETE FROM email_change_requests
              WHERE user_id IN (
                SELECT user_id FROM email_change_requests
                 WHERE expires_at < now() - interval '1 day'
                 LIMIT $1
              )`,
            [CLEANUP_BATCH_SIZE],
          );
        } catch (err) {
          process.stderr.write(
            `[AUTH_CLEANUP] Deleting expired email change requests failed (batch ${batch}): ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
        const count = result.rowCount ?? 0;
        deletedEmailChanges = deletedEmailChanges + count;
        if (count < CLEANUP_BATCH_SIZE) {
          break;
        }
      }

      // 5. Accounts whose deletion grace period is over: deleted for good. One failing
      //    account is logged and skipped, so it can't block the others.
      let dueAccounts;
      try {
        dueAccounts = await client.query<{ id: string }>(
          `SELECT id FROM users
            WHERE delete_after IS NOT NULL AND delete_after <= now()
            ORDER BY delete_after
            LIMIT $1`,
          [CLEANUP_MAX_ACCOUNTS],
        );
      } catch (err) {
        process.stderr.write(
          `[AUTH_CLEANUP] Reading the accounts due for deletion failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      let deletedAccounts = 0;
      for (const account of dueAccounts.rows) {
        try {
          const wasDeleted = await deleteScheduledAccountForGood(account.id);
          if (wasDeleted) {
            deletedAccounts = deletedAccounts + 1;
          }
        } catch (err) {
          process.stderr.write(
            `[AUTH_CLEANUP] Deleting account ${account.id} for good failed, will try again next run: ${inspect(err, { depth: null })}\n`,
          );
        }
      }

      process.stdout.write(
        `[AUTH_CLEANUP] Done: ${deletedCodes} verification codes, ${deletedResetTokens} reset tokens, ${deletedRefreshTokens} refresh tokens, ${deletedEmailChanges} email change requests, ${deletedAccounts} accounts past their deletion date deleted.\n`,
      );
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [
          CLEANUP_ADVISORY_LOCK_KEY,
        ]);
      } catch (err) {
        destroyConnection = true;
        process.stderr.write(
          `[AUTH_CLEANUP] Releasing the cleanup lock failed, closing the connection to free it: ${inspect(err, { depth: null })}\n`,
        );
      }
    }
  } finally {
    client.release(destroyConnection);
  }
};
