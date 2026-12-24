// src/features/admin/admin.users.service.ts
//
// Members, seen by admins: list, detail, suspend, ban, lift, change role, log out.
//
// Who can act on whom (checked in every write, inside its transaction, on the row
// locked FOR UPDATE, so a role change racing an action can't slip through):
//   - nobody acts on themselves;
//   - nobody acts on a developer_super_admin through the API;
//   - only a developer_super_admin acts on a developer_admin;
//   - only a developer_super_admin changes roles (and never gives super admin).
//
// A suspension or ban:
//   1. sets the current state on users (status 'banned', banned_until, ban_reason),
//      which login, refresh, Google/GitHub login and every visibility filter read;
//   2. records it in user_sanctions (history) and moderation_actions (audit);
//   3. ends every session (refresh tokens revoked, access tokens refused from now);
//   4. emails the person, if their address is verified.
// Their posts, comments and opportunities are hidden while it lasts (existing filters)
// and come back by themselves when it ends or is lifted.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { ACCESS_TOKEN_TTL_MINUTES, REDIS_KEY_PREFIX } from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  sendAccountBannedEmail,
  sendAccountReinstatedEmail,
  sendAccountSuspendedEmail,
} from "../email/email.service.ts";
import { listModerationActions } from "./admin.service.ts";
import { SUPER_ADMIN_ROLE, USER_DETAIL_RECENT_ACTIONS } from "./admin.types.ts";
import type {
  AdminListCursor,
  AdminPage,
  AdminPerson,
  AdminSanction,
  AdminUserDetail,
  AdminUserRow,
  AdminUserSort,
  AdminUserStatus,
  AdminLogoutResult,
  ChangeRoleResult,
  LiftSanctionResult,
  SanctionResult,
} from "./admin.types.ts";

// ===========================================================================
// GET /admin/users
// ===========================================================================

export type AdminUserFilters = {
  q: string | null;
  role: UserRole | null;
  status: AdminUserStatus | null;
  verified: boolean | null;
  sort: AdminUserSort;
};

type AdminUserListRow = {
  id: string;
  username: string;
  display_name: string;
  email: string;
  email_verified: boolean;
  avatar_url: string | null;
  role: UserRole;
  admin_status: AdminUserStatus;
  banned_until: string | null;
  delete_after: string | null;
  posts_count: string;
  comments_count: string;
  followers_count: string;
  last_login_at: string | null;
  created_at: string;
};

export const listAdminUsers = async (
  filters: AdminUserFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminUserRow>> => {
  // LIKE pattern: the search text is matched as typed, so % _ and \ are escaped.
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

  // Only these two fixed fragments ever go into the SQL text.
  let order = "u.created_at DESC, u.id DESC";
  let after = "(u.created_at, u.id) < ($6::timestamptz, $7::uuid)";
  if (filters.sort === "oldest") {
    order = "u.created_at ASC, u.id ASC";
    after = "(u.created_at, u.id) > ($6::timestamptz, $7::uuid)";
  }

  let result;
  try {
    result = await pool.query<AdminUserListRow>(
      `SELECT u.id,
              u.username,
              u.display_name,
              u.email,
              u.email_verified_at IS NOT NULL AS email_verified,
              u.avatar_url,
              u.role,
              CASE
                WHEN u.status = 'banned' AND u.banned_until IS NULL THEN 'banned'
                WHEN u.status = 'banned' AND u.banned_until > now() THEN 'suspended'
                WHEN u.delete_after IS NOT NULL THEN 'scheduled_deletion'
                ELSE 'active'
              END AS admin_status,
              CASE WHEN u.status = 'banned' AND u.banned_until > now()
                   THEN to_char(u.banned_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
              END AS banned_until,
              to_char(u.delete_after AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
              (SELECT count(*) FROM posts p
                WHERE p.author_id = u.id AND p.published_at IS NOT NULL AND p.removed_at IS NULL) AS posts_count,
              (SELECT count(*) FROM comments c
                WHERE c.author_id = u.id AND c.deleted_at IS NULL AND c.removed_at IS NULL) AS comments_count,
              (SELECT count(*) FROM follows f WHERE f.followee_id = u.id) AS followers_count,
              to_char(u.last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_login_at,
              to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM users u
        WHERE ($1::text IS NULL
               OR (lower(u.username) || ' ' || lower(u.display_name) || ' ' || lower(u.email)) LIKE $1::text)
          AND ($2::text IS NULL OR u.role = $2::text)
          AND (
            $3::text IS NULL
            OR ($3::text = 'banned' AND u.status = 'banned' AND u.banned_until IS NULL)
            OR ($3::text = 'suspended' AND u.status = 'banned' AND u.banned_until > now())
            OR ($3::text = 'scheduled_deletion' AND u.delete_after IS NOT NULL)
            OR ($3::text = 'active'
                AND u.delete_after IS NULL
                AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now())))
          )
          AND ($4::boolean IS NULL OR (u.email_verified_at IS NOT NULL) = $4::boolean)
          AND ($5::boolean OR ${after})
        ORDER BY ${order}
        LIMIT $8`,
      [
        pattern,
        filters.role,
        filters.status,
        filters.verified,
        cursor === null,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LIST] Listing members (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: AdminUserRow[] = [];
  for (const row of rows) {
    items.push({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      email: row.email,
      emailVerified: row.email_verified,
      avatarUrl: row.avatar_url,
      role: row.role,
      status: row.admin_status,
      bannedUntil: row.banned_until,
      deleteAfter: row.delete_after,
      postsCount: Number(row.posts_count),
      commentsCount: Number(row.comments_count),
      followersCount: Number(row.followers_count),
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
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
// GET /admin/users/:userId
// ===========================================================================

type AdminUserDetailRow = {
  id: string;
  username: string;
  display_name: string;
  email: string;
  email_verified: boolean;
  avatar_url: string | null;
  banner_url: string | null;
  bio: string | null;
  title: string | null;
  location: string | null;
  role: UserRole;
  admin_status: AdminUserStatus;
  banned_until: string | null;
  ban_reason: string | null;
  deletion_requested_at: string | null;
  delete_after: string | null;
  has_password: boolean;
  linked_providers: string[];
  active_sessions: string;
  marketing_opt_in: boolean;
  posts_published: string;
  posts_drafts: string;
  posts_removed: string;
  comments: string;
  comments_removed: string;
  opportunities: string;
  updates: string;
  followers: string;
  following: string;
  likes_given: string;
  open_reports: string;
  last_login_at: string | null;
  created_at: string;
};

type AdminSanctionRow = {
  id: string;
  kind: "suspension" | "ban";
  reason: string;
  ends_at: string | null;
  active: boolean;
  created_at: string;
  created_by_id: string | null;
  created_by_username: string | null;
  created_by_display_name: string | null;
  created_by_avatar_url: string | null;
  lifted_at: string | null;
  lifted_by_id: string | null;
  lifted_by_username: string | null;
  lifted_by_display_name: string | null;
  lifted_by_avatar_url: string | null;
  lift_reason: string | null;
  appeal_id: string | null;
  appeal_status: "pending" | "approved" | "rejected" | "closed" | null;
  appeal_created_at: string | null;
};

export const getAdminUserDetail = async (
  userId: string,
  viewerId: string,
  viewerRole: UserRole,
): Promise<AdminUserDetail | null> => {
  let userResult;
  let sanctionResult;
  try {
    const both = await Promise.all([
      pool.query<AdminUserDetailRow>(
        `SELECT u.id,
                u.username,
                u.display_name,
                u.email,
                u.email_verified_at IS NOT NULL AS email_verified,
                u.avatar_url,
                u.banner_url,
                u.bio,
                u.title,
                u.location,
                u.role,
                CASE
                  WHEN u.status = 'banned' AND u.banned_until IS NULL THEN 'banned'
                  WHEN u.status = 'banned' AND u.banned_until > now() THEN 'suspended'
                  WHEN u.delete_after IS NOT NULL THEN 'scheduled_deletion'
                  ELSE 'active'
                END AS admin_status,
                CASE WHEN u.status = 'banned' AND u.banned_until > now()
                     THEN to_char(u.banned_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                END AS banned_until,
                CASE WHEN u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now())
                     THEN u.ban_reason
                END AS ban_reason,
                to_char(u.deletion_requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS deletion_requested_at,
                to_char(u.delete_after AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delete_after,
                u.password_hash IS NOT NULL AS has_password,
                COALESCE(
                  (SELECT array_agg(o.provider ORDER BY o.provider) FROM oauth_accounts o WHERE o.user_id = u.id),
                  ARRAY[]::text[]
                ) AS linked_providers,
                (SELECT count(DISTINCT rt.family_id)
                   FROM refresh_tokens rt
                  WHERE rt.user_id = u.id
                    AND rt.revoked_at IS NULL
                    AND rt.expires_at > now()
                    AND rt.family_expires_at > now()) AS active_sessions,
                -- "News and offers" (email_subscriptions; no row = never opted in).
                COALESCE(
                  (SELECT es.subscribed FROM email_subscriptions es
                    WHERE es.user_id = u.id AND es.topic = 'news_and_offers'),
                  false
                ) AS marketing_opt_in,
                (SELECT count(*) FROM posts p
                  WHERE p.author_id = u.id AND p.published_at IS NOT NULL AND p.removed_at IS NULL) AS posts_published,
                (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.published_at IS NULL) AS posts_drafts,
                (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.removed_at IS NOT NULL) AS posts_removed,
                (SELECT count(*) FROM comments c
                  WHERE c.author_id = u.id AND c.deleted_at IS NULL AND c.removed_at IS NULL) AS comments,
                (SELECT count(*) FROM comments c WHERE c.author_id = u.id AND c.removed_at IS NOT NULL) AS comments_removed,
                (SELECT count(*) FROM opportunities o WHERE o.poster_id = u.id AND o.removed_at IS NULL) AS opportunities,
                (SELECT count(*) FROM app_updates a WHERE a.author_id = u.id AND a.removed_at IS NULL) AS updates,
                (SELECT count(*) FROM follows f WHERE f.followee_id = u.id) AS followers,
                (SELECT count(*) FROM follows f WHERE f.follower_id = u.id) AS following,
                (SELECT count(*) FROM post_likes l WHERE l.user_id = u.id) AS likes_given,
                (SELECT count(*) FROM content_reports r
                  WHERE r.target_type = 'user' AND r.reported_user_id = u.id AND r.status = 'open') AS open_reports,
                to_char(u.last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_login_at,
                to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM users u
          WHERE u.id = $1`,
        [userId],
      ),
      pool.query<AdminSanctionRow>(
        `SELECT s.id,
                s.kind,
                s.reason,
                to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_at,
                (s.lifted_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > now())) AS active,
                to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                cb.id AS created_by_id,
                cb.username AS created_by_username,
                cb.display_name AS created_by_display_name,
                cb.avatar_url AS created_by_avatar_url,
                to_char(s.lifted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS lifted_at,
                lb.id AS lifted_by_id,
                lb.username AS lifted_by_username,
                lb.display_name AS lifted_by_display_name,
                lb.avatar_url AS lifted_by_avatar_url,
                s.lift_reason,
                ap.id AS appeal_id,
                ap.status AS appeal_status,
                to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_created_at
           FROM user_sanctions s
           LEFT JOIN users cb ON cb.id = s.created_by
           LEFT JOIN users lb ON lb.id = s.lifted_by
           LEFT JOIN user_appeals ap ON ap.sanction_id = s.id
          WHERE s.user_id = $1
          ORDER BY s.created_at DESC, s.id DESC`,
        [userId],
      ),
    ]);
    userResult = both[0];
    sanctionResult = both[1];
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_GET] Reading member ${userId} (admin ${viewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = userResult.rows[0];
  if (row === undefined) {
    return null;
  }

  const sanctions: AdminSanction[] = [];
  for (const sanctionRow of sanctionResult.rows) {
    let createdBy: AdminPerson | null = null;
    if (
      sanctionRow.created_by_id !== null &&
      sanctionRow.created_by_username !== null &&
      sanctionRow.created_by_display_name !== null
    ) {
      createdBy = {
        id: sanctionRow.created_by_id,
        username: sanctionRow.created_by_username,
        displayName: sanctionRow.created_by_display_name,
        avatarUrl: sanctionRow.created_by_avatar_url,
      };
    }
    let liftedBy: AdminPerson | null = null;
    if (
      sanctionRow.lifted_by_id !== null &&
      sanctionRow.lifted_by_username !== null &&
      sanctionRow.lifted_by_display_name !== null
    ) {
      liftedBy = {
        id: sanctionRow.lifted_by_id,
        username: sanctionRow.lifted_by_username,
        displayName: sanctionRow.lifted_by_display_name,
        avatarUrl: sanctionRow.lifted_by_avatar_url,
      };
    }
    let appeal = null;
    if (sanctionRow.appeal_id !== null && sanctionRow.appeal_status !== null && sanctionRow.appeal_created_at !== null) {
      appeal = { id: sanctionRow.appeal_id, status: sanctionRow.appeal_status, createdAt: sanctionRow.appeal_created_at };
    }
    sanctions.push({
      id: sanctionRow.id,
      kind: sanctionRow.kind,
      reason: sanctionRow.reason,
      endsAt: sanctionRow.ends_at,
      active: sanctionRow.active,
      createdAt: sanctionRow.created_at,
      createdBy: createdBy,
      liftedAt: sanctionRow.lifted_at,
      liftedBy: liftedBy,
      liftReason: sanctionRow.lift_reason,
      appeal: appeal,
    });
  }

  let recent;
  try {
    recent = await listModerationActions(
      { action: null, targetType: null, targetId: null, actorId: null, subjectUserId: userId },
      null,
      USER_DETAIL_RECENT_ACTIONS,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_GET] Reading the recent actions about member ${userId} (admin ${viewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The same rules the writes check (see the top of this file).
  let canActOnThem = true;
  if (row.id === viewerId) {
    canActOnThem = false;
  }
  if (row.role === SUPER_ADMIN_ROLE) {
    canActOnThem = false;
  }
  if (row.role === "developer_admin" && viewerRole !== SUPER_ADMIN_ROLE) {
    canActOnThem = false;
  }
  const isSanctioned = row.admin_status === "banned" || row.admin_status === "suspended";

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    emailVerified: row.email_verified,
    avatarUrl: row.avatar_url,
    bannerUrl: row.banner_url,
    bio: row.bio,
    title: row.title,
    location: row.location,
    role: row.role,
    status: row.admin_status,
    bannedUntil: row.banned_until,
    banReason: row.ban_reason,
    deletionRequestedAt: row.deletion_requested_at,
    deleteAfter: row.delete_after,
    hasPassword: row.has_password,
    linkedProviders: row.linked_providers,
    activeSessions: Number(row.active_sessions),
    marketingOptIn: row.marketing_opt_in,
    counts: {
      postsPublished: Number(row.posts_published),
      postsDrafts: Number(row.posts_drafts),
      postsRemoved: Number(row.posts_removed),
      comments: Number(row.comments),
      commentsRemoved: Number(row.comments_removed),
      opportunities: Number(row.opportunities),
      updates: Number(row.updates),
      followers: Number(row.followers),
      following: Number(row.following),
      likesGiven: Number(row.likes_given),
      openReportsAboutThem: Number(row.open_reports),
    },
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    sanctions: sanctions,
    recentActions: recent.items,
    viewerCan: {
      suspend: canActOnThem && row.admin_status !== "banned",
      ban: canActOnThem && row.admin_status !== "banned",
      lift: canActOnThem && isSanctioned,
      logOut: canActOnThem,
      changeRole: viewerRole === SUPER_ADMIN_ROLE && row.id !== viewerId && row.role !== SUPER_ADMIN_ROLE,
    },
  };
};

// ===========================================================================
// POST /admin/users/:userId/suspend  and  /ban
// ===========================================================================

type LockedTargetRow = {
  id: string;
  username: string;
  email: string;
  email_verified: boolean;
  display_name: string;
  role: UserRole;
  is_banned: boolean;
  is_permanently_banned: boolean;
};

// kind "suspension" needs durationDays; kind "ban" ignores it.
export const sanctionUser = async (
  actorId: string,
  actorRole: UserRole,
  targetId: string,
  kind: "suspension" | "ban",
  reason: string,
  durationDays: number | null,
): Promise<SanctionResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_SANCTION] Getting a database connection for a ${kind} of user ${targetId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "self" | "forbidden_target" | "already_banned" | null = null;
  let target: LockedTargetRow | null = null;
  let endsAt: Date | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<LockedTargetRow>(
        `SELECT id,
                username,
                email,
                email_verified_at IS NOT NULL AS email_verified,
                display_name,
                role,
                (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
                (status = 'banned' AND banned_until IS NULL) AS is_permanently_banned
           FROM users
          WHERE id = $1
            FOR UPDATE`,
        [targetId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.id === actorId) {
        abortOutcome = "self";
      } else if (lockedRow.role === SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === "developer_admin" && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.is_permanently_banned) {
        // Already banned for good: a suspension would shorten it, a ban changes nothing.
        abortOutcome = "already_banned";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        target = lockedRow;

        // An appeal against the sanction being replaced has nothing left to decide.
        await client.query(
          `UPDATE user_appeals SET status = 'closed', decided_at = now()
            WHERE user_id = $1 AND status = 'pending'`,
          [targetId],
        );

        // A newer sanction replaces the one in force (e.g. a suspension becomes a ban).
        await client.query(
          `UPDATE user_sanctions
              SET lifted_at = now(),
                  lifted_by = $2,
                  lift_reason = 'Replaced by a newer suspension or ban.'
            WHERE user_id = $1
              AND lifted_at IS NULL
              AND (ends_at IS NULL OR ends_at > now())`,
          [targetId, actorId],
        );

        const inserted = await client.query<{ ends_at: Date | null }>(
          `INSERT INTO user_sanctions (user_id, kind, reason, ends_at, created_by)
           VALUES ($1, $2, $3,
                   CASE WHEN $2 = 'suspension' THEN now() + make_interval(days => $4::integer) ELSE NULL END,
                   $5)
           RETURNING ends_at`,
          [targetId, kind, reason, durationDays, actorId],
        );
        endsAt = inserted.rows[0]?.ends_at ?? null;

        await client.query(
          `UPDATE users
              SET status = 'banned',
                  banned_until = $2,
                  ban_reason = $3,
                  banned_at = now()
            WHERE id = $1`,
          [targetId, endsAt, reason],
        );

        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'banned'
            WHERE user_id = $1 AND revoked_at IS NULL`,
          [targetId],
        );

        let action = "user.ban";
        if (kind === "suspension") {
          action = "user.suspend";
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, $3, 'user', $4,
                  $4, $5, $6,
                  jsonb_build_object('endsAt', $7::timestamptz, 'durationDays', $8::integer, 'role', $9::text)
             FROM users a
            WHERE a.id = $1`,
          [actorId, actorRole, action, targetId, lockedRow.username, reason, endsAt, durationDays, lockedRow.role],
        );

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_USERS_SANCTION] ${kind} of user ${targetId} by admin ${actorId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_USERS_SANCTION] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null || target === null) {
    if (abortOutcome === null) {
      return { outcome: "not_found" };
    }
    return { outcome: abortOutcome };
  }

  // Their access tokens die now too, not in up to ACCESS_TOKEN_TTL_MINUTES.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:user-before:${targetId}`,
      String(Date.now()),
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_SANCTION] Marking the access tokens of user ${targetId} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min (sessions are already revoked): ${inspect(err, { depth: null })}\n`,
    );
  }

  process.stdout.write(
    `[ADMIN_USERS_SANCTION] Admin ${actorId} (${actorRole}) applied a ${kind} to user ${targetId} until ${endsAt === null ? "forever" : endsAt.toISOString()}.\n`,
  );

  // The sanction stands whatever happens to the email: sent in the background.
  if (target.email_verified) {
    const lockedTarget = target;
    if (kind === "suspension" && endsAt !== null) {
      sendAccountSuspendedEmail(lockedTarget.email, lockedTarget.display_name, reason, endsAt).catch(
        (err: unknown) => {
          process.stderr.write(
            `[ADMIN_USERS_SANCTION] Background suspension email to user ${targetId} failed: ${inspect(err, { depth: null })}\n`,
          );
        },
      );
    } else {
      sendAccountBannedEmail(lockedTarget.email, lockedTarget.display_name, reason).catch((err: unknown) => {
        process.stderr.write(
          `[ADMIN_USERS_SANCTION] Background ban email to user ${targetId} failed: ${inspect(err, { depth: null })}\n`,
        );
      });
    }
  }

  let detail;
  try {
    detail = await getAdminUserDetail(targetId, actorId, actorRole);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_SANCTION] Reading member ${targetId} after the change failed (the change is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (detail === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", user: detail };
};

// ===========================================================================
// POST /admin/users/:userId/unban
// ===========================================================================
// Lifts the suspension or ban in force. Their sessions stay ended: they log in again.
export const liftUserSanction = async (
  actorId: string,
  actorRole: UserRole,
  targetId: string,
  reason: string,
): Promise<LiftSanctionResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LIFT] Getting a database connection to lift the sanction of user ${targetId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "self" | "forbidden_target" | "not_sanctioned" | null = null;
  let target: LockedTargetRow | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<LockedTargetRow & { banned_until: Date | null }>(
        `SELECT id,
                username,
                email,
                email_verified_at IS NOT NULL AS email_verified,
                display_name,
                role,
                (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
                (status = 'banned' AND banned_until IS NULL) AS is_permanently_banned,
                banned_until
           FROM users
          WHERE id = $1
            FOR UPDATE`,
        [targetId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.id === actorId) {
        abortOutcome = "self";
      } else if (lockedRow.role === SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === "developer_admin" && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (!lockedRow.is_banned) {
        abortOutcome = "not_sanctioned";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        target = lockedRow;

        await client.query(
          `UPDATE users
              SET status = 'active',
                  banned_until = NULL,
                  ban_reason = NULL,
                  banned_at = NULL
            WHERE id = $1`,
          [targetId],
        );
        await client.query(
          `UPDATE user_sanctions
              SET lifted_at = now(),
                  lifted_by = $2,
                  lift_reason = $3
            WHERE user_id = $1
              AND lifted_at IS NULL
              AND (ends_at IS NULL OR ends_at > now())`,
          [targetId, actorId, reason],
        );
        // A pending appeal has nothing left to decide once the sanction is lifted.
        await client.query(
          `UPDATE user_appeals SET status = 'closed', decided_at = now()
            WHERE user_id = $1 AND status = 'pending'`,
          [targetId],
        );

        let liftedKind = "suspension";
        if (lockedRow.is_permanently_banned) {
          liftedKind = "ban";
        }
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'user.unban', 'user', $3,
                  $3, $4, $5,
                  jsonb_build_object('lifted', $6::text, 'wasUntil', $7::timestamptz)
             FROM users a
            WHERE a.id = $1`,
          [actorId, actorRole, targetId, lockedRow.username, reason, liftedKind, lockedRow.banned_until],
        );

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_USERS_LIFT] Lifting the sanction of user ${targetId} by admin ${actorId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_USERS_LIFT] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null || target === null) {
    if (abortOutcome === null) {
      return { outcome: "not_found" };
    }
    return { outcome: abortOutcome };
  }

  process.stdout.write(
    `[ADMIN_USERS_LIFT] Admin ${actorId} (${actorRole}) lifted the suspension or ban of user ${targetId}.\n`,
  );

  if (target.email_verified) {
    sendAccountReinstatedEmail(target.email, target.display_name).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_USERS_LIFT] Background reinstated email to user ${targetId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  let detail;
  try {
    detail = await getAdminUserDetail(targetId, actorId, actorRole);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LIFT] Reading member ${targetId} after the change failed (the change is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (detail === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", user: detail };
};

// ===========================================================================
// PATCH /admin/users/:userId/role   (super admin only; the controller checks too)
// ===========================================================================
export const changeUserRole = async (
  actorId: string,
  actorRole: UserRole,
  targetId: string,
  newRole: UserRole,
  reason: string,
): Promise<ChangeRoleResult> => {
  if (actorRole !== SUPER_ADMIN_ROLE) {
    return { outcome: "forbidden_target" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_ROLE] Getting a database connection to change the role of user ${targetId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "self" | "forbidden_target" | "same_role" | null = null;
  let previousRole: UserRole | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ id: string; username: string; role: UserRole }>(
        "SELECT id, username, role FROM users WHERE id = $1 FOR UPDATE",
        [targetId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.id === actorId) {
        abortOutcome = "self";
      } else if (lockedRow.role === SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === newRole) {
        abortOutcome = "same_role";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        previousRole = lockedRow.role;
        await client.query("UPDATE users SET role = $2 WHERE id = $1", [targetId, newRole]);
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'user.role_change', 'user', $3,
                  $3, $4, $5,
                  jsonb_build_object('from', $6::text, 'to', $7::text)
             FROM users a
            WHERE a.id = $1`,
          [actorId, actorRole, targetId, lockedRow.username, reason, lockedRow.role, newRole],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_USERS_ROLE] Changing the role of user ${targetId} to ${newRole} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_USERS_ROLE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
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

  // The role travels in the access token. Refusing the tokens issued before now makes
  // the browser refresh, and the refresh reads the new role from the database. The
  // sessions themselves stay: nobody is logged out by a role change.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:user-before:${targetId}`,
      String(Date.now()),
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_ROLE] Refusing the old access tokens of user ${targetId} failed: the old role ${String(previousRole)} can be used for up to ${ACCESS_TOKEN_TTL_MINUTES} more minutes (admin pages check the database and are not affected): ${inspect(err, { depth: null })}\n`,
    );
  }

  process.stdout.write(
    `[ADMIN_USERS_ROLE] Admin ${actorId} changed the role of user ${targetId} from ${String(previousRole)} to ${newRole}.\n`,
  );

  let detail;
  try {
    detail = await getAdminUserDetail(targetId, actorId, actorRole);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_ROLE] Reading member ${targetId} after the change failed (the change is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (detail === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", user: detail };
};

// ===========================================================================
// POST /admin/users/:userId/logout-all
// ===========================================================================
// Ends every session of the account (e.g. it looks hijacked). Nothing else changes:
// the owner can log in again.
export const logOutUserEverywhere = async (
  actorId: string,
  actorRole: UserRole,
  targetId: string,
  reason: string,
): Promise<AdminLogoutResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LOGOUT] Getting a database connection to log out user ${targetId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "self" | "forbidden_target" | null = null;
  let sessionsEnded = 0;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ id: string; username: string; role: UserRole }>(
        "SELECT id, username, role FROM users WHERE id = $1 FOR UPDATE",
        [targetId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.id === actorId) {
        // Their own sessions: Settings already has "Log out everywhere".
        abortOutcome = "self";
      } else if (lockedRow.role === SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      } else if (lockedRow.role === "developer_admin" && actorRole !== SUPER_ADMIN_ROLE) {
        abortOutcome = "forbidden_target";
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        const revoked = await client.query<{ family_id: string }>(
          `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout_all'
            WHERE user_id = $1 AND revoked_at IS NULL
            RETURNING family_id`,
          [targetId],
        );
        const families = new Set<string>();
        for (const revokedRow of revoked.rows) {
          families.add(revokedRow.family_id);
        }
        sessionsEnded = families.size;

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'user.logout_all', 'user', $3,
                  $3, $4, $5,
                  jsonb_build_object('sessionsEnded', $6::integer)
             FROM users a
            WHERE a.id = $1`,
          [actorId, actorRole, targetId, lockedRow.username, reason, sessionsEnded],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_USERS_LOGOUT] Logging out user ${targetId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_USERS_LOGOUT] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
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

  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:user-before:${targetId}`,
      String(Date.now()),
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LOGOUT] Marking the access tokens of user ${targetId} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min (sessions are already revoked): ${inspect(err, { depth: null })}\n`,
    );
  }

  process.stdout.write(
    `[ADMIN_USERS_LOGOUT] Admin ${actorId} ended ${sessionsEnded} session(s) of user ${targetId}.\n`,
  );

  return { outcome: "done", sessionsEnded: sessionsEnded };
};
