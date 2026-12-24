// src/lib/features/opportunities/opportunityQueries.ts
//
// TanStack Query hooks for /opportunities (server/src/features/opportunities). Shapes
// below are the API's own (server/src/features/opportunities/opportunities.types.ts):
// keep them in step.
//
// How an opportunity lives:
//   * a member posts it -> "pending" (only they and the reviewers see it) -> a reviewer
//     approves it ("published") or rejects it with a reason ("rejected");
//   * content creators and both admin roles publish straight away;
//   * a member who edits the content of a published one sends it back to review
//     (changing only the closing date doesn't);
//   * it closes on its closing date (or earlier, by hand) and leaves the list;
//   * three reports from different members put it back into review.
//
// The admin screens (reports list, resolving reports) are not wired here yet.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

// ---------------------------------------------------------------- shapes

export const EMPLOYMENT_TYPES = [
  "FULL_TIME",
  "PART_TIME",
  "CONTRACT",
  "INTERNSHIP",
  "SEASONAL",
  "VOLUNTEER",
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const WORK_MODES = ["ON_SITE", "HYBRID", "REMOTE"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const SALARY_PERIODS = ["HOUR", "DAY", "WEEK", "MONTH", "YEAR"] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

export const REPORT_REASONS = [
  "SCAM",
  "SPAM",
  "MISLEADING",
  "OFFENSIVE",
  "EXPIRED",
  "DUPLICATE",
  "OTHER",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type OpportunityStatus = "pending" | "published" | "rejected";

/** all = open and published (public); mine = the logged-in member's own; review = the review queue (reviewers). */
export type OpportunityScope = "all" | "mine" | "review";
export type OpportunitySort = "newest" | "closing-soon";

/** null on an opportunity means the poster deleted their account. */
export type OpportunityPoster = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type OpportunitySalary = {
  min: number;
  max: number | null;
  /** 3-letter code, e.g. "USD", "RWF". */
  currency: string;
  period: SalaryPeriod;
};

/** Only for the poster and the reviewers (null for everyone else). */
export type OpportunityReview = {
  rejectionReason: string | null;
  reviewedAt: string | null;
  /** Reports put it back into review. */
  heldForReports: boolean;
  /** Reviewers only (null for the poster). */
  openReportsCount: number | null;
};

/** What the logged-in viewer may do. null when logged out. */
export type OpportunityViewer = {
  canEdit: boolean;
  canDelete: boolean;
  canReview: boolean;
  hasReported: boolean;
};

export type OpportunitySummary = {
  id: string;
  title: string;
  companyName: string;
  companyWebsite: string | null;
  companyLogoUrl: string | null;
  location: string;
  employmentType: EmploymentType;
  workMode: WorkMode;
  salary: OpportunitySalary | null;
  /** Plain text, the start of the description. */
  summary: string;
  tags: string[];
  poster: OpportunityPoster | null;
  status: OpportunityStatus;
  isClosed: boolean;
  closesAt: string;
  publishedAt: string | null;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
  review: OpportunityReview | null;
};

export type Opportunity = OpportunitySummary & {
  /** HTML, already sanitized by the API. */
  description: string;
  responsibilities: string[];
  qualifications: string[];
  applyUrl: string | null;
  applyEmail: string | null;
  viewer: OpportunityViewer | null;
};

export type OpportunityListPage = {
  opportunities: OpportunitySummary[];
  nextCursor: string | null;
};

export type OpportunityTagCount = { name: string; opportunitiesCount: number };

export type OpportunityListFilters = {
  scope: OpportunityScope;
  sort: OpportunitySort;
  q: string;
  employmentType: EmploymentType | null;
  workMode: WorkMode | null;
  tags: string[];
};

// The API's limits (opportunities.types.ts), for counters and the form.
export const OPPORTUNITY_LIMITS = {
  titleMin: 5,
  titleMax: 120,
  companyNameMin: 2,
  companyNameMax: 100,
  locationMin: 2,
  locationMax: 100,
  linkMax: 2048,
  emailMax: 254,
  descriptionTextMin: 50,
  descriptionTextMax: 10000,
  listItemsMax: 15,
  listItemMin: 2,
  listItemMax: 300,
  tagsMax: 10,
  salaryMax: 1_000_000_000,
  closesInDefaultDays: 30,
  closesInMaxDays: 90,
  rejectionReasonMin: 10,
  rejectionReasonMax: 500,
  reportDetailsMax: 1000,
  reportOtherDetailsMin: 10,
  logoMaxBytes: 2 * 1024 * 1024,
  /** A member can have this many waiting for review at once. */
  pendingMaxPerMember: 3,
} as const;

export const LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Roles whose opportunities are published without review. */
export const ROLES_THAT_PUBLISH_DIRECTLY = [
  "content_creator",
  "developer_admin",
  "developer_super_admin",
];
/** Roles that approve and reject (the review queue). */
export const ROLES_THAT_REVIEW = ["developer_admin", "developer_super_admin"];

export const OPPORTUNITY_PAGE_SIZE = 12;

// ---------------------------------------------------------------- keys

export const opportunityKeys = {
  all: ["opportunities"] as const,
  lists: ["opportunities", "list"] as const,
  list: (filters: OpportunityListFilters) => ["opportunities", "list", filters] as const,
  tags: ["opportunities", "tags"] as const,
  detail: (opportunityId: string) => ["opportunities", "detail", opportunityId] as const,
};

const opportunityPath = (opportunityId: string) =>
  `/opportunities/${encodeURIComponent(opportunityId)}`;

// ---------------------------------------------------------------- reads

/** A page of opportunities, 12 at a time. */
export const useOpportunityList = (filters: OpportunityListFilters, enabled = true) =>
  useInfiniteQuery({
    queryKey: opportunityKeys.list(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.scope !== "all") params.set("scope", filters.scope);
      if (filters.scope === "all" && filters.sort !== "newest") params.set("sort", filters.sort);
      if (filters.q.trim() !== "") params.set("q", filters.q.trim());
      if (filters.employmentType) params.set("employmentType", filters.employmentType);
      if (filters.workMode) params.set("workMode", filters.workMode);
      if (filters.tags.length > 0) params.set("tags", filters.tags.join(","));
      params.set("limit", String(OPPORTUNITY_PAGE_SIZE));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<OpportunityListPage>(`/opportunities?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled,
  });

/** The most used tags among open, published opportunities. */
export const useOpportunityTags = () =>
  useQuery({
    queryKey: opportunityKeys.tags,
    queryFn: ({ signal }) =>
      apiRequest<{ tags: OpportunityTagCount[] }>("/opportunities/tags", { signal }).then(
        (data) => data.tags,
      ),
  });

export const useOpportunity = (opportunityId: string) =>
  useQuery({
    queryKey: opportunityKeys.detail(opportunityId),
    queryFn: ({ signal }) =>
      apiRequest<{ opportunity: Opportunity }>(opportunityPath(opportunityId), { signal }).then(
        (data) => data.opportunity,
      ),
    enabled: opportunityId !== "",
  });

// ---------------------------------------------------------------- writes

/**
 * Text fields as the API reads them (multipart). "" = none; on edit, "" clears an
 * optional field. Lists are sent as JSON text.
 */
export type OpportunityFields = {
  title: string;
  companyName: string;
  companyWebsite: string;
  location: string;
  employmentType: EmploymentType;
  workMode: WorkMode;
  /** All four or none: salaryMin "" = no pay shown. */
  salaryMin: string;
  salaryMax: string;
  salaryCurrency: string;
  salaryPeriod: SalaryPeriod | "";
  /** Rich text (HTML). */
  description: string;
  responsibilities: string[];
  qualifications: string[];
  applyUrl: string;
  applyEmail: string;
  tags: string[];
  /** "YYYY-MM-DD". */
  closesAt: string;
};

const appendFields = (formData: FormData, fields: OpportunityFields) => {
  formData.append("title", fields.title.trim());
  formData.append("companyName", fields.companyName.trim());
  formData.append("companyWebsite", fields.companyWebsite.trim());
  formData.append("location", fields.location.trim());
  formData.append("employmentType", fields.employmentType);
  formData.append("workMode", fields.workMode);
  const hasPay = fields.salaryMin.trim() !== "";
  formData.append("salaryMin", hasPay ? fields.salaryMin.trim() : "");
  formData.append("salaryMax", hasPay ? fields.salaryMax.trim() : "");
  formData.append("salaryCurrency", hasPay ? fields.salaryCurrency.trim().toUpperCase() : "");
  formData.append("salaryPeriod", hasPay ? fields.salaryPeriod : "");
  formData.append("description", fields.description);
  formData.append("responsibilities", JSON.stringify(fields.responsibilities));
  formData.append("qualifications", JSON.stringify(fields.qualifications));
  formData.append("applyUrl", fields.applyUrl.trim());
  formData.append("applyEmail", fields.applyEmail.trim());
  formData.append("tags", JSON.stringify(fields.tags));
  formData.append("closesAt", fields.closesAt);
};

/** Everything that shows an opportunity may have changed: refresh it all. */
const refreshAfterChange = (
  queryClient: ReturnType<typeof useQueryClient>,
  opportunity: Opportunity,
) => {
  queryClient.setQueryData(opportunityKeys.detail(opportunity.id), opportunity);
  queryClient.invalidateQueries({ queryKey: opportunityKeys.lists });
  queryClient.invalidateQueries({ queryKey: opportunityKeys.tags });
};

export const useCreateOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fields, logo }: { fields: OpportunityFields; logo: File | null }) => {
      const formData = new FormData();
      appendFields(formData, fields);
      if (logo) formData.append("logo", logo);
      return apiRequest<{ opportunity: Opportunity }>("/opportunities", {
        method: "POST",
        formData,
      }).then((data) => data.opportunity);
    },
    onSuccess: (opportunity) => refreshAfterChange(queryClient, opportunity),
  });
};

/**
 * Only the fields that changed are sent: for a member, sending any content field puts
 * a published opportunity back into review, so an untouched field must stay out.
 * Pay is sent as a whole (all four parts) when any part of it changed.
 */
export type OpportunityChanges = Partial<OpportunityFields>;

export const useUpdateOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      opportunityId,
      changes,
      logo,
      removeLogo,
    }: {
      opportunityId: string;
      changes: OpportunityChanges;
      /** A new logo replaces the old one. */
      logo: File | null;
      /** true = remove the logo (ignored when a new one is sent). */
      removeLogo: boolean;
    }) => {
      const formData = new FormData();
      if (changes.title !== undefined) formData.append("title", changes.title.trim());
      if (changes.companyName !== undefined) formData.append("companyName", changes.companyName.trim());
      if (changes.companyWebsite !== undefined)
        formData.append("companyWebsite", changes.companyWebsite.trim());
      if (changes.location !== undefined) formData.append("location", changes.location.trim());
      if (changes.employmentType !== undefined) formData.append("employmentType", changes.employmentType);
      if (changes.workMode !== undefined) formData.append("workMode", changes.workMode);
      if (changes.salaryMin !== undefined) {
        const hasPay = changes.salaryMin.trim() !== "";
        formData.append("salaryMin", hasPay ? changes.salaryMin.trim() : "");
        formData.append("salaryMax", hasPay ? (changes.salaryMax ?? "").trim() : "");
        formData.append(
          "salaryCurrency",
          hasPay ? (changes.salaryCurrency ?? "").trim().toUpperCase() : "",
        );
        formData.append("salaryPeriod", hasPay ? (changes.salaryPeriod ?? "") : "");
      }
      if (changes.description !== undefined) formData.append("description", changes.description);
      if (changes.responsibilities !== undefined)
        formData.append("responsibilities", JSON.stringify(changes.responsibilities));
      if (changes.qualifications !== undefined)
        formData.append("qualifications", JSON.stringify(changes.qualifications));
      if (changes.applyUrl !== undefined) formData.append("applyUrl", changes.applyUrl.trim());
      if (changes.applyEmail !== undefined) formData.append("applyEmail", changes.applyEmail.trim());
      if (changes.tags !== undefined) formData.append("tags", JSON.stringify(changes.tags));
      if (changes.closesAt !== undefined) formData.append("closesAt", changes.closesAt);
      if (logo) formData.append("logo", logo);
      else if (removeLogo) formData.append("removeLogo", "true");
      return apiRequest<{ opportunity: Opportunity }>(opportunityPath(opportunityId), {
        method: "PATCH",
        formData,
      }).then((data) => data.opportunity);
    },
    onSuccess: (opportunity) => refreshAfterChange(queryClient, opportunity),
  });
};

/** Close early: it leaves the list, its page stays readable. */
export const useCloseOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opportunityId: string) =>
      apiRequest<{ opportunity: Opportunity }>(`${opportunityPath(opportunityId)}/close`, {
        method: "POST",
      }).then((data) => data.opportunity),
    onSuccess: (opportunity) => refreshAfterChange(queryClient, opportunity),
  });
};

export const useDeleteOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opportunityId: string) =>
      apiRequest<null>(opportunityPath(opportunityId), { method: "DELETE" }),
    onSuccess: (_data, opportunityId) => {
      queryClient.removeQueries({ queryKey: opportunityKeys.detail(opportunityId) });
      queryClient.invalidateQueries({ queryKey: opportunityKeys.lists });
      queryClient.invalidateQueries({ queryKey: opportunityKeys.tags });
    },
  });
};

/** Reviewers: publish a pending opportunity. */
export const useApproveOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opportunityId: string) =>
      apiRequest<{ opportunity: Opportunity }>(`${opportunityPath(opportunityId)}/approve`, {
        method: "POST",
      }).then((data) => data.opportunity),
    onSuccess: (opportunity) => refreshAfterChange(queryClient, opportunity),
  });
};

/** Reviewers: say no, with a reason the poster reads. */
export const useRejectOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ opportunityId, reason }: { opportunityId: string; reason: string }) =>
      apiRequest<{ opportunity: Opportunity }>(`${opportunityPath(opportunityId)}/reject`, {
        method: "POST",
        json: { reason },
      }).then((data) => data.opportunity),
    onSuccess: (opportunity) => refreshAfterChange(queryClient, opportunity),
  });
};

export const useReportOpportunity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      opportunityId,
      reason,
      details,
    }: {
      opportunityId: string;
      reason: ReportReason;
      details: string;
    }) =>
      apiRequest<null>(`${opportunityPath(opportunityId)}/reports`, {
        method: "POST",
        json: details.trim() === "" ? { reason } : { reason, details: details.trim() },
      }),
    onSuccess: (_data, { opportunityId }) => {
      // The report button now reads "Reported"; three reports can also hide it.
      queryClient.invalidateQueries({ queryKey: opportunityKeys.detail(opportunityId) });
      queryClient.invalidateQueries({ queryKey: opportunityKeys.lists });
    },
  });
};

// ---------------------------------------------------------------- display helpers

const moneyFormat = (amount: number, currency: string): string => {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    // An unknown currency code: show the plain number and the code.
    return `${new Intl.NumberFormat("en-US").format(amount)} ${currency}`;
  }
};

const PERIOD_WORDS: Record<SalaryPeriod, string> = {
  HOUR: "an hour",
  DAY: "a day",
  WEEK: "a week",
  MONTH: "a month",
  YEAR: "a year",
};

/** "$300 – $500 a month", "RWF 200,000 a month". */
export const formatSalary = (salary: OpportunitySalary): string => {
  const min = moneyFormat(salary.min, salary.currency);
  const range =
    salary.max !== null && salary.max !== salary.min
      ? `${min} – ${moneyFormat(salary.max, salary.currency)}`
      : min;
  return `${range} ${PERIOD_WORDS[salary.period]}`;
};

const WORK_MODE_WORDS: Record<WorkMode, string> = {
  ON_SITE: "On site",
  HYBRID: "Hybrid",
  REMOTE: "Remote",
};
export const formatWorkMode = (mode: WorkMode) => WORK_MODE_WORDS[mode];

const REPORT_REASON_WORDS: Record<ReportReason, string> = {
  SCAM: "It looks like a scam",
  SPAM: "Spam or advertising",
  MISLEADING: "Misleading details",
  OFFENSIVE: "Offensive or discriminatory",
  EXPIRED: "It's no longer available",
  DUPLICATE: "Posted more than once",
  OTHER: "Something else",
};
export const formatReportReason = (reason: ReportReason) => REPORT_REASON_WORDS[reason];

/** "YYYY-MM-DD" in UTC, n days from today (the API counts closing days in UTC). */
export const utcDateInDays = (days: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
