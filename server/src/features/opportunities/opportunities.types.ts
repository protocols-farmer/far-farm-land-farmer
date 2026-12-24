// src/features/opportunities/opportunities.types.ts
// Shared DATA for the opportunities feature: types and constants only, no logic.
// The same limits are CHECK constraints in migrations/20261217200000_create_opportunities.sql.
import type { UserRole } from "../auth/auth.types.ts";

// ===========================================================================
// Choices
// ===========================================================================

// pending   = waiting for a reviewer: seen only by its poster and the reviewers.
// published = public (until it closes).
// rejected  = a reviewer said no (with a reason the poster can read); the poster can
//             edit it to send it back for review.
export const OPPORTUNITY_STATUSES = ["pending", "published", "rejected"] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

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

// open = waiting for a reviewer; resolved = acted on; dismissed = nothing wrong.
export const REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

// all    = published and still open (public)
// mine   = every opportunity of the logged-in member, whatever its status
// review = the review queue (reviewers only): pending, oldest submission first
export const OPPORTUNITY_SCOPES = ["all", "mine", "review"] as const;
export type OpportunityScope = (typeof OPPORTUNITY_SCOPES)[number];

// For scope=all. mine is newest first, review is oldest submission first.
export const OPPORTUNITY_SORTS = ["newest", "closing-soon"] as const;
export type OpportunitySort = (typeof OPPORTUNITY_SORTS)[number];

// ===========================================================================
// Who may do what (real role names, see auth.types.ts USER_ROLES)
// ===========================================================================
// Published at once, no review.
export const ROLES_THAT_PUBLISH_OPPORTUNITIES_DIRECTLY: readonly UserRole[] = [
  "content_creator",
  "developer_admin",
  "developer_super_admin",
];
// Approve, reject, see the review queue and the reports.
export const ROLES_THAT_REVIEW_OPPORTUNITIES: readonly UserRole[] = [
  "developer_admin",
  "developer_super_admin",
];
// Edit someone else's opportunity (the poster can always edit their own).
export const ROLES_THAT_CAN_EDIT_ANY_OPPORTUNITY: readonly UserRole[] = ["developer_super_admin"];
// Delete or close someone else's opportunity.
export const ROLES_THAT_CAN_DELETE_ANY_OPPORTUNITY: readonly UserRole[] = [
  "developer_admin",
  "developer_super_admin",
];

// ===========================================================================
// Limits
// ===========================================================================
export const TITLE_MIN_LENGTH = 5;
export const TITLE_MAX_LENGTH = 120;
export const COMPANY_NAME_MIN_LENGTH = 2;
export const COMPANY_NAME_MAX_LENGTH = 100;
export const LOCATION_MIN_LENGTH = 2;
export const LOCATION_MAX_LENGTH = 100;
export const LINK_MAX_LENGTH = 2048;
export const EMAIL_MAX_LENGTH = 254;

// The description is rich text: its TEXT (what a reader sees) is measured after
// sanitizing; the HTML has its own, larger cap.
export const DESCRIPTION_TEXT_MIN_LENGTH = 50;
export const DESCRIPTION_TEXT_MAX_LENGTH = 10000;
export const DESCRIPTION_HTML_MAX_LENGTH = 60000;
// The start of the description shown in lists.
export const SUMMARY_MAX_LENGTH = 300;

// Responsibilities and qualifications: short bullet points.
export const LIST_ITEMS_MAX_COUNT = 15;
export const LIST_ITEM_MIN_LENGTH = 2;
export const LIST_ITEM_MAX_LENGTH = 300;

export const OPPORTUNITY_TAGS_MAX_COUNT = 10;

// Pay, whole units of the currency (e.g. 1500 USD a MONTH).
export const SALARY_MAX_VALUE = 1_000_000_000;

// Closing date: at least tomorrow, at most this many days ahead. Left out = the default.
export const CLOSES_IN_DEFAULT_DAYS = 30;
export const CLOSES_IN_MAX_DAYS = 90;

// A member (not a trusted role) can have at most this many opportunities waiting for
// review at the same time.
export const PENDING_MAX_PER_MEMBER = 3;
// This many OPEN reports from different members put a published opportunity back into
// the review queue.
export const REPORTS_TO_HOLD_FOR_REVIEW = 3;

export const REJECTION_REASON_MIN_LENGTH = 10;
export const REJECTION_REASON_MAX_LENGTH = 500;
export const REPORT_DETAILS_MAX_LENGTH = 1000;
// "OTHER" needs a few words of explanation.
export const REPORT_OTHER_DETAILS_MIN_LENGTH = 10;
export const RESOLUTION_NOTE_MAX_LENGTH = 500;

// Lists.
export const OPPORTUNITY_LIST_DEFAULT_PAGE_SIZE = 12;
export const OPPORTUNITY_LIST_MAX_PAGE_SIZE = 50;
export const REPORT_LIST_DEFAULT_PAGE_SIZE = 20;
export const REPORT_LIST_MAX_PAGE_SIZE = 50;
export const SEARCH_QUERY_MAX_LENGTH = 200;
export const OPPORTUNITY_TAG_LIST_MAX_SIZE = 50;

// --- Company logo (multipart field "logo", optional) ---
export const LOGO_FIELD = "logo";
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
// Cloudinary shrinks anything bigger than this on upload (and drops EXIF data).
export const LOGO_MAX_DIMENSION = 512;
// Inside CLOUDINARY_FOLDER: far-farm-land/opportunities/logos/<random public id>
export const LOGO_SUBFOLDER = "opportunities/logos";
export const OPPORTUNITY_FIELDS_MAX_COUNT = 25;
export const OPPORTUNITY_FIELD_MAX_BYTES = 128 * 1024;

export const ALLOWED_LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedLogoType = (typeof ALLOWED_LOGO_TYPES)[number];

// ===========================================================================
// Shapes sent to the client
// ===========================================================================

// null on an opportunity means the poster deleted their account.
export type OpportunityPoster = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type OpportunitySalary = {
  min: number;
  max: number | null;
  currency: string;
  period: SalaryPeriod;
};

// Only for the poster and the reviewers.
export type OpportunityReview = {
  // Set while rejected.
  rejectionReason: string | null;
  reviewedAt: string | null;
  // true = reports put it back into review.
  heldForReports: boolean;
  // Reviewers only (null for the poster): open reports right now.
  openReportsCount: number | null;
};

// What the logged-in viewer may do. null when logged out.
export type OpportunityViewer = {
  canEdit: boolean;
  canDelete: boolean;
  canReview: boolean;
  // The viewer has an open report on it (the report button shows "Reported").
  hasReported: boolean;
};

// An opportunity in a list: everything but the long text.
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
  summary: string;
  tags: string[];
  poster: OpportunityPoster | null;
  status: OpportunityStatus;
  // Past its closing date (or closed early by its poster).
  isClosed: boolean;
  closesAt: string;
  // null until it was published once.
  publishedAt: string | null;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
  review: OpportunityReview | null;
};

// One opportunity with everything (detail page).
export type OpportunityDetail = OpportunitySummary & {
  description: string;
  responsibilities: string[];
  qualifications: string[];
  applyUrl: string | null;
  applyEmail: string | null;
  viewer: OpportunityViewer | null;
};

export type OpportunityListPage = {
  opportunities: OpportunitySummary[];
  // Pass back as ?cursor= to get the next page. null when there is no next page.
  nextCursor: string | null;
};

// What the cursor holds: the sort it belongs to and the position of the last row.
// sortDate is the exact Postgres timestamp as text (microseconds).
export type OpportunityListCursor = {
  scope: OpportunityScope;
  sort: OpportunitySort;
  sortDate: string;
  id: string;
};

export type OpportunityTagCount = {
  name: string;
  opportunitiesCount: number;
};

export type OpportunityReportItem = {
  id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  // null = the reporter deleted their account.
  reporter: OpportunityPoster | null;
  opportunity: {
    id: string;
    title: string;
    companyName: string;
    status: OpportunityStatus;
  };
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type OpportunityReportPage = {
  reports: OpportunityReportItem[];
  nextCursor: string | null;
};

export type ReportListCursor = {
  status: ReportStatus;
  createdAt: string;
  id: string;
};

// ===========================================================================
// Service inputs
// ===========================================================================

export type IncomingLogo = {
  buffer: Buffer;
  contentType: AllowedLogoType;
};

export type SalaryInput = {
  min: number;
  max: number | null;
  currency: string;
  period: SalaryPeriod;
};

// Validated and sanitized by the controller.
export type NewOpportunityInput = {
  title: string;
  companyName: string;
  companyWebsite: string | null;
  location: string;
  employmentType: EmploymentType;
  workMode: WorkMode;
  salary: SalaryInput | null;
  summary: string;
  description: string;
  responsibilities: string[];
  qualifications: string[];
  applyUrl: string | null;
  applyEmail: string | null;
  tags: string[];
  // Exact moment it closes (end of the chosen day, UTC), as ISO text.
  closesAt: string;
};

// undefined = leave as it is; null (where allowed) = clear it.
export type OpportunityChangesInput = {
  title: string | undefined;
  companyName: string | undefined;
  companyWebsite: string | null | undefined;
  location: string | undefined;
  employmentType: EmploymentType | undefined;
  workMode: WorkMode | undefined;
  salary: SalaryInput | null | undefined;
  // summary and description change together.
  summary: string | undefined;
  description: string | undefined;
  responsibilities: string[] | undefined;
  qualifications: string[] | undefined;
  applyUrl: string | null | undefined;
  applyEmail: string | null | undefined;
  tags: string[] | undefined;
  closesAt: string | undefined;
  removeLogo: boolean;
};

export type OpportunityListFilters = {
  scope: OpportunityScope;
  sort: OpportunitySort;
  search: string | null;
  employmentType: EmploymentType | null;
  workMode: WorkMode | null;
  // Any of them.
  tags: string[];
};

// ===========================================================================
// Service results
// ===========================================================================

export type GetOpportunityResult =
  | { outcome: "found"; opportunity: OpportunityDetail }
  | { outcome: "not_found" };

export type CreateOpportunityResult =
  | { outcome: "created"; opportunity: OpportunityDetail }
  | { outcome: "too_many_pending" }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" };

export type UpdateOpportunityResult =
  | { outcome: "updated"; opportunity: OpportunityDetail }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "too_many_pending" }
  // The edit would leave neither an apply link nor an apply email.
  | { outcome: "no_way_to_apply" }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" };

export type DeleteOpportunityResult =
  | { outcome: "deleted" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" };

export type CloseOpportunityResult =
  | { outcome: "closed"; opportunity: OpportunityDetail }
  | { outcome: "already_closed" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" };

export type ReviewOpportunityResult =
  | { outcome: "done"; opportunity: OpportunityDetail }
  | { outcome: "not_found" }
  | { outcome: "not_pending" }
  | { outcome: "already_rejected" }
  | { outcome: "already_closed" };

export type ReportOpportunityResult =
  | { outcome: "reported"; heldForReview: boolean }
  | { outcome: "not_found" }
  | { outcome: "own_opportunity" }
  | { outcome: "already_reported" };

export type ResolveReportResult =
  | { outcome: "done"; report: OpportunityReportItem }
  | { outcome: "not_found" }
  | { outcome: "already_resolved" };
