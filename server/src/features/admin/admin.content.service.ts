// src/features/admin/admin.content.service.ts
//
// Moderation of posts, comments, opportunities and updates.
// Remove = soft removal. removed_at / removed_by / removal_reason are set and from that
// moment the public API (author included) no longer shows it; a removed comment stays
// in its thread as state "removed", with no text and no author. An admin can put it
// back (restore) until the hourly moderation cleanup deletes it for good,
// REMOVED_CONTENT_RETENTION_DAYS after the removal.
//
// Rules:
//   - drafts are private: admins never list, read, remove or restore them;
//   - a developer_admin can't act on what a developer_super_admin or another developer_admin wrote;
//   - every remove / restore is written to moderation_actions in the same transaction;
//   - the author is emailed (verified address, account not being deleted, and not
//     the admin themselves). The email goes out after the commit, in the background.
import { notifyNotice } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  sendContentRemovedEmail,
  sendContentRestoredEmail,
} from "../email/email.service.ts";
import {
  REMOVED_CONTENT_RETENTION_DAYS,
  SUPER_ADMIN_ROLE,
} from "./admin.types.ts";
import type {
  AdminCommentRow,
  AdminContentState,
  AdminListCursor,
  AdminOpportunityDetail,
  AdminOpportunityRow,
  AdminOpportunityStatus,
  AdminPage,
  AdminPerson,
  AdminPostDetail,
  AdminPostRow,
  AdminRemoval,
  AdminUpdateDetail,
  AdminUpdateRow,
  RemoveContentResult,
  RestoreContentResult,
} from "./admin.types.ts";

// A fixed number from this file, never user input: safe inside the SQL text.
const RETENTION_INTERVAL = `interval '${REMOVED_CONTENT_RETENTION_DAYS} days'`;

// ===========================================================================
// POSTS
// ===========================================================================

export type AdminPostFilters = {
  q: string | null;
  state: AdminContentState;
  category: string | null;
  authorId: string | null;
};

type AdminPostListRow = {
  id: string;
  title: string;
  description: string;
  category: string;
  cover_url: string | null;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  author_hidden: boolean | null;
  likes_count: string | null;
  comments_count: string | null;
  views_count: string | null;
  published_at: string;
  created_at: string;
  removed_at: string | null;
  removal_reason: string | null;
  removed_automatically: boolean;
  removed_by_id: string | null;
  removed_by_username: string | null;
  removed_by_display_name: string | null;
  removed_by_avatar_url: string | null;
  delete_after: string | null;
  sort_at: string;
};

// GET /admin/posts. Published posts only (drafts are private). Newest first; with
// state "removed", most recently removed first.
export const listAdminPosts = async (
  filters: AdminPostFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminPostRow>> => {
  let pattern = null;
  if (filters.q !== null) {
    pattern = `%${filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  }
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }
  // Only one of these two fixed column names goes into the SQL text.
  let sortColumn = "p.published_at";
  if (filters.state === "removed") {
    sortColumn = "p.removed_at";
  }

  let result;
  try {
    result = await pool.query<AdminPostListRow>(
      `SELECT p.id,
              p.title,
              p.description,
              p.category,
              (SELECT pi.url FROM post_images pi WHERE pi.post_id = p.id ORDER BY pi.position LIMIT 1) AS cover_url,
              au.id AS author_id,
              au.username AS author_username,
              au.display_name AS author_display_name,
              au.avatar_url AS author_avatar_url,
              ((au.status = 'banned' AND (au.banned_until IS NULL OR au.banned_until > now()))
                OR au.delete_after IS NOT NULL) AS author_hidden,
              s.likes_count,
              s.comments_count,
              s.views_count,
              to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(p.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              p.removal_reason,
              p.removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((p.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              to_char(${sortColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
         FROM posts p
         LEFT JOIN post_stats s ON s.post_id = p.id
         LEFT JOIN users au ON au.id = p.author_id
         LEFT JOIN users rb ON rb.id = p.removed_by
        WHERE p.published_at IS NOT NULL
          AND ($1::text = 'all'
               OR ($1::text = 'visible' AND p.removed_at IS NULL)
               OR ($1::text = 'removed' AND p.removed_at IS NOT NULL))
          AND ($2::text IS NULL OR lower(p.title) LIKE $2::text OR lower(p.description) LIKE $2::text)
          AND ($3::text IS NULL OR p.category = $3::text)
          AND ($4::uuid IS NULL OR p.author_id = $4::uuid)
          AND ($5::boolean OR (${sortColumn}, p.id) < ($6::timestamptz, $7::uuid))
        ORDER BY ${sortColumn} DESC, p.id DESC
        LIMIT $8`,
      [
        filters.state,
        pattern,
        filters.category,
        filters.authorId,
        cursor === null,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_LIST] Listing posts (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminPostRow[] = [];
  for (const row of rows) {
    let author: AdminPerson | null = null;
    if (
      row.author_id !== null &&
      row.author_username !== null &&
      row.author_display_name !== null
    ) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }
    let removal: AdminRemoval | null = null;
    if (row.removed_at !== null && row.removal_reason !== null) {
      let removedBy: AdminPerson | null = null;
      if (
        row.removed_by_id !== null &&
        row.removed_by_username !== null &&
        row.removed_by_display_name !== null
      ) {
        removedBy = {
          id: row.removed_by_id,
          username: row.removed_by_username,
          displayName: row.removed_by_display_name,
          avatarUrl: row.removed_by_avatar_url,
        };
      }
      removal = {
        removedAt: row.removed_at,
        reason: row.removal_reason,
        removedBy: removedBy,
        deleteAfter:
          row.removed_automatically === true ? null : row.delete_after,
        automatic: row.removed_automatically === true,
      };
    }
    items.push({
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      coverUrl: row.cover_url,
      author: author,
      authorHidden: row.author_hidden === true,
      likesCount: Number(row.likes_count ?? 0),
      commentsCount: Number(row.comments_count ?? 0),
      viewsCount: Number(row.views_count ?? 0),
      publishedAt: row.published_at,
      createdAt: row.created_at,
      removal: removal,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(
      JSON.stringify({ at: lastRow.sort_at, id: lastRow.id }),
      "utf8",
    ).toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

type AdminPostDetailRow = AdminPostListRow & {
  content: string;
  external_link: string | null;
  github_link: string | null;
  tags: string[];
  images: { url: string; width: number; height: number }[];
  saves_count: string | null;
  shares_count: string | null;
  updated_at: string;
};

// GET /admin/posts/:postId. Removed posts included, drafts not.
export const getAdminPost = async (
  postId: string,
): Promise<AdminPostDetail | null> => {
  let result;
  try {
    result = await pool.query<AdminPostDetailRow>(
      `SELECT p.id,
              p.title,
              p.description,
              p.category,
              p.content,
              p.external_link,
              p.github_link,
              (SELECT pi.url FROM post_images pi WHERE pi.post_id = p.id ORDER BY pi.position LIMIT 1) AS cover_url,
              ARRAY(
                SELECT t.name
                  FROM post_tags pt
                  JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id
                 ORDER BY t.name
              ) AS tags,
              COALESCE(
                (SELECT json_agg(json_build_object('url', pi.url, 'width', pi.width, 'height', pi.height)
                                 ORDER BY pi.position)
                   FROM post_images pi
                  WHERE pi.post_id = p.id),
                '[]'::json
              ) AS images,
              au.id AS author_id,
              au.username AS author_username,
              au.display_name AS author_display_name,
              au.avatar_url AS author_avatar_url,
              ((au.status = 'banned' AND (au.banned_until IS NULL OR au.banned_until > now()))
                OR au.delete_after IS NOT NULL) AS author_hidden,
              s.likes_count,
              s.comments_count,
              s.views_count,
              s.saves_count,
              s.shares_count,
              to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(p.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              p.removal_reason,
              p.removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((p.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              '' AS sort_at
         FROM posts p
         LEFT JOIN post_stats s ON s.post_id = p.id
         LEFT JOIN users au ON au.id = p.author_id
         LEFT JOIN users rb ON rb.id = p.removed_by
        WHERE p.id = $1
          AND p.published_at IS NOT NULL`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_GET] Reading post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  let author: AdminPerson | null = null;
  if (
    row.author_id !== null &&
    row.author_username !== null &&
    row.author_display_name !== null
  ) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }
  let removal: AdminRemoval | null = null;
  if (row.removed_at !== null && row.removal_reason !== null) {
    let removedBy: AdminPerson | null = null;
    if (
      row.removed_by_id !== null &&
      row.removed_by_username !== null &&
      row.removed_by_display_name !== null
    ) {
      removedBy = {
        id: row.removed_by_id,
        username: row.removed_by_username,
        displayName: row.removed_by_display_name,
        avatarUrl: row.removed_by_avatar_url,
      };
    }
    removal = {
      removedAt: row.removed_at,
      reason: row.removal_reason,
      removedBy: removedBy,
      deleteAfter: row.removed_automatically === true ? null : row.delete_after,
      automatic: row.removed_automatically === true,
    };
  }

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    coverUrl: row.cover_url,
    author: author,
    authorHidden: row.author_hidden === true,
    likesCount: Number(row.likes_count ?? 0),
    commentsCount: Number(row.comments_count ?? 0),
    viewsCount: Number(row.views_count ?? 0),
    publishedAt: row.published_at,
    createdAt: row.created_at,
    removal: removal,
    content: row.content,
    externalLink: row.external_link,
    githubLink: row.github_link,
    tags: row.tags,
    images: row.images,
    savesCount: Number(row.saves_count ?? 0),
    sharesCount: Number(row.shares_count ?? 0),
    updatedAt: row.updated_at,
  };
};

// The author facts every remove / restore reads with its lock.
type LockedContentRow = {
  id: string;
  label: string;
  is_removed: boolean;
  // Hidden automatically by reports (posts and comments only).
  was_automatic: boolean;
  removed_at_before: string | null;
  removal_reason_before: string | null;
  author_id: string | null;
  author_username: string | null;
  author_role: UserRole | null;
  author_email: string | null;
  author_display_name: string | null;
  can_email_author: boolean | null;
};

type ActorRow = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
};

// POST /admin/posts/:postId/remove
export const removePost = async (
  actorId: string,
  actorRole: UserRole,
  postId: string,
  reason: string,
): Promise<RemoveContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_REMOVE] Getting a database connection to remove post ${postId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome:
    "not_found" | "forbidden_target" | "already_removed" | null = null;
  let locked: LockedContentRow | null = null;
  let removal: AdminRemoval | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT p.id,
                p.title AS label,
                p.removed_at IS NOT NULL AS is_removed,
                p.removed_automatically AS was_automatic,
                NULL AS removed_at_before,
                NULL AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM posts p
           LEFT JOIN users au ON au.id = p.author_id
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            FOR UPDATE OF p`,
        [postId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.is_removed && !lockedRow.was_automatic) {
        // Hidden automatically by reports is not "already removed": removing it now
        // confirms it as a moderator's removal (and starts its 30 days).
        abortOutcome = "already_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;

        const updated = await client.query<{
          removed_at: string;
          delete_after: string;
        }>(
          `UPDATE posts
              SET removed_at = now(),
                  removed_by = $2,
                  removal_reason = $3,
                  removed_automatically = false
            WHERE id = $1
            RETURNING to_char(removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
                      to_char((removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after`,
          [postId, actorId, reason],
        );
        // Removing it is acting on its open reports.
        await client.query(
          `UPDATE content_reports
              SET status = 'resolved', resolved_by = $2, resolved_at = now(),
                  resolution_note = 'The post was removed by a moderator.'
            WHERE target_type = 'post' AND post_id = $1 AND status = 'open'`,
          [postId, actorId],
        );
        const actor = await client.query<ActorRow>(
          "SELECT id, username, display_name, avatar_url FROM users WHERE id = $1",
          [actorId],
        );

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'post.remove', 'post', p.id,
                  p.author_id, $4, $5,
                  jsonb_build_object('title', p.title, 'category', p.category)
             FROM posts p
             JOIN users a ON a.id = $1
            WHERE p.id = $3`,
          [actorId, actorRole, postId, lockedRow.author_username, reason],
        );

        await client.query("COMMIT");

        const updatedRow = updated.rows[0];
        const actorRow = actor.rows[0];
        if (updatedRow !== undefined) {
          let removedBy: AdminPerson | null = null;
          if (actorRow !== undefined) {
            removedBy = {
              id: actorRow.id,
              username: actorRow.username,
              displayName: actorRow.display_name,
              avatarUrl: actorRow.avatar_url,
            };
          }
          removal = {
            removedAt: updatedRow.removed_at,
            reason: reason,
            removedBy: removedBy,
            deleteAfter: updatedRow.delete_after,
            automatic: false,
          };
        }
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_POSTS_REMOVE] Removing post ${postId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_POSTS_REMOVE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null || removal === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_POSTS_REMOVE] Admin ${actorId} (${actorRole}) removed post ${postId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_REMOVED",
        title: `A moderator removed your post "${locked.label}".`,
        body: `Reason: ${reason}`,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_POSTS_REMOVE] Notifying the author of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRemovedEmail(
      locked.author_email,
      locked.author_display_name,
      "post",
      locked.label,
      reason,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_POSTS_REMOVE] Background removal email for post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done", removal: removal };
};

// POST /admin/posts/:postId/restore
export const restorePost = async (
  actorId: string,
  actorRole: UserRole,
  postId: string,
  reason: string | null,
): Promise<RestoreContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_RESTORE] Getting a database connection to restore post ${postId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "forbidden_target" | "not_removed" | null =
    null;
  let locked: LockedContentRow | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT p.id,
                p.title AS label,
                p.removed_at IS NOT NULL AS is_removed,
                p.removed_automatically AS was_automatic,
                to_char(p.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at_before,
                p.removal_reason AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM posts p
           LEFT JOIN users au ON au.id = p.author_id
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            FOR UPDATE OF p`,
        [postId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (!lockedRow.is_removed) {
        abortOutcome = "not_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;
        await client.query(
          `UPDATE posts
              SET removed_at = NULL, removed_by = NULL, removal_reason = NULL, removed_automatically = false
            WHERE id = $1`,
          [postId],
        );
        // Putting back a post hidden by reports means the reports were wrong.
        if (lockedRow.was_automatic) {
          await client.query(
            `UPDATE content_reports
                SET status = 'dismissed', resolved_by = $2, resolved_at = now(),
                    resolution_note = 'Put back by a moderator.'
              WHERE target_type = 'post' AND post_id = $1 AND status = 'open'`,
            [postId, actorId],
          );
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'post.restore', 'post', p.id,
                  p.author_id, $4, $5,
                  jsonb_build_object('title', p.title, 'category', p.category,
                                     'removedAt', $6::text, 'removalReason', $7::text)
             FROM posts p
             JOIN users a ON a.id = $1
            WHERE p.id = $3`,
          [
            actorId,
            actorRole,
            postId,
            lockedRow.author_username,
            reason,
            lockedRow.removed_at_before,
            lockedRow.removal_reason_before,
          ],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_POSTS_RESTORE] Restoring post ${postId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_POSTS_RESTORE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_POSTS_RESTORE] Admin ${actorId} (${actorRole}) restored post ${postId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_RESTORED",
        title: `Your post "${locked.label}" is back up: a moderator restored it.`,
        body: null,
        link: `/posts/${postId}`,
        postId: postId,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_POSTS_RESTORE] Notifying the author of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRestoredEmail(
      locked.author_email,
      locked.author_display_name,
      "post",
      locked.label,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_POSTS_RESTORE] Background restore email for post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done" };
};

// ===========================================================================
// COMMENTS
// ===========================================================================

export type AdminCommentFilters = {
  q: string | null;
  state: AdminContentState;
  postId: string | null;
  authorId: string | null;
};

type AdminCommentListRow = {
  id: string;
  body: string;
  post_id: string;
  post_title: string;
  post_category: string;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  author_hidden: boolean | null;
  parent_id: string | null;
  depth: number;
  likes_count: number;
  replies_count: number;
  edited_at: string | null;
  created_at: string;
  removed_at: string | null;
  removal_reason: string | null;
  removed_automatically: boolean;
  removed_by_id: string | null;
  removed_by_username: string | null;
  removed_by_display_name: string | null;
  removed_by_avatar_url: string | null;
  delete_after: string | null;
  sort_at: string;
};

// GET /admin/comments. "[deleted]" placeholders have nothing to moderate: left out.
// Comments under a draft can't exist (a draft can't be commented on).
export const listAdminComments = async (
  filters: AdminCommentFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminCommentRow>> => {
  let pattern = null;
  if (filters.q !== null) {
    pattern = `%${filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  }
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }
  let sortColumn = "c.created_at";
  if (filters.state === "removed") {
    sortColumn = "c.removed_at";
  }

  let result;
  try {
    result = await pool.query<AdminCommentListRow>(
      `SELECT c.id,
              c.body,
              p.id AS post_id,
              p.title AS post_title,
              p.category AS post_category,
              au.id AS author_id,
              au.username AS author_username,
              au.display_name AS author_display_name,
              au.avatar_url AS author_avatar_url,
              ((au.status = 'banned' AND (au.banned_until IS NULL OR au.banned_until > now()))
                OR au.delete_after IS NOT NULL) AS author_hidden,
              c.parent_id,
              c.depth,
              c.likes_count,
              c.replies_count,
              to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(c.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              c.removal_reason,
              c.removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((c.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              to_char(${sortColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
         FROM comments c
         JOIN posts p ON p.id = c.post_id
         LEFT JOIN users au ON au.id = c.author_id
         LEFT JOIN users rb ON rb.id = c.removed_by
        WHERE c.deleted_at IS NULL
          AND ($1::text = 'all'
               OR ($1::text = 'visible' AND c.removed_at IS NULL)
               OR ($1::text = 'removed' AND c.removed_at IS NOT NULL))
          AND ($2::text IS NULL OR lower(c.body) LIKE $2::text)
          AND ($3::uuid IS NULL OR c.post_id = $3::uuid)
          AND ($4::uuid IS NULL OR c.author_id = $4::uuid)
          AND ($5::boolean OR (${sortColumn}, c.id) < ($6::timestamptz, $7::uuid))
        ORDER BY ${sortColumn} DESC, c.id DESC
        LIMIT $8`,
      [
        filters.state,
        pattern,
        filters.postId,
        filters.authorId,
        cursor === null,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_LIST] Listing comments (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminCommentRow[] = [];
  for (const row of rows) {
    let author: AdminPerson | null = null;
    if (
      row.author_id !== null &&
      row.author_username !== null &&
      row.author_display_name !== null
    ) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }
    let removal: AdminRemoval | null = null;
    if (row.removed_at !== null && row.removal_reason !== null) {
      let removedBy: AdminPerson | null = null;
      if (
        row.removed_by_id !== null &&
        row.removed_by_username !== null &&
        row.removed_by_display_name !== null
      ) {
        removedBy = {
          id: row.removed_by_id,
          username: row.removed_by_username,
          displayName: row.removed_by_display_name,
          avatarUrl: row.removed_by_avatar_url,
        };
      }
      removal = {
        removedAt: row.removed_at,
        reason: row.removal_reason,
        removedBy: removedBy,
        deleteAfter:
          row.removed_automatically === true ? null : row.delete_after,
        automatic: row.removed_automatically === true,
      };
    }
    items.push({
      id: row.id,
      text: row.body,
      post: {
        id: row.post_id,
        title: row.post_title,
        category: row.post_category,
      },
      author: author,
      authorHidden: row.author_hidden === true,
      parentId: row.parent_id,
      depth: row.depth,
      likesCount: row.likes_count,
      repliesCount: row.replies_count,
      editedAt: row.edited_at,
      createdAt: row.created_at,
      removal: removal,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(
      JSON.stringify({ at: lastRow.sort_at, id: lastRow.id }),
      "utf8",
    ).toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

// POST /admin/comments/:commentId/remove. Replies stay; the comment shows as
// "removed" in the thread.
export const removeComment = async (
  actorId: string,
  actorRole: UserRole,
  commentId: string,
  reason: string,
): Promise<RemoveContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_REMOVE] Getting a database connection to remove comment ${commentId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome:
    "not_found" | "forbidden_target" | "already_removed" | null = null;
  let locked: LockedContentRow | null = null;
  let removal: AdminRemoval | null = null;

  try {
    try {
      await client.query("BEGIN");

      // The label is the start of the comment, for the email and the log.
      const lockResult = await client.query<LockedContentRow>(
        `SELECT c.id,
                left(c.body, 80) AS label,
                c.removed_at IS NOT NULL AS is_removed,
                c.removed_automatically AS was_automatic,
                NULL AS removed_at_before,
                NULL AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM comments c
           LEFT JOIN users au ON au.id = c.author_id
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            FOR UPDATE OF c`,
        [commentId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.is_removed && !lockedRow.was_automatic) {
        // Hidden automatically by reports: removing it now confirms it.
        abortOutcome = "already_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;

        // The comment counter trigger takes it off post_stats.comments_count (an
        // automatically hidden one is already off it and stays off).
        const updated = await client.query<{
          removed_at: string;
          delete_after: string;
        }>(
          `UPDATE comments
              SET removed_at = now(),
                  removed_by = $2,
                  removal_reason = $3,
                  removed_automatically = false
            WHERE id = $1
            RETURNING to_char(removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
                      to_char((removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after`,
          [commentId, actorId, reason],
        );
        await client.query(
          `UPDATE content_reports
              SET status = 'resolved', resolved_by = $2, resolved_at = now(),
                  resolution_note = 'The comment was removed by a moderator.'
            WHERE target_type = 'comment' AND comment_id = $1 AND status = 'open'`,
          [commentId, actorId],
        );
        const actor = await client.query<ActorRow>(
          "SELECT id, username, display_name, avatar_url FROM users WHERE id = $1",
          [actorId],
        );

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'comment.remove', 'comment', c.id,
                  c.author_id, $4, $5,
                  jsonb_build_object('postId', c.post_id, 'postTitle', p.title, 'excerpt', left(c.body, 300))
             FROM comments c
             JOIN posts p ON p.id = c.post_id
             JOIN users a ON a.id = $1
            WHERE c.id = $3`,
          [actorId, actorRole, commentId, lockedRow.author_username, reason],
        );

        await client.query("COMMIT");

        const updatedRow = updated.rows[0];
        const actorRow = actor.rows[0];
        if (updatedRow !== undefined) {
          let removedBy: AdminPerson | null = null;
          if (actorRow !== undefined) {
            removedBy = {
              id: actorRow.id,
              username: actorRow.username,
              displayName: actorRow.display_name,
              avatarUrl: actorRow.avatar_url,
            };
          }
          removal = {
            removedAt: updatedRow.removed_at,
            reason: reason,
            removedBy: removedBy,
            deleteAfter: updatedRow.delete_after,
            automatic: false,
          };
        }
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_COMMENTS_REMOVE] Removing comment ${commentId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_COMMENTS_REMOVE] ROLLBACK failed for comment ${commentId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null || removal === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_COMMENTS_REMOVE] Admin ${actorId} (${actorRole}) removed comment ${commentId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_REMOVED",
        title: `A moderator removed your comment "${locked.label}".`,
        body: `Reason: ${reason}`,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_COMMENTS_REMOVE] Notifying the author of comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRemovedEmail(
      locked.author_email,
      locked.author_display_name,
      "comment",
      locked.label,
      reason,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_COMMENTS_REMOVE] Background removal email for comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done", removal: removal };
};

// POST /admin/comments/:commentId/restore
export const restoreComment = async (
  actorId: string,
  actorRole: UserRole,
  commentId: string,
  reason: string | null,
): Promise<RestoreContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_RESTORE] Getting a database connection to restore comment ${commentId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "forbidden_target" | "not_removed" | null =
    null;
  let locked: LockedContentRow | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT c.id,
                left(c.body, 80) AS label,
                c.removed_at IS NOT NULL AS is_removed,
                c.removed_automatically AS was_automatic,
                to_char(c.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at_before,
                c.removal_reason AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM comments c
           LEFT JOIN users au ON au.id = c.author_id
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            FOR UPDATE OF c`,
        [commentId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (!lockedRow.is_removed) {
        abortOutcome = "not_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;
        // The counter trigger adds it back to post_stats.comments_count.
        await client.query(
          `UPDATE comments
              SET removed_at = NULL, removed_by = NULL, removal_reason = NULL, removed_automatically = false
            WHERE id = $1`,
          [commentId],
        );
        if (lockedRow.was_automatic) {
          await client.query(
            `UPDATE content_reports
                SET status = 'dismissed', resolved_by = $2, resolved_at = now(),
                    resolution_note = 'Put back by a moderator.'
              WHERE target_type = 'comment' AND comment_id = $1 AND status = 'open'`,
            [commentId, actorId],
          );
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'comment.restore', 'comment', c.id,
                  c.author_id, $4, $5,
                  jsonb_build_object('postId', c.post_id, 'excerpt', left(c.body, 300),
                                     'removedAt', $6::text, 'removalReason', $7::text)
             FROM comments c
             JOIN users a ON a.id = $1
            WHERE c.id = $3`,
          [
            actorId,
            actorRole,
            commentId,
            lockedRow.author_username,
            reason,
            lockedRow.removed_at_before,
            lockedRow.removal_reason_before,
          ],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_COMMENTS_RESTORE] Restoring comment ${commentId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_COMMENTS_RESTORE] ROLLBACK failed for comment ${commentId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_COMMENTS_RESTORE] Admin ${actorId} (${actorRole}) restored comment ${commentId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_RESTORED",
        title: `Your comment "${locked.label}" is back up: a moderator restored it.`,
        body: null,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_COMMENTS_RESTORE] Notifying the author of comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRestoredEmail(
      locked.author_email,
      locked.author_display_name,
      "comment",
      locked.label,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_COMMENTS_RESTORE] Background restore email for comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done" };
};

// ===========================================================================
// OPPORTUNITIES
// ===========================================================================

export type AdminOpportunityFilters = {
  q: string | null;
  state: AdminContentState;
  status: AdminOpportunityStatus | null;
  employmentType: string | null;
  workMode: string | null;
  reported: boolean;
  posterId: string | null;
};

type AdminOpportunityListRow = {
  id: string;
  title: string;
  company_name: string;
  company_logo_url: string | null;
  location: string;
  employment_type: string;
  work_mode: string;
  status: "pending" | "published" | "rejected";
  is_closed: boolean;
  held_for_reports: boolean;
  open_reports_count: string;
  poster_id: string | null;
  poster_username: string | null;
  poster_display_name: string | null;
  poster_avatar_url: string | null;
  poster_hidden: boolean | null;
  submitted_at: string;
  published_at: string | null;
  closes_at: string;
  created_at: string;
  removed_at: string | null;
  removal_reason: string | null;
  removed_automatically: boolean;
  removed_by_id: string | null;
  removed_by_username: string | null;
  removed_by_display_name: string | null;
  removed_by_avatar_url: string | null;
  delete_after: string | null;
  sort_at: string;
};

// GET /admin/opportunities. Every status (the reviewer queue is one filter of it).
export const listAdminOpportunities = async (
  filters: AdminOpportunityFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminOpportunityRow>> => {
  let pattern = null;
  if (filters.q !== null) {
    pattern = `%${filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  }
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }
  let sortColumn = "o.created_at";
  if (filters.state === "removed") {
    sortColumn = "o.removed_at";
  }

  let result;
  try {
    result = await pool.query<AdminOpportunityListRow>(
      `SELECT o.id,
              o.title,
              o.company_name,
              o.company_logo_url,
              o.location,
              o.employment_type,
              o.work_mode,
              o.status,
              (o.closes_at <= now()) AS is_closed,
              (o.held_for_reports_at IS NOT NULL) AS held_for_reports,
              (SELECT count(*) FROM opportunity_reports r
                WHERE r.opportunity_id = o.id AND r.status = 'open') AS open_reports_count,
              pu.id AS poster_id,
              pu.username AS poster_username,
              pu.display_name AS poster_display_name,
              pu.avatar_url AS poster_avatar_url,
              ((pu.status = 'banned' AND (pu.banned_until IS NULL OR pu.banned_until > now()))
                OR pu.delete_after IS NOT NULL) AS poster_hidden,
              to_char(o.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS submitted_at,
              to_char(o.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(o.closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closes_at,
              to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(o.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              o.removal_reason,
              false AS removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((o.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              to_char(${sortColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
         FROM opportunities o
         LEFT JOIN users pu ON pu.id = o.poster_id
         LEFT JOIN users rb ON rb.id = o.removed_by
        WHERE ($1::text = 'all'
               OR ($1::text = 'visible' AND o.removed_at IS NULL)
               OR ($1::text = 'removed' AND o.removed_at IS NOT NULL))
          AND ($2::text IS NULL OR lower(o.title) LIKE $2::text OR lower(o.company_name) LIKE $2::text)
          AND (
            $3::text IS NULL
            OR ($3::text = 'pending' AND o.status = 'pending' AND o.held_for_reports_at IS NULL)
            OR ($3::text = 'held' AND o.status = 'pending' AND o.held_for_reports_at IS NOT NULL)
            OR ($3::text = 'published' AND o.status = 'published' AND o.closes_at > now())
            OR ($3::text = 'closed' AND o.status = 'published' AND o.closes_at <= now())
            OR ($3::text = 'rejected' AND o.status = 'rejected')
          )
          AND ($4::text IS NULL OR o.employment_type = $4::text)
          AND ($5::text IS NULL OR o.work_mode = $5::text)
          AND (NOT $6::boolean OR EXISTS (
                SELECT 1 FROM opportunity_reports r WHERE r.opportunity_id = o.id AND r.status = 'open'))
          AND ($7::uuid IS NULL OR o.poster_id = $7::uuid)
          AND ($8::boolean OR (${sortColumn}, o.id) < ($9::timestamptz, $10::uuid))
        ORDER BY ${sortColumn} DESC, o.id DESC
        LIMIT $11`,
      [
        filters.state,
        pattern,
        filters.status,
        filters.employmentType,
        filters.workMode,
        filters.reported,
        filters.posterId,
        cursor === null,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_LIST] Listing opportunities (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminOpportunityRow[] = [];
  for (const row of rows) {
    let poster: AdminPerson | null = null;
    if (
      row.poster_id !== null &&
      row.poster_username !== null &&
      row.poster_display_name !== null
    ) {
      poster = {
        id: row.poster_id,
        username: row.poster_username,
        displayName: row.poster_display_name,
        avatarUrl: row.poster_avatar_url,
      };
    }
    let removal: AdminRemoval | null = null;
    if (row.removed_at !== null && row.removal_reason !== null) {
      let removedBy: AdminPerson | null = null;
      if (
        row.removed_by_id !== null &&
        row.removed_by_username !== null &&
        row.removed_by_display_name !== null
      ) {
        removedBy = {
          id: row.removed_by_id,
          username: row.removed_by_username,
          displayName: row.removed_by_display_name,
          avatarUrl: row.removed_by_avatar_url,
        };
      }
      removal = {
        removedAt: row.removed_at,
        reason: row.removal_reason,
        removedBy: removedBy,
        deleteAfter:
          row.removed_automatically === true ? null : row.delete_after,
        automatic: row.removed_automatically === true,
      };
    }
    items.push({
      id: row.id,
      title: row.title,
      companyName: row.company_name,
      companyLogoUrl: row.company_logo_url,
      location: row.location,
      employmentType: row.employment_type,
      workMode: row.work_mode,
      status: row.status,
      closed: row.status === "published" && row.is_closed,
      heldForReports: row.held_for_reports,
      openReportsCount: Number(row.open_reports_count),
      poster: poster,
      posterHidden: row.poster_hidden === true,
      submittedAt: row.submitted_at,
      publishedAt: row.published_at,
      closesAt: row.closes_at,
      createdAt: row.created_at,
      removal: removal,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(
      JSON.stringify({ at: lastRow.sort_at, id: lastRow.id }),
      "utf8",
    ).toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

type AdminOpportunityDetailRow = AdminOpportunityListRow & {
  company_website: string | null;
  summary: string;
  description: string;
  responsibilities: string[];
  qualifications: string[];
  apply_url: string | null;
  apply_email: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
  tags: string[];
  rejection_reason: string | null;
  reviewed_at: string | null;
  reviewed_by_id: string | null;
  reviewed_by_username: string | null;
  reviewed_by_display_name: string | null;
  reviewed_by_avatar_url: string | null;
  reports: {
    id: string;
    reason: string;
    details: string | null;
    status: "open" | "resolved" | "dismissed";
    reporter_id: string | null;
    reporter_username: string | null;
    reporter_display_name: string | null;
    reporter_avatar_url: string | null;
    resolution_note: string | null;
    resolved_at: string | null;
    created_at: string;
  }[];
};

// GET /admin/opportunities/:opportunityId. Removed ones included, with every report.
export const getAdminOpportunity = async (
  opportunityId: string,
): Promise<AdminOpportunityDetail | null> => {
  let result;
  try {
    result = await pool.query<AdminOpportunityDetailRow>(
      `SELECT o.id,
              o.title,
              o.company_name,
              o.company_website,
              o.company_logo_url,
              o.location,
              o.employment_type,
              o.work_mode,
              o.status,
              (o.closes_at <= now()) AS is_closed,
              (o.held_for_reports_at IS NOT NULL) AS held_for_reports,
              (SELECT count(*) FROM opportunity_reports r
                WHERE r.opportunity_id = o.id AND r.status = 'open') AS open_reports_count,
              o.summary,
              o.description,
              o.responsibilities,
              o.qualifications,
              o.apply_url,
              o.apply_email,
              o.salary_min,
              o.salary_max,
              o.salary_currency,
              o.salary_period,
              ARRAY(
                SELECT t.name
                  FROM opportunity_tags ot
                  JOIN tags t ON t.id = ot.tag_id
                 WHERE ot.opportunity_id = o.id
                 ORDER BY t.name
              ) AS tags,
              o.rejection_reason,
              to_char(o.reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS reviewed_at,
              rv.id AS reviewed_by_id,
              rv.username AS reviewed_by_username,
              rv.display_name AS reviewed_by_display_name,
              rv.avatar_url AS reviewed_by_avatar_url,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', r.id,
                            'reason', r.reason,
                            'details', r.details,
                            'status', r.status,
                            'reporter_id', ru.id,
                            'reporter_username', ru.username,
                            'reporter_display_name', ru.display_name,
                            'reporter_avatar_url', ru.avatar_url,
                            'resolution_note', r.resolution_note,
                            'resolved_at', to_char(r.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                            'created_at', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                          )
                          ORDER BY r.created_at DESC, r.id DESC
                        )
                   FROM opportunity_reports r
                   LEFT JOIN users ru ON ru.id = r.reporter_id
                  WHERE r.opportunity_id = o.id),
                '[]'::json
              ) AS reports,
              pu.id AS poster_id,
              pu.username AS poster_username,
              pu.display_name AS poster_display_name,
              pu.avatar_url AS poster_avatar_url,
              ((pu.status = 'banned' AND (pu.banned_until IS NULL OR pu.banned_until > now()))
                OR pu.delete_after IS NOT NULL) AS poster_hidden,
              to_char(o.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS submitted_at,
              to_char(o.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(o.closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closes_at,
              to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(o.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              o.removal_reason,
              false AS removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((o.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              '' AS sort_at
         FROM opportunities o
         LEFT JOIN users pu ON pu.id = o.poster_id
         LEFT JOIN users rb ON rb.id = o.removed_by
         LEFT JOIN users rv ON rv.id = o.reviewed_by
        WHERE o.id = $1`,
      [opportunityId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_GET] Reading opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  let poster: AdminPerson | null = null;
  if (
    row.poster_id !== null &&
    row.poster_username !== null &&
    row.poster_display_name !== null
  ) {
    poster = {
      id: row.poster_id,
      username: row.poster_username,
      displayName: row.poster_display_name,
      avatarUrl: row.poster_avatar_url,
    };
  }
  let reviewedBy: AdminPerson | null = null;
  if (
    row.reviewed_by_id !== null &&
    row.reviewed_by_username !== null &&
    row.reviewed_by_display_name !== null
  ) {
    reviewedBy = {
      id: row.reviewed_by_id,
      username: row.reviewed_by_username,
      displayName: row.reviewed_by_display_name,
      avatarUrl: row.reviewed_by_avatar_url,
    };
  }
  let removal: AdminRemoval | null = null;
  if (row.removed_at !== null && row.removal_reason !== null) {
    let removedBy: AdminPerson | null = null;
    if (
      row.removed_by_id !== null &&
      row.removed_by_username !== null &&
      row.removed_by_display_name !== null
    ) {
      removedBy = {
        id: row.removed_by_id,
        username: row.removed_by_username,
        displayName: row.removed_by_display_name,
        avatarUrl: row.removed_by_avatar_url,
      };
    }
    removal = {
      removedAt: row.removed_at,
      reason: row.removal_reason,
      removedBy: removedBy,
      deleteAfter: row.removed_automatically === true ? null : row.delete_after,
      automatic: row.removed_automatically === true,
    };
  }
  let salary = null;
  if (row.salary_min !== null || row.salary_max !== null) {
    salary = {
      min: row.salary_min,
      max: row.salary_max,
      currency: row.salary_currency,
      period: row.salary_period,
    };
  }
  const reports: AdminOpportunityDetail["reports"] = [];
  for (const reportRow of row.reports) {
    let reporter: AdminPerson | null = null;
    if (
      reportRow.reporter_id !== null &&
      reportRow.reporter_username !== null &&
      reportRow.reporter_display_name !== null
    ) {
      reporter = {
        id: reportRow.reporter_id,
        username: reportRow.reporter_username,
        displayName: reportRow.reporter_display_name,
        avatarUrl: reportRow.reporter_avatar_url,
      };
    }
    reports.push({
      id: reportRow.id,
      reason: reportRow.reason,
      details: reportRow.details,
      status: reportRow.status,
      reporter: reporter,
      resolutionNote: reportRow.resolution_note,
      resolvedAt: reportRow.resolved_at,
      createdAt: reportRow.created_at,
    });
  }

  return {
    id: row.id,
    title: row.title,
    companyName: row.company_name,
    companyLogoUrl: row.company_logo_url,
    location: row.location,
    employmentType: row.employment_type,
    workMode: row.work_mode,
    status: row.status,
    closed: row.status === "published" && row.is_closed,
    heldForReports: row.held_for_reports,
    openReportsCount: Number(row.open_reports_count),
    poster: poster,
    posterHidden: row.poster_hidden === true,
    submittedAt: row.submitted_at,
    publishedAt: row.published_at,
    closesAt: row.closes_at,
    createdAt: row.created_at,
    removal: removal,
    companyWebsite: row.company_website,
    summary: row.summary,
    description: row.description,
    responsibilities: row.responsibilities,
    qualifications: row.qualifications,
    applyUrl: row.apply_url,
    applyEmail: row.apply_email,
    salary: salary,
    tags: row.tags,
    rejectionReason: row.rejection_reason,
    reviewedAt: row.reviewed_at,
    reviewedBy: reviewedBy,
    reports: reports,
  };
};

// POST /admin/opportunities/:opportunityId/remove. Its open reports are resolved at
// the same time: removing it is acting on them.
export const removeOpportunity = async (
  actorId: string,
  actorRole: UserRole,
  opportunityId: string,
  reason: string,
): Promise<RemoveContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_REMOVE] Getting a database connection to remove opportunity ${opportunityId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome:
    "not_found" | "forbidden_target" | "already_removed" | null = null;
  let locked: LockedContentRow | null = null;
  let removal: AdminRemoval | null = null;
  let reportsResolved = 0;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT o.id,
                o.title AS label,
                o.removed_at IS NOT NULL AS is_removed,
                false AS was_automatic,
                NULL AS removed_at_before,
                NULL AS removal_reason_before,
                pu.id AS author_id,
                pu.username AS author_username,
                pu.role AS author_role,
                pu.email AS author_email,
                pu.display_name AS author_display_name,
                (pu.email_verified_at IS NOT NULL AND pu.delete_after IS NULL) AS can_email_author
           FROM opportunities o
           LEFT JOIN users pu ON pu.id = o.poster_id
          WHERE o.id = $1
            FOR UPDATE OF o`,
        [opportunityId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.is_removed) {
        abortOutcome = "already_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;

        const updated = await client.query<{
          removed_at: string;
          delete_after: string;
        }>(
          `UPDATE opportunities
              SET removed_at = now(),
                  removed_by = $2,
                  removal_reason = $3
            WHERE id = $1
            RETURNING to_char(removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
                      to_char((removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after`,
          [opportunityId, actorId, reason],
        );
        const resolved = await client.query(
          `UPDATE opportunity_reports
              SET status = 'resolved',
                  resolved_by = $2,
                  resolved_at = now(),
                  resolution_note = 'The opportunity was removed by a moderator.'
            WHERE opportunity_id = $1
              AND status = 'open'`,
          [opportunityId, actorId],
        );
        reportsResolved = resolved.rowCount ?? 0;
        const actor = await client.query<ActorRow>(
          "SELECT id, username, display_name, avatar_url FROM users WHERE id = $1",
          [actorId],
        );

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'opportunity.remove', 'opportunity', o.id,
                  o.poster_id, $4, $5,
                  jsonb_build_object('title', o.title, 'companyName', o.company_name,
                                     'status', o.status, 'reportsResolved', $6::integer)
             FROM opportunities o
             JOIN users a ON a.id = $1
            WHERE o.id = $3`,
          [
            actorId,
            actorRole,
            opportunityId,
            lockedRow.author_username,
            reason,
            reportsResolved,
          ],
        );

        await client.query("COMMIT");

        const updatedRow = updated.rows[0];
        const actorRow = actor.rows[0];
        if (updatedRow !== undefined) {
          let removedBy: AdminPerson | null = null;
          if (actorRow !== undefined) {
            removedBy = {
              id: actorRow.id,
              username: actorRow.username,
              displayName: actorRow.display_name,
              avatarUrl: actorRow.avatar_url,
            };
          }
          removal = {
            removedAt: updatedRow.removed_at,
            reason: reason,
            removedBy: removedBy,
            deleteAfter: updatedRow.delete_after,
            automatic: false,
          };
        }
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_REMOVE] Removing opportunity ${opportunityId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_OPPORTUNITIES_REMOVE] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null || removal === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_OPPORTUNITIES_REMOVE] Admin ${actorId} (${actorRole}) removed opportunity ${opportunityId} (${reportsResolved} open report(s) resolved).\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_REMOVED",
        title: `A moderator removed your opportunity "${locked.label}".`,
        body: `Reason: ${reason}`,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_REMOVE] Notifying the author of opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRemovedEmail(
      locked.author_email,
      locked.author_display_name,
      "opportunity",
      locked.label,
      reason,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_REMOVE] Background removal email for opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done", removal: removal };
};

// POST /admin/opportunities/:opportunityId/restore. It comes back with the status it
// had (pending, published or rejected). Reports resolved by the removal stay resolved.
export const restoreOpportunity = async (
  actorId: string,
  actorRole: UserRole,
  opportunityId: string,
  reason: string | null,
): Promise<RestoreContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_RESTORE] Getting a database connection to restore opportunity ${opportunityId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "forbidden_target" | "not_removed" | null =
    null;
  let locked: LockedContentRow | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT o.id,
                o.title AS label,
                o.removed_at IS NOT NULL AS is_removed,
                false AS was_automatic,
                to_char(o.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at_before,
                o.removal_reason AS removal_reason_before,
                pu.id AS author_id,
                pu.username AS author_username,
                pu.role AS author_role,
                pu.email AS author_email,
                pu.display_name AS author_display_name,
                (pu.email_verified_at IS NOT NULL AND pu.delete_after IS NULL) AS can_email_author
           FROM opportunities o
           LEFT JOIN users pu ON pu.id = o.poster_id
          WHERE o.id = $1
            FOR UPDATE OF o`,
        [opportunityId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (!lockedRow.is_removed) {
        abortOutcome = "not_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;
        await client.query(
          "UPDATE opportunities SET removed_at = NULL, removed_by = NULL, removal_reason = NULL WHERE id = $1",
          [opportunityId],
        );
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'opportunity.restore', 'opportunity', o.id,
                  o.poster_id, $4, $5,
                  jsonb_build_object('title', o.title, 'companyName', o.company_name, 'status', o.status,
                                     'removedAt', $6::text, 'removalReason', $7::text)
             FROM opportunities o
             JOIN users a ON a.id = $1
            WHERE o.id = $3`,
          [
            actorId,
            actorRole,
            opportunityId,
            lockedRow.author_username,
            reason,
            lockedRow.removed_at_before,
            lockedRow.removal_reason_before,
          ],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_RESTORE] Restoring opportunity ${opportunityId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_OPPORTUNITIES_RESTORE] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_OPPORTUNITIES_RESTORE] Admin ${actorId} (${actorRole}) restored opportunity ${opportunityId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_RESTORED",
        title: `Your opportunity "${locked.label}" is back up: a moderator restored it.`,
        body: null,
        link: `/opportunities/${opportunityId}`,
        postId: null,
        opportunityId: opportunityId,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_RESTORE] Notifying the author of opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRestoredEmail(
      locked.author_email,
      locked.author_display_name,
      "opportunity",
      locked.label,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_RESTORE] Background restore email for opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done" };
};

// ===========================================================================
// UPDATES (app updates / announcements)
// ===========================================================================

export type AdminUpdateFilters = {
  q: string | null;
  state: AdminContentState;
  category: string | null;
};

type AdminUpdateListRow = {
  id: string;
  title: string;
  category: string;
  version: string | null;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  published_at: string;
  edited_at: string | null;
  removed_at: string | null;
  removal_reason: string | null;
  removed_automatically: boolean;
  removed_by_id: string | null;
  removed_by_username: string | null;
  removed_by_display_name: string | null;
  removed_by_avatar_url: string | null;
  delete_after: string | null;
  sort_at: string;
};

// GET /admin/updates
export const listAdminUpdates = async (
  filters: AdminUpdateFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminUpdateRow>> => {
  let pattern = null;
  if (filters.q !== null) {
    pattern = `%${filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  }
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }
  let sortColumn = "a.published_at";
  if (filters.state === "removed") {
    sortColumn = "a.removed_at";
  }

  let result;
  try {
    result = await pool.query<AdminUpdateListRow>(
      `SELECT a.id,
              a.title,
              a.category,
              a.version,
              au.id AS author_id,
              au.username AS author_username,
              au.display_name AS author_display_name,
              au.avatar_url AS author_avatar_url,
              to_char(a.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(a.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(a.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              a.removal_reason,
              false AS removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((a.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              to_char(${sortColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
         FROM app_updates a
         LEFT JOIN users au ON au.id = a.author_id
         LEFT JOIN users rb ON rb.id = a.removed_by
        WHERE ($1::text = 'all'
               OR ($1::text = 'visible' AND a.removed_at IS NULL)
               OR ($1::text = 'removed' AND a.removed_at IS NOT NULL))
          AND ($2::text IS NULL OR lower(a.title) LIKE $2::text)
          AND ($3::text IS NULL OR a.category = $3::text)
          AND ($4::boolean OR (${sortColumn}, a.id) < ($5::timestamptz, $6::uuid))
        ORDER BY ${sortColumn} DESC, a.id DESC
        LIMIT $7`,
      [
        filters.state,
        pattern,
        filters.category,
        cursor === null,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_LIST] Listing updates (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminUpdateRow[] = [];
  for (const row of rows) {
    let author: AdminPerson | null = null;
    if (
      row.author_id !== null &&
      row.author_username !== null &&
      row.author_display_name !== null
    ) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }
    let removal: AdminRemoval | null = null;
    if (row.removed_at !== null && row.removal_reason !== null) {
      let removedBy: AdminPerson | null = null;
      if (
        row.removed_by_id !== null &&
        row.removed_by_username !== null &&
        row.removed_by_display_name !== null
      ) {
        removedBy = {
          id: row.removed_by_id,
          username: row.removed_by_username,
          displayName: row.removed_by_display_name,
          avatarUrl: row.removed_by_avatar_url,
        };
      }
      removal = {
        removedAt: row.removed_at,
        reason: row.removal_reason,
        removedBy: removedBy,
        deleteAfter:
          row.removed_automatically === true ? null : row.delete_after,
        automatic: row.removed_automatically === true,
      };
    }
    items.push({
      id: row.id,
      title: row.title,
      category: row.category,
      version: row.version,
      author: author,
      publishedAt: row.published_at,
      editedAt: row.edited_at,
      removal: removal,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(
      JSON.stringify({ at: lastRow.sort_at, id: lastRow.id }),
      "utf8",
    ).toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

// GET /admin/updates/:updateId
export const getAdminUpdate = async (
  updateId: string,
): Promise<AdminUpdateDetail | null> => {
  let result;
  try {
    result = await pool.query<AdminUpdateListRow & { content: string }>(
      `SELECT a.id,
              a.title,
              a.content,
              a.category,
              a.version,
              au.id AS author_id,
              au.username AS author_username,
              au.display_name AS author_display_name,
              au.avatar_url AS author_avatar_url,
              to_char(a.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(a.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(a.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
              a.removal_reason,
              false AS removed_automatically,
              rb.id AS removed_by_id,
              rb.username AS removed_by_username,
              rb.display_name AS removed_by_display_name,
              rb.avatar_url AS removed_by_avatar_url,
              to_char((a.removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              '' AS sort_at
         FROM app_updates a
         LEFT JOIN users au ON au.id = a.author_id
         LEFT JOIN users rb ON rb.id = a.removed_by
        WHERE a.id = $1`,
      [updateId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_GET] Reading update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  let author: AdminPerson | null = null;
  if (
    row.author_id !== null &&
    row.author_username !== null &&
    row.author_display_name !== null
  ) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }
  let removal: AdminRemoval | null = null;
  if (row.removed_at !== null && row.removal_reason !== null) {
    let removedBy: AdminPerson | null = null;
    if (
      row.removed_by_id !== null &&
      row.removed_by_username !== null &&
      row.removed_by_display_name !== null
    ) {
      removedBy = {
        id: row.removed_by_id,
        username: row.removed_by_username,
        displayName: row.removed_by_display_name,
        avatarUrl: row.removed_by_avatar_url,
      };
    }
    removal = {
      removedAt: row.removed_at,
      reason: row.removal_reason,
      removedBy: removedBy,
      deleteAfter: row.removed_automatically === true ? null : row.delete_after,
      automatic: row.removed_automatically === true,
    };
  }
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    version: row.version,
    author: author,
    publishedAt: row.published_at,
    editedAt: row.edited_at,
    removal: removal,
    content: row.content,
  };
};

// POST /admin/updates/:updateId/remove
export const removeUpdate = async (
  actorId: string,
  actorRole: UserRole,
  updateId: string,
  reason: string,
): Promise<RemoveContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_REMOVE] Getting a database connection to remove update ${updateId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome:
    "not_found" | "forbidden_target" | "already_removed" | null = null;
  let locked: LockedContentRow | null = null;
  let removal: AdminRemoval | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT a.id,
                a.title AS label,
                a.removed_at IS NOT NULL AS is_removed,
                false AS was_automatic,
                NULL AS removed_at_before,
                NULL AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM app_updates a
           LEFT JOIN users au ON au.id = a.author_id
          WHERE a.id = $1
            FOR UPDATE OF a`,
        [updateId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.is_removed) {
        abortOutcome = "already_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;

        const updated = await client.query<{
          removed_at: string;
          delete_after: string;
        }>(
          `UPDATE app_updates
              SET removed_at = now(),
                  removed_by = $2,
                  removal_reason = $3
            WHERE id = $1
            RETURNING to_char(removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at,
                      to_char((removed_at + ${RETENTION_INTERVAL}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after`,
          [updateId, actorId, reason],
        );
        const actor = await client.query<ActorRow>(
          "SELECT id, username, display_name, avatar_url FROM users WHERE id = $1",
          [actorId],
        );

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'update.remove', 'update', u.id,
                  u.author_id, $4, $5,
                  jsonb_build_object('title', u.title, 'category', u.category, 'version', u.version)
             FROM app_updates u
             JOIN users a ON a.id = $1
            WHERE u.id = $3`,
          [actorId, actorRole, updateId, lockedRow.author_username, reason],
        );

        await client.query("COMMIT");

        const updatedRow = updated.rows[0];
        const actorRow = actor.rows[0];
        if (updatedRow !== undefined) {
          let removedBy: AdminPerson | null = null;
          if (actorRow !== undefined) {
            removedBy = {
              id: actorRow.id,
              username: actorRow.username,
              displayName: actorRow.display_name,
              avatarUrl: actorRow.avatar_url,
            };
          }
          removal = {
            removedAt: updatedRow.removed_at,
            reason: reason,
            removedBy: removedBy,
            deleteAfter: updatedRow.delete_after,
            automatic: false,
          };
        }
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_UPDATES_REMOVE] Removing update ${updateId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_UPDATES_REMOVE] ROLLBACK failed for update ${updateId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null || removal === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_UPDATES_REMOVE] Admin ${actorId} (${actorRole}) removed update ${updateId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_REMOVED",
        title: `A moderator removed your update "${locked.label}".`,
        body: `Reason: ${reason}`,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_UPDATES_REMOVE] Notifying the author of update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRemovedEmail(
      locked.author_email,
      locked.author_display_name,
      "update",
      locked.label,
      reason,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_UPDATES_REMOVE] Background removal email for update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done", removal: removal };
};

// POST /admin/updates/:updateId/restore
export const restoreUpdate = async (
  actorId: string,
  actorRole: UserRole,
  updateId: string,
  reason: string | null,
): Promise<RestoreContentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_RESTORE] Getting a database connection to restore update ${updateId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "forbidden_target" | "not_removed" | null =
    null;
  let locked: LockedContentRow | null = null;

  try {
    try {
      await client.query("BEGIN");

      const lockResult = await client.query<LockedContentRow>(
        `SELECT a.id,
                a.title AS label,
                a.removed_at IS NOT NULL AS is_removed,
                false AS was_automatic,
                to_char(a.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS removed_at_before,
                a.removal_reason AS removal_reason_before,
                au.id AS author_id,
                au.username AS author_username,
                au.role AS author_role,
                au.email AS author_email,
                au.display_name AS author_display_name,
                (au.email_verified_at IS NOT NULL AND au.delete_after IS NULL) AS can_email_author
           FROM app_updates a
           LEFT JOIN users au ON au.id = a.author_id
          WHERE a.id = $1
            FOR UPDATE OF a`,
        [updateId],
      );
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (
        (lockedRow.author_role === SUPER_ADMIN_ROLE ||
          (lockedRow.author_role === "developer_admin" && lockedRow.author_id !== actorId)) &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (!lockedRow.is_removed) {
        abortOutcome = "not_removed";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;
        await client.query(
          "UPDATE app_updates SET removed_at = NULL, removed_by = NULL, removal_reason = NULL WHERE id = $1",
          [updateId],
        );
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'update.restore', 'update', u.id,
                  u.author_id, $4, $5,
                  jsonb_build_object('title', u.title, 'category', u.category, 'version', u.version,
                                     'removedAt', $6::text, 'removalReason', $7::text)
             FROM app_updates u
             JOIN users a ON a.id = $1
            WHERE u.id = $3`,
          [
            actorId,
            actorRole,
            updateId,
            lockedRow.author_username,
            reason,
            lockedRow.removed_at_before,
            lockedRow.removal_reason_before,
          ],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_UPDATES_RESTORE] Restoring update ${updateId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_UPDATES_RESTORE] ROLLBACK failed for update ${updateId}: ${inspect(rollbackError, { depth: null })}\n`,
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
  if (locked === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_UPDATES_RESTORE] Admin ${actorId} (${actorRole}) restored update ${updateId}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (locked.author_id !== null && locked.author_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.author_id,
        type: "CONTENT_RESTORED",
        title: `Your update "${locked.label}" is back up: a moderator restored it.`,
        body: null,
        link: "/updates",
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_UPDATES_RESTORE] Notifying the author of update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (
    locked.can_email_author === true &&
    locked.author_id !== actorId &&
    locked.author_email !== null &&
    locked.author_display_name !== null
  ) {
    sendContentRestoredEmail(
      locked.author_email,
      locked.author_display_name,
      "update",
      locked.label,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_UPDATES_RESTORE] Background restore email for update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done" };
};
