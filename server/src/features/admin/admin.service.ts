// src/features/admin/admin.service.ts
//
// Dashboard numbers and the moderation log.
//
// Counting rules used by the dashboard (the same as what the public sees):
//   - "published" posts / "open" opportunities exclude removed ones;
//   - removed = removed by a moderator, waiting 30 days to be put back or deleted;
//   - opportunities: open = published and not past closes_at; closed = published and
//     past it; held = sent back to review by reports (status pending + held_for_reports_at).
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import {
  DASHBOARD_RECENT_ACTIONS,
  DASHBOARD_SIGNUP_DAYS,
  REMOVED_CONTENT_RETENTION_DAYS,
} from "./admin.types.ts";
import type {
  AdminDashboard,
  AdminListCursor,
  AdminPage,
  ModerationAction,
  ModerationActionDto,
  ModerationTargetType,
} from "./admin.types.ts";

// ===========================================================================
// Moderation log
// ===========================================================================

export type ModerationLogFilters = {
  action: ModerationAction | null;
  targetType: ModerationTargetType | null;
  targetId: string | null;
  actorId: string | null;
  subjectUserId: string | null;
};

type ModerationActionRow = {
  id: string;
  action: ModerationAction;
  target_type: ModerationTargetType;
  target_id: string;
  actor_id: string | null;
  actor_username: string;
  actor_role: string;
  subject_user_id: string | null;
  subject_username: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

// Newest first. Used by GET /admin/actions, the dashboard and the user detail page.
export const listModerationActions = async (
  filters: ModerationLogFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<ModerationActionDto>> => {
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<ModerationActionRow>(
      `SELECT m.id,
              m.action,
              m.target_type,
              m.target_id,
              m.actor_id,
              m.actor_username,
              m.actor_role,
              m.subject_user_id,
              m.subject_username,
              m.reason,
              m.details,
              to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM moderation_actions m
        WHERE ($1::text IS NULL OR m.action = $1::text)
          AND ($2::text IS NULL OR m.target_type = $2::text)
          AND ($3::uuid IS NULL OR m.target_id = $3::uuid)
          AND ($4::uuid IS NULL OR m.actor_id = $4::uuid)
          AND ($5::uuid IS NULL OR m.subject_user_id = $5::uuid)
          AND ($6::timestamptz IS NULL OR (m.created_at, m.id) < ($6::timestamptz, $7::uuid))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $8`,
      [
        filters.action,
        filters.targetType,
        filters.targetId,
        filters.actorId,
        filters.subjectUserId,
        cursorAt,
        cursorId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_LOG_LIST] Reading the moderation log (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  const items: ModerationActionDto[] = [];
  for (const row of rows) {
    let subject = null;
    if (row.subject_user_id !== null || row.subject_username !== null) {
      subject = { id: row.subject_user_id, username: row.subject_username };
    }
    items.push({
      id: row.id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      actor: { id: row.actor_id, username: row.actor_username, role: row.actor_role },
      subject: subject,
      reason: row.reason,
      details: row.details,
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
// Dashboard
// ===========================================================================

type CountRow = Record<string, string | null>;

export const getDashboard = async (): Promise<AdminDashboard> => {
  // Independent counts, read side by side. Each is one pass over its table.
  let results;
  try {
    results = await Promise.all([
      pool.query<CountRow>(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE email_verified_at IS NOT NULL) AS verified,
                count(*) FILTER (WHERE created_at > now() - interval '7 days') AS new_7,
                count(*) FILTER (WHERE created_at > now() - interval '30 days') AS new_30,
                count(*) FILTER (WHERE last_login_at > now() - interval '7 days') AS active_7,
                count(*) FILTER (WHERE status = 'banned' AND banned_until > now()) AS suspended,
                count(*) FILTER (WHERE status = 'banned' AND banned_until IS NULL) AS banned,
                count(*) FILTER (WHERE delete_after IS NOT NULL) AS scheduled
           FROM users`,
      ),
      pool.query<{ role: string; count: string }>(
        "SELECT role, count(*) AS count FROM users GROUP BY role",
      ),
      pool.query<CountRow>(
        `SELECT count(*) FILTER (WHERE published_at IS NOT NULL AND removed_at IS NULL) AS published,
                count(*) FILTER (WHERE published_at IS NULL) AS drafts,
                count(*) FILTER (WHERE removed_at IS NOT NULL) AS removed,
                count(*) FILTER (WHERE published_at > now() - interval '7 days' AND removed_at IS NULL) AS new_7
           FROM posts`,
      ),
      pool.query<{ category: string; count: string }>(
        `SELECT category, count(*) AS count
           FROM posts
          WHERE published_at IS NOT NULL AND removed_at IS NULL
          GROUP BY category`,
      ),
      pool.query<CountRow>(
        `SELECT count(*) FILTER (WHERE deleted_at IS NULL AND removed_at IS NULL) AS total,
                count(*) FILTER (WHERE deleted_at IS NULL AND removed_at IS NULL
                                   AND created_at > now() - interval '7 days') AS new_7,
                count(*) FILTER (WHERE removed_at IS NOT NULL) AS removed
           FROM comments`,
      ),
      pool.query<CountRow>(
        `SELECT count(*) FILTER (WHERE removed_at IS NULL AND status = 'published' AND closes_at > now()) AS open,
                count(*) FILTER (WHERE removed_at IS NULL AND status = 'pending' AND held_for_reports_at IS NULL) AS pending,
                count(*) FILTER (WHERE removed_at IS NULL AND status = 'pending' AND held_for_reports_at IS NOT NULL) AS held,
                count(*) FILTER (WHERE removed_at IS NULL AND status = 'rejected') AS rejected,
                count(*) FILTER (WHERE removed_at IS NULL AND status = 'published' AND closes_at <= now()) AS closed,
                count(*) FILTER (WHERE removed_at IS NOT NULL) AS removed
           FROM opportunities`,
      ),
      pool.query<CountRow>(
        `SELECT count(*) AS open_reports
           FROM opportunity_reports r
           JOIN opportunities o ON o.id = r.opportunity_id
          WHERE r.status = 'open'
            AND o.removed_at IS NULL`,
      ),
      pool.query<CountRow>(
        `SELECT count(*) FILTER (WHERE removed_at IS NULL) AS total,
                count(*) FILTER (WHERE removed_at IS NOT NULL) AS removed,
                (SELECT version
                   FROM app_updates
                  WHERE version IS NOT NULL AND removed_at IS NULL
                  ORDER BY published_at DESC, id DESC
                  LIMIT 1) AS latest_version
           FROM app_updates`,
      ),
      pool.query<CountRow>(
        `SELECT (SELECT COALESCE(sum(likes_count), 0) FROM post_stats) AS likes,
                (SELECT COALESCE(sum(saves_count), 0) FROM post_stats) AS saves,
                (SELECT COALESCE(sum(shares_count), 0) FROM post_stats) AS shares,
                (SELECT COALESCE(sum(views_count), 0) FROM post_stats) AS views,
                (SELECT count(*) FROM follows) AS follows,
                (SELECT count(*) FROM comment_likes) AS comment_likes`,
      ),
      // Removed content that the cleanup deletes for good within 3 days: last chance
      // to put it back.
      pool.query<CountRow>(
        `SELECT (SELECT count(*) FROM posts
                  WHERE removed_at <= now() - make_interval(days => $1) AND NOT removed_automatically) +
                (SELECT count(*) FROM comments
                  WHERE removed_at <= now() - make_interval(days => $1) AND NOT removed_automatically) +
                (SELECT count(*) FROM opportunities WHERE removed_at <= now() - make_interval(days => $1)) +
                (SELECT count(*) FROM app_updates WHERE removed_at <= now() - make_interval(days => $1))
                AS deleting_soon`,
        [REMOVED_CONTENT_RETENTION_DAYS - 3],
      ),
      // Days in UTC, oldest first, today included, days with no signup as 0.
      pool.query<{ date: string; count: string }>(
        `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                count(u.id) AS count
           FROM generate_series(
                  (now() AT TIME ZONE 'UTC')::date - ($1::integer - 1),
                  (now() AT TIME ZONE 'UTC')::date,
                  interval '1 day'
                ) AS d(day)
           LEFT JOIN users u
             ON (u.created_at AT TIME ZONE 'UTC')::date = d.day::date
          GROUP BY d.day
          ORDER BY d.day`,
        [DASHBOARD_SIGNUP_DAYS],
      ),
      // Open reports of every kind, by kind.
      pool.query<{ target_type: string; targets: string; reports: string }>(
        `SELECT target_type, count(DISTINCT target_id) AS targets, count(*) AS reports
           FROM (
             SELECT target_type, target_id FROM content_reports WHERE status = 'open'
             UNION ALL
             SELECT 'opportunity', opportunity_id FROM opportunity_reports WHERE status = 'open'
           ) AS r
          GROUP BY target_type`,
      ),
      pool.query<CountRow>(
        `SELECT (SELECT count(*) FROM posts WHERE removed_automatically) +
                (SELECT count(*) FROM comments WHERE removed_automatically) AS hidden,
                (SELECT count(*) FROM user_appeals WHERE status = 'pending') AS pending_appeals,
                (SELECT count(*) FROM user_appeals
                  WHERE status = 'approved' AND decided_at > now() - interval '30 days') AS approved_30,
                (SELECT count(*) FROM user_appeals
                  WHERE status = 'rejected' AND decided_at > now() - interval '30 days') AS rejected_30`,
      ),
      // Bug and security reports waiting for the team.
      pool.query<CountRow>(
        `SELECT count(*) FILTER (WHERE status = 'open') AS open,
                count(*) FILTER (WHERE status = 'triaged') AS triaged,
                count(*) FILTER (WHERE status IN ('open', 'triaged') AND type = 'vulnerability') AS open_vulnerabilities,
                count(*) FILTER (WHERE status IN ('open', 'triaged') AND severity = 'critical') AS open_critical
           FROM issue_reports`,
      ),
      // The site switches (Settings), so the dashboard says when something is off.
      pool.query<{ maintenance_enabled: boolean; registrations_open: boolean; announcement_live: boolean }>(
        `SELECT maintenance_enabled,
                registrations_open,
                (announcement_message IS NOT NULL
                  AND (announcement_ends_at IS NULL OR announcement_ends_at > now())) AS announcement_live
           FROM site_settings
          WHERE singleton`,
      ),
    ]);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_DASHBOARD] Reading the dashboard numbers failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const users = results[0].rows[0] ?? {};
  const roles = results[1].rows;
  const posts = results[2].rows[0] ?? {};
  const categories = results[3].rows;
  const comments = results[4].rows[0] ?? {};
  const opportunities = results[5].rows[0] ?? {};
  const reports = results[6].rows[0] ?? {};
  const updates = results[7].rows[0] ?? {};
  const engagement = results[8].rows[0] ?? {};
  const deletingSoon = results[9].rows[0] ?? {};
  const signups = results[10].rows;
  const reportTypes = results[11].rows;
  const moderationQueue = results[12].rows[0] ?? {};
  const issueCounts = results[13].rows[0] ?? {};
  const siteRow = results[14].rows[0];
  let siteMaintenanceEnabled = false;
  let siteRegistrationsOpen = true;
  let siteAnnouncementLive = false;
  if (siteRow !== undefined) {
    siteMaintenanceEnabled = siteRow.maintenance_enabled;
    siteRegistrationsOpen = siteRow.registrations_open;
    siteAnnouncementLive = siteRow.announcement_live;
  }

  const byRole: Record<string, number> = {
    user: 0,
    content_creator: 0,
    developer_admin: 0,
    developer_super_admin: 0,
  };
  for (const roleRow of roles) {
    byRole[roleRow.role] = Number(roleRow.count);
  }

  const byCategory: Record<string, number> = {};
  for (const categoryRow of categories) {
    byCategory[categoryRow.category] = Number(categoryRow.count);
  }

  const signupsByDay: { date: string; count: number }[] = [];
  for (const signupRow of signups) {
    signupsByDay.push({ date: signupRow.date, count: Number(signupRow.count) });
  }

  const openByType: Record<string, number> = { post: 0, comment: 0, user: 0, opportunity: 0 };
  let openTargets = 0;
  let openReports = 0;
  for (const typeRow of reportTypes) {
    openByType[typeRow.target_type] = Number(typeRow.reports);
    openTargets = openTargets + Number(typeRow.targets);
    openReports = openReports + Number(typeRow.reports);
  }

  let recent;
  try {
    recent = await listModerationActions(
      { action: null, targetType: null, targetId: null, actorId: null, subjectUserId: null },
      null,
      DASHBOARD_RECENT_ACTIONS,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_DASHBOARD] Reading the recent moderation actions failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let latestVersion = null;
  if (typeof updates["latest_version"] === "string") {
    latestVersion = updates["latest_version"];
  }

  return {
    users: {
      total: Number(users["total"] ?? 0),
      verified: Number(users["verified"] ?? 0),
      newLast7Days: Number(users["new_7"] ?? 0),
      newLast30Days: Number(users["new_30"] ?? 0),
      activeLast7Days: Number(users["active_7"] ?? 0),
      byRole: byRole,
      suspended: Number(users["suspended"] ?? 0),
      banned: Number(users["banned"] ?? 0),
      scheduledForDeletion: Number(users["scheduled"] ?? 0),
    },
    posts: {
      published: Number(posts["published"] ?? 0),
      drafts: Number(posts["drafts"] ?? 0),
      removed: Number(posts["removed"] ?? 0),
      newLast7Days: Number(posts["new_7"] ?? 0),
      byCategory: byCategory,
    },
    comments: {
      total: Number(comments["total"] ?? 0),
      newLast7Days: Number(comments["new_7"] ?? 0),
      removed: Number(comments["removed"] ?? 0),
    },
    opportunities: {
      open: Number(opportunities["open"] ?? 0),
      pending: Number(opportunities["pending"] ?? 0),
      held: Number(opportunities["held"] ?? 0),
      rejected: Number(opportunities["rejected"] ?? 0),
      closed: Number(opportunities["closed"] ?? 0),
      removed: Number(opportunities["removed"] ?? 0),
      openReports: Number(reports["open_reports"] ?? 0),
    },
    updates: {
      total: Number(updates["total"] ?? 0),
      removed: Number(updates["removed"] ?? 0),
      latestVersion: latestVersion,
    },
    engagement: {
      likes: Number(engagement["likes"] ?? 0),
      saves: Number(engagement["saves"] ?? 0),
      shares: Number(engagement["shares"] ?? 0),
      views: Number(engagement["views"] ?? 0),
      follows: Number(engagement["follows"] ?? 0),
      commentLikes: Number(engagement["comment_likes"] ?? 0),
    },
    reports: {
      openTargets: openTargets,
      openReports: openReports,
      openByType: openByType,
      hiddenByReports: Number(moderationQueue["hidden"] ?? 0),
    },
    issues: {
      open: Number(issueCounts["open"] ?? 0),
      triaged: Number(issueCounts["triaged"] ?? 0),
      openVulnerabilities: Number(issueCounts["open_vulnerabilities"] ?? 0),
      openCritical: Number(issueCounts["open_critical"] ?? 0),
    },
    site: {
      maintenanceEnabled: siteMaintenanceEnabled,
      registrationsOpen: siteRegistrationsOpen,
      announcementLive: siteAnnouncementLive,
    },
    appeals: {
      pending: Number(moderationQueue["pending_appeals"] ?? 0),
      approvedLast30Days: Number(moderationQueue["approved_30"] ?? 0),
      rejectedLast30Days: Number(moderationQueue["rejected_30"] ?? 0),
    },
    needsAttention: {
      opportunitiesToReview: Number(opportunities["pending"] ?? 0),
      opportunitiesHeldForReports: Number(opportunities["held"] ?? 0),
      openOpportunityReports: Number(reports["open_reports"] ?? 0),
      reportQueue: openTargets,
      contentHiddenByReports: Number(moderationQueue["hidden"] ?? 0),
      pendingAppeals: Number(moderationQueue["pending_appeals"] ?? 0),
      newIssueReports: Number(issueCounts["open"] ?? 0),
      openSecurityReports: Number(issueCounts["open_vulnerabilities"] ?? 0),
      removedContentDeletingSoon: Number(deletingSoon["deleting_soon"] ?? 0),
    },
    signupsByDay: signupsByDay,
    recentActions: recent.items,
    generatedAt: new Date().toISOString(),
  };
};
