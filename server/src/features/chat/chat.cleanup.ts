// src/features/chat/chat.cleanup.ts
//
// Hourly (server.ts, with the other cleanups):
//   - activity log entries past their retention: joins and leaves after
//     ACTIVITY_RETENTION_DAYS_PEOPLE, everything else after ACTIVITY_RETENTION_DAYS_OTHER
//     (that includes the text of messages moderators deleted);
//   - files uploaded but never sent within UNSENT_ATTACHMENT_MAX_AGE_HOURS: removed
//     from Cloudinary, then from the database.
// With several server instances, pg_try_advisory_lock makes sure only one does it.
import type { PoolClient } from "pg";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import {
  ACTIVITY_RETENTION_DAYS_OTHER,
  ACTIVITY_RETENTION_DAYS_PEOPLE,
  UNSENT_ATTACHMENT_MAX_AGE_HOURS,
} from "./chat.types.ts";

// Any fixed number; must differ from the migration runner (727270), the auth cleanup
// (727271) and the moderation cleanup (727272).
const CHAT_CLEANUP_ADVISORY_LOCK_KEY = 727273;
// At most this many unsent files per run; the rest wait for the next hour.
const CHAT_CLEANUP_MAX_FILES = 500;

export const runChatCleanup = async (): Promise<void> => {
  let lockClient: PoolClient;
  try {
    lockClient = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_CLEANUP] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  try {
    const lock = await lockClient.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      CHAT_CLEANUP_ADVISORY_LOCK_KEY,
    ]);
    if (lock.rows[0]?.locked !== true) {
      return;
    }

    try {
      const activity = await lockClient.query(
        `DELETE FROM chat_activity
          WHERE (kind IN ('JOIN', 'LEAVE') AND created_at < now() - make_interval(days => $1))
             OR created_at < now() - make_interval(days => $2)`,
        [ACTIVITY_RETENTION_DAYS_PEOPLE, ACTIVITY_RETENTION_DAYS_OTHER],
      );
      if ((activity.rowCount ?? 0) > 0) {
        process.stdout.write(`[CHAT_CLEANUP] Removed ${activity.rowCount} old activity entries.\n`);
      }

      const files = await lockClient.query<{ id: string; public_id: string; resource_type: "image" | "video" | "raw" }>(
        `SELECT id, public_id, resource_type FROM chat_attachments
          WHERE message_id IS NULL AND created_at < now() - make_interval(hours => $1)
          ORDER BY created_at ASC
          LIMIT $2`,
        [UNSENT_ATTACHMENT_MAX_AGE_HOURS, CHAT_CLEANUP_MAX_FILES],
      );
      let removedFiles = 0;
      for (const file of files.rows) {
        try {
          // Built first: the SDK's types don't list `agent`, which it does pass on.
          const destroyOptions = { resource_type: file.resource_type, invalidate: true, agent: cloudinaryAgent };
          await cloudinary.uploader.destroy(file.public_id, destroyOptions);
        } catch (err) {
          // Kept in the database: tried again next hour.
          process.stderr.write(
            `[CHAT_CLEANUP] Removing unsent file ${file.public_id} from Cloudinary failed: ${inspect(err, { depth: null })}\n`,
          );
          continue;
        }
        // Only if it's still unsent (it can't be attached any more past the age, but be safe).
        await lockClient.query(`DELETE FROM chat_attachments WHERE id = $1 AND message_id IS NULL`, [file.id]);
        removedFiles = removedFiles + 1;
      }
      if (removedFiles > 0) {
        process.stdout.write(`[CHAT_CLEANUP] Removed ${removedFiles} files that were never sent.\n`);
      }
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [CHAT_CLEANUP_ADVISORY_LOCK_KEY]);
      } catch (unlockErr) {
        process.stderr.write(`[CHAT_CLEANUP] Releasing the advisory lock failed: ${inspect(unlockErr, { depth: null })}\n`);
      }
    }
  } catch (err) {
    process.stderr.write(`[CHAT_CLEANUP] The chat cleanup failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    lockClient.release();
  }
};
