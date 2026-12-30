// src/features/learn/learn.cleanup.ts
//
// Hourly (server.ts, with the other cleanups): library files whose document is gone
// (deleted, its shelf deleted, or its owner's account deleted) are removed from
// Cloudinary. The database trigger put them in learn_file_trash; a file that can't be
// removed stays there and is tried again next hour.
// With several server instances, pg_try_advisory_lock makes sure only one does it.
import type { PoolClient } from "pg";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_ENABLED } from "../../config/env.ts";
import { LEARN_CLASS_HISTORY_RETENTION_DAYS } from "./learn.types.ts";

// Any fixed number, different from every other lock (727270-727273 are taken).
const LEARN_CLEANUP_ADVISORY_LOCK_KEY = 727280;
// At most this many files per run; the rest wait for the next hour.
const LEARN_CLEANUP_MAX_FILES = 500;

export const runLearnCleanup = async (): Promise<void> => {
  let lockClient: PoolClient;
  try {
    lockClient = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLEANUP] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  try {
    const lock = await lockClient.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      LEARN_CLEANUP_ADVISORY_LOCK_KEY,
    ]);
    if (lock.rows[0]?.locked !== true) {
      return;
    }

    try {
      if (CLOUDINARY_ENABLED) {
        const files = await lockClient.query<{ public_id: string }>(
          `SELECT public_id FROM learn_file_trash ORDER BY created_at ASC LIMIT $1`,
          [LEARN_CLEANUP_MAX_FILES],
        );
        let removedFiles = 0;
        for (const file of files.rows) {
          let destroyRes: { result?: unknown } | undefined;
          try {
            // Built first: the SDK's types don't list `agent`, which it does pass on.
            const destroyOptions = { resource_type: "raw", type: "private", invalidate: true, agent: cloudinaryAgent };
            destroyRes = (await cloudinary.uploader.destroy(file.public_id, destroyOptions)) as { result?: unknown };
          } catch (err) {
            process.stderr.write(
              `[LEARN_CLEANUP] Removing library file ${file.public_id} from Cloudinary failed: ${inspect(err, { depth: null })}\n`,
            );
            continue;
          }
          if (destroyRes?.result !== "ok" && destroyRes?.result !== "not found") {
            process.stderr.write(
              `[LEARN_CLEANUP] Cloudinary refused removing ${file.public_id} (result=${inspect(destroyRes?.result, { depth: null })}); keeping in trash for retry.\n`,
            );
            continue;
          }
          await lockClient.query(`DELETE FROM learn_file_trash WHERE public_id = $1`, [file.public_id]);
          removedFiles = removedFiles + 1;
        }
        if (removedFiles > 0) {
          process.stdout.write(`[LEARN_CLEANUP] Removed ${removedFiles} library files that were deleted.\n`);
        }
      }

      // Prune class member/moderation history older than 90 days.
      try {
        const pruned = await lockClient.query(
          `DELETE FROM learn_class_history WHERE created_at < now() - make_interval(days => $1)`,
          [LEARN_CLASS_HISTORY_RETENTION_DAYS],
        );
        if ((pruned.rowCount ?? 0) > 0) {
          process.stdout.write(
            `[LEARN_CLEANUP] Removed ${pruned.rowCount} class history rows older than ${LEARN_CLASS_HISTORY_RETENTION_DAYS} days.\n`,
          );
        }
      } catch (historyErr) {
        process.stderr.write(
          `[LEARN_CLEANUP] Removing old class history failed: ${inspect(historyErr, { depth: null })}\n`,
        );
      }
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [LEARN_CLEANUP_ADVISORY_LOCK_KEY]);
      } catch (unlockErr) {
        process.stderr.write(`[LEARN_CLEANUP] Releasing the advisory lock failed: ${inspect(unlockErr, { depth: null })}\n`);
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLEANUP] The library cleanup failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    lockClient.release();
  }
};
