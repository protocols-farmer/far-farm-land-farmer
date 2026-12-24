// src/features/site/site.service.ts
// Reads the site settings for everyone (GET /site). Admins change them through
// admin.settings.service.ts.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import type { AnnouncementTone, PublicSiteSettings } from "./site.types.ts";

type PublicSiteSettingsRow = {
  maintenance_enabled: boolean;
  maintenance_message: string | null;
  maintenance_started_at: string | null;
  registrations_open: boolean;
  registrations_closed_message: string | null;
  announcement_live: boolean;
  announcement_message: string | null;
  announcement_tone: AnnouncementTone;
  announcement_link_url: string | null;
  announcement_link_label: string | null;
  announcement_published_at: string | null;
  announcement_ends_at: string | null;
};

// ===========================================================================
// GET /site
// ===========================================================================
export const getPublicSiteSettings = async (): Promise<PublicSiteSettings> => {
  let result;
  try {
    result = await pool.query<PublicSiteSettingsRow>(
      `SELECT maintenance_enabled,
              maintenance_message,
              to_char(maintenance_started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS maintenance_started_at,
              registrations_open,
              registrations_closed_message,
              (announcement_message IS NOT NULL
                AND (announcement_ends_at IS NULL OR announcement_ends_at > now())) AS announcement_live,
              announcement_message,
              announcement_tone,
              announcement_link_url,
              announcement_link_label,
              to_char(announcement_published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS announcement_published_at,
              to_char(announcement_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS announcement_ends_at
         FROM site_settings
        WHERE singleton`,
    );
  } catch (err) {
    process.stderr.write(`[SITE_SETTINGS_GET] Reading the site settings failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    // The migration inserts the row and nothing deletes it.
    const missing = new Error("The site_settings row is missing.");
    process.stderr.write(`[SITE_SETTINGS_GET] ${inspect(missing, { depth: null })}\n`);
    throw missing;
  }

  let announcement: PublicSiteSettings["announcement"] = null;
  if (row.announcement_live && row.announcement_message !== null && row.announcement_published_at !== null) {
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
    };
  }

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
  };
};
