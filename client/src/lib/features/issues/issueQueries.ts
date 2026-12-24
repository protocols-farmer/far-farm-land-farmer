// src/lib/features/issues/issueQueries.ts
//
// Bug and security reports (server/src/features/issues and admin.issues.*):
//   POST  /issue-reports                    send one (multipart: fields + up to 5 files)
//   GET   /issue-reports/mine, /:id         the member's own reports, with the team's reply
//   GET   /admin/issue-reports (+ /:id)     admins: every report, with notes and files
//   PATCH /admin/issue-reports/:id          status, severity, internal notes, reply
//   POST  /admin/issue-reports/:id/delete   spam or duplicates, with a reason
//   GET   /admin/issue-reports/:id/attachments/:fileId
//         an image answers with a short-lived private link, a text file downloads.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { API_URL, apiRequest } from "@/lib/api/client";
import type { AdminPerson } from "@/lib/features/admin/adminQueries";

// ---------------------------------------------------------------- shapes

export const ISSUE_TYPES = ["bug", "vulnerability"] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const ISSUE_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export const ISSUE_STATUSES = ["open", "triaged", "fixed", "dismissed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/** The API's limits (server/src/features/issues/issues.types.ts). */
export const ISSUE_LIMITS = {
  titleMin: 5,
  titleMax: 150,
  descriptionMin: 20,
  descriptionMax: 5000,
  stepsMin: 10,
  stepsMax: 5000,
  notesMax: 5000,
  replyMax: 2000,
  reasonMin: 3,
  reasonMax: 1000,
  filesMax: 5,
  imageMaxBytes: 8 * 1024 * 1024,
  textMaxBytes: 1024 * 1024,
  pageSize: 20,
} as const;

/** What the file picker accepts. The API decides by the file's bytes, not its name. */
export const ISSUE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const ISSUE_TEXT_EXTENSIONS = [".txt", ".log", ".json"];
export const ISSUE_FILE_ACCEPT = [...ISSUE_IMAGE_TYPES, ...ISSUE_TEXT_EXTENSIONS].join(",");

export type IssueAttachmentSummary = {
  id: string;
  kind: "image" | "text";
  fileName: string;
  sizeBytes: number;
};

/** What the reporter sees of their own report (no internal notes). */
export type MyIssueReport = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  description: string;
  reproductionSteps: string | null;
  attachments: IssueAttachmentSummary[];
  /** The team's answer, once it is fixed or dismissed. */
  reply: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminIssueReportRow = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  /** null when the reporter deleted their account. */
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
  /** API path to open the file with the admin's cookies. */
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

export type AdminIssueFilters = {
  status: IssueStatus | null;
  type: IssueType | null;
  severity: IssueSeverity | null;
  q: string;
};

export type NewIssueReport = {
  type: IssueType;
  severity: IssueSeverity;
  title: string;
  description: string;
  reproductionSteps: string;
  files: File[];
};

/** PATCH: only what is sent changes. "" clears notes or the reply. */
export type IssueReportChanges = {
  status?: IssueStatus;
  severity?: IssueSeverity;
  adminNotes?: string;
  reply?: string;
};

// ---------------------------------------------------------------- keys

export const issueKeys = {
  mine: ["issue-reports", "mine"] as const,
  mineOne: (id: string) => ["issue-reports", "mine", id] as const,
  admin: ["admin", "issues"] as const,
  adminList: (filters: AdminIssueFilters) => ["admin", "issues", "list", filters] as const,
  adminOne: (id: string) => ["admin", "issues", "detail", id] as const,
};

// ---------------------------------------------------------------- member

export const useMyIssueReports = (enabled: boolean) =>
  useInfiniteQuery({
    queryKey: issueKeys.mine,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      params.set("limit", String(ISSUE_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<{ reports: MyIssueReport[]; nextCursor: string | null }>(
        `/issue-reports/mine?${params.toString()}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled,
  });

export const useCreateIssueReport = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewIssueReport) => {
      const form = new FormData();
      form.set("type", input.type);
      form.set("severity", input.severity);
      form.set("title", input.title.trim());
      form.set("description", input.description.trim());
      form.set("reproductionSteps", input.reproductionSteps.trim());
      for (const file of input.files) form.append("attachments", file, file.name);
      return apiRequest<{ report: MyIssueReport }>("/issue-reports", { method: "POST", formData: form });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: issueKeys.mine });
    },
  });
};

// ---------------------------------------------------------------- admin

export const useAdminIssueReports = (filters: AdminIssueFilters) =>
  useInfiniteQuery({
    queryKey: issueKeys.adminList(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.status) params.set("status", filters.status);
      if (filters.type) params.set("type", filters.type);
      if (filters.severity) params.set("severity", filters.severity);
      if (filters.q.trim() !== "") params.set("q", filters.q.trim());
      params.set("limit", String(ISSUE_LIMITS.pageSize));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<{ reports: AdminIssueReportRow[]; nextCursor: string | null }>(
        `/admin/issue-reports?${params.toString()}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const useAdminIssueReport = (id: string) =>
  useQuery({
    queryKey: issueKeys.adminOne(id),
    queryFn: ({ signal }) =>
      apiRequest<{ report: AdminIssueReportDetail }>(`/admin/issue-reports/${id}`, { signal }).then(
        (data) => data.report,
      ),
  });

export const useUpdateIssueReport = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: IssueReportChanges) =>
      apiRequest<{ report: AdminIssueReportDetail; changed: string[] }>(`/admin/issue-reports/${id}`, {
        method: "PATCH",
        json: changes,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(issueKeys.adminOne(id), data.report);
      queryClient.invalidateQueries({ queryKey: ["admin", "issues", "list"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "log"] });
    },
  });
};

export const useDeleteIssueReport = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest<null>(`/admin/issue-reports/${id}/delete`, { method: "POST", json: { reason: reason.trim() } }),
    onSuccess: (_data, { id }) => {
      queryClient.removeQueries({ queryKey: issueKeys.adminOne(id) });
      queryClient.invalidateQueries({ queryKey: ["admin", "issues", "list"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "log"] });
    },
  });
};

/**
 * Opens an attachment in a new tab. The tab is opened at once (so the browser doesn't
 * block it), then pointed at the file after a quick request that renews the login if the
 * 15-minute access cookie ran out: the file request itself can't do that.
 */
export const openIssueAttachment = async (reportId: string, attachment: AdminIssueAttachment) => {
  const tab = window.open("about:blank", "_blank");
  try {
    await apiRequest(`/admin/issue-reports/${reportId}`);
  } catch (error) {
    tab?.close();
    throw error;
  }
  const url = `${API_URL}${attachment.path}`;
  if (tab) {
    tab.opener = null;
    tab.location.href = url;
  } else {
    // The browser blocked the early tab: try once more now.
    window.open(url, "_blank", "noopener");
  }
};

// ---------------------------------------------------------------- display helpers

const TYPE_WORDS: Record<IssueType, string> = { bug: "Bug", vulnerability: "Security problem" };
export const formatIssueType = (type: IssueType) => TYPE_WORDS[type];

const STATUS_WORDS: Record<IssueStatus, string> = {
  open: "New",
  triaged: "Looking into it",
  fixed: "Fixed",
  dismissed: "Closed",
};
export const formatIssueStatus = (status: IssueStatus) => STATUS_WORDS[status];

const SEVERITY_WORDS: Record<IssueSeverity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};
export const formatIssueSeverity = (severity: IssueSeverity) => SEVERITY_WORDS[severity];

export const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
