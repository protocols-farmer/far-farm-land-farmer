// src/features/chat/chat.moderation.service.ts
//
// Database work for the moderation panel: active bans and timeouts, reports (sent by
// members, handled by the room's own moderators) and the activity log. Expected
// outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { isModeratorRole, roleFromPermissions } from "./chat.permissions.ts";
import { readMembership } from "./chat.rooms.service.ts";
import { ACTIVITY_GROUPS, DELETED_USER } from "./chat.types.ts";
import type { ActivityGroup, ActivityKind, ChatUserSnippet, PaginationMeta } from "./chat.types.ts";

const isRoomModerator = async (roomId: string, userId: string): Promise<boolean> => {
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return false;
  }
  return isModeratorRole(roleFromPermissions(membership.permissions));
};

// ===========================================================================
// GET /chat/rooms/:id/sanctions   (running bans and timeouts)
// ===========================================================================
export type SanctionView = {
  id: string;
  type: "BAN" | "TIMEOUT" | "KICK";
  reason: string;
  expiresAt: string | null;
  status: "ACTIVE" | "EXPIRED";
  createdAt: string;
  targetUser: ChatUserSnippet;
  moderator: { id: string; username: string };
};

export type SanctionsResult =
  | { outcome: "page"; sanctions: SanctionView[]; meta: PaginationMeta }
  | { outcome: "not_moderator" };

export const listActiveSanctions = async (
  userId: string,
  roomId: string,
  page: number,
  limit: number,
): Promise<SanctionsResult> => {
  if (!(await isRoomModerator(roomId, userId))) {
    return { outcome: "not_moderator" };
  }
  let result;
  try {
    result = await pool.query<{
      id: string;
      type: "BAN" | "TIMEOUT";
      reason: string;
      expires_at: Date | null;
      created_at: Date;
      target_id: string;
      target_username: string;
      target_avatar_url: string | null;
      moderator_id: string | null;
      moderator_username: string | null;
      total: string;
    }>(
      `SELECT s.id, s.type, s.reason, s.expires_at, s.created_at, s.target_id,
              t.username AS target_username, t.avatar_url AS target_avatar_url,
              s.moderator_id, mo.username AS moderator_username,
              count(*) OVER () AS total
         FROM chat_sanctions s
         JOIN users t ON t.id = s.target_id
         LEFT JOIN users mo ON mo.id = s.moderator_id
        WHERE s.room_id = $1 AND s.ended_at IS NULL
          AND (s.type = 'BAN' OR (s.type = 'TIMEOUT' AND s.expires_at > now()))
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT $2 OFFSET $3`,
      [roomId, limit, (page - 1) * limit],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_SANCTIONS] Listing the sanctions of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let total = 0;
  const sanctions: SanctionView[] = [];
  for (const row of result.rows) {
    total = Number(row.total);
    sanctions.push({
      id: row.id,
      type: row.type,
      reason: row.reason,
      expiresAt: row.expires_at === null ? null : row.expires_at.toISOString(),
      status: "ACTIVE",
      createdAt: row.created_at.toISOString(),
      targetUser: { id: row.target_id, username: row.target_username, profileImage: row.target_avatar_url },
      moderator: {
        id: row.moderator_id ?? DELETED_USER.id,
        username: row.moderator_username ?? DELETED_USER.username,
      },
    });
  }
  return {
    outcome: "page",
    sanctions: sanctions,
    meta: { totalFound: total, currentPage: page, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
};

// ===========================================================================
// Reports
// ===========================================================================
export type ReportView = {
  id: string;
  reason: string;
  status: "PENDING" | "REVIEWED" | "DISMISSED";
  adminNotes: string | null;
  createdAt: string;
  reporter: ChatUserSnippet;
  offender: ChatUserSnippet;
  reviewer: { id: string; username: string } | null;
  message: { id: string; content: string; createdAt: string; isDeleted: boolean };
};

type ReportRow = {
  id: string;
  reason: string;
  status: "PENDING" | "REVIEWED" | "DISMISSED";
  admin_notes: string | null;
  created_at: Date;
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_avatar_url: string | null;
  offender_id: string | null;
  offender_username: string | null;
  offender_avatar_url: string | null;
  reviewer_id: string | null;
  reviewer_username: string | null;
  message_id: string;
  message_content: string;
  message_created_at: Date;
  message_is_deleted: boolean;
};

const readReportViews = async (roomId: string, reportIds: string[]): Promise<Map<string, ReportView>> => {
  const views = new Map<string, ReportView>();
  if (reportIds.length === 0) {
    return views;
  }
  let result;
  try {
    result = await pool.query<ReportRow>(
      `SELECT r.id, r.reason, r.status, r.admin_notes, r.created_at,
              r.reporter_id, rp.username AS reporter_username, rp.avatar_url AS reporter_avatar_url,
              r.offender_id, o.username AS offender_username, o.avatar_url AS offender_avatar_url,
              r.reviewer_id, rv.username AS reviewer_username,
              m.id AS message_id, m.content AS message_content, m.created_at AS message_created_at,
              m.is_deleted AS message_is_deleted
         FROM chat_reports r
         JOIN chat_messages m ON m.id = r.message_id
         LEFT JOIN users rp ON rp.id = r.reporter_id
         LEFT JOIN users o ON o.id = r.offender_id
         LEFT JOIN users rv ON rv.id = r.reviewer_id
        WHERE r.room_id = $1 AND r.id = ANY($2::uuid[])`,
      [roomId, reportIds],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REPORTS] Reading reports of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  for (const row of result.rows) {
    let reporter: ChatUserSnippet = DELETED_USER;
    if (row.reporter_id !== null && row.reporter_username !== null) {
      reporter = { id: row.reporter_id, username: row.reporter_username, profileImage: row.reporter_avatar_url };
    }
    let offender: ChatUserSnippet = DELETED_USER;
    if (row.offender_id !== null && row.offender_username !== null) {
      offender = { id: row.offender_id, username: row.offender_username, profileImage: row.offender_avatar_url };
    }
    let reviewer: ReportView["reviewer"] = null;
    if (row.reviewer_id !== null) {
      reviewer = { id: row.reviewer_id, username: row.reviewer_username ?? DELETED_USER.username };
    }
    views.set(row.id, {
      id: row.id,
      reason: row.reason,
      status: row.status,
      adminNotes: row.admin_notes,
      createdAt: row.created_at.toISOString(),
      reporter: reporter,
      offender: offender,
      reviewer: reviewer,
      message: {
        id: row.message_id,
        content: row.message_is_deleted ? "" : row.message_content,
        createdAt: row.message_created_at.toISOString(),
        isDeleted: row.message_is_deleted,
      },
    });
  }
  return views;
};

export type SubmitReportResult =
  | { outcome: "reported"; report: ReportView }
  | { outcome: "not_member" }
  | { outcome: "message_not_found" }
  | { outcome: "own_message" }
  | { outcome: "already_reported" };

export const submitReport = async (
  userId: string,
  roomId: string,
  messageId: string,
  reason: string,
): Promise<SubmitReportResult> => {
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return { outcome: "not_member" };
  }
  let messageResult;
  try {
    messageResult = await pool.query<{ sender_id: string | null }>(
      `SELECT sender_id FROM chat_messages
        WHERE id = $1 AND room_id = $2 AND NOT is_deleted AND type IN ('TEXT', 'POLL')`,
      [messageId, roomId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REPORT] Reading message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const message = messageResult.rows[0];
  if (message === undefined || message.sender_id === null) {
    return { outcome: "message_not_found" };
  }
  if (message.sender_id === userId) {
    return { outcome: "own_message" };
  }
  let inserted;
  try {
    // The offender is whoever wrote the message, whatever the browser said.
    inserted = await pool.query<{ id: string }>(
      `INSERT INTO chat_reports (room_id, message_id, reporter_id, offender_id, reason)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT chat_reports_one_per_reporter DO NOTHING
       RETURNING id`,
      [roomId, messageId, userId, message.sender_id, reason],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REPORT] User ${userId} reporting message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const reportId = inserted.rows[0]?.id;
  if (reportId === undefined) {
    return { outcome: "already_reported" };
  }
  const views = await readReportViews(roomId, [reportId]);
  const report = views.get(reportId);
  if (report === undefined) {
    throw new Error(`report ${reportId} vanished right after it was saved`);
  }
  return { outcome: "reported", report: report };
};

export type ReportsResult =
  | { outcome: "page"; reports: ReportView[]; meta: PaginationMeta }
  | { outcome: "not_moderator" };

export const listReports = async (userId: string, roomId: string, page: number, limit: number): Promise<ReportsResult> => {
  if (!(await isRoomModerator(roomId, userId))) {
    return { outcome: "not_moderator" };
  }
  let result;
  try {
    // Open reports first, newest first within each group.
    result = await pool.query<{ id: string; total: string }>(
      `SELECT r.id, count(*) OVER () AS total
         FROM chat_reports r
        WHERE r.room_id = $1
        ORDER BY (r.status = 'PENDING') DESC, r.created_at DESC, r.id DESC
        LIMIT $2 OFFSET $3`,
      [roomId, limit, (page - 1) * limit],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REPORTS] Listing the reports of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let total = 0;
  const ids: string[] = [];
  for (const row of result.rows) {
    total = Number(row.total);
    ids.push(row.id);
  }
  const views = await readReportViews(roomId, ids);
  const reports: ReportView[] = [];
  for (const id of ids) {
    const view = views.get(id);
    if (view !== undefined) {
      reports.push(view);
    }
  }
  return {
    outcome: "page",
    reports: reports,
    meta: { totalFound: total, currentPage: page, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
};

export type CloseReportResult =
  | { outcome: "closed"; report: ReportView }
  | { outcome: "not_moderator" }
  | { outcome: "report_not_found" }
  | { outcome: "already_closed" };

export const closeReport = async (
  userId: string,
  roomId: string,
  reportId: string,
  status: "REVIEWED" | "DISMISSED",
  notes: string | null,
): Promise<CloseReportResult> => {
  if (!(await isRoomModerator(roomId, userId))) {
    return { outcome: "not_moderator" };
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_REPORT] Getting a database connection for report ${reportId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    const existing = await client.query<{ status: string; offender_id: string | null }>(
      `SELECT status, offender_id FROM chat_reports WHERE id = $1 AND room_id = $2 FOR UPDATE`,
      [reportId, roomId],
    );
    const report = existing.rows[0];
    if (report === undefined) {
      await client.query("ROLLBACK");
      return { outcome: "report_not_found" };
    }
    if (report.status !== "PENDING") {
      await client.query("ROLLBACK");
      return { outcome: "already_closed" };
    }
    await client.query(
      `UPDATE chat_reports SET status = $2, admin_notes = $3, reviewer_id = $4, reviewed_at = now() WHERE id = $1`,
      [reportId, status, notes, userId],
    );
    let kind: ActivityKind = "REPORT_DISMISSED";
    if (status === "REVIEWED") {
      kind = "REPORT_HANDLED";
    }
    await client.query(
      `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail) VALUES ($1, $2, $3, $4, $5)`,
      [roomId, kind, userId, report.offender_id, notes],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_REPORT_CLOSE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_REPORT_CLOSE] User ${userId} closing report ${reportId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
  const views = await readReportViews(roomId, [reportId]);
  const view = views.get(reportId);
  if (view === undefined) {
    return { outcome: "report_not_found" };
  }
  return { outcome: "closed", report: view };
};

// ===========================================================================
// GET /chat/rooms/:id/activity
// ===========================================================================
export type ActivityView = {
  id: string;
  kind: ActivityKind;
  createdAt: string;
  actor: { id: string; username: string } | null;
  target: { id: string; username: string } | null;
  detail: string | null;
  messageText: string | null;
};

export type ActivityResult =
  | { outcome: "page"; entries: ActivityView[]; nextCursor: string | null }
  | { outcome: "not_moderator" };

export const listActivity = async (input: {
  userId: string;
  roomId: string;
  /** Escaped for LIKE, lowercase; empty = everyone. */
  likeQuery: string;
  group: ActivityGroup | null;
  cursor: string | null;
  limit: number;
}): Promise<ActivityResult> => {
  if (!(await isRoomModerator(input.roomId, input.userId))) {
    return { outcome: "not_moderator" };
  }
  let kinds: string[] | null = null;
  if (input.group !== null) {
    kinds = [...ACTIVITY_GROUPS[input.group]];
  }
  let result;
  try {
    result = await pool.query<{
      id: string;
      kind: ActivityKind;
      created_at: Date;
      actor_id: string | null;
      actor_username: string | null;
      target_id: string | null;
      target_username: string | null;
      detail: string | null;
      message_text: string | null;
    }>(
      `SELECT a.id, a.kind, a.created_at, a.actor_id, au.username AS actor_username,
              a.target_id, tu.username AS target_username, a.detail, a.message_text
         FROM chat_activity a
         LEFT JOIN users au ON au.id = a.actor_id
         LEFT JOIN users tu ON tu.id = a.target_id
        WHERE a.room_id = $1
          AND ($2::text[] IS NULL OR a.kind = ANY($2::text[]))
          AND ($3 = '' OR au.username LIKE '%' || $3 || '%' OR tu.username LIKE '%' || $3 || '%')
          AND ($4::uuid IS NULL OR (a.created_at, a.id) < (SELECT c.created_at, c.id FROM chat_activity c WHERE c.id = $4))
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $5`,
      [input.roomId, kinds, input.likeQuery, input.cursor, input.limit + 1],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_ACTIVITY] Reading the activity of room ${input.roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const rows = result.rows.slice(0, input.limit);
  const entries: ActivityView[] = [];
  for (const row of rows) {
    let actor: ActivityView["actor"] = null;
    if (row.actor_id !== null) {
      actor = { id: row.actor_id, username: row.actor_username ?? DELETED_USER.username };
    }
    let target: ActivityView["target"] = null;
    if (row.target_id !== null) {
      target = { id: row.target_id, username: row.target_username ?? DELETED_USER.username };
    }
    entries.push({
      id: row.id,
      kind: row.kind,
      createdAt: row.created_at.toISOString(),
      actor: actor,
      target: target,
      detail: row.detail,
      messageText: row.message_text,
    });
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > input.limit && last !== undefined) {
    nextCursor = last.id;
  }
  return { outcome: "page", entries: entries, nextCursor: nextCursor };
};
