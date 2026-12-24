// src/lib/features/admin/adminQueries.ts
//
// TanStack Query hooks for the admin area (server/src/features/admin):
//   GET  /admin/dashboard                       counts and the to-do list
//   GET  /admin/actions                         the moderation log
//   GET  /admin/users, /admin/users/:id         members
//   POST /admin/users/:id/suspend|ban|unban|logout-all, PATCH /admin/users/:id/role
//   GET  /admin/posts|comments|opportunities|updates (+ /:id), POST .../:id/remove|restore
//   GET  /admin/reports, /admin/reports/:type/:id, POST .../resolve
//   GET  /admin/appeals, /admin/appeals/:id, POST .../approve|reject
// Issue reports live in features/issues/issueQueries.ts, site settings in
// features/site/siteQueries.ts.
//
// Everything sits under ["admin", ...], so logging out clears it (clearSignedInUser).
// The API checks every permission again; "viewerCan" only decides what buttons show.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import type { UserRole } from "@/lib/features/auth/authTypes";

// ---------------------------------------------------------------- who

/** May open the admin area. */
export const ADMIN_ROLES: readonly UserRole[] = ["developer_admin", "developer_super_admin"];
export const SUPER_ADMIN_ROLE: UserRole = "developer_super_admin";
/** The roles a super admin can give (a super admin is only made in the database). */
export const GRANTABLE_ROLES: readonly UserRole[] = ["user", "content_creator", "developer_admin"];

export const isAdminRole = (role: string | null | undefined) =>
  role === "developer_admin" || role === "developer_super_admin";

// ---------------------------------------------------------------- limits (admin.types.ts)

export const ADMIN_LIMITS = {
  reasonMin: 3,
  reasonMax: 1000,
  suspensionMinDays: 1,
  suspensionMaxDays: 365,
  searchMax: 100,
  removedRetentionDays: 30,
  pageSize: 25,
} as const;

// ---------------------------------------------------------------- shared shapes

export type AdminPerson = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type AdminRemoval = {
  removedAt: string;
  reason: string;
  /** null when that admin's account no longer exists, or when hidden automatically. */
  removedBy: AdminPerson | null;
  /** When it goes for good. null when hidden by reports (an admin decides). */
  deleteAfter: string | null;
  /** Hidden automatically because several members reported it. */
  automatic: boolean;
};

type Page<K extends string, T> = { [key in K]: T[] } & { nextCursor: string | null };

// ---------------------------------------------------------------- moderation log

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

export const MODERATION_TARGET_TYPES = [
  "user",
  "post",
  "comment",
  "opportunity",
  "update",
  "site",
  "issue",
] as const;
export type ModerationTargetType = (typeof MODERATION_TARGET_TYPES)[number];

export type ModerationActionEntry = {
  id: string;
  action: ModerationAction;
  targetType: ModerationTargetType;
  targetId: string;
  /** username is the one at the time; id is null once the account is gone. */
  actor: { id: string | null; username: string; role: string };
  subject: { id: string | null; username: string | null } | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

const ACTION_WORDS: Record<ModerationAction, string> = {
  "user.suspend": "suspended",
  "user.ban": "banned",
  "user.unban": "lifted the ban on",
  "user.role_change": "changed the role of",
  "user.logout_all": "logged out",
  "post.remove": "removed a post",
  "post.restore": "put back a post",
  "post.delete": "deleted a post for good",
  "comment.remove": "removed a comment",
  "comment.restore": "put back a comment",
  "comment.delete": "deleted a comment for good",
  "opportunity.remove": "removed an opportunity",
  "opportunity.restore": "put back an opportunity",
  "opportunity.delete": "deleted an opportunity for good",
  "opportunity.approve": "approved an opportunity",
  "opportunity.reject": "turned down an opportunity",
  "opportunity.report_resolve": "closed reports on an opportunity",
  "update.remove": "removed an update",
  "update.restore": "put back an update",
  "update.delete": "deleted an update for good",
  "report.dismiss": "dismissed reports",
  "report.resolve": "resolved reports",
  "appeal.approve": "approved an appeal of",
  "appeal.reject": "turned down an appeal of",
  "site.settings_update": "changed the site settings",
  "issue.update": "updated an issue report",
  "issue.delete": "deleted an issue report",
};

/** "@ana suspended @bob", "@ana removed a post". */
export const describeAction = (entry: ModerationActionEntry): string => {
  const words = ACTION_WORDS[entry.action] ?? entry.action;
  const who = `@${entry.actor.username}`;
  if (entry.action.startsWith("user.") || entry.action.startsWith("appeal.")) {
    const subject = entry.subject?.username ? `@${entry.subject.username}` : "a deleted account";
    return `${who} ${words} ${subject}`;
  }
  return `${who} ${words}`;
};

/** Where an admin can look at the thing an action was about, if it still has a page. */
export const actionTargetHref = (entry: ModerationActionEntry): string | null => {
  if (entry.action.endsWith(".delete")) return null;
  switch (entry.targetType) {
    case "user":
      return `/admin/users/${entry.targetId}`;
    case "post":
      return `/posts/${entry.targetId}`;
    case "issue":
      return `/admin/issues/${entry.targetId}`;
    case "site":
      return "/admin/settings";
    case "opportunity":
      return `/opportunities/${entry.targetId}`;
    case "update":
      return `/updates/${entry.targetId}`;
    default:
      return null;
  }
};

export type ModerationLogFilters = {
  action: ModerationAction | null;
  targetType: ModerationTargetType | null;
  targetId: string | null;
  subjectUserId: string | null;
};

// ---------------------------------------------------------------- dashboard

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
  comments: { total: number; newLast7Days: number; removed: number };
  opportunities: {
    open: number;
    pending: number;
    held: number;
    rejected: number;
    closed: number;
    removed: number;
    openReports: number;
  };
  updates: { total: number; removed: number; latestVersion: string | null };
  engagement: {
    likes: number;
    saves: number;
    shares: number;
    views: number;
    follows: number;
    commentLikes: number;
  };
  reports: {
    openTargets: number;
    openReports: number;
    openByType: Record<string, number>;
    hiddenByReports: number;
  };
  issues: { open: number; triaged: number; openVulnerabilities: number; openCritical: number };
  site: { maintenanceEnabled: boolean; registrationsOpen: boolean; announcementLive: boolean };
  appeals: { pending: number; approvedLast30Days: number; rejectedLast30Days: number };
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
  signupsByDay: { date: string; count: number }[];
  recentActions: ModerationActionEntry[];
  generatedAt: string;
};

// ---------------------------------------------------------------- members

export const ADMIN_USER_STATUSES = ["active", "suspended", "banned", "scheduled_deletion"] as const;
export type AdminUserStatus = (typeof ADMIN_USER_STATUSES)[number];

export type AdminUserRow = {
  id: string;
  username: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  role: UserRole;
  status: AdminUserStatus;
  bannedUntil: string | null;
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
  active: boolean;
  createdAt: string;
  createdBy: AdminPerson | null;
  liftedAt: string | null;
  liftedBy: AdminPerson | null;
  liftReason: string | null;
  appeal: { id: string; status: AppealStatus; createdAt: string } | null;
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
    openReportsAboutThem: number;
  };
  lastLoginAt: string | null;
  createdAt: string;
  sanctions: AdminSanction[];
  recentActions: ModerationActionEntry[];
  viewerCan: {
    suspend: boolean;
    ban: boolean;
    lift: boolean;
    logOut: boolean;
    changeRole: boolean;
  };
};

export type AdminUserFilters = {
  q: string;
  role: UserRole | null;
  status: AdminUserStatus | null;
  verified: "true" | "false" | null;
  sort: "newest" | "oldest";
};

// ---------------------------------------------------------------- content

export const ADMIN_CONTENT_STATES = ["all", "visible", "removed"] as const;
export type AdminContentState = (typeof ADMIN_CONTENT_STATES)[number];
export type AdminContentKind = "posts" | "comments" | "opportunities" | "updates";

export type AdminPostRow = {
  id: string;
  title: string;
  description: string;
  category: string;
  coverUrl: string | null;
  author: AdminPerson | null;
  /** The author is banned or suspended: hidden from the public for now. */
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

export type AdminContentRow = {
  posts: AdminPostRow;
  comments: AdminCommentRow;
  opportunities: AdminOpportunityRow;
  updates: AdminUpdateRow;
};

export type AdminContentFilters = {
  q: string;
  state: AdminContentState;
  /** posts and updates. */
  category: string | null;
  /** opportunities. */
  status: AdminOpportunityStatus | null;
  reported: boolean;
};

// ---------------------------------------------------------------- reports

export const ADMIN_REPORT_TARGET_TYPES = ["post", "comment", "user", "opportunity"] as const;
export type AdminReportTargetType = (typeof ADMIN_REPORT_TARGET_TYPES)[number];
export type AdminReportDecision = "dismiss" | "remove" | "resolve";

/** Every reason any report can have (posts/comments/profiles and opportunities). */
export const ALL_REPORT_REASONS = [
  "SCAM",
  "SPAM",
  "MISLEADING",
  "OFFENSIVE",
  "HARASSMENT",
  "IMPERSONATION",
  "EXPIRED",
  "DUPLICATE",
  "OTHER",
] as const;

export type AdminReportTarget = {
  type: AdminReportTargetType;
  id: string;
  exists: boolean;
  label: string | null;
  owner: AdminPerson | null;
  post: { id: string; title: string } | null;
  hiddenByReports: boolean;
  removedByModerator: boolean;
  userStatus: string | null;
};

export type AdminReportGroup = {
  target: AdminReportTarget;
  openReportsCount: number;
  reportersCount: number;
  reasons: Record<string, number>;
  firstReportedAt: string;
  lastReportedAt: string;
};

export type AdminReportDetail = {
  target: AdminReportTarget;
  openReportsCount: number;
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

export type ReportQueueFilters = {
  targetType: AdminReportTargetType | null;
  reason: string | null;
};

// ---------------------------------------------------------------- appeals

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
  user: AdminPerson & { role: UserRole; email: string };
  sanction: {
    id: string;
    kind: "suspension" | "ban";
    reason: string;
    endsAt: string | null;
    active: boolean;
    createdAt: string;
    createdBy: AdminPerson | null;
  };
};

export type AdminAppealDetail = AdminAppeal & {
  previousSanctionsCount: number;
  viewerCan: { decide: boolean; reason: string | null };
};

// ---------------------------------------------------------------- keys

export const adminKeys = {
  all: ["admin"] as const,
  dashboard: ["admin", "dashboard"] as const,
  log: (filters: ModerationLogFilters) => ["admin", "log", filters] as const,
  logs: ["admin", "log"] as const,
  users: ["admin", "users"] as const,
  userList: (filters: AdminUserFilters) => ["admin", "users", "list", filters] as const,
  user: (userId: string) => ["admin", "users", "detail", userId] as const,
  content: (kind: AdminContentKind) => ["admin", "content", kind] as const,
  contentList: (kind: AdminContentKind, filters: AdminContentFilters) =>
    ["admin", "content", kind, "list", filters] as const,
  post: (postId: string) => ["admin", "content", "posts", "detail", postId] as const,
  reports: ["admin", "reports"] as const,
  reportQueue: (filters: ReportQueueFilters) => ["admin", "reports", "queue", filters] as const,
  report: (type: AdminReportTargetType, id: string) => ["admin", "reports", "detail", type, id] as const,
  appeals: ["admin", "appeals"] as const,
  appealList: (status: AppealStatus) => ["admin", "appeals", "list", status] as const,
  appeal: (appealId: string) => ["admin", "appeals", "detail", appealId] as const,
};

// ---------------------------------------------------------------- reads

export const useAdminDashboard = (enabled = true) =>
  useQuery({
    queryKey: adminKeys.dashboard,
    queryFn: ({ signal }) =>
      apiRequest<{ dashboard: AdminDashboard }>("/admin/dashboard", { signal }).then(
        (data) => data.dashboard,
      ),
    enabled,
    // The to-do counts move while admins work.
    refetchInterval: 60_000,
  });

export const useModerationLog = (filters: ModerationLogFilters, enabled = true) =>
  useInfiniteQuery({
    queryKey: adminKeys.log(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.action) params.set("action", filters.action);
      if (filters.targetType) params.set("targetType", filters.targetType);
      if (filters.targetId) params.set("targetId", filters.targetId);
      if (filters.subjectUserId) params.set("subjectUserId", filters.subjectUserId);
      params.set("limit", String(ADMIN_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<Page<"actions", ModerationActionEntry>>(`/admin/actions?${params.toString()}`, {
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled,
  });

export const useAdminUsers = (filters: AdminUserFilters) =>
  useInfiniteQuery({
    queryKey: adminKeys.userList(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.q.trim() !== "") params.set("q", filters.q.trim());
      if (filters.role) params.set("role", filters.role);
      if (filters.status) params.set("status", filters.status);
      if (filters.verified) params.set("verified", filters.verified);
      params.set("sort", filters.sort);
      params.set("limit", String(ADMIN_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<Page<"users", AdminUserRow>>(`/admin/users?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const useAdminUser = (userId: string) =>
  useQuery({
    queryKey: adminKeys.user(userId),
    queryFn: ({ signal }) =>
      apiRequest<{ user: AdminUserDetail }>(`/admin/users/${userId}`, { signal }).then((data) => data.user),
  });

const CONTENT_RESPONSE_KEY: Record<AdminContentKind, string> = {
  posts: "posts",
  comments: "comments",
  opportunities: "opportunities",
  updates: "updates",
};

export const useAdminContent = <K extends AdminContentKind>(kind: K, filters: AdminContentFilters) =>
  useInfiniteQuery({
    queryKey: adminKeys.contentList(kind, filters),
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.q.trim() !== "") params.set("q", filters.q.trim());
      params.set("state", filters.state);
      if ((kind === "posts" || kind === "updates") && filters.category) params.set("category", filters.category);
      if (kind === "opportunities" && filters.status) params.set("status", filters.status);
      if (kind === "opportunities" && filters.reported) params.set("reported", "true");
      params.set("limit", String(ADMIN_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      const data = await apiRequest<Record<string, unknown> & { nextCursor: string | null }>(
        `/admin/${kind}?${params.toString()}`,
        { signal },
      );
      return {
        items: (data[CONTENT_RESPONSE_KEY[kind]] ?? []) as AdminContentRow[K][],
        nextCursor: data.nextCursor,
      };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const useAdminPost = (postId: string | null) =>
  useQuery({
    queryKey: adminKeys.post(postId ?? ""),
    queryFn: ({ signal }) =>
      apiRequest<{ post: AdminPostDetail }>(`/admin/posts/${postId}`, { signal }).then((data) => data.post),
    enabled: postId !== null,
  });

export const useReportQueue = (filters: ReportQueueFilters) =>
  useInfiniteQuery({
    queryKey: adminKeys.reportQueue(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.targetType) params.set("targetType", filters.targetType);
      if (filters.reason) params.set("reason", filters.reason);
      params.set("limit", String(ADMIN_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<Page<"reports", AdminReportGroup>>(`/admin/reports?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const useReportDetail = (target: { type: AdminReportTargetType; id: string } | null) =>
  useQuery({
    queryKey: adminKeys.report(target?.type ?? "post", target?.id ?? ""),
    queryFn: ({ signal }) =>
      apiRequest<AdminReportDetail>(`/admin/reports/${target!.type}/${target!.id}`, { signal }),
    enabled: target !== null,
  });

export const useAdminAppeals = (status: AppealStatus) =>
  useInfiniteQuery({
    queryKey: adminKeys.appealList(status),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      params.set("status", status);
      params.set("limit", String(ADMIN_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<Page<"appeals", AdminAppeal>>(`/admin/appeals?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const useAdminAppeal = (appealId: string) =>
  useQuery({
    queryKey: adminKeys.appeal(appealId),
    queryFn: ({ signal }) =>
      apiRequest<{ appeal: AdminAppealDetail }>(`/admin/appeals/${appealId}`, { signal }).then(
        (data) => data.appeal,
      ),
  });

// ---------------------------------------------------------------- writes: members

type UserActionInput =
  | { userId: string; action: "suspend"; reason: string; durationDays: number }
  | { userId: string; action: "ban"; reason: string }
  | { userId: string; action: "unban"; reason: string }
  | { userId: string; action: "role"; reason: string; role: UserRole };

export const useAdminUserAction = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UserActionInput) => {
      if (input.action === "role") {
        return apiRequest<{ user: AdminUserDetail }>(`/admin/users/${input.userId}/role`, {
          method: "PATCH",
          json: { role: input.role, reason: input.reason },
        });
      }
      const json =
        input.action === "suspend"
          ? { reason: input.reason, durationDays: input.durationDays }
          : { reason: input.reason };
      return apiRequest<{ user: AdminUserDetail }>(`/admin/users/${input.userId}/${input.action}`, {
        method: "POST",
        json,
      });
    },
    onSuccess: (data) => {
      queryClient.setQueryData(adminKeys.user(data.user.id), data.user);
      queryClient.invalidateQueries({ queryKey: adminKeys.users });
      queryClient.invalidateQueries({ queryKey: adminKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: adminKeys.logs });
      // A banned author's content is hidden: the content lists change too.
      queryClient.invalidateQueries({ queryKey: ["admin", "content"] });
    },
  });
};

export const useAdminLogOutUser = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      apiRequest<{ sessionsEnded: number }>(`/admin/users/${userId}/logout-all`, {
        method: "POST",
        json: { reason },
      }),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: adminKeys.user(userId) });
      queryClient.invalidateQueries({ queryKey: adminKeys.logs });
    },
  });
};

// ---------------------------------------------------------------- writes: content

export const useAdminContentAction = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      kind,
      id,
      action,
      reason,
    }: {
      kind: AdminContentKind;
      id: string;
      action: "remove" | "restore";
      reason: string;
    }) =>
      apiRequest<unknown>(`/admin/${kind}/${id}/${action}`, {
        method: "POST",
        // A reason is optional when putting back.
        json: action === "restore" && reason.trim() === "" ? {} : { reason: reason.trim() },
      }),
    onSuccess: (_data, { kind }) => {
      queryClient.invalidateQueries({ queryKey: adminKeys.content(kind) });
      queryClient.invalidateQueries({ queryKey: adminKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: adminKeys.reports });
      queryClient.invalidateQueries({ queryKey: adminKeys.logs });
      // The public pages show or hide it.
      queryClient.invalidateQueries({ queryKey: [kind] });
    },
  });
};

// ---------------------------------------------------------------- writes: reports and appeals

export const useResolveReports = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      type,
      id,
      decision,
      note,
    }: {
      type: AdminReportTargetType;
      id: string;
      decision: AdminReportDecision;
      note: string;
    }) =>
      apiRequest<{ reportsClosed: number; hiddenLifted: boolean; removed: boolean }>(
        `/admin/reports/${type}/${id}/resolve`,
        { method: "POST", json: { decision, note } },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminKeys.reports });
      queryClient.invalidateQueries({ queryKey: adminKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: adminKeys.logs });
      queryClient.invalidateQueries({ queryKey: ["admin", "content"] });
    },
  });
};

export const useDecideAppeal = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ appealId, decision, note }: { appealId: string; decision: "approve" | "reject"; note: string }) =>
      apiRequest<{ appeal: AdminAppealDetail }>(`/admin/appeals/${appealId}/${decision}`, {
        method: "POST",
        json: { note },
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(adminKeys.appeal(data.appeal.id), data.appeal);
      queryClient.invalidateQueries({ queryKey: adminKeys.appeals });
      queryClient.invalidateQueries({ queryKey: adminKeys.users });
      queryClient.invalidateQueries({ queryKey: adminKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: adminKeys.logs });
    },
  });
};

// ---------------------------------------------------------------- display helpers

const STATUS_WORDS: Record<AdminUserStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  banned: "Banned",
  scheduled_deletion: "Deleting",
};
export const formatUserStatus = (status: AdminUserStatus) => STATUS_WORDS[status];

const ROLE_WORDS: Record<string, string> = {
  user: "Member",
  content_creator: "Content creator",
  developer_admin: "Admin",
  developer_super_admin: "Super admin",
};
export const formatRole = (role: string) => ROLE_WORDS[role] ?? role;

const REASON_WORDS: Record<string, string> = {
  SCAM: "Scam",
  SPAM: "Spam",
  MISLEADING: "Misleading",
  OFFENSIVE: "Offensive",
  HARASSMENT: "Harassment",
  IMPERSONATION: "Impersonation",
  EXPIRED: "No longer available",
  DUPLICATE: "Duplicate",
  OTHER: "Other",
};
export const formatAnyReportReason = (reason: string) => REASON_WORDS[reason] ?? reason;

