// src/features/admin/admin.types.ts
//
// The admin area: dashboard, members (suspend, ban, lift, role, log out), moderation of
// posts, comments, opportunities and updates (remove, put back), and the moderation log.
import type { UserRole } from "../auth/auth.types.ts";
import type { AnnouncementTone } from "../site/site.types.ts";
import type { IssueSeverity, IssueStatus, IssueType } from "../issues/issues.types.ts";

// ===========================================================================
// Who can do what
// ===========================================================================

// Can open the admin area at all (requireAdmin).
export const ADMIN_ROLES: readonly UserRole[] = ["developer_admin", "developer_super_admin"];

// Changes roles. Nobody changes their own role, and a super admin's role can't be
// changed through the API (only in the database), so there is always one left.
export const SUPER_ADMIN_ROLE: UserRole = "developer_super_admin";

// The roles a super admin can give. Making someone a super admin is done in the
// database on purpose: it is rare and must not be one click away.
export const ROLES_A_SUPER_ADMIN_CAN_GRANT: readonly UserRole[] = [
  "user",
  "content_creator",
  "developer_admin",
];

// Suspend, ban, lift, log out:
//   developer_admin        -> members and content creators only;
//   developer_super_admin  -> also developer_admin;
//   nobody                 -> themselves, or a super admin.
// (Checked in admin.users.service.ts.)

// ===========================================================================
// Limits
// ===========================================================================

// Removed content stays this many days (an admin can put it back), then the hourly
// cleanup deletes it for good.
export const REMOVED_CONTENT_RETENTION_DAYS = 30;

// A suspension lasts 1 to 365 days. Longer than a year is a ban.
export const SUSPENSION_MIN_DAYS = 1;
export const SUSPENSION_MAX_DAYS = 365;

// Reasons are shown to the person (email) and kept in the moderation log.
export const REASON_MIN_LENGTH = 3;
export const REASON_MAX_LENGTH = 1000;

// Admin lists.
export const ADMIN_LIST_DEFAULT_LIMIT = 25;
export const ADMIN_LIST_MAX_LIMIT = 100;
// Admin search text.
export const ADMIN_SEARCH_MAX_LENGTH = 100;

// Dashboard: how many days the signup chart covers, how many log lines it shows.
export const DASHBOARD_SIGNUP_DAYS = 30;
export const DASHBOARD_RECENT_ACTIONS = 10;

// The user detail page shows this many of the latest actions about them.
export const USER_DETAIL_RECENT_ACTIONS = 20;

// ===========================================================================
// Shared shapes
// ===========================================================================

export type AdminPerson = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

// Decoded page cursor (base64url JSON) of every admin list: newest first by a date,
// the id breaks ties.
export type AdminListCursor = {
  at: string;
  id: string;
};

export type AdminPage<T> = {
  items: T[];
  nextCursor: string | null;
};

// Removal facts, on every piece of content in the admin lists.
export type AdminRemoval = {
  removedAt: string;
  reason: string;
  // null when that admin's account no longer exists.
  removedBy: AdminPerson | null;
  // When the hourly cleanup deletes it for good. null when hidden automatically by
  // reports: that waits for an admin and is never deleted on its own.
  deleteAfter: string | null;
  // true = hidden automatically because several members reported it (posts and
  // comments only); removedBy is then null.
  automatic: boolean;
};

// ===========================================================================
// Members
// ===========================================================================

// active              -> can log in;
// suspended           -> banned until a date;
// banned              -> banned with no end;
// scheduled_deletion  -> the owner deleted it, in its 30-day grace period.
export const ADMIN_USER_STATUSES = ["active", "suspended", "banned", "scheduled_deletion"] as const;
export type AdminUserStatus = (typeof ADMIN_USER_STATUSES)[number];

export const ADMIN_USER_SORTS = ["newest", "oldest"] as const;
export type AdminUserSort = (typeof ADMIN_USER_SORTS)[number];

export type AdminUserRow = {
  id: string;
  username: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  role: UserRole;
  status: AdminUserStatus;
  // Set while suspended.
  bannedUntil: string | null;
  // Set while scheduled for deletion.
  deleteAfter: string | null;
  postsCount: number;
  commentsCount: number;
  followersCount: number;
  lastLoginAt: string | null;
  createdAt: string;
};

export type AdminSanction = {
  id: string;
  kind: "suspension" | "ban";
  reason: string;
  endsAt: string | null;
  // true while it applies right now.
  active: boolean;
  createdAt: string;
  createdBy: AdminPerson | null;
  liftedAt: string | null;
  liftedBy: AdminPerson | null;
  liftReason: string | null;
  // The member's appeal against it, if they sent one.
  appeal: { id: string; status: "pending" | "approved" | "rejected" | "closed"; createdAt: string } | null;
};

export type AdminUserDetail = {
  id: string;
  username: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  bannerUrl: string | null;
  bio: string | null;
  title: string | null;
  location: string | null;
  role: UserRole;
  status: AdminUserStatus;
  bannedUntil: string | null;
  banReason: string | null;
  deletionRequestedAt: string | null;
  deleteAfter: string | null;
  hasPassword: boolean;
  linkedProviders: string[];
  activeSessions: number;
  marketingOptIn: boolean;
  counts: {
    postsPublished: number;
    postsDrafts: number;
    postsRemoved: number;
    comments: number;
    commentsRemoved: number;
    opportunities: number;
    updates: number;
    followers: number;
    following: number;
    likesGiven: number;
    // Open reports about this member's profile.
    openReportsAboutThem: number;
  };
  lastLoginAt: string | null;
  createdAt: string;
  sanctions: AdminSanction[];
  recentActions: ModerationActionDto[];
  // What the viewing admin may do to this account (the API checks again).
  viewerCan: {
    suspend: boolean;
    ban: boolean;
    lift: boolean;
    logOut: boolean;
    changeRole: boolean;
  };
};

// ===========================================================================
// Content
// ===========================================================================

// visible -> public as usual; removed -> removed by a moderator, waiting to be put
// back or deleted for good; all -> both.
export const ADMIN_CONTENT_STATES = ["visible", "removed", "all"] as const;
export type AdminContentState = (typeof ADMIN_CONTENT_STATES)[number];

export type AdminPostRow = {
  id: string;
  title: string;
  description: string;
  category: string;
  coverUrl: string | null;
  author: AdminPerson | null;
  // The author is banned or suspended: the post is hidden from the public for now.
  authorHidden: boolean;
  likesCount: number;
  commentsCount: number;
  viewsCount: number;
  publishedAt: string;
  createdAt: string;
  removal: AdminRemoval | null;
};

export type AdminPostDetail = AdminPostRow & {
  content: string;
  externalLink: string | null;
  githubLink: string | null;
  tags: string[];
  images: { url: string; width: number; height: number }[];
  savesCount: number;
  sharesCount: number;
  updatedAt: string;
};

export type AdminCommentRow = {
  id: string;
  // The text is shown to admins even when removed: they need it to decide.
  text: string;
  post: { id: string; title: string; category: string };
  author: AdminPerson | null;
  authorHidden: boolean;
  parentId: string | null;
  depth: number;
  likesCount: number;
  repliesCount: number;
  editedAt: string | null;
  createdAt: string;
  removal: AdminRemoval | null;
};

export const ADMIN_OPPORTUNITY_STATUSES = ["pending", "published", "rejected", "closed", "held"] as const;
export type AdminOpportunityStatus = (typeof ADMIN_OPPORTUNITY_STATUSES)[number];

export type AdminOpportunityRow = {
  id: string;
  title: string;
  companyName: string;
  companyLogoUrl: string | null;
  location: string;
  employmentType: string;
  workMode: string;
  status: "pending" | "published" | "rejected";
  closed: boolean;
  heldForReports: boolean;
  openReportsCount: number;
  poster: AdminPerson | null;
  posterHidden: boolean;
  submittedAt: string;
  publishedAt: string | null;
  closesAt: string;
  createdAt: string;
  removal: AdminRemoval | null;
};

export type AdminOpportunityDetail = AdminOpportunityRow & {
  companyWebsite: string | null;
  summary: string;
  description: string;
  responsibilities: string[];
  qualifications: string[];
  applyUrl: string | null;
  applyEmail: string | null;
  salary: {
    min: number | null;
    max: number | null;
    currency: string | null;
    period: string | null;
  } | null;
  tags: string[];
  rejectionReason: string | null;
  reviewedAt: string | null;
  reviewedBy: AdminPerson | null;
  reports: {
    id: string;
    reason: string;
    details: string | null;
    status: "open" | "resolved" | "dismissed";
    reporter: AdminPerson | null;
    resolutionNote: string | null;
    resolvedAt: string | null;
    createdAt: string;
  }[];
};

export type AdminUpdateRow = {
  id: string;
  title: string;
  category: string;
  version: string | null;
  author: AdminPerson | null;
  publishedAt: string;
  editedAt: string | null;
  removal: AdminRemoval | null;
};

export type AdminUpdateDetail = AdminUpdateRow & {
  content: string;
};

// ===========================================================================
// Moderation log
// ===========================================================================

export const MODERATION_ACTIONS = [
  "user.suspend",
  "user.ban",
  "user.unban",
  "user.role_change",
  "user.logout_all",
  "post.remove",
  "post.restore",
  "post.delete",
  "comment.remove",
  "comment.restore",
  "comment.delete",
  "opportunity.remove",
  "opportunity.restore",
  "opportunity.delete",
  "opportunity.approve",
  "opportunity.reject",
  "opportunity.report_resolve",
  "update.remove",
  "update.restore",
  "update.delete",
  "report.dismiss",
  "report.resolve",
  "appeal.approve",
  "appeal.reject",
  "site.settings_update",
  "issue.update",
  "issue.delete",
] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const MODERATION_TARGET_TYPES = ["user", "post", "comment", "opportunity", "update", "site", "issue"] as const;
export type ModerationTargetType = (typeof MODERATION_TARGET_TYPES)[number];

export type ModerationActionDto = {
  id: string;
  action: ModerationAction;
  targetType: ModerationTargetType;
  targetId: string;
  // The admin. username is the one at the time; id is null if the account is gone.
  actor: { id: string | null; username: string; role: string };
  // The person it was about, if any.
  subject: { id: string | null; username: string | null } | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

// ===========================================================================
// Dashboard
// ===========================================================================

export type AdminDashboard = {
  users: {
    total: number;
    verified: number;
    newLast7Days: number;
    newLast30Days: number;
    activeLast7Days: number;
    byRole: Record<string, number>;
    suspended: number;
    banned: number;
    scheduledForDeletion: number;
  };
  posts: {
    published: number;
    drafts: number;
    removed: number;
    newLast7Days: number;
    byCategory: Record<string, number>;
  };
  comments: {
    total: number;
    newLast7Days: number;
    removed: number;
  };
  opportunities: {
    open: number;
    pending: number;
    held: number;
    rejected: number;
    closed: number;
    removed: number;
    openReports: number;
  };
  updates: {
    total: number;
    removed: number;
    latestVersion: string | null;
  };
  engagement: {
    likes: number;
    saves: number;
    shares: number;
    views: number;
    follows: number;
    commentLikes: number;
  };
  // Every open report (posts, comments, profiles, opportunities).
  reports: {
    // Things with at least one open report (what the queue lists).
    openTargets: number;
    openReports: number;
    openByType: Record<string, number>;
    // Posts and comments hidden automatically, waiting for a decision.
    hiddenByReports: number;
  };
  // Bug and security reports.
  issues: {
    open: number;
    triaged: number;
    // Open or triaged security problems: the ones to look at first.
    openVulnerabilities: number;
    openCritical: number;
  };
  // The switches in Settings.
  site: {
    maintenanceEnabled: boolean;
    registrationsOpen: boolean;
    announcementLive: boolean;
  };
  appeals: {
    pending: number;
    approvedLast30Days: number;
    rejectedLast30Days: number;
  };
  // The admin's to-do list, with counts.
  needsAttention: {
    opportunitiesToReview: number;
    opportunitiesHeldForReports: number;
    openOpportunityReports: number;
    reportQueue: number;
    contentHiddenByReports: number;
    pendingAppeals: number;
    newIssueReports: number;
    openSecurityReports: number;
    removedContentDeletingSoon: number;
  };
  // One entry per day, oldest first, days with no signup included (count 0).
  signupsByDay: { date: string; count: number }[];
  recentActions: ModerationActionDto[];
  generatedAt: string;
};

// ===========================================================================
// Service results
// ===========================================================================

export type SanctionResult =
  | { outcome: "done"; user: AdminUserDetail }
  | { outcome: "not_found" }
  | { outcome: "self" }
  | { outcome: "forbidden_target" }
  | { outcome: "already_banned" };

export type LiftSanctionResult =
  | { outcome: "done"; user: AdminUserDetail }
  | { outcome: "not_found" }
  | { outcome: "self" }
  | { outcome: "forbidden_target" }
  | { outcome: "not_sanctioned" };

export type ChangeRoleResult =
  | { outcome: "done"; user: AdminUserDetail }
  | { outcome: "not_found" }
  | { outcome: "self" }
  | { outcome: "forbidden_target" }
  | { outcome: "same_role" };

export type AdminLogoutResult =
  | { outcome: "done"; sessionsEnded: number }
  | { outcome: "not_found" }
  | { outcome: "self" }
  | { outcome: "forbidden_target" };

// forbidden_target: a developer_admin acting on what a developer_super_admin wrote.
export type RemoveContentResult =
  | { outcome: "done"; removal: AdminRemoval }
  | { outcome: "not_found" }
  | { outcome: "forbidden_target" }
  | { outcome: "already_removed" };

export type RestoreContentResult =
  | { outcome: "done" }
  | { outcome: "not_found" }
  | { outcome: "forbidden_target" }
  | { outcome: "not_removed" };

// ===========================================================================
// Reports (one queue: posts, comments, profiles and opportunities)
// ===========================================================================

export const ADMIN_REPORT_TARGET_TYPES = ["post", "comment", "user", "opportunity"] as const;
export type AdminReportTargetType = (typeof ADMIN_REPORT_TARGET_TYPES)[number];

export const ADMIN_REPORT_DECISIONS = ["dismiss", "remove", "resolve"] as const;
export type AdminReportDecision = (typeof ADMIN_REPORT_DECISIONS)[number];

export type AdminReportTarget = {
  type: AdminReportTargetType;
  id: string;
  // false once it was deleted (its reports go with it, so rarely seen).
  exists: boolean;
  // Post / opportunity title, start of a comment, or a member's display name.
  label: string | null;
  // The author, poster, or the reported member themselves.
  owner: AdminPerson | null;
  // For a comment: the post it is on.
  post: { id: string; title: string } | null;
  // Hidden automatically by reports (post / comment), or held (opportunity).
  hiddenByReports: boolean;
  removedByModerator: boolean;
  // For a member: active, suspended, banned or scheduled_deletion.
  userStatus: string | null;
};

export type AdminReportGroup = {
  target: AdminReportTarget;
  openReportsCount: number;
  reportersCount: number;
  // Open reports by reason, e.g. { "SPAM": 2, "SCAM": 1 }.
  reasons: Record<string, number>;
  firstReportedAt: string;
  lastReportedAt: string;
};

export type AdminReportDetail = {
  target: AdminReportTarget;
  openReportsCount: number;
  // Newest first, open and closed.
  reports: {
    id: string;
    reason: string;
    details: string | null;
    status: "open" | "resolved" | "dismissed";
    reporter: AdminPerson | null;
    resolvedBy: AdminPerson | null;
    resolutionNote: string | null;
    resolvedAt: string | null;
    createdAt: string;
  }[];
};

// not_applicable: "remove" on a member (suspend or ban them instead).
// needs_decision: "resolve" while reports keep it hidden (dismiss or remove).
export type ResolveReportsResult =
  | { outcome: "done"; reportsClosed: number; hiddenLifted: boolean; removed: boolean }
  | { outcome: "not_found" }
  | { outcome: "no_open_reports" }
  | { outcome: "forbidden_target" }
  | { outcome: "self" }
  | { outcome: "not_applicable" }
  | { outcome: "needs_decision" };

// ===========================================================================
// Appeals (against a suspension or a ban)
// ===========================================================================

export const APPEAL_STATUSES = ["pending", "approved", "rejected", "closed"] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export type AdminAppeal = {
  id: string;
  status: AppealStatus;
  message: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  decidedBy: AdminPerson | null;
  // The member who appealed (null once their account is deleted: the appeal goes too).
  user: AdminPerson & { role: UserRole; email: string };
  sanction: {
    id: string;
    kind: "suspension" | "ban";
    reason: string;
    endsAt: string | null;
    // Still applies right now.
    active: boolean;
    createdAt: string;
    createdBy: AdminPerson | null;
  };
};

export type AdminAppealDetail = AdminAppeal & {
  // Earlier suspensions and bans of the same member, newest first (this one excluded).
  previousSanctionsCount: number;
  // May the viewing admin decide (the API checks again)? reason says why not.
  viewerCan: { decide: boolean; reason: string | null };
};

export type DecideAppealResult =
  | { outcome: "done"; appeal: AdminAppealDetail }
  | { outcome: "not_found" }
  | { outcome: "not_pending" }
  | { outcome: "sanction_ended" }
  | { outcome: "forbidden_target" }
  | { outcome: "own_decision" };

// ===========================================================================
// Site settings (maintenance, registrations, announcement)
// ===========================================================================
// Who changes what: maintenance and registrations affect everyone at once, so only a
// super admin switches them. Any admin can put up or take down the announcement.

export type AdminSiteSettings = {
  maintenance: {
    enabled: boolean;
    message: string | null;
    startedAt: string | null;
  };
  registrations: {
    open: boolean;
    closedMessage: string | null;
  };
  // Kept after its end date so the admin sees what was up; "live" says if it shows.
  announcement: {
    message: string;
    tone: AnnouncementTone;
    link: { url: string; label: string } | null;
    publishedAt: string;
    endsAt: string | null;
    live: boolean;
  } | null;
  updatedAt: string;
  updatedBy: AdminPerson | null;
  viewerCan: {
    changeMaintenance: boolean;
    changeRegistrations: boolean;
    changeAnnouncement: boolean;
  };
};

// PATCH /admin/settings, after validation. A field left out stays as it is.
export type SiteSettingsChanges = {
  maintenanceEnabled: boolean | undefined;
  maintenanceMessage: string | null | undefined;
  registrationsOpen: boolean | undefined;
  registrationsClosedMessage: string | null | undefined;
  // null = take the announcement down; an object = put this one up (replaces it whole).
  announcement:
    | {
        message: string;
        tone: AnnouncementTone;
        linkUrl: string | null;
        linkLabel: string | null;
        endsAt: Date | null;
      }
    | null
    | undefined;
};

export type UpdateSiteSettingsResult =
  | { outcome: "done"; settings: AdminSiteSettings; changed: string[] }
  | { outcome: "super_admin_required" };

// ===========================================================================
// Issue reports (bugs and security problems)
// ===========================================================================
// Any admin sorts them. Changing status / severity / notes is logged (issue.update);
// the notes themselves stay out of the log (they can hold security details), only the
// fact they changed. Marking one fixed or dismissed emails the reporter, with the reply
// if one is given. Deleting (spam, duplicates) needs a reason and is logged.

export type AdminIssueFilters = {
  status: IssueStatus | null;
  type: IssueType | null;
  severity: IssueSeverity | null;
  q: string | null;
};

export type AdminIssueReportRow = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  // null when the reporter deleted their account.
  reporter: AdminPerson | null;
  attachmentsCount: number;
  createdAt: string;
  updatedAt: string;
  handledAt: string | null;
};

export type AdminIssueAttachment = {
  id: string;
  kind: "image" | "text";
  fileName: string;
  contentType: string;
  sizeBytes: number;
  // GET this (with the admin's cookies) to open the file.
  path: string;
};

export type AdminIssueReportDetail = AdminIssueReportRow & {
  description: string;
  reproductionSteps: string | null;
  userAgent: string | null;
  adminNotes: string | null;
  reply: string | null;
  handledBy: AdminPerson | null;
  attachments: AdminIssueAttachment[];
};

// PATCH /admin/issue-reports/:issueId, after validation. Left out = unchanged.
export type IssueReportChanges = {
  status: IssueStatus | undefined;
  severity: IssueSeverity | undefined;
  // null clears.
  adminNotes: string | null | undefined;
  reply: string | null | undefined;
};

export type UpdateIssueReportResult =
  | { outcome: "done"; report: AdminIssueReportDetail; changed: string[] }
  | { outcome: "not_found" }
  // A reply goes with "fixed" or "dismissed": the reporter reads it with the outcome.
  | { outcome: "reply_needs_handled_status" };

export type DeleteIssueReportResult = { outcome: "deleted" } | { outcome: "not_found" };

export type IssueAttachmentFile =
  | { kind: "image"; url: string }
  | { kind: "text"; fileName: string; contentType: string; text: string };
