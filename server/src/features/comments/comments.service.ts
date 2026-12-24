// src/features/comments/comments.service.ts
//
// Moderation: a comment with removed_at set was removed by an admin (see
// features/admin). It can't be replied to, edited, liked or deleted here, and threads
// show it as state "removed" with no text and no author. Keep the removed_at checks in
// any new query.
//
// Database work of the comments feature. Expected outcomes are RETURNED as
// { outcome: "..." }; only unexpected failures are THROWN.
//
// PERFORMANCE: the tree is never loaded whole. A request reads ONE level, ONE page:
//   - comments on a post: top level only, 20 per page (newest / oldest / top)
//   - replies of a comment: direct replies only, 5 per page, oldest first
// Each page is one indexed keyset query (limit + 1 rows). Every number on a comment
// (likes, replies) and on a post (comments) is a STORED counter kept right by
// database triggers, never a COUNT(*) per row.
//
// Comments exist only on PUBLISHED posts: a draft can't get any, and publishing is
// one-way, so every query here only looks at posts with published_at set.
//
// Depth: 1 = on the post, at most 5. A reply to a depth-5 comment is stored next to
// it (same parent, depth 5), so nobody hits a dead end and the thread stays readable.
//
// Deleting: a comment with replies becomes a "[deleted]" placeholder (text and author
// removed) so its thread stays; one without replies is removed for real, and then
// placeholders above it that have no replies left are removed too.
//
// Visibility: comments on a hidden post (banned author) are hidden with the post.
// A comment whose author is banned is left out of lists, or shown as "hidden" when it
// has replies (so they keep their place). Comments of deleted accounts stay, with no
// author ("Deleted user"). An account scheduled for deletion is left out of the user
// joins ("AND u.delete_after IS NULL"), so it reads as "Deleted user" already.
//
// Mentions: "@username" in the text is looked up when the comment is saved and stored
// BY USER ID (comment_mentions), so it keeps pointing at the same person after they
// change their username; lists answer with each mentioned user's CURRENT username.
import { notifyActivity, withdrawActivity } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import pg from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  COMMENT_MAX_DEPTH,
  COMMENT_MENTIONS_MAX_COUNT,
  MENTION_PATTERN,
  PG_FOREIGN_KEY_VIOLATION,
  ROLES_THAT_CAN_DELETE_ANY_COMMENT,
  USERNAME_PATTERN,
} from "./comments.types.ts";
import type {
  Comment,
  CommentLikeResult,
  CommentListCursor,
  CommentMention,
  CommentSort,
  CreateCommentResult,
  DeleteCommentResult,
  ListCommentsResult,
  ListRepliesResult,
  ReplyResult,
  UpdateCommentResult,
} from "./comments.types.ts";

type CommentRow = {
  id: string;
  post_id: string;
  parent_id: string | null;
  depth: number;
  body: string;
  likes_count: number;
  replies_count: number;
  edited_at: string | null;
  created_at: string;
  is_deleted: boolean;
  is_removed: boolean;
  is_hidden: boolean;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  viewer_liked: boolean | null;
  mentions: CommentMention[];
};

// ===========================================================================
// GET /comments/:commentId   (one comment; also used to answer writes)
// ===========================================================================
export const getComment = async (
  commentId: string,
  viewerId: string | null,
): Promise<{ outcome: "found"; comment: Comment } | { outcome: "comment_not_found" }> => {
  let result;
  try {
    result = await pool.query<CommentRow>(
      `SELECT c.id,
              c.post_id,
              c.parent_id,
              c.depth,
              c.body,
              c.likes_count,
              c.replies_count,
              to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              c.deleted_at IS NOT NULL AS is_deleted,
              c.removed_at IS NOT NULL AS is_removed,
              (u.id IS NOT NULL
                 AND NOT (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))) AS is_hidden,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              CASE WHEN $2::uuid IS NULL THEN NULL
                   ELSE EXISTS (SELECT 1 FROM comment_likes l WHERE l.comment_id = c.id AND l.user_id = $2::uuid)
              END AS viewer_liked,
              COALESCE(
                (SELECT json_agg(
                          json_build_object('mentionedAs', m.mentioned_as, 'userId', mu.id, 'username', mu.username)
                          ORDER BY m.mentioned_as
                        )
                   FROM comment_mentions m
                   JOIN users mu ON mu.id = m.user_id AND mu.delete_after IS NULL
                  WHERE m.comment_id = c.id
                    AND (mu.status = 'active' OR (mu.banned_until IS NOT NULL AND mu.banned_until <= now()))),
                '[]'::json
              ) AS mentions
         FROM comments c
         JOIN posts p ON p.id = c.post_id
         LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
         LEFT JOIN users u ON u.id = c.author_id AND u.delete_after IS NULL
        WHERE c.id = $1
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))`,
      [commentId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_GET] Reading comment ${commentId} for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "comment_not_found" };
  }

  let state: Comment["state"] = "visible";
  if (row.is_deleted) {
    state = "deleted";
  } else if (row.is_removed) {
    // Removed by a moderator: kept in place (replies hang under it), shown empty.
    state = "removed";
  } else if (row.is_hidden) {
    state = "hidden";
  }

  let text = "";
  let author = null;
  let mentions: CommentMention[] = [];
  if (state === "visible") {
    text = row.body;
    mentions = row.mentions;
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
  }

  return {
    outcome: "found",
    comment: {
      id: row.id,
      postId: row.post_id,
      parentId: row.parent_id,
      depth: row.depth,
      state: state,
      text: text,
      author: author,
      mentions: mentions,
      likesCount: row.likes_count,
      repliesCount: row.replies_count,
      viewerLiked: row.viewer_liked,
      editedAt: row.edited_at,
      createdAt: row.created_at,
    },
  };
};

// ===========================================================================
// GET /posts/:postId/comments   (top level only, one page)
// ===========================================================================
export const listComments = async (
  postId: string,
  viewerId: string | null,
  sort: CommentSort,
  cursor: CommentListCursor | null,
  limit: number,
): Promise<ListCommentsResult> => {
  let postResult;
  try {
    postResult = await pool.query<{ id: string }>(
      `SELECT p.id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.id = $1
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIST] Reading post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (postResult.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  // Columns of one comment, the same in the three sort orders below.
  const selectColumns = `
       SELECT c.id,
              c.post_id,
              c.parent_id,
              c.depth,
              c.body,
              c.likes_count,
              c.replies_count,
              to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              c.deleted_at IS NOT NULL AS is_deleted,
              c.removed_at IS NOT NULL AS is_removed,
              (u.id IS NOT NULL
                 AND NOT (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))) AS is_hidden,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              CASE WHEN $2::uuid IS NULL THEN NULL
                   ELSE EXISTS (SELECT 1 FROM comment_likes l WHERE l.comment_id = c.id AND l.user_id = $2::uuid)
              END AS viewer_liked,
              COALESCE(
                (SELECT json_agg(
                          json_build_object('mentionedAs', m.mentioned_as, 'userId', mu.id, 'username', mu.username)
                          ORDER BY m.mentioned_as
                        )
                   FROM comment_mentions m
                   JOIN users mu ON mu.id = m.user_id AND mu.delete_after IS NULL
                  WHERE m.comment_id = c.id
                    AND (mu.status = 'active' OR (mu.banned_until IS NOT NULL AND mu.banned_until <= now()))),
                '[]'::json
              ) AS mentions
         FROM comments c
         LEFT JOIN users u ON u.id = c.author_id AND u.delete_after IS NULL
        WHERE c.post_id = $1
          AND c.parent_id IS NULL
          -- A banned author's comment is left out, unless replies hang under it.
          AND (u.id IS NULL
               OR u.status = 'active'
               OR (u.banned_until IS NOT NULL AND u.banned_until <= now())
               OR c.replies_count > 0)`;

  let sql = "";
  let params: unknown[] = [];

  if (sort === "newest") {
    sql = `${selectColumns}
          AND ($3::timestamptz IS NULL OR (c.created_at, c.id) < ($3::timestamptz, $4::uuid))
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT $5`;
    let cursorCreatedAt = null;
    let cursorId = null;
    if (cursor !== null) {
      cursorCreatedAt = cursor.createdAt;
      cursorId = cursor.id;
    }
    params = [postId, viewerId, cursorCreatedAt, cursorId, limit + 1];
  }

  if (sort === "oldest") {
    sql = `${selectColumns}
          AND ($3::timestamptz IS NULL OR (c.created_at, c.id) > ($3::timestamptz, $4::uuid))
        ORDER BY c.created_at ASC, c.id ASC
        LIMIT $5`;
    let cursorCreatedAt = null;
    let cursorId = null;
    if (cursor !== null) {
      cursorCreatedAt = cursor.createdAt;
      cursorId = cursor.id;
    }
    params = [postId, viewerId, cursorCreatedAt, cursorId, limit + 1];
  }

  if (sort === "top") {
    // Most liked first. Likes keep changing, so a comment can move between two pages
    // while someone scrolls; that is accepted for this order.
    sql = `${selectColumns}
          AND ($3::integer IS NULL OR (c.likes_count, c.id) < ($3::integer, $4::uuid))
        ORDER BY c.likes_count DESC, c.id DESC
        LIMIT $5`;
    let cursorLikesCount = null;
    let cursorId = null;
    if (cursor !== null) {
      cursorLikesCount = cursor.likesCount;
      cursorId = cursor.id;
    }
    params = [postId, viewerId, cursorLikesCount, cursorId, limit + 1];
  }

  let result;
  try {
    result = await pool.query<CommentRow>(sql, params);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIST] Listing comments of post ${postId} (sort ${sort}) for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const comments: Comment[] = [];
  for (const row of rows) {
    let state: Comment["state"] = "visible";
    if (row.is_deleted) {
      state = "deleted";
    } else if (row.is_removed) {
      // Removed by a moderator: kept in place (replies hang under it), shown empty.
      state = "removed";
    } else if (row.is_hidden) {
      state = "hidden";
    }

    let text = "";
    let author = null;
    let mentions: CommentMention[] = [];
    if (state === "visible") {
      text = row.body;
      mentions = row.mentions;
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
    }

    comments.push({
      id: row.id,
      postId: row.post_id,
      parentId: row.parent_id,
      depth: row.depth,
      state: state,
      text: text,
      author: author,
      mentions: mentions,
      likesCount: row.likes_count,
      repliesCount: row.replies_count,
      viewerLiked: row.viewer_liked,
      editedAt: row.edited_at,
      createdAt: row.created_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: CommentListCursor = {
      sort: sort,
      createdAt: lastRow.created_at,
      likesCount: lastRow.likes_count,
      id: lastRow.id,
    };
    try {
      nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_LIST] Encoding the next cursor after comment ${lastRow.id} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  return { outcome: "found", page: { comments: comments, nextCursor: nextCursor } };
};

// ===========================================================================
// GET /comments/:commentId/replies   (direct replies only, oldest first, one page)
// ===========================================================================
export const listReplies = async (
  commentId: string,
  viewerId: string | null,
  cursor: CommentListCursor | null,
  limit: number,
): Promise<ListRepliesResult> => {
  // The parent must exist on a visible post. It may itself be deleted or hidden: its
  // replies are still shown.
  let parentResult;
  try {
    parentResult = await pool.query<{ id: string }>(
      `SELECT c.id
         FROM comments c
         JOIN posts p ON p.id = c.post_id
         LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
        WHERE c.id = $1
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))`,
      [commentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLIES] Reading comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (parentResult.rows[0] === undefined) {
    return { outcome: "comment_not_found" };
  }

  let cursorCreatedAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorCreatedAt = cursor.createdAt;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<CommentRow>(
      `SELECT c.id,
              c.post_id,
              c.parent_id,
              c.depth,
              c.body,
              c.likes_count,
              c.replies_count,
              to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              c.deleted_at IS NOT NULL AS is_deleted,
              c.removed_at IS NOT NULL AS is_removed,
              (u.id IS NOT NULL
                 AND NOT (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))) AS is_hidden,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              CASE WHEN $2::uuid IS NULL THEN NULL
                   ELSE EXISTS (SELECT 1 FROM comment_likes l WHERE l.comment_id = c.id AND l.user_id = $2::uuid)
              END AS viewer_liked,
              COALESCE(
                (SELECT json_agg(
                          json_build_object('mentionedAs', m.mentioned_as, 'userId', mu.id, 'username', mu.username)
                          ORDER BY m.mentioned_as
                        )
                   FROM comment_mentions m
                   JOIN users mu ON mu.id = m.user_id AND mu.delete_after IS NULL
                  WHERE m.comment_id = c.id
                    AND (mu.status = 'active' OR (mu.banned_until IS NOT NULL AND mu.banned_until <= now()))),
                '[]'::json
              ) AS mentions
         FROM comments c
         LEFT JOIN users u ON u.id = c.author_id AND u.delete_after IS NULL
        WHERE c.parent_id = $1
          AND (u.id IS NULL
               OR u.status = 'active'
               OR (u.banned_until IS NOT NULL AND u.banned_until <= now())
               OR c.replies_count > 0)
          AND ($3::timestamptz IS NULL OR (c.created_at, c.id) > ($3::timestamptz, $4::uuid))
        ORDER BY c.created_at ASC, c.id ASC
        LIMIT $5`,
      [commentId, viewerId, cursorCreatedAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLIES] Listing replies of comment ${commentId} for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const comments: Comment[] = [];
  for (const row of rows) {
    let state: Comment["state"] = "visible";
    if (row.is_deleted) {
      state = "deleted";
    } else if (row.is_removed) {
      // Removed by a moderator: kept in place (replies hang under it), shown empty.
      state = "removed";
    } else if (row.is_hidden) {
      state = "hidden";
    }

    let text = "";
    let author = null;
    let mentions: CommentMention[] = [];
    if (state === "visible") {
      text = row.body;
      mentions = row.mentions;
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
    }

    comments.push({
      id: row.id,
      postId: row.post_id,
      parentId: row.parent_id,
      depth: row.depth,
      state: state,
      text: text,
      author: author,
      mentions: mentions,
      likesCount: row.likes_count,
      repliesCount: row.replies_count,
      viewerLiked: row.viewer_liked,
      editedAt: row.edited_at,
      createdAt: row.created_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: CommentListCursor = {
      sort: "oldest",
      createdAt: lastRow.created_at,
      likesCount: lastRow.likes_count,
      id: lastRow.id,
    };
    try {
      nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_REPLIES] Encoding the next cursor after reply ${lastRow.id} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  return { outcome: "found", page: { comments: comments, nextCursor: nextCursor } };
};

// ===========================================================================
// POST /posts/:postId/comments
// ===========================================================================
export const createComment = async (
  userId: string,
  postId: string,
  text: string,
): Promise<CreateCommentResult> => {
  // --- Mentions: distinct usernames written as "@name" -------------------------------
  const mentionedNames: string[] = [];
  for (const match of text.matchAll(MENTION_PATTERN)) {
    let name = match[1] ?? "";
    name = name.toLowerCase();
    // "thanks @john." : the dot ends the sentence, it is not part of the name.
    while (name.endsWith(".")) {
      name = name.slice(0, -1);
    }
    if (USERNAME_PATTERN.test(name) && !mentionedNames.includes(name)) {
      mentionedNames.push(name);
    }
  }
  if (mentionedNames.length > COMMENT_MENTIONS_MAX_COUNT) {
    return { outcome: "too_many_mentions" };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_CREATE] Getting a database connection for user ${userId} on post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let newCommentId: string | null = null;
  let abortOutcome: "post_not_found" | "author_not_found" | null = null;

  try {
    try {
      await client.query("BEGIN");

      // Inserted only when the post exists and is visible.
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO comments (post_id, parent_id, author_id, depth, body)
         SELECT p.id, NULL, $2, 1, $3
           FROM posts p
           LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
            AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
         RETURNING id`,
        [postId, userId, text],
      );
      const insertedRow = inserted.rows[0];

      if (insertedRow === undefined) {
        abortOutcome = "post_not_found";
      } else {
        newCommentId = insertedRow.id;
        if (mentionedNames.length > 0) {
          // Only names that belong to someone are stored; the others stay plain text.
          await client.query(
            `INSERT INTO comment_mentions (comment_id, user_id, mentioned_as)
             SELECT $1, u.id, u.username
               FROM users u
              WHERE u.username = ANY($2::text[])`,
            [newCommentId, mentionedNames],
          );
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      if (err instanceof pg.DatabaseError && err.code === PG_FOREIGN_KEY_VIOLATION && err.constraint === "comments_post_id_fkey") {
        // The post was deleted while they were commenting.
        process.stderr.write(
          `[COMMENTS_CREATE] Post ${postId} disappeared while user ${userId} was commenting, rolling back: ${inspect(err, { depth: null })}\n`,
        );
        abortOutcome = "post_not_found";
      } else if (err instanceof pg.DatabaseError && err.code === PG_FOREIGN_KEY_VIOLATION) {
        // The author's account was deleted while they were commenting.
        process.stderr.write(
          `[COMMENTS_CREATE] User ${userId} disappeared while commenting on post ${postId}, rolling back: ${inspect(err, { depth: null })}\n`,
        );
        abortOutcome = "author_not_found";
      } else {
        process.stderr.write(
          `[COMMENTS_CREATE] User ${userId} commenting on post ${postId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
        );
      }
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[COMMENTS_CREATE] ROLLBACK failed for user ${userId} on post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (abortOutcome === null) {
        throw err;
      }
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (newCommentId === null) {
    throw new Error(`Comment insert on post ${postId} returned no id`);
  }

  // --- The bell: the post's author, and the people mentioned (once each) ----------------
  let audience;
  try {
    audience = await pool.query<{ post_author_id: string | null; mentioned_ids: string[] }>(
      `SELECT p.author_id AS post_author_id,
              ARRAY(SELECT m.user_id FROM comment_mentions m WHERE m.comment_id = $1) AS mentioned_ids
         FROM posts p
        WHERE p.id = $2`,
      [newCommentId, postId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_CREATE] Reading who to notify about comment ${newCommentId} failed (the comment stays): ${inspect(err, { depth: null })}\n`,
    );
    audience = null;
  }
  const audienceRow = audience?.rows[0];
  if (audienceRow !== undefined) {
    if (audienceRow.post_author_id !== null) {
      try {
        await notifyActivity({
          recipientId: audienceRow.post_author_id,
          actorId: userId,
          type: "POST_COMMENT",
          postId: postId,
          commentId: newCommentId,
          groupCommentId: null,
        });
      } catch (err) {
        process.stderr.write(
          `[COMMENTS_CREATE] Notifying the author of post ${postId} failed (the comment stays): ${inspect(err, { depth: null })}\n`,
        );
      }
    }
    for (const mentionedId of audienceRow.mentioned_ids) {
      // The post's author already hears about this comment.
      if (mentionedId === audienceRow.post_author_id) {
        continue;
      }
      try {
        await notifyActivity({
          recipientId: mentionedId,
          actorId: userId,
          type: "COMMENT_MENTION",
          postId: postId,
          commentId: newCommentId,
          groupCommentId: null,
        });
      } catch (err) {
        process.stderr.write(
          `[COMMENTS_CREATE] Notifying ${mentionedId} of a mention in comment ${newCommentId} failed: ${inspect(err, { depth: null })}\n`,
        );
      }
    }
  }

  let readBack;
  try {
    readBack = await getComment(newCommentId, userId);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_CREATE] Reading back new comment ${newCommentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    return { outcome: "post_not_found" };
  }
  return { outcome: "created", comment: readBack.comment };
};

// ===========================================================================
// POST /comments/:commentId/replies
// ===========================================================================
export const replyToComment = async (
  userId: string,
  parentCommentId: string,
  text: string,
): Promise<ReplyResult> => {
  const mentionedNames: string[] = [];
  for (const match of text.matchAll(MENTION_PATTERN)) {
    let name = match[1] ?? "";
    name = name.toLowerCase();
    while (name.endsWith(".")) {
      name = name.slice(0, -1);
    }
    if (USERNAME_PATTERN.test(name) && !mentionedNames.includes(name)) {
      mentionedNames.push(name);
    }
  }
  if (mentionedNames.length > COMMENT_MENTIONS_MAX_COUNT) {
    return { outcome: "too_many_mentions" };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLY] Getting a database connection for user ${userId} replying to ${parentCommentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let newCommentId: string | null = null;
  let abortOutcome: "comment_not_found" | "author_not_found" | null = null;

  try {
    try {
      await client.query("BEGIN");

      // FOR SHARE: the comment being answered can't be deleted until this commits.
      // Only a live, visible comment on a visible post can be answered.
      const parentResult = await client.query<{
        id: string;
        post_id: string;
        parent_id: string | null;
        depth: number;
      }>(
        `SELECT c.id, c.post_id, c.parent_id, c.depth
           FROM comments c
           JOIN posts p ON p.id = c.post_id
           LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
           LEFT JOIN users cu ON cu.id = c.author_id AND cu.delete_after IS NULL
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            AND c.removed_at IS NULL
            AND (cu.id IS NULL OR cu.status = 'active' OR (cu.banned_until IS NOT NULL AND cu.banned_until <= now()))
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
            AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))
            FOR SHARE OF c`,
        [parentCommentId],
      );
      const parentRow = parentResult.rows[0];

      if (parentRow === undefined) {
        abortOutcome = "comment_not_found";
      } else {
        // Below the limit: one level deeper. At the limit: next to the answered comment.
        let targetParentId = parentRow.id;
        let newDepth = parentRow.depth + 1;
        if (parentRow.depth >= COMMENT_MAX_DEPTH && parentRow.parent_id !== null) {
          targetParentId = parentRow.parent_id;
          newDepth = parentRow.depth;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO comments (post_id, parent_id, author_id, depth, body)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [parentRow.post_id, targetParentId, userId, newDepth, text],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow !== undefined) {
          newCommentId = insertedRow.id;
        }

        if (newCommentId !== null && mentionedNames.length > 0) {
          await client.query(
            `INSERT INTO comment_mentions (comment_id, user_id, mentioned_as)
             SELECT $1, u.id, u.username
               FROM users u
              WHERE u.username = ANY($2::text[])`,
            [newCommentId, mentionedNames],
          );
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      if (err instanceof pg.DatabaseError && err.code === PG_FOREIGN_KEY_VIOLATION && err.constraint === "comments_author_id_fkey") {
        // The author's account was deleted while they were replying.
        process.stderr.write(
          `[COMMENTS_REPLY] User ${userId} disappeared while replying to comment ${parentCommentId}, rolling back: ${inspect(err, { depth: null })}\n`,
        );
        abortOutcome = "author_not_found";
      } else if (err instanceof pg.DatabaseError && err.code === PG_FOREIGN_KEY_VIOLATION) {
        // The comment above (or the post) was deleted meanwhile.
        process.stderr.write(
          `[COMMENTS_REPLY] Comment ${parentCommentId} disappeared while user ${userId} was replying, rolling back: ${inspect(err, { depth: null })}\n`,
        );
        abortOutcome = "comment_not_found";
      } else {
        process.stderr.write(
          `[COMMENTS_REPLY] User ${userId} replying to comment ${parentCommentId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
        );
      }
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[COMMENTS_REPLY] ROLLBACK failed for user ${userId} replying to ${parentCommentId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (abortOutcome === null) {
        throw err;
      }
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (newCommentId === null) {
    throw new Error(`Reply insert under comment ${parentCommentId} returned no id`);
  }

  // --- The bell: whoever was answered, the post's author, the people mentioned -----------
  // Each person hears once, in that order of importance.
  let audience;
  try {
    audience = await pool.query<{
      post_id: string;
      parent_author_id: string | null;
      post_author_id: string | null;
      mentioned_ids: string[];
    }>(
      `SELECT parent.post_id, parent.author_id AS parent_author_id, p.author_id AS post_author_id,
              ARRAY(SELECT m.user_id FROM comment_mentions m WHERE m.comment_id = $1) AS mentioned_ids
         FROM comments parent
         JOIN posts p ON p.id = parent.post_id
        WHERE parent.id = $2`,
      [newCommentId, parentCommentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLY] Reading who to notify about reply ${newCommentId} failed (the reply stays): ${inspect(err, { depth: null })}\n`,
    );
    audience = null;
  }
  const audienceRow = audience?.rows[0];
  if (audienceRow !== undefined) {
    const alreadyTold: string[] = [userId];
    if (audienceRow.parent_author_id !== null && !alreadyTold.includes(audienceRow.parent_author_id)) {
      alreadyTold.push(audienceRow.parent_author_id);
      try {
        await notifyActivity({
          recipientId: audienceRow.parent_author_id,
          actorId: userId,
          type: "COMMENT_REPLY",
          postId: audienceRow.post_id,
          commentId: newCommentId,
          groupCommentId: parentCommentId,
        });
      } catch (err) {
        process.stderr.write(
          `[COMMENTS_REPLY] Notifying the author of comment ${parentCommentId} failed (the reply stays): ${inspect(err, { depth: null })}\n`,
        );
      }
    }
    if (audienceRow.post_author_id !== null && !alreadyTold.includes(audienceRow.post_author_id)) {
      alreadyTold.push(audienceRow.post_author_id);
      try {
        await notifyActivity({
          recipientId: audienceRow.post_author_id,
          actorId: userId,
          type: "POST_COMMENT",
          postId: audienceRow.post_id,
          commentId: newCommentId,
          groupCommentId: null,
        });
      } catch (err) {
        process.stderr.write(
          `[COMMENTS_REPLY] Notifying the author of post ${audienceRow.post_id} failed (the reply stays): ${inspect(err, { depth: null })}\n`,
        );
      }
    }
    for (const mentionedId of audienceRow.mentioned_ids) {
      if (alreadyTold.includes(mentionedId)) {
        continue;
      }
      alreadyTold.push(mentionedId);
      try {
        await notifyActivity({
          recipientId: mentionedId,
          actorId: userId,
          type: "COMMENT_MENTION",
          postId: audienceRow.post_id,
          commentId: newCommentId,
          groupCommentId: null,
        });
      } catch (err) {
        process.stderr.write(
          `[COMMENTS_REPLY] Notifying ${mentionedId} of a mention in reply ${newCommentId} failed: ${inspect(err, { depth: null })}\n`,
        );
      }
    }
  }

  let readBack;
  try {
    readBack = await getComment(newCommentId, userId);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLY] Reading back new reply ${newCommentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    return { outcome: "comment_not_found" };
  }
  return { outcome: "created", comment: readBack.comment };
};

// ===========================================================================
// PATCH /comments/:commentId   (author only; moderators delete, they don't rewrite)
// ===========================================================================
export const updateComment = async (
  userId: string,
  commentId: string,
  text: string,
): Promise<UpdateCommentResult> => {
  const mentionedNames: string[] = [];
  for (const match of text.matchAll(MENTION_PATTERN)) {
    let name = match[1] ?? "";
    name = name.toLowerCase();
    while (name.endsWith(".")) {
      name = name.slice(0, -1);
    }
    if (USERNAME_PATTERN.test(name) && !mentionedNames.includes(name)) {
      mentionedNames.push(name);
    }
  }
  if (mentionedNames.length > COMMENT_MENTIONS_MAX_COUNT) {
    return { outcome: "too_many_mentions" };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UPDATE] Getting a database connection for user ${userId} editing comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "comment_not_found" | "forbidden" | null = null;
  // People mentioned by this edit who weren't mentioned before (for the bell).
  let newlyMentionedIds: string[] = [];
  let editedPostId: string | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; body: string; post_id: string }>(
        `SELECT c.author_id, c.body, c.post_id
           FROM comments c
           JOIN posts p ON p.id = c.post_id
           LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            AND c.removed_at IS NULL
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
            AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))
            FOR UPDATE OF c`,
        [commentId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "comment_not_found";
      } else if (lockedRow.author_id !== userId) {
        abortOutcome = "forbidden";
      } else if (lockedRow.body !== text) {
        // Same text again changes nothing (and doesn't mark it "edited").
        await client.query(
          "UPDATE comments SET body = $2, edited_at = now() WHERE id = $1",
          [commentId, text],
        );
        const before = await client.query<{ user_id: string }>(
          "DELETE FROM comment_mentions WHERE comment_id = $1 RETURNING user_id",
          [commentId],
        );
        if (mentionedNames.length > 0) {
          const after = await client.query<{ user_id: string }>(
            `INSERT INTO comment_mentions (comment_id, user_id, mentioned_as)
             SELECT $1, u.id, u.username
               FROM users u
              WHERE u.username = ANY($2::text[])
             RETURNING user_id`,
            [commentId, mentionedNames],
          );
          const previousIds = before.rows.map((row) => row.user_id);
          newlyMentionedIds = after.rows.map((row) => row.user_id).filter((id) => !previousIds.includes(id));
          editedPostId = lockedRow.post_id;
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_UPDATE] User ${userId} editing comment ${commentId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[COMMENTS_UPDATE] ROLLBACK failed for comment ${commentId}: ${inspect(rollbackError, { depth: null })}\n`,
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

  // The bell: only people the edit newly mentions.
  for (const mentionedId of newlyMentionedIds) {
    try {
      await notifyActivity({
        recipientId: mentionedId,
        actorId: userId,
        type: "COMMENT_MENTION",
        postId: editedPostId,
        commentId: commentId,
        groupCommentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_UPDATE] Notifying ${mentionedId} of a mention in comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let readBack;
  try {
    readBack = await getComment(commentId, userId);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UPDATE] Reading back edited comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    return { outcome: "comment_not_found" };
  }
  return { outcome: "updated", comment: readBack.comment };
};

// ===========================================================================
// DELETE /comments/:commentId   (author, the post's author, or a moderator)
// ===========================================================================
export const deleteComment = async (
  userId: string,
  role: UserRole,
  commentId: string,
): Promise<DeleteCommentResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_DELETE] Getting a database connection for user ${userId} deleting comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "comment_not_found" | "forbidden" | null = null;
  let kept = false;
  let commentAuthorId: string | null = null;
  let deletedByOther = false;
  const removedPlaceholderIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      // FOR UPDATE: a reply being written to this comment waits for us (and then
      // fails cleanly if the comment is gone), so replies_count can be trusted.
      const locked = await client.query<{
        author_id: string | null;
        parent_id: string | null;
        replies_count: number;
        post_author_id: string | null;
      }>(
        `SELECT c.author_id, c.parent_id, c.replies_count, p.author_id AS post_author_id
           FROM comments c
           JOIN posts p ON p.id = c.post_id
          WHERE c.id = $1
            AND c.deleted_at IS NULL
            AND c.removed_at IS NULL
            FOR UPDATE OF c`,
        [commentId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "comment_not_found";
      } else {
        commentAuthorId = lockedRow.author_id;

        let roleCanDeleteAny = false;
        for (const allowedRole of ROLES_THAT_CAN_DELETE_ANY_COMMENT) {
          if (allowedRole === role) {
            roleCanDeleteAny = true;
          }
        }
        const isCommentAuthor = lockedRow.author_id === userId;
        const isPostAuthor = lockedRow.post_author_id === userId;

        if (!isCommentAuthor && !isPostAuthor && !roleCanDeleteAny) {
          abortOutcome = "forbidden";
        } else {
          deletedByOther = !isCommentAuthor;

          // An admin deleting someone else's comment on someone else's post is
          // moderation: recorded in the log, in this transaction, with an excerpt of the
          // text (the comment is about to be emptied or deleted). A post author tidying
          // their own thread is not.
          if (!isCommentAuthor && !isPostAuthor && roleCanDeleteAny) {
            await client.query(
              `INSERT INTO moderation_actions
                 (actor_id, actor_username, actor_role, action, target_type, target_id,
                  subject_user_id, subject_username, details)
               SELECT a.id, a.username, $3, 'comment.delete', 'comment', c.id,
                      c.author_id, su.username,
                      jsonb_build_object('postId', c.post_id, 'excerpt', left(c.body, 300))
                 FROM comments c
                 JOIN users a ON a.id = $2
                 LEFT JOIN users su ON su.id = c.author_id
                WHERE c.id = $1`,
              [commentId, userId, role],
            );
          }

          if (lockedRow.replies_count > 0) {
            // Keep the place in the thread, drop everything personal.
            await client.query(
              `UPDATE comments
                  SET body = '', author_id = NULL, edited_at = NULL, deleted_at = now()
                WHERE id = $1`,
              [commentId],
            );
            await client.query("DELETE FROM comment_mentions WHERE comment_id = $1", [commentId]);
            await client.query("DELETE FROM comment_likes WHERE comment_id = $1", [commentId]);
            kept = true;
          } else {
            await client.query("DELETE FROM comments WHERE id = $1", [commentId]);

            // Placeholders above that now have no replies left go too (at most 4 levels).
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
              removedPlaceholderIds.push(nextParentId);
              nextParentId = parentRow.parent_id;
            }
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_DELETE] User ${userId} deleting comment ${commentId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[COMMENTS_DELETE] ROLLBACK failed for comment ${commentId}: ${inspect(rollbackError, { depth: null })}\n`,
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

  if (deletedByOther) {
    // Moderation trail: someone other than the writer removed a comment.
    process.stderr.write(
      `[COMMENTS_DELETE] User ${userId} (role ${role}) deleted comment ${commentId} written by ${String(commentAuthorId)} (kept as placeholder: ${String(kept)})\n`,
    );
  }
  if (removedPlaceholderIds.length > 0) {
    process.stdout.write(
      `[COMMENTS_DELETE] Removed empty placeholders above comment ${commentId}: ${removedPlaceholderIds.join(", ")}\n`,
    );
  }

  return { outcome: "deleted", kept: kept };
};

// ===========================================================================
// PUT /comments/:commentId/like
// ===========================================================================
export const likeComment = async (
  userId: string,
  commentId: string,
): Promise<CommentLikeResult> => {
  // Only a live, visible comment on a visible post can be liked.
  let visible;
  try {
    visible = await pool.query<{ id: string; author_id: string | null; post_id: string }>(
      `SELECT c.id, c.author_id, c.post_id
         FROM comments c
         JOIN posts p ON p.id = c.post_id
         LEFT JOIN users pu ON pu.id = p.author_id AND pu.delete_after IS NULL
         LEFT JOIN users cu ON cu.id = c.author_id AND cu.delete_after IS NULL
        WHERE c.id = $1
          AND c.deleted_at IS NULL
          AND c.removed_at IS NULL
          AND (cu.id IS NULL OR cu.status = 'active' OR (cu.banned_until IS NOT NULL AND cu.banned_until <= now()))
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (pu.id IS NULL OR pu.status = 'active' OR (pu.banned_until IS NOT NULL AND pu.banned_until <= now()))`,
      [commentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIKE] Reading comment ${commentId} (to be liked by ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (visible.rows[0] === undefined) {
    return { outcome: "comment_not_found" };
  }

  // Liking twice changes nothing. The trigger on comment_likes moves likes_count.
  let inserted;
  try {
    inserted = await pool.query(
      `INSERT INTO comment_likes (user_id, comment_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, comment_id) DO NOTHING`,
      [userId, commentId],
    );
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      process.stderr.write(
        `[COMMENTS_LIKE] Comment ${commentId} or user ${userId} disappeared while liking: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "comment_not_found" };
    }
    process.stderr.write(
      `[COMMENTS_LIKE] User ${userId} liking comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: only a new like notifies the comment's author.
  const likedCommentAuthorId = visible.rows[0].author_id;
  if ((inserted.rowCount ?? 0) > 0 && likedCommentAuthorId !== null) {
    try {
      await notifyActivity({
        recipientId: likedCommentAuthorId,
        actorId: userId,
        type: "COMMENT_LIKE",
        postId: visible.rows[0].post_id,
        commentId: commentId,
        groupCommentId: commentId,
      });
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_LIKE] Notifying the author of comment ${commentId} failed (the like stays): ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ likes_count: number }>(
      "SELECT likes_count FROM comments WHERE id = $1",
      [commentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIKE] Reading the like count of comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const countRow = countResult.rows[0];
  if (countRow === undefined) {
    return { outcome: "comment_not_found" };
  }
  return { outcome: "done", liked: true, likesCount: countRow.likes_count };
};

// ===========================================================================
// DELETE /comments/:commentId/like
// ===========================================================================
export const unlikeComment = async (
  userId: string,
  commentId: string,
): Promise<CommentLikeResult> => {
  // Unliking something not liked changes nothing.
  let removed;
  try {
    removed = await pool.query<{ author_id: string | null }>(
      `DELETE FROM comment_likes WHERE user_id = $1 AND comment_id = $2
       RETURNING (SELECT c.author_id FROM comments c WHERE c.id = $2) AS author_id`,
      [userId, commentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UNLIKE] User ${userId} unliking comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: they leave the author's unread notification for this comment.
  const unlikedCommentAuthorId = removed.rows[0]?.author_id ?? null;
  if (unlikedCommentAuthorId !== null) {
    try {
      await withdrawActivity({
        recipientId: unlikedCommentAuthorId,
        actorId: userId,
        type: "COMMENT_LIKE",
        postId: null,
        commentId: commentId,
      });
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_UNLIKE] Withdrawing the like notification for comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ likes_count: number }>(
      "SELECT likes_count FROM comments WHERE id = $1",
      [commentId],
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UNLIKE] Reading the like count of comment ${commentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const countRow = countResult.rows[0];
  if (countRow === undefined) {
    return { outcome: "comment_not_found" };
  }
  return { outcome: "done", liked: false, likesCount: countRow.likes_count };
};
