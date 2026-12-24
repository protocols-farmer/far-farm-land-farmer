// src/features/admin/admin.schema.ts
import { z } from "zod";
import { USER_ROLES } from "../auth/auth.types.ts";
import { POST_CATEGORIES } from "../posts/posts.types.ts";
import { EMPLOYMENT_TYPES, WORK_MODES } from "../opportunities/opportunities.types.ts";
import { UPDATE_CATEGORIES } from "../updates/updates.types.ts";
import { CONTENT_REPORT_REASONS } from "../reports/reports.types.ts";
import { REPORT_REASONS } from "../opportunities/opportunities.types.ts";
import {
  ANNOUNCEMENT_LINK_LABEL_MAX_LENGTH,
  ANNOUNCEMENT_LINK_URL_MAX_LENGTH,
  ANNOUNCEMENT_MESSAGE_MAX_LENGTH,
  ANNOUNCEMENT_TONES,
  MAINTENANCE_MESSAGE_MAX_LENGTH,
  REGISTRATIONS_CLOSED_MESSAGE_MAX_LENGTH,
} from "../site/site.types.ts";
import {
  ISSUE_NOTES_MAX_LENGTH,
  ISSUE_REPLY_MAX_LENGTH,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  ISSUE_TYPES,
} from "../issues/issues.types.ts";
import {
  ADMIN_CONTENT_STATES,
  ADMIN_REPORT_DECISIONS,
  ADMIN_REPORT_TARGET_TYPES,
  APPEAL_STATUSES,
  ADMIN_LIST_DEFAULT_LIMIT,
  ADMIN_LIST_MAX_LIMIT,
  ADMIN_OPPORTUNITY_STATUSES,
  ADMIN_SEARCH_MAX_LENGTH,
  ADMIN_USER_SORTS,
  ADMIN_USER_STATUSES,
  MODERATION_ACTIONS,
  MODERATION_TARGET_TYPES,
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  ROLES_A_SUPER_ADMIN_CAN_GRANT,
  SUSPENSION_MAX_DAYS,
  SUSPENSION_MIN_DAYS,
} from "./admin.types.ts";

export const adminIdSchema = z.uuid({ error: "That link isn't valid." });

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

// The reason for an action that affects someone. One or more lines, spaces at both
// ends dropped. It is emailed to the person and kept in the moderation log, so a NUL
// character (which Postgres text can't store) or other control characters are refused.
const reasonSchema = z
  .string({ error: "Please write a reason." })
  .trim()
  .min(REASON_MIN_LENGTH, { error: `The reason needs at least ${REASON_MIN_LENGTH} characters.` })
  .max(REASON_MAX_LENGTH, { error: `The reason can be at most ${REASON_MAX_LENGTH} characters.` })
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
    error: "The reason contains a character we can't save.",
  });

// Search text: trimmed, empty means no search.
const searchSchema = z
  .string()
  .trim()
  .max(ADMIN_SEARCH_MAX_LENGTH, { error: `The search can be at most ${ADMIN_SEARCH_MAX_LENGTH} characters.` })
  .transform((value) => (value === "" ? undefined : value))
  .optional();

const cursorTextSchema = z.string().max(500, { error: "That page link isn't valid." }).optional();

const limitSchema = z.coerce
  .number({ error: "limit must be a number." })
  .int({ error: "limit must be a whole number." })
  .min(1, { error: "limit must be at least 1." })
  .max(ADMIN_LIST_MAX_LIMIT, { error: `limit can be at most ${ADMIN_LIST_MAX_LIMIT}.` })
  .default(ADMIN_LIST_DEFAULT_LIMIT);

// The decoded cursor of every admin list. Written by the server, but it comes back
// from the client.
export const adminListCursorSchema = z.strictObject({
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.uuid(),
});

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

// GET /admin/users
export const adminUserListQuerySchema = z.strictObject({
  q: searchSchema,
  role: z.enum(USER_ROLES, { error: "Please choose a valid role." }).optional(),
  status: z.enum(ADMIN_USER_STATUSES, { error: "Please choose a valid status." }).optional(),
  verified: z.enum(["true", "false"], { error: "verified must be true or false." }).optional(),
  sort: z.enum(ADMIN_USER_SORTS, { error: "Please choose a valid order." }).default("newest"),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// POST /admin/users/:userId/suspend
export const suspendBodySchema = z.strictObject({
  reason: reasonSchema,
  durationDays: z
    .number({ error: "Please choose how many days." })
    .int({ error: "Please choose a whole number of days." })
    .min(SUSPENSION_MIN_DAYS, { error: `A suspension lasts at least ${SUSPENSION_MIN_DAYS} day.` })
    .max(SUSPENSION_MAX_DAYS, {
      error: `A suspension lasts at most ${SUSPENSION_MAX_DAYS} days. For longer, ban the account.`,
    }),
});

// POST /admin/users/:userId/ban, /unban, /logout-all
export const reasonBodySchema = z.strictObject({
  reason: reasonSchema,
});

// PATCH /admin/users/:userId/role
export const changeRoleBodySchema = z.strictObject({
  role: z.enum(ROLES_A_SUPER_ADMIN_CAN_GRANT as [string, ...string[]], {
    error: "Please choose user, content_creator or developer_admin.",
  }),
  reason: reasonSchema,
});

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const stateSchema = z.enum(ADMIN_CONTENT_STATES, { error: "Please choose visible, removed or all." }).default("all");

// GET /admin/posts
export const adminPostListQuerySchema = z.strictObject({
  q: searchSchema,
  state: stateSchema,
  category: z.enum(POST_CATEGORIES, { error: "Please choose a valid category." }).optional(),
  authorId: z.uuid({ error: "That author link isn't valid." }).optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// GET /admin/comments
export const adminCommentListQuerySchema = z.strictObject({
  q: searchSchema,
  state: stateSchema,
  postId: z.uuid({ error: "That post link isn't valid." }).optional(),
  authorId: z.uuid({ error: "That author link isn't valid." }).optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// GET /admin/opportunities
export const adminOpportunityListQuerySchema = z.strictObject({
  q: searchSchema,
  state: stateSchema,
  status: z.enum(ADMIN_OPPORTUNITY_STATUSES, { error: "Please choose a valid status." }).optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES, { error: "Please choose a valid type of work." }).optional(),
  workMode: z.enum(WORK_MODES, { error: "Please choose a valid place of work." }).optional(),
  reported: z.enum(["true"], { error: "reported can only be true." }).optional(),
  posterId: z.uuid({ error: "That poster link isn't valid." }).optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// GET /admin/updates
export const adminUpdateListQuerySchema = z.strictObject({
  q: searchSchema,
  state: stateSchema,
  category: z.enum(UPDATE_CATEGORIES, { error: "Please choose a valid category." }).optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// POST /admin/<content>/:id/remove
export const removeBodySchema = z.strictObject({
  reason: reasonSchema,
});

// POST /admin/<content>/:id/restore. The reason is optional here: putting something
// back hurts nobody, but a note helps the next admin reading the log.
export const restoreBodySchema = z.strictObject({
  reason: reasonSchema.optional(),
});

// ---------------------------------------------------------------------------
// Moderation log
// ---------------------------------------------------------------------------

// GET /admin/actions
export const moderationLogQuerySchema = z.strictObject({
  action: z.enum(MODERATION_ACTIONS, { error: "Please choose a valid action." }).optional(),
  targetType: z.enum(MODERATION_TARGET_TYPES, { error: "Please choose a valid kind of target." }).optional(),
  targetId: z.uuid({ error: "That target link isn't valid." }).optional(),
  actorId: z.uuid({ error: "That admin link isn't valid." }).optional(),
  subjectUserId: z.uuid({ error: "That member link isn't valid." }).optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

// Every reason a report can have: posts / comments / profiles and opportunities.
const ALL_REPORT_REASONS: string[] = [];
for (const reason of CONTENT_REPORT_REASONS) {
  ALL_REPORT_REASONS.push(reason);
}
for (const reason of REPORT_REASONS) {
  if (!ALL_REPORT_REASONS.includes(reason)) {
    ALL_REPORT_REASONS.push(reason);
  }
}

// GET /admin/reports
export const adminReportQueueQuerySchema = z.strictObject({
  targetType: z
    .enum(ADMIN_REPORT_TARGET_TYPES, { error: "Please choose post, comment, user or opportunity." })
    .optional(),
  reason: z
    .string()
    .refine((value) => ALL_REPORT_REASONS.includes(value), { error: "Please choose a valid reason." })
    .optional(),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

export const adminReportTargetTypeSchema = z.enum(ADMIN_REPORT_TARGET_TYPES);

// POST /admin/reports/:targetType/:targetId/resolve
export const resolveReportsBodySchema = z.strictObject({
  decision: z.enum(ADMIN_REPORT_DECISIONS, { error: "Please choose dismiss, remove or resolve." }),
  // Kept on every report, in the log, and (for "remove") emailed to the author.
  note: reasonSchema,
});

// ---------------------------------------------------------------------------
// Appeals
// ---------------------------------------------------------------------------

// GET /admin/appeals
export const adminAppealListQuerySchema = z.strictObject({
  status: z
    .enum(APPEAL_STATUSES, { error: "Please choose pending, approved, rejected or closed." })
    .default("pending"),
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// POST /admin/appeals/:appealId/approve and /reject. Emailed to the member.
export const decideAppealBodySchema = z.strictObject({
  note: reasonSchema,
});

// ---------------------------------------------------------------------------
// Site settings
// ---------------------------------------------------------------------------

// Banner texts: one line (no line breaks or control characters), spaces at both ends
// dropped. "" or null means "use the standard text".
const maintenanceMessageSchema = z
  .string({ error: "The message must be text." })
  .trim()
  .max(MAINTENANCE_MESSAGE_MAX_LENGTH, {
    error: `The message can be at most ${MAINTENANCE_MESSAGE_MAX_LENGTH} characters.`,
  })
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
    error: "The message must be one line, without special characters.",
  })
  .transform((value) => (value === "" ? null : value))
  .nullable();

const registrationsClosedMessageSchema = z
  .string({ error: "The message must be text." })
  .trim()
  .max(REGISTRATIONS_CLOSED_MESSAGE_MAX_LENGTH, {
    error: `The message can be at most ${REGISTRATIONS_CLOSED_MESSAGE_MAX_LENGTH} characters.`,
  })
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
    error: "The message must be one line, without special characters.",
  })
  .transform((value) => (value === "" ? null : value))
  .nullable();

const announcementSchema = z.strictObject({
  message: z
    .string({ error: "Please write the announcement." })
    .trim()
    .min(1, { error: "Please write the announcement." })
    .max(ANNOUNCEMENT_MESSAGE_MAX_LENGTH, {
      error: `The announcement can be at most ${ANNOUNCEMENT_MESSAGE_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
      error: "The announcement must be one line, without special characters.",
    }),
  tone: z.enum(ANNOUNCEMENT_TONES, { error: "Please choose info, success or warning." }).default("info"),
  // An optional link under the text: both or neither ("" counts as none).
  linkUrl: z
    .union([
      z.literal(""),
      z
        .url({ protocol: /^https$/, error: "Please enter a full link starting with https://" })
        .max(ANNOUNCEMENT_LINK_URL_MAX_LENGTH, { error: "That link is too long." }),
    ])
    .nullable()
    .optional(),
  linkLabel: z
    .string({ error: "The link text must be text." })
    .trim()
    .max(ANNOUNCEMENT_LINK_LABEL_MAX_LENGTH, {
      error: `The link text can be at most ${ANNOUNCEMENT_LINK_LABEL_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
      error: "The link text must be one line, without special characters.",
    })
    .nullable()
    .optional(),
  // When it stops showing. null or left out = until taken down. The range (in the
  // future, at most ANNOUNCEMENT_MAX_DAYS ahead) is checked in the controller.
  endsAt: z.iso.datetime({ offset: true, error: "Please choose a valid end date and time." }).nullable().optional(),
});

// PATCH /admin/settings. Only the fields sent change. "announcement": null takes it down.
export const updateSiteSettingsBodySchema = z
  .strictObject({
    maintenanceEnabled: z.boolean({ error: "maintenanceEnabled must be true or false." }).optional(),
    maintenanceMessage: maintenanceMessageSchema.optional(),
    registrationsOpen: z.boolean({ error: "registrationsOpen must be true or false." }).optional(),
    registrationsClosedMessage: registrationsClosedMessageSchema.optional(),
    announcement: announcementSchema.nullable().optional(),
  })
  .refine(
    (body) =>
      body.maintenanceEnabled !== undefined ||
      body.maintenanceMessage !== undefined ||
      body.registrationsOpen !== undefined ||
      body.registrationsClosedMessage !== undefined ||
      body.announcement !== undefined,
    { error: "Please change at least one setting." },
  );

// ---------------------------------------------------------------------------
// Issue reports
// ---------------------------------------------------------------------------

// GET /admin/issue-reports
export const adminIssueListQuerySchema = z.strictObject({
  status: z.enum(ISSUE_STATUSES, { error: "Please choose open, triaged, fixed or dismissed." }).optional(),
  type: z.enum(ISSUE_TYPES, { error: "Please choose bug or vulnerability." }).optional(),
  severity: z.enum(ISSUE_SEVERITIES, { error: "Please choose low, medium, high or critical." }).optional(),
  q: searchSchema,
  cursor: cursorTextSchema,
  limit: limitSchema,
});

// PATCH /admin/issue-reports/:issueId. "" clears the notes or the reply.
export const updateIssueReportBodySchema = z
  .strictObject({
    status: z.enum(ISSUE_STATUSES, { error: "Please choose open, triaged, fixed or dismissed." }).optional(),
    severity: z.enum(ISSUE_SEVERITIES, { error: "Please choose low, medium, high or critical." }).optional(),
    adminNotes: z
      .string({ error: "The notes must be text." })
      .trim()
      .max(ISSUE_NOTES_MAX_LENGTH, { error: `The notes can be at most ${ISSUE_NOTES_MAX_LENGTH} characters.` })
      .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
        error: "The notes contain a character we can't save.",
      })
      .transform((value) => (value === "" ? null : value))
      .optional(),
    // Sent to the reporter (email and their report page) with "fixed" or "dismissed".
    reply: z
      .string({ error: "The reply must be text." })
      .trim()
      .max(ISSUE_REPLY_MAX_LENGTH, { error: `The reply can be at most ${ISSUE_REPLY_MAX_LENGTH} characters.` })
      .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
        error: "The reply contains a character we can't save.",
      })
      .transform((value) => (value === "" ? null : value))
      .optional(),
  })
  .refine(
    (body) =>
      body.status !== undefined ||
      body.severity !== undefined ||
      body.adminNotes !== undefined ||
      body.reply !== undefined,
    { error: "Please change at least one thing." },
  );

// POST /admin/issue-reports/:issueId/delete
export const deleteIssueReportBodySchema = z.strictObject({
  reason: reasonSchema,
});
