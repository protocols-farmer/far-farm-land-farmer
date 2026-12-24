// src/features/admin/admin.appeals.service.ts
//
// Admins decide appeals against suspensions and bans.
//
// Who may decide (checked again inside the transaction):
//   - an appeal of a developer_admin: only a developer_super_admin;
//   - a developer_admin can't decide the appeal of a sanction they gave themselves:
//     another admin should look with fresh eyes (a super admin may, as the last word).
//
// approve -> the sanction is lifted (users back to active, user_sanctions lifted with
//            the note), the appeal approved, the member emailed.
// reject  -> the sanction stays, the appeal rejected with the note, the member emailed.
// If the sanction ended or was lifted in the meantime, the appeal is closed instead
// and the admin is told (sanction_ended).
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { sendAppealApprovedEmail, sendAppealRejectedEmail } from "../email/email.service.ts";
import { SUPER_ADMIN_ROLE } from "./admin.types.ts";
import type {
  AdminAppeal,
  AdminAppealDetail,
  AdminListCursor,
  AdminPage,
  AdminPerson,
  AppealStatus,
  DecideAppealResult,
} from "./admin.types.ts";

type AppealRow = {
  id: string;
  status: AppealStatus;
  message: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decided_by_id: string | null;
  decided_by_username: string | null;
  decided_by_display_name: string | null;
  decided_by_avatar_url: string | null;
  user_id: string;
  user_username: string;
  user_display_name: string;
  user_avatar_url: string | null;
  user_role: UserRole;
  user_email: string;
  sanction_id: string;
  sanction_kind: "suspension" | "ban";
  sanction_reason: string;
  sanction_ends_at: string | null;
  sanction_active: boolean;
  sanction_created_at: string;
  sanction_created_by_id: string | null;
  sanction_created_by_username: string | null;
  sanction_created_by_display_name: string | null;
  sanction_created_by_avatar_url: string | null;
  previous_sanctions_count: string;
};

// ===========================================================================
// GET /admin/appeals   (one status at a time, pending by default; oldest first for
// pending so the queue is fair, newest first for the others)
// ===========================================================================
export const listAppeals = async (
  status: AppealStatus,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminAppeal>> => {
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }
  // Only these fixed fragments go into the SQL text.
  let order = "ap.created_at DESC, ap.id DESC";
  let after = "(ap.created_at, ap.id) < ($3::timestamptz, $4::uuid)";
  if (status === "pending") {
    order = "ap.created_at ASC, ap.id ASC";
    after = "(ap.created_at, ap.id) > ($3::timestamptz, $4::uuid)";
  }

  let result;
  try {
    result = await pool.query<AppealRow>(
      `SELECT ap.id,
              ap.status,
              ap.message,
              to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS decided_at,
              ap.decision_note,
              db.id AS decided_by_id,
              db.username AS decided_by_username,
              db.display_name AS decided_by_display_name,
              db.avatar_url AS decided_by_avatar_url,
              u.id AS user_id,
              u.username AS user_username,
              u.display_name AS user_display_name,
              u.avatar_url AS user_avatar_url,
              u.role AS user_role,
              u.email AS user_email,
              s.id AS sanction_id,
              s.kind AS sanction_kind,
              s.reason AS sanction_reason,
              to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_ends_at,
              (s.lifted_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now())) AS sanction_active,
              to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_created_at,
              cb.id AS sanction_created_by_id,
              cb.username AS sanction_created_by_username,
              cb.display_name AS sanction_created_by_display_name,
              cb.avatar_url AS sanction_created_by_avatar_url,
              '0' AS previous_sanctions_count
         FROM user_appeals ap
         JOIN users u ON u.id = ap.user_id
         JOIN user_sanctions s ON s.id = ap.sanction_id
         LEFT JOIN users cb ON cb.id = s.created_by
         LEFT JOIN users db ON db.id = ap.decided_by
        WHERE ap.status = $1
          AND ($2::boolean OR ${after})
        ORDER BY ${order}
        LIMIT $5`,
      [status, cursor === null, cursorAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_LIST] Listing ${status} appeals failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminAppeal[] = [];
  for (const row of rows) {
    let decidedBy: AdminPerson | null = null;
    if (row.decided_by_id !== null && row.decided_by_username !== null && row.decided_by_display_name !== null) {
      decidedBy = {
        id: row.decided_by_id,
        username: row.decided_by_username,
        displayName: row.decided_by_display_name,
        avatarUrl: row.decided_by_avatar_url,
      };
    }
    let sanctionCreatedBy: AdminPerson | null = null;
    if (
      row.sanction_created_by_id !== null &&
      row.sanction_created_by_username !== null &&
      row.sanction_created_by_display_name !== null
    ) {
      sanctionCreatedBy = {
        id: row.sanction_created_by_id,
        username: row.sanction_created_by_username,
        displayName: row.sanction_created_by_display_name,
        avatarUrl: row.sanction_created_by_avatar_url,
      };
    }
    items.push({
      id: row.id,
      status: row.status,
      message: row.message,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
      decisionNote: row.decision_note,
      decidedBy: decidedBy,
      user: {
        id: row.user_id,
        username: row.user_username,
        displayName: row.user_display_name,
        avatarUrl: row.user_avatar_url,
        role: row.user_role,
        email: row.user_email,
      },
      sanction: {
        id: row.sanction_id,
        kind: row.sanction_kind,
        reason: row.sanction_reason,
        endsAt: row.sanction_ends_at,
        active: row.sanction_active,
        createdAt: row.sanction_created_at,
        createdBy: sanctionCreatedBy,
      },
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(JSON.stringify({ at: lastRow.created_at, id: lastRow.id }), "utf8").toString(
      "base64url",
    );
  }
  return { items: items, nextCursor: nextCursor };
};

// ===========================================================================
// GET /admin/appeals/:appealId
// ===========================================================================
export const getAppeal = async (
  appealId: string,
  viewerId: string,
  viewerRole: UserRole,
): Promise<AdminAppealDetail | null> => {
  let result;
  try {
    result = await pool.query<AppealRow>(
      `SELECT ap.id,
              ap.status,
              ap.message,
              to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS decided_at,
              ap.decision_note,
              db.id AS decided_by_id,
              db.username AS decided_by_username,
              db.display_name AS decided_by_display_name,
              db.avatar_url AS decided_by_avatar_url,
              u.id AS user_id,
              u.username AS user_username,
              u.display_name AS user_display_name,
              u.avatar_url AS user_avatar_url,
              u.role AS user_role,
              u.email AS user_email,
              s.id AS sanction_id,
              s.kind AS sanction_kind,
              s.reason AS sanction_reason,
              to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_ends_at,
              (s.lifted_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now())) AS sanction_active,
              to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_created_at,
              cb.id AS sanction_created_by_id,
              cb.username AS sanction_created_by_username,
              cb.display_name AS sanction_created_by_display_name,
              cb.avatar_url AS sanction_created_by_avatar_url,
              (SELECT count(*) FROM user_sanctions o
                WHERE o.user_id = ap.user_id AND o.id <> s.id AND o.created_at < s.created_at) AS previous_sanctions_count
         FROM user_appeals ap
         JOIN users u ON u.id = ap.user_id
         JOIN user_sanctions s ON s.id = ap.sanction_id
         LEFT JOIN users cb ON cb.id = s.created_by
         LEFT JOIN users db ON db.id = ap.decided_by
        WHERE ap.id = $1`,
      [appealId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_GET] Reading appeal ${appealId} (admin ${viewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  let decidedBy: AdminPerson | null = null;
  if (row.decided_by_id !== null && row.decided_by_username !== null && row.decided_by_display_name !== null) {
    decidedBy = {
      id: row.decided_by_id,
      username: row.decided_by_username,
      displayName: row.decided_by_display_name,
      avatarUrl: row.decided_by_avatar_url,
    };
  }
  let sanctionCreatedBy: AdminPerson | null = null;
  if (
    row.sanction_created_by_id !== null &&
    row.sanction_created_by_username !== null &&
    row.sanction_created_by_display_name !== null
  ) {
    sanctionCreatedBy = {
      id: row.sanction_created_by_id,
      username: row.sanction_created_by_username,
      displayName: row.sanction_created_by_display_name,
      avatarUrl: row.sanction_created_by_avatar_url,
    };
  }

  // The same rules approve / reject check.
  let canDecide = true;
  let cannotReason: string | null = null;
  if (row.status !== "pending") {
    canDecide = false;
    cannotReason = "This appeal has already been decided.";
  } else if (!row.sanction_active) {
    canDecide = false;
    cannotReason = "The suspension or ban has already ended.";
  } else if (row.user_id === viewerId) {
    canDecide = false;
    cannotReason = "You can't decide your own appeal.";
  } else if (row.user_role === SUPER_ADMIN_ROLE && viewerRole !== SUPER_ADMIN_ROLE) {
    canDecide = false;
    cannotReason = "Only a super admin can decide this appeal.";
  } else if (row.user_role === "developer_admin" && viewerRole !== SUPER_ADMIN_ROLE) {
    canDecide = false;
    cannotReason = "Only a super admin can decide the appeal of an admin.";
  } else if (row.sanction_created_by_id === viewerId && viewerRole !== SUPER_ADMIN_ROLE) {
    canDecide = false;
    cannotReason = "You gave this suspension or ban: another admin should decide the appeal.";
  }

  return {
    id: row.id,
    status: row.status,
    message: row.message,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    decidedBy: decidedBy,
    user: {
      id: row.user_id,
      username: row.user_username,
      displayName: row.user_display_name,
      avatarUrl: row.user_avatar_url,
      role: row.user_role,
      email: row.user_email,
    },
    sanction: {
      id: row.sanction_id,
      kind: row.sanction_kind,
      reason: row.sanction_reason,
      endsAt: row.sanction_ends_at,
      active: row.sanction_active,
      createdAt: row.sanction_created_at,
      createdBy: sanctionCreatedBy,
    },
    previousSanctionsCount: Number(row.previous_sanctions_count),
    viewerCan: { decide: canDecide, reason: cannotReason },
  };
};

// ===========================================================================
// POST /admin/appeals/:appealId/approve  and  /reject   { note }
// ===========================================================================

type LockedAppealRow = {
  user_id: string;
  username: string;
  role: UserRole;
  email: string;
  display_name: string;
  email_verified: boolean;
  appeal_status: AppealStatus;
  sanction_id: string;
  sanction_kind: "suspension" | "ban";
  sanction_active: boolean;
  sanction_created_by: string | null;
  ends_at: Date | null;
};
export const decideAppeal = async (
  actorId: string,
  actorRole: UserRole,
  appealId: string,
  decision: "approve" | "reject",
  note: string,
): Promise<DecideAppealResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_DECIDE] Getting a database connection to ${decision} appeal ${appealId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "not_pending" | "sanction_ended" | "forbidden_target" | "own_decision" | null = null;
  let closedBecauseEnded = false;
  let contact: {
    user_id: string;
    email: string;
    display_name: string;
    email_verified: boolean;
    ends_at: Date | null;
  } | null = null;

  try {
    try {
      await client.query("BEGIN");

      // The member first (the same order as suspend / ban / lift, so they never
      // deadlock), then the appeal and its sanction.
      const appealUser = await client.query<{ user_id: string }>(
        "SELECT user_id FROM user_appeals WHERE id = $1",
        [appealId],
      );
      const appealUserRow = appealUser.rows[0];

      let lockedRow: LockedAppealRow | undefined = undefined;

      if (appealUserRow !== undefined) {
        await client.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [appealUserRow.user_id]);
        const locked = await client.query<LockedAppealRow>(
          `SELECT u.id AS user_id,
                  u.username,
                  u.role,
                  u.email,
                  u.display_name,
                  u.email_verified_at IS NOT NULL AS email_verified,
                  ap.status AS appeal_status,
                  s.id AS sanction_id,
                  s.kind AS sanction_kind,
                  (s.lifted_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now())) AS sanction_active,
                  s.created_by AS sanction_created_by,
                  s.ends_at
             FROM user_appeals ap
             JOIN users u ON u.id = ap.user_id
             JOIN user_sanctions s ON s.id = ap.sanction_id
            WHERE ap.id = $1
              FOR UPDATE OF ap, s`,
          [appealId],
        );
        lockedRow = locked.rows[0];
      }

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.appeal_status !== "pending") {
        abortOutcome = "not_pending";
      } else if (lockedRow.user_id === actorId) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === SUPER_ADMIN_ROLE && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === "developer_admin" && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.sanction_created_by === actorId && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "own_decision";
      } else if (!lockedRow.sanction_active) {
        abortOutcome = "sanction_ended";
      }

      if (abortOutcome === "sanction_ended") {
        // Nothing left to decide: the appeal is closed, and that is kept.
        await client.query(
          "UPDATE user_appeals SET status = 'closed', decided_at = now() WHERE id = $1",
          [appealId],
        );
        await client.query("COMMIT");
        closedBecauseEnded = true;
      } else if (abortOutcome === null && lockedRow !== undefined) {
        contact = {
          user_id: lockedRow.user_id,
          email: lockedRow.email,
          display_name: lockedRow.display_name,
          email_verified: lockedRow.email_verified,
          ends_at: lockedRow.ends_at,
        };

        if (decision === "approve") {
          await client.query(
            `UPDATE users
                SET status = 'active', banned_until = NULL, ban_reason = NULL, banned_at = NULL
              WHERE id = $1`,
            [lockedRow.user_id],
          );
          await client.query(
            `UPDATE user_sanctions
                SET lifted_at = now(), lifted_by = $2, lift_reason = $3
              WHERE id = $1`,
            [lockedRow.sanction_id, actorId, `Appeal accepted: ${note}`.slice(0, 2000)],
          );
          await client.query(
            `UPDATE user_appeals
                SET status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3
              WHERE id = $1`,
            [appealId, actorId, note],
          );
        } else {
          await client.query(
            `UPDATE user_appeals
                SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3
              WHERE id = $1`,
            [appealId, actorId, note],
          );
        }

        let action = "appeal.reject";
        if (decision === "approve") {
          action = "appeal.approve";
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, $3, 'user', $4,
                  $4, $5, $6,
                  jsonb_build_object('appealId', $7::uuid, 'sanctionId', $8::uuid, 'sanctionKind', $9::text)
             FROM users a
            WHERE a.id = $1`,
          [
            actorId,
            actorRole,
            action,
            lockedRow.user_id,
            lockedRow.username,
            note,
            appealId,
            lockedRow.sanction_id,
            lockedRow.sanction_kind,
          ],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_APPEALS_DECIDE] ${decision} of appeal ${appealId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_APPEALS_DECIDE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (closedBecauseEnded) {
    process.stdout.write(
      `[ADMIN_APPEALS_DECIDE] Appeal ${appealId} was closed: its suspension or ban had already ended.\n`,
    );
    return { outcome: "sanction_ended" };
  }
  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (contact === null) {
    return { outcome: "not_found" };
  }

  process.stdout.write(
    `[ADMIN_APPEALS_DECIDE] Admin ${actorId} (${actorRole}) chose to ${decision} appeal ${appealId} of user ${contact.user_id}.\n`,
  );

  if (contact.email_verified) {
    const appealContact = contact;
    if (decision === "approve") {
      sendAppealApprovedEmail(appealContact.email, appealContact.display_name, note).catch((err: unknown) => {
        process.stderr.write(
          `[ADMIN_APPEALS_DECIDE] Background "appeal accepted" email to user ${appealContact.user_id} failed: ${inspect(err, { depth: null })}\n`,
        );
      });
    } else {
      sendAppealRejectedEmail(appealContact.email, appealContact.display_name, note, appealContact.ends_at).catch(
        (err: unknown) => {
          process.stderr.write(
            `[ADMIN_APPEALS_DECIDE] Background "appeal not accepted" email to user ${appealContact.user_id} failed: ${inspect(err, { depth: null })}\n`,
          );
        },
      );
    }
  }

  let appeal;
  try {
    appeal = await getAppeal(appealId, actorId, actorRole);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_DECIDE] Reading appeal ${appealId} after the decision failed (the decision is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (appeal === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", appeal: appeal };
};
