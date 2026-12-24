// src/features/issues/issues.types.ts
//
// Bug and security reports ("issue reports"). Members with a verified email send them
// from /report-issue with up to 5 files; admins sort them in /admin/issue-reports.
//
// Files:
//   images (JPG, PNG, WebP; checked by their first bytes, never by the name) go to
//     Cloudinary as PRIVATE images: no public link exists. Admins open them through
//     GET /admin/issue-reports/:id/attachments/:attachmentId, which answers with a link
//     that expires after ISSUE_IMAGE_LINK_TTL_SECONDS.
//   text files (.txt, .log, .json; valid UTF-8, no NUL bytes) are kept in the database
//     and served by that same admin route, always as a download (never shown inline).
// Security reports often hold sensitive details: nothing about a report is public, and
// the reporter sees their own reports without the admins' internal notes.

export const ISSUE_TYPES = ["bug", "vulnerability"] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const ISSUE_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export const ISSUE_STATUSES = ["open", "triaged", "fixed", "dismissed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_TITLE_MIN_LENGTH = 5;
export const ISSUE_TITLE_MAX_LENGTH = 150;
export const ISSUE_DESCRIPTION_MIN_LENGTH = 20;
export const ISSUE_DESCRIPTION_MAX_LENGTH = 5000;
export const ISSUE_STEPS_MIN_LENGTH = 10;
export const ISSUE_STEPS_MAX_LENGTH = 5000;
export const ISSUE_USER_AGENT_MAX_LENGTH = 500;
export const ISSUE_NOTES_MAX_LENGTH = 5000;
export const ISSUE_REPLY_MAX_LENGTH = 2000;

// Multipart limits.
export const ISSUE_ATTACHMENTS_FIELD = "attachments";
export const ISSUE_ATTACHMENTS_MAX_COUNT = 5;
export const ISSUE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const ISSUE_TEXT_MAX_BYTES = 1024 * 1024;
// title, description, reproductionSteps, type, severity
export const ISSUE_FIELDS_MAX_COUNT = 5;
export const ISSUE_FIELD_MAX_BYTES = 64 * 1024;
export const ISSUE_FILE_NAME_MAX_LENGTH = 200;
// Text files are recognised by their name: .txt, .log or .json.
export const ISSUE_TEXT_EXTENSIONS: readonly string[] = [".txt", ".log", ".json"];

// Inside CLOUDINARY_FOLDER: far-farm-land/issue-reports/<random public id>, private.
export const ISSUE_IMAGES_SUBFOLDER = "issue-reports";
export const ISSUE_IMAGE_LINK_TTL_SECONDS = 600;

export const ISSUE_LIST_DEFAULT_LIMIT = 20;
export const ISSUE_LIST_MAX_LIMIT = 50;

export type AllowedIssueImageType = "image/jpeg" | "image/png" | "image/webp";

// A file after the controller checked it.
export type IncomingIssueAttachment =
  | { kind: "image"; fileName: string; contentType: AllowedIssueImageType; buffer: Buffer }
  | { kind: "text"; fileName: string; contentType: "text/plain" | "application/json"; text: string; sizeBytes: number };

export type NewIssueReportInput = {
  type: IssueType;
  severity: IssueSeverity;
  title: string;
  description: string;
  reproductionSteps: string | null;
  userAgent: string | null;
};

export type IssueAttachmentSummary = {
  id: string;
  kind: "image" | "text";
  fileName: string;
  sizeBytes: number;
};

// What the reporter sees of their own report.
export type MyIssueReport = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  description: string;
  reproductionSteps: string | null;
  attachments: IssueAttachmentSummary[];
  // The team's answer, once it is fixed or dismissed.
  reply: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IssueListCursor = { createdAt: string; id: string };

export type CreateIssueReportResult =
  | { outcome: "created"; report: MyIssueReport }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" }
  | { outcome: "reporter_not_found" };
