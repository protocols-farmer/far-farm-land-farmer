// src/features/reports/reports.service.ts
//
// A member reports a post, a comment or a profile.
//
// Rules (checked in one transaction, with the target locked so two reports can't race
// past the "already reported" check or the hide count):
//   - only what the reporter can see right now can be reported (same visibility rules
//     as the public API: not removed, author not banned / being deleted, published);
//   - nobody reports their own post, comment or profile;
//   - one open report per member and target (they can report again once it's closed);
//   - CONTENT_REPORTS_TO_HIDE open reports from different members hide a post or a
//     comment (removed_automatically) until an admin decides. Not for content written
//     by an admin, and never for profiles.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { ADMIN_ROLES } from "../admin/admin.types.ts";
import { AUTOMATIC_HIDE_REASON, CONTENT_REPORTS_TO_HIDE } from "./reports.types.ts";
import type { ContentReportReason, ReportContentResult } from "./reports.types.ts";

// ===========================================================================
// POST /posts/:postId/reports
// ===========================================================================
export const reportPost = async (
  reporterId: string,
  postId: string,
  reason: ContentReportReason,
  details: string | null,
): Promise<ReportContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[REPORTS_POST] Getting a database connection to report post ${postId} (reporter ${reporterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "own_content" | "already_reported" | null = null;
  let hiddenForReview = false;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; author_role: UserRole | null }>(
        `SELECT p.author_id, u.role AS author_role
           FROM posts p
           LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
            AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
            FOR UPDATE OF p`,
        [postId],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.author_id === reporterId) {
        abortOutcome = "own_content";
      }

      if (abortOutcome === null) {
        const existing = await client.query(
          `SELECT 1 FROM content_reports
            WHERE target_type = 'post' AND post_id = $1 AND reporter_id = $2 AND status = 'open'`,
          [postId, reporterId],
        );
        if (existing.rows.length > 0) {
          abortOutcome = "already_reported";
        }
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        await client.query(
          `INSERT INTO content_reports (target_type, post_id, reporter_id, reason, details)
           VALUES ('post', $1, $2, $3, $4)`,
          [postId, reporterId, reason, details],
        );

        let authorIsAdmin = false;
        for (const adminRole of ADMIN_ROLES) {
          if (adminRole === lockedRow.author_role) {
            authorIsAdmin = true;
          }
        }
        if (!authorIsAdmin) {
          const counted = await client.query<{ reporters_count: string }>(
            `SELECT count(DISTINCT reporter_id) AS reporters_count
               FROM content_reports
              WHERE target_type = 'post' AND post_id = $1 AND status = 'open' AND reporter_id IS NOT NULL`,
            [postId],
          );
          const countedRow = counted.rows[0];
          if (countedRow !== undefined && Number(countedRow.reporters_count) >= CONTENT_REPORTS_TO_HIDE) {
            await client.query(
              `UPDATE posts
                  SET removed_at = now(),
                      removed_by = NULL,
                      removal_reason = $2,
                      removed_automatically = true
                WHERE id = $1`,
              [postId, AUTOMATIC_HIDE_REASON],
            );
            hiddenForReview = true;
          }
        }

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[REPORTS_POST] Reporting post ${postId} (reporter ${reporterId}, reason ${reason}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[REPORTS_POST] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (hiddenForReview) {
    process.stdout.write(
      `[REPORTS_POST] Post ${postId} reached ${CONTENT_REPORTS_TO_HIDE} open reports and is hidden until an admin decides.\n`,
    );
  }
  return { outcome: "reported", hiddenForReview: hiddenForReview };
};

// ===========================================================================
// POST /comments/:commentId/reports
// ===========================================================================
export const reportComment = async (
  reporterId: string,
  commentId: string,
  reason: ContentReportReason,
  details: string | null,
): Promise<ReportContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[REPORTS_COMMENT] Getting a database connection to report comment ${commentId} (reporter ${reporterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "own_content" | "already_reported" | null = null;
  let hiddenForReview = false;

  try {
    try {
      await client.query("BEGIN");

      // The comment, its post and both authors must be visible, like in the thread.
      const locked = await client.query<{ author_id: string | null; author_role: UserRole | null }>(
        `SELECT c.author_id, cu.role AS author_role
           FROM comments c
           JOIN posts p ON p.id = c.post_id
           LEFT JOIN users cu ON cu.id = c.author_id AND cu.delete_after IS NULL
           LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            AND c.removed_at IS NULL
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
            AND cu.id IS NOT NULL
            AND (cu.status = 'active' OR (cu.banned_until IS NOT NULL AND cu.banned_until <= now()))
            AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))
            FOR UPDATE OF c`,
        [commentId],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.author_id === reporterId) {
        abortOutcome = "own_content";
      }

      if (abortOutcome === null) {
        const existing = await client.query(
          `SELECT 1 FROM content_reports
            WHERE target_type = 'comment' AND comment_id = $1 AND reporter_id = $2 AND status = 'open'`,
          [commentId, reporterId],
        );
        if (existing.rows.length > 0) {
          abortOutcome = "already_reported";
        }
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        await client.query(
          `INSERT INTO content_reports (target_type, comment_id, reporter_id, reason, details)
           VALUES ('comment', $1, $2, $3, $4)`,
          [commentId, reporterId, reason, details],
        );

        let authorIsAdmin = false;
        for (const adminRole of ADMIN_ROLES) {
          if (adminRole === lockedRow.author_role) {
            authorIsAdmin = true;
          }
        }
        if (!authorIsAdmin) {
          const counted = await client.query<{ reporters_count: string }>(
            `SELECT count(DISTINCT reporter_id) AS reporters_count
               FROM content_reports
              WHERE target_type = 'comment' AND comment_id = $1 AND status = 'open' AND reporter_id IS NOT NULL`,
            [commentId],
          );
          const countedRow = counted.rows[0];
          if (countedRow !== undefined && Number(countedRow.reporters_count) >= CONTENT_REPORTS_TO_HIDE) {
            // The comment counter trigger takes it off the post's comment count.
            await client.query(
              `UPDATE comments
                  SET removed_at = now(),
                      removed_by = NULL,
                      removal_reason = $2,
                      removed_automatically = true
                WHERE id = $1`,
              [commentId, AUTOMATIC_HIDE_REASON],
            );
            hiddenForReview = true;
          }
        }

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[REPORTS_COMMENT] Reporting comment ${commentId} (reporter ${reporterId}, reason ${reason}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[REPORTS_COMMENT] ROLLBACK failed for comment ${commentId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (hiddenForReview) {
    process.stdout.write(
      `[REPORTS_COMMENT] Comment ${commentId} reached ${CONTENT_REPORTS_TO_HIDE} open reports and is hidden until an admin decides.\n`,
    );
  }
  return { outcome: "reported", hiddenForReview: hiddenForReview };
};

// ===========================================================================
// POST /profile/u/:username/reports
// ===========================================================================
export const reportUser = async (
  reporterId: string,
  username: string,
  reason: ContentReportReason,
  details: string | null,
): Promise<ReportContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[REPORTS_USER] Getting a database connection to report @${username} (reporter ${reporterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "own_content" | "already_reported" | null = null;
  let reportedUserId: string | null = null;

  try {
    try {
      await client.query("BEGIN");

      // Only a profile the public can see. Locked so reports on it queue up.
      const locked = await client.query<{ id: string }>(
        `SELECT id
           FROM users
          WHERE lower(username) = lower($1)
            AND delete_after IS NULL
            AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
            FOR UPDATE`,
        [username],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.id === reporterId) {
        abortOutcome = "own_content";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        const existing = await client.query(
          `SELECT 1 FROM content_reports
            WHERE target_type = 'user' AND reported_user_id = $1 AND reporter_id = $2 AND status = 'open'`,
          [lockedRow.id, reporterId],
        );
        if (existing.rows.length > 0) {
          abortOutcome = "already_reported";
        }
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        reportedUserId = lockedRow.id;
        await client.query(
          `INSERT INTO content_reports (target_type, reported_user_id, reporter_id, reason, details)
           VALUES ('user', $1, $2, $3, $4)`,
          [lockedRow.id, reporterId, reason, details],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[REPORTS_USER] Reporting @${username} (reporter ${reporterId}, reason ${reason}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[REPORTS_USER] ROLLBACK failed for @${username}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  process.stdout.write(`[REPORTS_USER] User ${String(reportedUserId)} was reported by ${reporterId} (${reason}).\n`);
  return { outcome: "reported", hiddenForReview: false };
};
