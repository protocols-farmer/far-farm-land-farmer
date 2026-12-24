// src/features/admin/admin.settings.service.ts
//
// The site settings (maintenance, registrations, announcement) seen and changed by
// admins. Everyone else reads them through GET /site (site.service.ts).
//
// Who changes what:
//   - maintenance and registrations: only a developer_super_admin. They affect every
//     member at once.
//   - the announcement: any admin.
// A change that leaves everything as it was saves nothing and logs nothing. Every real
// change is one row in the moderation log (site.settings_update) with the values before
// and after, in the same transaction.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import type { UserRole } from "../auth/auth.types.ts";
import type { AnnouncementTone } from "../site/site.types.ts";
import { SUPER_ADMIN_ROLE } from "./admin.types.ts";
import type {
  AdminPerson,
  AdminSiteSettings,
  SiteSettingsChanges,
  UpdateSiteSettingsResult,
} from "./admin.types.ts";

type AdminSiteSettingsRow = {
  maintenance_enabled: boolean;
  maintenance_message: string | null;
  maintenance_started_at: string | null;
  registrations_open: boolean;
  registrations_closed_message: string | null;
  announcement_message: string | null;
  announcement_tone: AnnouncementTone;
  announcement_link_url: string | null;
  announcement_link_label: string | null;
  announcement_published_at: string | null;
  announcement_ends_at: string | null;
  announcement_live: boolean;
  updated_at: string;
  updated_by_id: string | null;
  updated_by_username: string | null;
  updated_by_display_name: string | null;
  updated_by_avatar_url: string | null;
};

// ===========================================================================
// GET /admin/settings
// ===========================================================================
export const getAdminSiteSettings = async (viewerRole: UserRole): Promise<AdminSiteSettings> => {
  let result;
  try {
    result = await pool.query<AdminSiteSettingsRow>(
      `SELECT s.maintenance_enabled,
              s.maintenance_message,
              to_char(s.maintenance_started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS maintenance_started_at,
              s.registrations_open,
              s.registrations_closed_message,
              s.announcement_message,
              s.announcement_tone,
              s.announcement_link_url,
              s.announcement_link_label,
              to_char(s.announcement_published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS announcement_published_at,
              to_char(s.announcement_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS announcement_ends_at,
              (s.announcement_message IS NOT NULL
                AND (s.announcement_ends_at IS NULL OR s.announcement_ends_at > now())) AS announcement_live,
              to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              ub.id AS updated_by_id,
              ub.username AS updated_by_username,
              ub.display_name AS updated_by_display_name,
              ub.avatar_url AS updated_by_avatar_url
         FROM site_settings s
         LEFT JOIN users ub ON ub.id = s.updated_by
        WHERE s.singleton`,
    );
  } catch (err) {
    process.stderr.write(`[ADMIN_SETTINGS_GET] Reading the site settings failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    // The migration inserts the row and nothing deletes it.
    const missing = new Error("The site_settings row is missing.");
    process.stderr.write(`[ADMIN_SETTINGS_GET] ${inspect(missing, { depth: null })}\n`);
    throw missing;
  }

  let announcement: AdminSiteSettings["announcement"] = null;
  if (row.announcement_message !== null && row.announcement_published_at !== null) {
    let link = null;
    if (row.announcement_link_url !== null && row.announcement_link_label !== null) {
      link = { url: row.announcement_link_url, label: row.announcement_link_label };
    }
    announcement = {
      message: row.announcement_message,
      tone: row.announcement_tone,
      link: link,
      publishedAt: row.announcement_published_at,
      endsAt: row.announcement_ends_at,
      live: row.announcement_live,
    };
  }

  let updatedBy: AdminPerson | null = null;
  if (row.updated_by_id !== null && row.updated_by_username !== null && row.updated_by_display_name !== null) {
    updatedBy = {
      id: row.updated_by_id,
      username: row.updated_by_username,
      displayName: row.updated_by_display_name,
      avatarUrl: row.updated_by_avatar_url,
    };
  }

  const isSuperAdmin = viewerRole === SUPER_ADMIN_ROLE;

  return {
    maintenance: {
      enabled: row.maintenance_enabled,
      message: row.maintenance_message,
      startedAt: row.maintenance_started_at,
    },
    registrations: {
      open: row.registrations_open,
      closedMessage: row.registrations_closed_message,
    },
    announcement: announcement,
    updatedAt: row.updated_at,
    updatedBy: updatedBy,
    viewerCan: {
      changeMaintenance: isSuperAdmin,
      changeRegistrations: isSuperAdmin,
      changeAnnouncement: true,
    },
  };
};

// ===========================================================================
// PATCH /admin/settings
// ===========================================================================

type LockedSiteSettingsRow = {
  id: string;
  maintenance_enabled: boolean;
  maintenance_message: string | null;
  registrations_open: boolean;
  registrations_closed_message: string | null;
  announcement_message: string | null;
  announcement_tone: AnnouncementTone;
  announcement_link_url: string | null;
  announcement_link_label: string | null;
  announcement_ends_at: Date | null;
};

export const updateSiteSettings = async (
  actorId: string,
  actorRole: UserRole,
  changes: SiteSettingsChanges,
): Promise<UpdateSiteSettingsResult> => {
  // Maintenance and registrations: super admins only. Checked before anything is read,
  // so a refused request changes nothing at all (not even the announcement in it).
  const touchesSiteSwitches =
    changes.maintenanceEnabled !== undefined ||
    changes.maintenanceMessage !== undefined ||
    changes.registrationsOpen !== undefined ||
    changes.registrationsClosedMessage !== undefined;
  if (touchesSiteSwitches && actorRole !== SUPER_ADMIN_ROLE) {
    return { outcome: "super_admin_required" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_SETTINGS_UPDATE] Getting a database connection to change the site settings (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const changed: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<LockedSiteSettingsRow>(
        `SELECT id,
                maintenance_enabled,
                maintenance_message,
                registrations_open,
                registrations_closed_message,
                announcement_message,
                announcement_tone,
                announcement_link_url,
                announcement_link_label,
                announcement_ends_at
           FROM site_settings
          WHERE singleton
            FOR UPDATE`,
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        throw new Error("The site_settings row is missing.");
      }

      // --- The new values: what was sent, otherwise what is there. ----------------
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};

      let maintenanceEnabled = lockedRow.maintenance_enabled;
      if (changes.maintenanceEnabled !== undefined && changes.maintenanceEnabled !== lockedRow.maintenance_enabled) {
        maintenanceEnabled = changes.maintenanceEnabled;
        changed.push("maintenanceEnabled");
        before["maintenanceEnabled"] = lockedRow.maintenance_enabled;
        after["maintenanceEnabled"] = changes.maintenanceEnabled;
      }

      let maintenanceMessage = lockedRow.maintenance_message;
      if (changes.maintenanceMessage !== undefined && changes.maintenanceMessage !== lockedRow.maintenance_message) {
        maintenanceMessage = changes.maintenanceMessage;
        changed.push("maintenanceMessage");
        before["maintenanceMessage"] = lockedRow.maintenance_message;
        after["maintenanceMessage"] = changes.maintenanceMessage;
      }

      let registrationsOpen = lockedRow.registrations_open;
      if (changes.registrationsOpen !== undefined && changes.registrationsOpen !== lockedRow.registrations_open) {
        registrationsOpen = changes.registrationsOpen;
        changed.push("registrationsOpen");
        before["registrationsOpen"] = lockedRow.registrations_open;
        after["registrationsOpen"] = changes.registrationsOpen;
      }

      let registrationsClosedMessage = lockedRow.registrations_closed_message;
      if (
        changes.registrationsClosedMessage !== undefined &&
        changes.registrationsClosedMessage !== lockedRow.registrations_closed_message
      ) {
        registrationsClosedMessage = changes.registrationsClosedMessage;
        changed.push("registrationsClosedMessage");
        before["registrationsClosedMessage"] = lockedRow.registrations_closed_message;
        after["registrationsClosedMessage"] = changes.registrationsClosedMessage;
      }

      // The announcement changes as a whole. Sending the very same one again changes
      // nothing (and doesn't show it again to people who closed it).
      let announcementMessage = lockedRow.announcement_message;
      let announcementTone = lockedRow.announcement_tone;
      let announcementLinkUrl = lockedRow.announcement_link_url;
      let announcementLinkLabel = lockedRow.announcement_link_label;
      let announcementEndsAt = lockedRow.announcement_ends_at;
      let announcementPublishedNow = false;

      const oldAnnouncement = {
        message: lockedRow.announcement_message,
        tone: lockedRow.announcement_tone,
        linkUrl: lockedRow.announcement_link_url,
        linkLabel: lockedRow.announcement_link_label,
        endsAt: lockedRow.announcement_ends_at === null ? null : lockedRow.announcement_ends_at.toISOString(),
      };

      if (changes.announcement === null) {
        if (lockedRow.announcement_message !== null) {
          announcementMessage = null;
          announcementTone = "info";
          announcementLinkUrl = null;
          announcementLinkLabel = null;
          announcementEndsAt = null;
          changed.push("announcement");
          before["announcement"] = oldAnnouncement;
          after["announcement"] = null;
        }
      } else if (changes.announcement !== undefined) {
        const wanted = changes.announcement;
        let sameEnd = false;
        if (wanted.endsAt === null && lockedRow.announcement_ends_at === null) {
          sameEnd = true;
        }
        if (
          wanted.endsAt !== null &&
          lockedRow.announcement_ends_at !== null &&
          wanted.endsAt.getTime() === lockedRow.announcement_ends_at.getTime()
        ) {
          sameEnd = true;
        }
        const isSame =
          wanted.message === lockedRow.announcement_message &&
          wanted.tone === lockedRow.announcement_tone &&
          wanted.linkUrl === lockedRow.announcement_link_url &&
          wanted.linkLabel === lockedRow.announcement_link_label &&
          sameEnd;
        if (!isSame) {
          announcementMessage = wanted.message;
          announcementTone = wanted.tone;
          announcementLinkUrl = wanted.linkUrl;
          announcementLinkLabel = wanted.linkLabel;
          announcementEndsAt = wanted.endsAt;
          announcementPublishedNow = true;
          changed.push("announcement");
          if (lockedRow.announcement_message === null) {
            before["announcement"] = null;
          } else {
            before["announcement"] = oldAnnouncement;
          }
          after["announcement"] = {
            message: wanted.message,
            tone: wanted.tone,
            linkUrl: wanted.linkUrl,
            linkLabel: wanted.linkLabel,
            endsAt: wanted.endsAt === null ? null : wanted.endsAt.toISOString(),
          };
        }
      }

      if (changed.length === 0) {
        await client.query("ROLLBACK");
      } else {
        await client.query(
          `UPDATE site_settings
              SET maintenance_enabled = $1,
                  maintenance_message = $2,
                  -- Keeps the first time it was switched on while it stays on.
                  maintenance_started_at = CASE WHEN $1 THEN COALESCE(maintenance_started_at, now()) ELSE NULL END,
                  registrations_open = $3,
                  registrations_closed_message = $4,
                  announcement_message = $5,
                  announcement_tone = $6,
                  announcement_link_url = $7,
                  announcement_link_label = $8,
                  announcement_ends_at = $9,
                  announcement_published_at = CASE
                    WHEN $5::text IS NULL THEN NULL
                    WHEN $10 THEN now()
                    ELSE announcement_published_at
                  END,
                  updated_by = $11,
                  updated_at = now()
            WHERE id = $12`,
          [
            maintenanceEnabled,
            maintenanceMessage,
            registrationsOpen,
            registrationsClosedMessage,
            announcementMessage,
            announcementTone,
            announcementLinkUrl,
            announcementLinkLabel,
            announcementEndsAt,
            announcementPublishedNow,
            actorId,
            lockedRow.id,
          ],
        );

        const details = JSON.stringify({ changed: changed, before: before, after: after });
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'site.settings_update', 'site', $3,
                  NULL, NULL, NULL, $4::jsonb
             FROM users a
            WHERE a.id = $1`,
          [actorId, actorRole, lockedRow.id, details],
        );

        await client.query("COMMIT");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_SETTINGS_UPDATE] Changing the site settings (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[ADMIN_SETTINGS_UPDATE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (changed.length > 0) {
    process.stdout.write(
      `[ADMIN_SETTINGS_UPDATE] Admin ${actorId} (${actorRole}) changed the site settings: ${changed.join(", ")}.\n`,
    );
  }

  let settings;
  try {
    settings = await getAdminSiteSettings(actorRole);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_SETTINGS_UPDATE] Reading the site settings after the change failed (the change is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return { outcome: "done", settings: settings, changed: changed };
};
