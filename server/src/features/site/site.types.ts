// src/features/site/site.types.ts
//
// Site-wide settings (one row in site_settings), changed in /admin/settings:
//
//   Maintenance    The site turns read-only: anyone can still look around, log in and
//                  out, and secure their account, but every other change is refused with
//                  503 MAINTENANCE_MODE (see site.middleware.ts). Admins can still use
//                  everything. The website shows a banner.
//   Registrations  When closed, no new account can be made: POST /auth/register answers
//                  403 REGISTRATIONS_CLOSED and a Google/GitHub login that would create
//                  an account is sent back with ?oauthError=registrations_closed.
//                  Existing members log in as usual.
//   Announcement   One banner for everyone, until taken down or until its end date.
//
// GET /site gives everyone the current state (the website reads it on every page).

export const MAINTENANCE_MESSAGE_MAX_LENGTH = 300;
export const REGISTRATIONS_CLOSED_MESSAGE_MAX_LENGTH = 300;
export const ANNOUNCEMENT_MESSAGE_MAX_LENGTH = 500;
export const ANNOUNCEMENT_LINK_URL_MAX_LENGTH = 500;
export const ANNOUNCEMENT_LINK_LABEL_MAX_LENGTH = 40;
// An end date further away than this is a typo.
export const ANNOUNCEMENT_MAX_DAYS = 365;

export const ANNOUNCEMENT_TONES = ["info", "success", "warning"] as const;
export type AnnouncementTone = (typeof ANNOUNCEMENT_TONES)[number];

// Changes that still work for everyone during maintenance (paths under /api/v1).
// Logging in and out, and keeping an account safe (password, ending a session), must
// never be blocked: someone whose account is at risk can't wait for maintenance to end.
export const MAINTENANCE_ALLOWED_WRITES: readonly string[] = [
  "POST /auth/login",
  "POST /auth/refresh",
  "POST /auth/logout",
  "POST /auth/logout-all",
  "POST /auth/password/forgot",
  "POST /auth/password/reset",
  "POST /auth/password/change",
  // Keeping an account before its 30-day deletion deadline can't wait for maintenance to end.
  "POST /auth/account/restore",
  // Read-only check of ban/appeal state (uses POST only to keep the token out of URLs).
  "POST /appeals/status",
  // Only changes how the site looks for that member.
  "PUT /profile/theme",
  // Saying "stop emailing me" must always work, and Resend reports bounces at any time.
  "PATCH /email/preferences",
  "POST /email/unsubscribe",
  "POST /email/unsubscribe/one-click",
  "POST /email/webhooks/resend",
];
// DELETE /auth/sessions/:sessionId (end one session) is allowed too; it has an id in
// the path, so site.middleware.ts checks it by its start.
export const MAINTENANCE_ALLOWED_SESSION_PREFIX = "/auth/sessions/";

// What everyone sees (GET /site).
export type PublicSiteSettings = {
  maintenance: {
    enabled: boolean;
    // null = the website's standard text.
    message: string | null;
    startedAt: string | null;
  };
  registrations: {
    open: boolean;
    // Shown on the sign-up page while closed. null = the standard text.
    closedMessage: string | null;
  };
  // null when there is none, or its end date has passed.
  announcement: {
    message: string;
    tone: AnnouncementTone;
    link: { url: string; label: string } | null;
    // Browsers remember a closed banner by this time.
    publishedAt: string;
    endsAt: string | null;
  } | null;
};
