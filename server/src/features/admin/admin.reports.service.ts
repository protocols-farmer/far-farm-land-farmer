// src/features/admin/admin.reports.service.ts
//
// One queue for every report: posts, comments and profiles (content_reports) and
// opportunities (opportunity_reports). Reports are grouped by what they are about, so
// an admin decides once per target, not once per report.
//
// Decisions (POST /admin/reports/:targetType/:targetId/resolve):
//   dismiss -> nothing wrong. Open reports are dismissed; what reports hid
//              automatically comes back (post / comment hidden, opportunity held).
//   remove  -> posts, comments, opportunities: removed by the admin with the note as
//              reason (the author is emailed), open reports resolved. Something hidden
//              automatically is turned into a moderator's removal. Not for profiles:
//              act on a member with suspend / ban, then "resolve".
//   resolve -> the admin acted some other way (e.g. suspended the member, edited
//              nothing...). Open reports resolved, the target is left as it is. Not
//              allowed while reports keep it hidden: that needs dismiss or remove.
//
// Every decision is written to moderation_actions in the same transaction.
import { notifyNotice } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { sendContentRemovedEmail } from "../email/email.service.ts";
import { SUPER_ADMIN_ROLE } from "./admin.types.ts";
import type {
  AdminListCursor,
  AdminPage,
  AdminPerson,
  AdminReportDecision,
  AdminReportDetail,
  AdminReportGroup,
  AdminReportTarget,
  AdminReportTargetType,
  ResolveReportsResult,
} from "./admin.types.ts";

// The summary of what was reported, read with the same joins in the queue and the
// detail. One of p / c / ru / o is set, depending on g.target_type.
const TARGET_COLUMNS = `
              CASE g.target_type
                WHEN 'post' THEN p.title
                WHEN 'comment' THEN left(c.body, 140)
                WHEN 'user' THEN ru.display_name
                WHEN 'opportunity' THEN o.title
              END AS label,
              (p.id IS NOT NULL OR c.id IS NOT NULL OR ru.id IS NOT NULL OR o.id IS NOT NULL) AS target_exists,
              c.post_id AS comment_post_id,
              cp.title AS comment_post_title,
              CASE g.target_type
                WHEN 'post' THEN COALESCE(p.removed_automatically, false)
                WHEN 'comment' THEN COALESCE(c.removed_automatically, false)
                WHEN 'opportunity' THEN (o.held_for_reports_at IS NOT NULL AND o.status = 'pending')
                ELSE false
              END AS hidden_by_reports,
              CASE g.target_type
                WHEN 'post' THEN (p.removed_at IS NOT NULL AND NOT p.removed_automatically)
                WHEN 'comment' THEN (c.removed_at IS NOT NULL AND NOT c.removed_automatically)
                WHEN 'opportunity' THEN (o.removed_at IS NOT NULL)
                ELSE false
              END AS removed_by_moderator,
              CASE
                WHEN ru.id IS NULL THEN NULL
                WHEN ru.status = 'banned' AND ru.banned_until IS NULL THEN 'banned'
                WHEN ru.status = 'banned' AND ru.banned_until > now() THEN 'suspended'
                WHEN ru.delete_after IS NOT NULL THEN 'scheduled_deletion'
                ELSE 'active'
              END AS user_status,
              ow.id AS owner_id,
              ow.username AS owner_username,
              ow.display_name AS owner_display_name,
              ow.avatar_url AS owner_avatar_url,
              ow.role AS owner_role`;

const TARGET_JOINS = `
         LEFT JOIN posts p ON g.target_type = 'post' AND p.id = g.target_id
         LEFT JOIN comments c ON g.target_type = 'comment' AND c.id = g.target_id
         LEFT JOIN posts cp ON cp.id = c.post_id
         LEFT JOIN users ru ON g.target_type = 'user' AND ru.id = g.target_id
         LEFT JOIN opportunities o ON g.target_type = 'opportunity' AND o.id = g.target_id
         LEFT JOIN users ow ON ow.id = COALESCE(p.author_id, c.author_id, o.poster_id, ru.id)`;

type TargetRow = {
  target_type: AdminReportTargetType;
  target_id: string;
  label: string | null;
  target_exists: boolean;
  comment_post_id: string | null;
  comment_post_title: string | null;
  hidden_by_reports: boolean | null;
  removed_by_moderator: boolean | null;
  user_status: string | null;
  owner_id: string | null;
  owner_username: string | null;
  owner_display_name: string | null;
  owner_avatar_url: string | null;
  owner_role: UserRole | null;
};

// ===========================================================================
// GET /admin/reports   (the queue: targets with open reports, oldest first)
// ===========================================================================

export type AdminReportFilters = {
  targetType: AdminReportTargetType | null;
  reason: string | null;
};

type ReportGroupRow = TargetRow & {
  open_count: string;
  reporters_count: string;
  first_reported_at: string;
  last_reported_at: string;
  reasons: Record<string, number>;
};

export const listReportQueue = async (
  filters: AdminReportFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminReportGroup>> => {
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<ReportGroupRow>(
      `WITH open_reports AS (
         SELECT target_type, target_id, reporter_id, reason, created_at
           FROM content_reports
          WHERE status = 'open'
         UNION ALL
         SELECT 'opportunity' AS target_type, opportunity_id AS target_id, reporter_id, reason, created_at
           FROM opportunity_reports
          WHERE status = 'open'
       ),
       g AS (
         SELECT target_type,
                target_id,
                count(*) AS open_count,
                count(DISTINCT reporter_id) AS reporters_count,
                min(created_at) AS first_at,
                max(created_at) AS last_at
           FROM open_reports
          GROUP BY target_type, target_id
         HAVING ($1::text IS NULL OR bool_or(reason = $1::text))
       )
       SELECT g.target_type,
              g.target_id,
              g.open_count,
              g.reporters_count,
              to_char(g.first_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS first_reported_at,
              to_char(g.last_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_reported_at,
              (SELECT jsonb_object_agg(x.reason, x.n)
                 FROM (SELECT r.reason, count(*) AS n
                         FROM open_reports r
                        WHERE r.target_type = g.target_type AND r.target_id = g.target_id
                        GROUP BY r.reason) x) AS reasons,
              ${TARGET_COLUMNS}
         FROM g
         ${TARGET_JOINS}
        WHERE ($2::text IS NULL OR g.target_type = $2::text)
          AND ($3::boolean OR (g.first_at, g.target_id) > ($4::timestamptz, $5::uuid))
        ORDER BY g.first_at ASC, g.target_id ASC
        LIMIT $6`,
      [filters.reason, filters.targetType, cursor === null, cursorAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_LIST] Reading the report queue (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminReportGroup[] = [];
  for (const row of rows) {
    let owner: AdminPerson | null = null;
    if (row.owner_id !== null && row.owner_username !== null && row.owner_display_name !== null) {
      owner = {
        id: row.owner_id,
        username: row.owner_username,
        displayName: row.owner_display_name,
        avatarUrl: row.owner_avatar_url,
      };
    }
    const target: AdminReportTarget = {
      type: row.target_type,
      id: row.target_id,
      exists: row.target_exists,
      label: row.label,
      owner: owner,
      post: null,
      hiddenByReports: row.hidden_by_reports === true,
      removedByModerator: row.removed_by_moderator === true,
      userStatus: row.user_status,
    };
    if (row.comment_post_id !== null) {
      target.post = { id: row.comment_post_id, title: row.comment_post_title ?? "" };
    }
    items.push({
      target: target,
      openReportsCount: Number(row.open_count),
      reportersCount: Number(row.reporters_count),
      reasons: row.reasons ?? {},
      firstReportedAt: row.first_reported_at,
      lastReportedAt: row.last_reported_at,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(
      JSON.stringify({ at: lastRow.first_reported_at, id: lastRow.target_id }),
      "utf8",
    ).toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

// ===========================================================================
// GET /admin/reports/:targetType/:targetId   (every report about it, open and closed)
// ===========================================================================

type ReportRow = {
  id: string;
  reason: string;
  details: string | null;
  status: "open" | "resolved" | "dismissed";
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_display_name: string | null;
  reporter_avatar_url: string | null;
  resolved_by_id: string | null;
  resolved_by_username: string | null;
  resolved_by_display_name: string | null;
  resolved_by_avatar_url: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
};

export const getReportDetail = async (
  targetType: AdminReportTargetType,
  targetId: string,
): Promise<AdminReportDetail | null> => {
  let targetResult;
  let reportsResult;
  try {
    const both = await Promise.all([
      pool.query<TargetRow>(
        `SELECT g.target_type,
                g.target_id,
                ${TARGET_COLUMNS}
           FROM (SELECT $1::text AS target_type, $2::uuid AS target_id) AS g
           ${TARGET_JOINS}`,
        [targetType, targetId],
      ),
      pool.query<ReportRow>(
        `SELECT r.id,
                r.reason,
                r.details,
                r.status,
                ru.id AS reporter_id,
                ru.username AS reporter_username,
                ru.display_name AS reporter_display_name,
                ru.avatar_url AS reporter_avatar_url,
                rb.id AS resolved_by_id,
                rb.username AS resolved_by_username,
                rb.display_name AS resolved_by_display_name,
                rb.avatar_url AS resolved_by_avatar_url,
                r.resolution_note,
                to_char(r.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS resolved_at,
                to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                r.created_at AS sort_at
           FROM (
             SELECT id, reason, details, status, reporter_id, resolved_by, resolution_note, resolved_at, created_at
               FROM content_reports
              WHERE $1::text <> 'opportunity' AND target_type = $1::text AND target_id = $2::uuid
             UNION ALL
             SELECT id, reason, details, status, reporter_id, resolved_by, resolution_note, resolved_at, created_at
               FROM opportunity_reports
              WHERE $1::text = 'opportunity' AND opportunity_id = $2::uuid
           ) AS r
           LEFT JOIN users ru ON ru.id = r.reporter_id
           LEFT JOIN users rb ON rb.id = r.resolved_by
          ORDER BY sort_at DESC, r.id DESC`,
        [targetType, targetId],
      ),
    ]);
    targetResult = both[0];
    reportsResult = both[1];
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_GET] Reading the reports about ${targetType} ${targetId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = targetResult.rows[0];
  if (row === undefined || reportsResult.rows.length === 0) {
    return null;
  }

  let owner: AdminPerson | null = null;
  if (row.owner_id !== null && row.owner_username !== null && row.owner_display_name !== null) {
    owner = {
      id: row.owner_id,
      username: row.owner_username,
      displayName: row.owner_display_name,
      avatarUrl: row.owner_avatar_url,
    };
  }
  const target: AdminReportTarget = {
    type: row.target_type,
    id: row.target_id,
    exists: row.target_exists,
    label: row.label,
    owner: owner,
    post: null,
    hiddenByReports: row.hidden_by_reports === true,
    removedByModerator: row.removed_by_moderator === true,
    userStatus: row.user_status,
  };
  if (row.comment_post_id !== null) {
    target.post = { id: row.comment_post_id, title: row.comment_post_title ?? "" };
  }

  const reports: AdminReportDetail["reports"] = [];
  let openCount = 0;
  for (const reportRow of reportsResult.rows) {
    if (reportRow.status === "open") {
      openCount = openCount + 1;
    }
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
    let resolvedBy: AdminPerson | null = null;
    if (
      reportRow.resolved_by_id !== null &&
      reportRow.resolved_by_username !== null &&
      reportRow.resolved_by_display_name !== null
    ) {
      resolvedBy = {
        id: reportRow.resolved_by_id,
        username: reportRow.resolved_by_username,
        displayName: reportRow.resolved_by_display_name,
        avatarUrl: reportRow.resolved_by_avatar_url,
      };
    }
    reports.push({
      id: reportRow.id,
      reason: reportRow.reason,
      details: reportRow.details,
      status: reportRow.status,
      reporter: reporter,
      resolvedBy: resolvedBy,
      resolutionNote: reportRow.resolution_note,
      resolvedAt: reportRow.resolved_at,
      createdAt: reportRow.created_at,
    });
  }

  return { target: target, openReportsCount: openCount, reports: reports };
};

// ===========================================================================
// POST /admin/reports/:targetType/:targetId/resolve
// ===========================================================================

// What the lock of the target tells us, whatever its kind.
type LockedTargetRow = {
  owner_id: string | null;
  owner_username: string | null;
  owner_role: UserRole | null;
  owner_email: string | null;
  owner_display_name: string | null;
  can_email_owner: boolean | null;
  label: string;
  is_removed: boolean;
  hidden_by_reports: boolean;
};

export const resolveReports = async (
  actorId: string,
  actorRole: UserRole,
  targetType: AdminReportTargetType,
  targetId: string,
  decision: AdminReportDecision,
  note: string,
): Promise<ResolveReportsResult> => {
  if (targetType === "user" && decision === "remove") {
    return { outcome: "not_applicable" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_RESOLVE] Getting a database connection to ${decision} the reports about ${targetType} ${targetId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "no_open_reports" | "forbidden_target" | "self" | "needs_decision" | null = null;
  let locked: LockedTargetRow | null = null;
  let reportsClosed = 0;
  let hiddenLifted = false;
  let removedNow = false;

  try {
    try {
      await client.query("BEGIN");

      // 1. Lock the target and read its owner.
      let lockResult;
      if (targetType === "post") {
        lockResult = await client.query<LockedTargetRow>(
          `SELECT u.id AS owner_id, u.username AS owner_username, u.role AS owner_role,
                  u.email AS owner_email, u.display_name AS owner_display_name,
                  (u.email_verified_at IS NOT NULL AND u.delete_after IS NULL) AS can_email_owner,
                  p.title AS label,
                  (p.removed_at IS NOT NULL AND NOT p.removed_automatically) AS is_removed,
                  p.removed_automatically AS hidden_by_reports
             FROM posts p
             LEFT JOIN users u ON u.id = p.author_id
            WHERE p.id = $1
              FOR UPDATE OF p`,
          [targetId],
        );
      } else if (targetType === "comment") {
        lockResult = await client.query<LockedTargetRow>(
          `SELECT u.id AS owner_id, u.username AS owner_username, u.role AS owner_role,
                  u.email AS owner_email, u.display_name AS owner_display_name,
                  (u.email_verified_at IS NOT NULL AND u.delete_after IS NULL) AS can_email_owner,
                  left(c.body, 80) AS label,
                  -- A "[deleted]" placeholder (its writer deleted it) counts as gone:
                  -- its reports can be closed, there is nothing left to remove.
                  ((c.removed_at IS NOT NULL AND NOT c.removed_automatically) OR c.deleted_at IS NOT NULL) AS is_removed,
                  c.removed_automatically AS hidden_by_reports
             FROM comments c
             LEFT JOIN users u ON u.id = c.author_id
            WHERE c.id = $1
              FOR UPDATE OF c`,
          [targetId],
        );
      } else if (targetType === "opportunity") {
        lockResult = await client.query<LockedTargetRow>(
          `SELECT u.id AS owner_id, u.username AS owner_username, u.role AS owner_role,
                  u.email AS owner_email, u.display_name AS owner_display_name,
                  (u.email_verified_at IS NOT NULL AND u.delete_after IS NULL) AS can_email_owner,
                  o.title AS label,
                  o.removed_at IS NOT NULL AS is_removed,
                  (o.held_for_reports_at IS NOT NULL AND o.status = 'pending') AS hidden_by_reports
             FROM opportunities o
             LEFT JOIN users u ON u.id = o.poster_id
            WHERE o.id = $1
              FOR UPDATE OF o`,
          [targetId],
        );
      } else {
        lockResult = await client.query<LockedTargetRow>(
          `SELECT u.id AS owner_id, u.username AS owner_username, u.role AS owner_role,
                  u.email AS owner_email, u.display_name AS owner_display_name,
                  false AS can_email_owner,
                  u.username AS label,
                  false AS is_removed,
                  false AS hidden_by_reports
             FROM users u
            WHERE u.id = $1
              FOR UPDATE`,
          [targetId],
        );
      }
      const lockedRow = lockResult.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.owner_id === actorId) {
        // Reports about the admin themselves (or their content): another admin decides.
        abortOutcome = "self";
      } else if (
        (lockedRow.owner_role === SUPER_ADMIN_ROLE || lockedRow.owner_role === "developer_admin") &&
        actorRole !== SUPER_ADMIN_ROLE
      ) {
        abortOutcome = "forbidden_target";
      } else if (decision === "resolve" && lockedRow.hidden_by_reports) {
        abortOutcome = "needs_decision";
      }

      // 2. Close the open reports.
      if (abortOutcome === null && lockedRow !== undefined) {
        let newStatus = "resolved";
        if (decision === "dismiss") {
          newStatus = "dismissed";
        }
        let closed;
        if (targetType === "opportunity") {
          closed = await client.query(
            `UPDATE opportunity_reports
                SET status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4
              WHERE opportunity_id = $1 AND status = 'open'`,
            [targetId, newStatus, actorId, note],
          );
        } else {
          closed = await client.query(
            `UPDATE content_reports
                SET status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4
              WHERE target_type = $5 AND target_id = $1 AND status = 'open'`,
            [targetId, newStatus, actorId, note, targetType],
          );
        }
        reportsClosed = closed.rowCount ?? 0;
        if (reportsClosed === 0) {
          abortOutcome = "no_open_reports";
        }
      }

      // 3. What the decision does to the target.
      if (abortOutcome === null && lockedRow !== undefined) {
        locked = lockedRow;

        if (decision === "dismiss" && lockedRow.hidden_by_reports) {
          if (targetType === "post") {
            await client.query(
              `UPDATE posts
                  SET removed_at = NULL, removed_by = NULL, removal_reason = NULL, removed_automatically = false
                WHERE id = $1`,
              [targetId],
            );
          } else if (targetType === "comment") {
            await client.query(
              `UPDATE comments
                  SET removed_at = NULL, removed_by = NULL, removal_reason = NULL, removed_automatically = false
                WHERE id = $1`,
              [targetId],
            );
          } else if (targetType === "opportunity") {
            // Back to how it was before the reports held it.
            await client.query(
              `UPDATE opportunities
                  SET status = 'published', held_for_reports_at = NULL
                WHERE id = $1`,
              [targetId],
            );
          }
          hiddenLifted = true;
        }

        if (decision === "remove" && !lockedRow.is_removed) {
          if (targetType === "post") {
            await client.query(
              `UPDATE posts
                  SET removed_at = now(), removed_by = $2, removal_reason = $3, removed_automatically = false
                WHERE id = $1`,
              [targetId, actorId, note],
            );
          } else if (targetType === "comment") {
            await client.query(
              `UPDATE comments
                  SET removed_at = now(), removed_by = $2, removal_reason = $3, removed_automatically = false
                WHERE id = $1`,
              [targetId, actorId, note],
            );
          } else if (targetType === "opportunity") {
            await client.query(
              `UPDATE opportunities
                  SET removed_at = now(), removed_by = $2, removal_reason = $3
                WHERE id = $1`,
              [targetId, actorId, note],
            );
          }
          removedNow = true;

          await client.query(
            `INSERT INTO moderation_actions
               (actor_id, actor_username, actor_role, action, target_type, target_id,
                subject_user_id, subject_username, reason, details)
             SELECT a.id, a.username, $2, $3, $4, $5,
                    $6, $7, $8,
                    jsonb_build_object('title', $9::text, 'fromReports', true,
                                       'wasHiddenByReports', $10::boolean)
               FROM users a
              WHERE a.id = $1`,
            [
              actorId,
              actorRole,
              `${targetType}.remove`,
              targetType,
              targetId,
              lockedRow.owner_id,
              lockedRow.owner_username,
              note,
              lockedRow.label,
              lockedRow.hidden_by_reports,
            ],
          );
        }

        let logAction = "report.resolve";
        if (decision === "dismiss") {
          logAction = "report.dismiss";
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, $3, $4, $5,
                  $6, $7, $8,
                  jsonb_build_object('decision', $9::text, 'reportsClosed', $10::integer,
                                     'hiddenLifted', $11::boolean, 'removed', $12::boolean,
                                     'label', $13::text)
             FROM users a
            WHERE a.id = $1`,
          [
            actorId,
            actorRole,
            logAction,
            targetType,
            targetId,
            lockedRow.owner_id,
            lockedRow.owner_username,
            note,
            decision,
            reportsClosed,
            hiddenLifted,
            removedNow,
            lockedRow.label,
          ],
        );

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_REPORTS_RESOLVE] ${decision} of the reports about ${targetType} ${targetId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_REPORTS_RESOLVE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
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
    `[ADMIN_REPORTS_RESOLVE] Admin ${actorId} (${actorRole}) chose "${decision}" for ${targetType} ${targetId}: ${reportsClosed} report(s) closed, hidden lifted ${String(hiddenLifted)}, removed ${String(removedNow)}.\n`,
  );

  // The bell (in-app), even when they can't be emailed.
  if (removedNow && locked.owner_id !== null && locked.owner_id !== actorId) {
    try {
      await notifyNotice({
        recipientId: locked.owner_id,
        type: "CONTENT_REMOVED",
        title: `A moderator removed your ${targetType} "${locked.label}" after reports.`,
        body: note === null ? null : `Reason: ${note}`,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_REPORTS_RESOLVE] Notifying the owner of ${targetType} ${targetId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  if (
    removedNow &&
    locked.can_email_owner === true &&
    locked.owner_email !== null &&
    locked.owner_display_name !== null
  ) {
    sendContentRemovedEmail(locked.owner_email, locked.owner_display_name, targetType, locked.label, note).catch(
      (err: unknown) => {
        process.stderr.write(
          `[ADMIN_REPORTS_RESOLVE] Background removal email for ${targetType} ${targetId} failed: ${inspect(err, { depth: null })}\n`,
        );
      },
    );
  }

  return { outcome: "done", reportsClosed: reportsClosed, hiddenLifted: hiddenLifted, removed: removedNow };
};
