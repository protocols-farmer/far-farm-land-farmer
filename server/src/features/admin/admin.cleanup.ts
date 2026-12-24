// src/features/admin/admin.cleanup.ts
//
// Deletes for good the content a moderator removed more than
// REMOVED_CONTENT_RETENTION_DAYS ago (never what reports hid automatically: that waits
// for an admin) (until then an admin can put it back). server.ts
// runs it every hour, after the auth cleanup. With several server instances,
// pg_try_advisory_lock makes sure only one of them does the work.
//
// Each item is deleted in its own short transaction, locked and checked again
// (removed_at still old enough), so an admin restoring it at the same moment wins or
// loses cleanly. Cloudinary files go after the commit, like the normal deletes:
//   - post        -> the post and every image (cover, content, guide, journey);
//   - comment     -> kept as a "[deleted]" placeholder if it has replies, otherwise
//                    deleted with any empty placeholders above it (like deleteComment);
//   - opportunity -> the opportunity and its company logo;
//   - update      -> the update.
import type { PoolClient } from "pg";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS } from "../../db/cloudinary.ts";
import { COMMENT_MAX_DEPTH } from "../comments/comments.types.ts";
import { REMOVED_CONTENT_RETENTION_DAYS } from "./admin.types.ts";

// Any fixed number; must differ from the migration runner (727270) and the auth
// cleanup (727271).
const MODERATION_CLEANUP_ADVISORY_LOCK_KEY = 727272;
// At most this many items of each kind per run; the rest wait for the next hour.
const MODERATION_CLEANUP_MAX_PER_KIND = 500;

export const runModerationCleanup = async (): Promise<void> => {
  let lockClient: PoolClient;
  try {
    lockClient = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[MODERATION_CLEANUP] Getting a database connection for the cleanup failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // If the lock can't be released, the connection is destroyed instead of going back
  // to the pool: a session-level advisory lock lives as long as its connection.
  let destroyConnection = false;

  try {
    let gotLock = false;
    try {
      const lockResult = await lockClient.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [MODERATION_CLEANUP_ADVISORY_LOCK_KEY],
      );
      gotLock = lockResult.rows[0]?.locked === true;
    } catch (err) {
      process.stderr.write(
        `[MODERATION_CLEANUP] Taking the cleanup lock failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    if (!gotLock) {
      process.stdout.write(
        "[MODERATION_CLEANUP] Another instance is running the cleanup, skipping this round.\n",
      );
      return;
    }

    try {
      // ---------------------------------------------------------------- posts
      let duePosts;
      try {
        duePosts = await pool.query<{ id: string }>(
          `SELECT id FROM posts
            WHERE removed_at <= now() - make_interval(days => $1)
              AND NOT removed_automatically
            ORDER BY removed_at
            LIMIT $2`,
          [REMOVED_CONTENT_RETENTION_DAYS, MODERATION_CLEANUP_MAX_PER_KIND],
        );
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Finding removed posts to delete failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      let deletedPosts = 0;
      for (const duePost of duePosts.rows) {
        const imagePublicIds: string[] = [];
        let deleted = false;
        let client: PoolClient;
        try {
          client = await pool.connect();
        } catch (err) {
          process.stderr.write(
            `[MODERATION_CLEANUP] Getting a connection to delete post ${duePost.id} failed, will try again next run: ${inspect(err, { depth: null })}\n`,
          );
          continue;
        }
        try {
          await client.query("BEGIN");
          const locked = await client.query<{ id: string }>(
            `SELECT id FROM posts
              WHERE id = $1
                AND removed_at <= now() - make_interval(days => $2)
                AND NOT removed_automatically
                FOR UPDATE`,
            [duePost.id, REMOVED_CONTENT_RETENTION_DAYS],
          );
          if (locked.rows[0] !== undefined) {
            const images = await client.query<{ public_id: string }>(
              `SELECT public_id FROM post_images WHERE post_id = $1
               UNION ALL
               SELECT public_id FROM post_content_images WHERE post_id = $1
               UNION ALL
               SELECT g.image_public_id
                 FROM guide_sections g
                 JOIN guide_steps s ON s.id = g.step_id
                WHERE s.post_id = $1 AND g.image_public_id IS NOT NULL
               UNION ALL
               SELECT image_public_id
                 FROM project_journey_entries
                WHERE post_id = $1 AND image_public_id IS NOT NULL`,
              [duePost.id],
            );
            for (const imageRow of images.rows) {
              imagePublicIds.push(imageRow.public_id);
            }
            await client.query("DELETE FROM posts WHERE id = $1", [duePost.id]);
            deleted = true;
          }
          await client.query("COMMIT");
        } catch (err) {
          deleted = false;
          imagePublicIds.length = 0;
          process.stderr.write(
            `[MODERATION_CLEANUP] Deleting removed post ${duePost.id} failed, rolling back, will try again next run: ${inspect(err, { depth: null })}\n`,
          );
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            process.stderr.write(
              `[MODERATION_CLEANUP] ROLLBACK failed for post ${duePost.id}: ${inspect(rollbackError, { depth: null })}\n`,
            );
          }
        } finally {
          client.release();
        }

        if (deleted) {
          deletedPosts = deletedPosts + 1;
          const destroyPromises = [];
          for (const publicId of imagePublicIds) {
            destroyPromises.push(cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS));
          }
          let destroyResults;
          try {
            destroyResults = await Promise.allSettled(destroyPromises);
          } catch (err) {
            process.stderr.write(
              `[MODERATION_CLEANUP] Waiting for the images of purged post ${duePost.id} to be deleted failed: ${inspect(err, { depth: null })}\n`,
            );
            throw err;
          }
          for (let index = 0; index < destroyResults.length; index++) {
            const destroyResult = destroyResults[index];
            if (destroyResult !== undefined && destroyResult.status === "rejected") {
              process.stderr.write(
                `[MODERATION_CLEANUP] Deleting image ${String(imagePublicIds[index])} of purged post ${duePost.id} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
              );
            }
          }
        }
      }

      // ------------------------------------------------------------- comments
      let dueComments;
      try {
        dueComments = await pool.query<{ id: string }>(
          `SELECT id FROM comments
            WHERE removed_at <= now() - make_interval(days => $1)
              AND NOT removed_automatically
            ORDER BY removed_at
            LIMIT $2`,
          [REMOVED_CONTENT_RETENTION_DAYS, MODERATION_CLEANUP_MAX_PER_KIND],
        );
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Finding removed comments to delete failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      let deletedComments = 0;
      let placeholderComments = 0;
      for (const dueComment of dueComments.rows) {
        let client: PoolClient;
        try {
          client = await pool.connect();
        } catch (err) {
          process.stderr.write(
            `[MODERATION_CLEANUP] Getting a connection to delete comment ${dueComment.id} failed, will try again next run: ${inspect(err, { depth: null })}\n`,
          );
          continue;
        }
        try {
          await client.query("BEGIN");
          const locked = await client.query<{ parent_id: string | null; replies_count: number }>(
            `SELECT parent_id, replies_count
               FROM comments
              WHERE id = $1
                AND removed_at <= now() - make_interval(days => $2)
                AND NOT removed_automatically
                FOR UPDATE`,
            [dueComment.id, REMOVED_CONTENT_RETENTION_DAYS],
          );
          const lockedRow = locked.rows[0];
          if (lockedRow !== undefined) {
            if (lockedRow.replies_count > 0) {
              // Replies keep their place: it becomes a "[deleted]" placeholder. It was
              // already off the comment count (removed), and stays off (deleted).
              await client.query(
                `UPDATE comments
                    SET body = '', author_id = NULL, edited_at = NULL, deleted_at = now(),
                        removed_at = NULL, removed_by = NULL, removal_reason = NULL
                  WHERE id = $1`,
                [dueComment.id],
              );
              await client.query("DELETE FROM comment_mentions WHERE comment_id = $1", [dueComment.id]);
              await client.query("DELETE FROM comment_likes WHERE comment_id = $1", [dueComment.id]);
              placeholderComments = placeholderComments + 1;
            } else {
              await client.query("DELETE FROM comments WHERE id = $1", [dueComment.id]);
              // Placeholders above that now have no replies left go too.
              let nextParentId = lockedRow.parent_id;
              let steps = 0;
              while (nextParentId !== null && steps < COMMENT_MAX_DEPTH) {
                steps = steps + 1;
                const parentResult = await client.query<{
                  parent_id: string | null;
                  replies_count: number;
                  is_deleted: boolean;
                }>(
                  `SELECT parent_id, replies_count, deleted_at IS NOT NULL AS is_deleted
                     FROM comments
                    WHERE id = $1
                      FOR UPDATE`,
                  [nextParentId],
                );
                const parentRow = parentResult.rows[0];
                if (parentRow === undefined || !parentRow.is_deleted || parentRow.replies_count > 0) {
                  break;
                }
                await client.query("DELETE FROM comments WHERE id = $1", [nextParentId]);
                nextParentId = parentRow.parent_id;
              }
              deletedComments = deletedComments + 1;
            }
          }
          await client.query("COMMIT");
        } catch (err) {
          process.stderr.write(
            `[MODERATION_CLEANUP] Deleting removed comment ${dueComment.id} failed, rolling back, will try again next run: ${inspect(err, { depth: null })}\n`,
          );
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            process.stderr.write(
              `[MODERATION_CLEANUP] ROLLBACK failed for comment ${dueComment.id}: ${inspect(rollbackError, { depth: null })}\n`,
            );
          }
        } finally {
          client.release();
        }
      }

      // -------------------------------------------------------- opportunities
      let deletedOpportunities;
      try {
        deletedOpportunities = await pool.query<{ id: string; company_logo_public_id: string | null }>(
          `DELETE FROM opportunities
            WHERE id IN (
              SELECT id FROM opportunities
               WHERE removed_at <= now() - make_interval(days => $1)
               ORDER BY removed_at
               LIMIT $2
               FOR UPDATE SKIP LOCKED
            )
            RETURNING id, company_logo_public_id`,
          [REMOVED_CONTENT_RETENTION_DAYS, MODERATION_CLEANUP_MAX_PER_KIND],
        );
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Deleting removed opportunities failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      const logoPublicIds: string[] = [];
      for (const opportunityRow of deletedOpportunities.rows) {
        if (opportunityRow.company_logo_public_id !== null) {
          logoPublicIds.push(opportunityRow.company_logo_public_id);
        }
      }
      const logoPromises = [];
      for (const publicId of logoPublicIds) {
        logoPromises.push(cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS));
      }
      let logoResults;
      try {
        logoResults = await Promise.allSettled(logoPromises);
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Waiting for the logos of purged opportunities to be deleted failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      for (let index = 0; index < logoResults.length; index++) {
        const logoResult = logoResults[index];
        if (logoResult !== undefined && logoResult.status === "rejected") {
          process.stderr.write(
            `[MODERATION_CLEANUP] Deleting logo ${String(logoPublicIds[index])} of a purged opportunity failed, it is now an orphan in Cloudinary: ${inspect(logoResult.reason, { depth: null })}\n`,
          );
        }
      }

      // -------------------------------------------------------------- updates
      let deletedUpdates;
      try {
        deletedUpdates = await pool.query(
          `DELETE FROM app_updates
            WHERE id IN (
              SELECT id FROM app_updates
               WHERE removed_at <= now() - make_interval(days => $1)
               ORDER BY removed_at
               LIMIT $2
               FOR UPDATE SKIP LOCKED
            )`,
          [REMOVED_CONTENT_RETENTION_DAYS, MODERATION_CLEANUP_MAX_PER_KIND],
        );
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Deleting removed updates failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      // ------------------------------------------------- appeals with nothing left
      // A suspension that ran out (or a sanction lifted some other way) leaves its
      // pending appeal with nothing to decide.
      let closedAppeals;
      try {
        closedAppeals = await pool.query(
          `UPDATE user_appeals ap
              SET status = 'closed', decided_at = now()
             FROM user_sanctions s
            WHERE s.id = ap.sanction_id
              AND ap.status = 'pending'
              AND (s.lifted_at IS NOT NULL OR (s.ends_at IS NOT NULL AND s.ends_at <= now()))`,
        );
      } catch (err) {
        process.stderr.write(
          `[MODERATION_CLEANUP] Closing appeals of ended sanctions failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      process.stdout.write(
        `[MODERATION_CLEANUP] Closed ${closedAppeals.rowCount ?? 0} appeal(s) whose suspension or ban had ended.\n`,
      );
      process.stdout.write(
        `[MODERATION_CLEANUP] Done: ${deletedPosts} posts, ${deletedComments} comments (+${placeholderComments} kept as placeholders), ${deletedOpportunities.rowCount ?? 0} opportunities, ${deletedUpdates.rowCount ?? 0} updates removed more than ${REMOVED_CONTENT_RETENTION_DAYS} days ago deleted for good.\n`,
      );
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [MODERATION_CLEANUP_ADVISORY_LOCK_KEY]);
      } catch (err) {
        destroyConnection = true;
        process.stderr.write(
          `[MODERATION_CLEANUP] Releasing the cleanup lock failed, closing the connection to free it: ${inspect(err, { depth: null })}\n`,
        );
      }
    }
  } finally {
    lockClient.release(destroyConnection);
  }
};
