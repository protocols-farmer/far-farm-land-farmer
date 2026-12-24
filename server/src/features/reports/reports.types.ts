// src/features/reports/reports.types.ts
//
// Members report posts, comments and profiles (opportunities have their own reports in
// features/opportunities). Admins handle every report in one queue: /admin/reports.

export const CONTENT_REPORT_TARGET_TYPES = ["post", "comment", "user"] as const;
export type ContentReportTargetType = (typeof CONTENT_REPORT_TARGET_TYPES)[number];

export const CONTENT_REPORT_REASONS = [
  "SCAM",
  "SPAM",
  "MISLEADING",
  "OFFENSIVE",
  "HARASSMENT",
  "IMPERSONATION",
  "OTHER",
] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number];

export const CONTENT_REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;
export type ContentReportStatus = (typeof CONTENT_REPORT_STATUSES)[number];

// This many OPEN reports from different members hide a post or comment until an admin
// looks at it (the same rule as opportunities). Content written by an admin is never
// hidden this way: a few accounts must not be able to silence the team. Profiles are
// never hidden automatically either: an admin decides.
export const CONTENT_REPORTS_TO_HIDE = 3;

// The removal reason stored when content is hidden this way (never shown publicly).
export const AUTOMATIC_HIDE_REASON = "Hidden automatically after several reports, waiting for a moderator.";

export const CONTENT_REPORT_DETAILS_MAX_LENGTH = 1000;
// "OTHER" needs a few words of explanation.
export const CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH = 10;

export type ReportContentResult =
  | { outcome: "reported"; hiddenForReview: boolean }
  | { outcome: "not_found" }
  | { outcome: "own_content" }
  | { outcome: "already_reported" };
