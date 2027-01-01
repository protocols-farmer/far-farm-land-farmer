// src/features/notifications/notifications.service.ts
//
// The bell. Features call the notify functions after their own change has been saved:
//   notifyActivity()        someone followed, liked, saved, commented, replied, mentioned
//   withdrawActivity()      they took it back (unfollow, unlike, unsave)
//   notifyNotice()          a moderation or staff decision
// A failure here never undoes the action: callers log it and move on.
// Each new or changed notification is pushed live to the person's open tabs over the
// WebSocket (NOTIFICATION); the website then refetches. No polling.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { publishToUser } from "../chat/chat.events.ts";
import {
  LEARN_NOTIFICATION_TYPES,
  NOTICE_BODY_MAX_LENGTH,
  NOTICE_TITLE_MAX_LENGTH,
  NOTIFICATION_ACTORS_SHOWN,
  NOTIFICATION_RETENTION_DAYS,
  PREFERENCE_NOTIFICATION_TYPES,
} from "./notifications.types.ts";
import type {
  ActivityNotificationType,
  NoticeNotificationType,
  NotificationPreferences,
  NotificationType,
  NotificationView,
  PreferenceNotificationType,
} from "./notifications.types.ts";

// ===========================================================================
// Group keys: what joins one unread notification.
// ===========================================================================
export const groupKeyFor = (
  type: ActivityNotificationType,
  target: { postId?: string | null; commentId?: string | null },
): string => {
  if (type === "NEW_FOLLOWER") {
    return "followers";
  }
  if (type === "POST_LIKE" || type === "POST_SAVE" || type === "POST_COMMENT") {
    return `post:${target.postId ?? ""}:${type}`;
  }
  if (type === "COMMENT_MENTION") {
    return `mention:${target.commentId ?? ""}`;
  }
  // COMMENT_REPLY groups by the comment replied to; COMMENT_LIKE by the comment liked.
  return `comment:${target.commentId ?? ""}:${type}`;
};

// ===========================================================================
// notifyActivity
// ===========================================================================
export type NotifyActivityResult =
  | { outcome: "notified"; notificationId: string }
  | { outcome: "skipped"; reason: "self" | "turned_off" | "recipient_gone" };

/**
 * Adds the actor to the recipient's unread notification of that group, or starts one.
 * groupCommentId: for COMMENT_REPLY, the comment replied to (the group); commentId is
 * the newest comment (what the notification links to).
 */
export const notifyActivity = async (input: {
  recipientId: string;
  actorId: string;
  type: ActivityNotificationType;
  postId: string | null;
  commentId: string | null;
  groupCommentId: string | null;
}): Promise<NotifyActivityResult> => {
  if (input.recipientId === input.actorId) {
    return { outcome: "skipped", reason: "self" };
  }

  let checkResult;
  try {
    checkResult = await pool.query<{ active: boolean; enabled: boolean | null }>(
      `SELECT (u.delete_after IS NULL AND u.status = 'active') AS active,
              (SELECT np.enabled FROM notification_preferences np WHERE np.user_id = u.id AND np.type = $2) AS enabled
         FROM users u
        WHERE u.id = $1`,
      [input.recipientId, input.type],
    );
  } catch (err) {
    process.stderr.write(
      `[NOTIFY] Checking recipient ${input.recipientId} for ${input.type} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const check = checkResult.rows[0];
  if (check === undefined || !check.active) {
    return { outcome: "skipped", reason: "recipient_gone" };
  }
  if (check.enabled === false) {
    return { outcome: "skipped", reason: "turned_off" };
  }

  let groupTargetComment = input.commentId;
  if (input.type === "COMMENT_REPLY" || input.type === "COMMENT_LIKE") {
    groupTargetComment = input.groupCommentId ?? input.commentId;
  }
  const groupKey = groupKeyFor(input.type, { postId: input.postId, commentId: groupTargetComment });

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[NOTIFY] Getting a database connection for ${input.type} from ${input.actorId} to ${input.recipientId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let notificationId: string;
  try {
    await client.query("BEGIN");
    // Join the unread group, or start it. The newest comment becomes the link.
    const upserted = await client.query<{ id: string }>(
      `INSERT INTO notifications (recipient_id, type, group_key, post_id, comment_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (recipient_id, group_key) WHERE read_at IS NULL
       DO UPDATE SET updated_at = now(), comment_id = COALESCE(EXCLUDED.comment_id, notifications.comment_id)
       RETURNING id`,
      [input.recipientId, input.type, groupKey, input.postId, input.commentId],
    );
    const row = upserted.rows[0];
    if (row === undefined) {
      throw new Error("INSERT ... ON CONFLICT ... RETURNING gave no row");
    }
    notificationId = row.id;
    await client.query(
      `INSERT INTO notification_actors (notification_id, actor_id) VALUES ($1, $2)
       ON CONFLICT (notification_id, actor_id) DO UPDATE SET created_at = now()`,
      [notificationId, input.actorId],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[NOTIFY] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[NOTIFY] ${input.type} from ${input.actorId} to ${input.recipientId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }

  await publishToUser(input.recipientId, "", "NOTIFICATION", { notificationId: notificationId, type: input.type });
  return { outcome: "notified", notificationId: notificationId };
};

// ===========================================================================
// withdrawActivity
// ===========================================================================
/** Unlike, unfollow, unsave: the person leaves the UNREAD group (read ones stay as they were). */
export const withdrawActivity = async (input: {
  recipientId: string;
  actorId: string;
  type: ActivityNotificationType;
  postId: string | null;
  commentId: string | null;
}): Promise<{ outcome: "withdrawn" | "nothing_to_withdraw" }> => {
  if (input.recipientId === input.actorId) {
    return { outcome: "nothing_to_withdraw" };
  }
  const groupKey = groupKeyFor(input.type, { postId: input.postId, commentId: input.commentId });
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[NOTIFY_WITHDRAW] Getting a database connection for ${input.type} from ${input.actorId} to ${input.recipientId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let notificationId: string | null = null;
  let deletedGroup = false;
  try {
    await client.query("BEGIN");
    const found = await client.query<{ id: string }>(
      `SELECT id FROM notifications
        WHERE recipient_id = $1 AND group_key = $2 AND read_at IS NULL
        FOR UPDATE`,
      [input.recipientId, groupKey],
    );
    const row = found.rows[0];
    if (row === undefined) {
      await client.query("ROLLBACK");
      return { outcome: "nothing_to_withdraw" };
    }
    notificationId = row.id;
    const removed = await client.query(
      `DELETE FROM notification_actors WHERE notification_id = $1 AND actor_id = $2`,
      [notificationId, input.actorId],
    );
    if ((removed.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
      return { outcome: "nothing_to_withdraw" };
    }
    const left = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM notification_actors WHERE notification_id = $1`,
      [notificationId],
    );
    if (Number(left.rows[0]?.n ?? "0") === 0) {
      await client.query(`DELETE FROM notifications WHERE id = $1`, [notificationId]);
      deletedGroup = true;
    }
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[NOTIFY_WITHDRAW] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[NOTIFY_WITHDRAW] ${input.type} from ${input.actorId} to ${input.recipientId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }
  await publishToUser(input.recipientId, "", "NOTIFICATION", {
    notificationId: notificationId,
    type: input.type,
    removed: deletedGroup,
  });
  return { outcome: "withdrawn" };
};

// ===========================================================================
// notifyNotice
// ===========================================================================
/** A moderation/staff decision (always on) or Learn notice (respects user toggle, on by default). */
export const notifyNotice = async (input: {
  recipientId: string;
  type: NoticeNotificationType;
  title: string;
  body: string | null;
  link: string | null;
  postId: string | null;
  opportunityId: string | null;
}): Promise<{ outcome: "notified"; notificationId: string } | { outcome: "skipped"; reason: "turned_off" }> => {
  if ((LEARN_NOTIFICATION_TYPES as readonly string[]).includes(input.type)) {
    let prefResult;
    try {
      prefResult = await pool.query<{ enabled: boolean }>(
        `SELECT enabled FROM notification_preferences WHERE user_id = $1 AND type = $2`,
        [input.recipientId, input.type],
      );
    } catch (err) {
      process.stderr.write(
        `[NOTIFY_NOTICE] Checking preference for ${input.recipientId} (${input.type}) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (prefResult.rows[0]?.enabled === false) {
      return { outcome: "skipped", reason: "turned_off" };
    }
  }
  let title = input.title;
  if (title.length > NOTICE_TITLE_MAX_LENGTH) {
    title = `${title.slice(0, NOTICE_TITLE_MAX_LENGTH - 1)}…`;
  }
  let body = input.body;
  if (body !== null && body.length > NOTICE_BODY_MAX_LENGTH) {
    body = `${body.slice(0, NOTICE_BODY_MAX_LENGTH - 1)}…`;
  }
  let result;
  try {
    result = await pool.query<{ id: string }>(
      `INSERT INTO notifications (recipient_id, type, group_key, post_id, opportunity_id, title, body, link)
       VALUES ($1, $2, 'once:' || gen_random_uuid(), $3, $4, $5, $6, $7)
       RETURNING id`,
      [input.recipientId, input.type, input.postId, input.opportunityId, title, body, input.link],
    );
  } catch (err) {
    process.stderr.write(
      `[NOTIFY_NOTICE] ${input.type} to ${input.recipientId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error("INSERT ... RETURNING gave no row");
  }
  await publishToUser(input.recipientId, "", "NOTIFICATION", { notificationId: row.id, type: input.type });
  return { outcome: "notified", notificationId: row.id };
};

// ===========================================================================
// GET /notifications
// ===========================================================================
type NotificationRow = {
  id: string;
  type: NotificationType;
  read_at: Date | null;
  created_at: Date;
  updated_at: Date;
  title: string | null;
  body: string | null;
  link: string | null;
  post_id: string | null;
  post_title: string | null;
  comment_id: string | null;
  comment_excerpt: string | null;
  opportunity_id: string | null;
  opportunity_title: string | null;
  actor_count: string;
  actors: { id: string; username: string; displayName: string; avatarUrl: string | null }[];
};

export type NotificationPage = { notifications: NotificationView[]; nextCursor: string | null };

/** Newest activity first. cursor = "<updated_at ISO>|<id>" of the last one shown. */
export const listNotifications = async (
  userId: string,
  input: { unreadOnly: boolean; cursor: { updatedAt: string; id: string } | null; limit: number },
): Promise<NotificationPage> => {
  let result;
  try {
    result = await pool.query<NotificationRow>(
      `SELECT n.id, n.type, n.read_at, n.created_at, n.updated_at, n.title, n.body, n.link,
              n.post_id, p.title AS post_title,
              n.comment_id,
              CASE WHEN c.deleted_at IS NULL AND c.removed_at IS NULL THEN left(c.body, 140) END AS comment_excerpt,
              n.opportunity_id, o.title AS opportunity_title,
              (SELECT count(*) FROM notification_actors na WHERE na.notification_id = n.id) AS actor_count,
              COALESCE((
                SELECT json_agg(json_build_object('id', u.id, 'username', u.username,
                                                  'displayName', u.display_name, 'avatarUrl', u.avatar_url)
                                ORDER BY x.created_at DESC)
                  FROM (SELECT na.actor_id, na.created_at FROM notification_actors na
                         WHERE na.notification_id = n.id
                         ORDER BY na.created_at DESC
                         LIMIT $5) x
                  JOIN users u ON u.id = x.actor_id
              ), '[]'::json) AS actors
         FROM notifications n
         LEFT JOIN posts p ON p.id = n.post_id
         LEFT JOIN comments c ON c.id = n.comment_id
         LEFT JOIN opportunities o ON o.id = n.opportunity_id
        WHERE n.recipient_id = $1
          AND ($2::boolean = false OR n.read_at IS NULL)
          AND ($3::timestamptz IS NULL OR (n.updated_at, n.id) < ($3::timestamptz, $4::uuid))
        ORDER BY n.updated_at DESC, n.id DESC
        LIMIT $6`,
      [
        userId,
        input.unreadOnly,
        input.cursor?.updatedAt ?? null,
        input.cursor?.id ?? null,
        NOTIFICATION_ACTORS_SHOWN,
        input.limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(`[NOTIFICATIONS_LIST] Listing notifications of ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const rows = result.rows.slice(0, input.limit);
  const notifications: NotificationView[] = [];
  for (const row of rows) {
    // Activity whose people all deleted their accounts says nothing any more.
    const actorCount = Number(row.actor_count);
    const isNotice = row.title !== null;
    if (!isNotice && actorCount === 0) {
      continue;
    }
    let post: NotificationView["post"] = null;
    if (row.post_id !== null && row.post_title !== null) {
      post = { id: row.post_id, title: row.post_title };
    }
    let comment: NotificationView["comment"] = null;
    if (row.comment_id !== null && row.comment_excerpt !== null) {
      comment = { id: row.comment_id, excerpt: row.comment_excerpt };
    }
    let opportunity: NotificationView["opportunity"] = null;
    if (row.opportunity_id !== null && row.opportunity_title !== null) {
      opportunity = { id: row.opportunity_id, title: row.opportunity_title };
    }
    notifications.push({
      id: row.id,
      type: row.type,
      read: row.read_at !== null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      actors: row.actors,
      actorCount: actorCount,
      post: post,
      comment: comment,
      opportunity: opportunity,
      title: row.title,
      body: row.body,
      link: row.link,
    });
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > input.limit && last !== undefined) {
    nextCursor = `${last.updated_at.toISOString()}|${last.id}`;
  }
  return { notifications: notifications, nextCursor: nextCursor };
};

// ===========================================================================
// GET /notifications/unread-count
// ===========================================================================
export const countUnread = async (userId: string): Promise<number> => {
  let result;
  try {
    result = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM notifications n
        WHERE n.recipient_id = $1 AND n.read_at IS NULL
          AND (n.title IS NOT NULL OR EXISTS (SELECT 1 FROM notification_actors na WHERE na.notification_id = n.id))`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[NOTIFICATIONS_COUNT] Counting unread of ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return Number(result.rows[0]?.n ?? "0");
};

// ===========================================================================
// PATCH /notifications/:id/read   and   PATCH /notifications/read-all
// ===========================================================================
export const markNotificationRead = async (
  userId: string,
  notificationId: string,
): Promise<{ outcome: "read" | "not_found" }> => {
  let result;
  try {
    result = await pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND recipient_id = $2
        RETURNING id`,
      [notificationId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_READ] ${userId} reading ${notificationId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (result.rows.length === 0) {
    return { outcome: "not_found" };
  }
  return { outcome: "read" };
};

export const markAllNotificationsRead = async (userId: string): Promise<number> => {
  let result;
  try {
    result = await pool.query(
      `UPDATE notifications SET read_at = now() WHERE recipient_id = $1 AND read_at IS NULL`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[NOTIFICATIONS_READ_ALL] ${userId} reading all failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return result.rowCount ?? 0;
};

// ===========================================================================
// DELETE /notifications/:id
// ===========================================================================
export const deleteNotification = async (userId: string, notificationId: string): Promise<{ outcome: "deleted" | "not_found" }> => {
  let result;
  try {
    result = await pool.query(`DELETE FROM notifications WHERE id = $1 AND recipient_id = $2`, [notificationId, userId]);
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_DELETE] ${userId} deleting ${notificationId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if ((result.rowCount ?? 0) === 0) {
    return { outcome: "not_found" };
  }
  return { outcome: "deleted" };
};

// ===========================================================================
// GET / PATCH /notifications/preferences
// ===========================================================================
export const readNotificationPreferences = async (userId: string): Promise<NotificationPreferences> => {
  let result;
  try {
    result = await pool.query<{ type: PreferenceNotificationType; enabled: boolean }>(
      `SELECT type, enabled FROM notification_preferences WHERE user_id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_PREFS] Reading preferences of ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const preferences = {} as NotificationPreferences;
  for (const type of PREFERENCE_NOTIFICATION_TYPES) {
    preferences[type] = true;
  }
  for (const row of result.rows) {
    preferences[row.type] = row.enabled;
  }
  return preferences;
};

export const saveNotificationPreferences = async (
  userId: string,
  changes: { [K in PreferenceNotificationType]?: boolean | undefined },
): Promise<NotificationPreferences> => {
  const types: string[] = [];
  const values: boolean[] = [];
  for (const type of PREFERENCE_NOTIFICATION_TYPES) {
    const value = changes[type];
    if (value !== undefined) {
      types.push(type);
      values.push(value);
    }
  }
  if (types.length > 0) {
    try {
      await pool.query(
        `INSERT INTO notification_preferences (user_id, type, enabled)
         SELECT $1, t.type, t.enabled FROM unnest($2::text[], $3::boolean[]) AS t(type, enabled)
         ON CONFLICT (user_id, type) DO UPDATE SET enabled = EXCLUDED.enabled, changed_at = now()
          WHERE notification_preferences.enabled IS DISTINCT FROM EXCLUDED.enabled`,
        [userId, types, values],
      );
    } catch (err) {
      process.stderr.write(
        `[NOTIFICATIONS_PREFS] Saving preferences of ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }
  return readNotificationPreferences(userId);
};

// ===========================================================================
// Hourly cleanup
// ===========================================================================
export const runNotificationsCleanup = async (): Promise<void> => {
  let result;
  try {
    result = await pool.query(
      `DELETE FROM notifications WHERE updated_at < now() - make_interval(days => $1)`,
      [NOTIFICATION_RETENTION_DAYS],
    );
  } catch (err) {
    process.stderr.write(`[NOTIFICATIONS_CLEANUP] Removing old notifications failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((result.rowCount ?? 0) > 0) {
    process.stdout.write(`[NOTIFICATIONS_CLEANUP] Removed ${result.rowCount} notifications older than ${NOTIFICATION_RETENTION_DAYS} days.\n`);
  }
};
