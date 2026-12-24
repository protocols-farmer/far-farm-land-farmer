// src/features/opportunities/opportunities.service.ts
//
// Moderation: a row with removed_at set was removed by an admin (see
// features/admin). Every public query here leaves it out, for its author too; only
// the /admin API shows it. Keep "removed_at IS NULL" in any new query.
//
// Database (and Cloudinary) work of the opportunities feature. The controller has
// already validated, sanitized and permission-checked what it can; the rules that need
// the database (who owns what, the pending limit, the review state) are checked here,
// inside transactions, with the rows locked.
//
// Visibility:
//   * published: everyone (a closed one still opens, with isClosed = true; lists show
//     only open ones);
//   * pending and rejected: only the poster and the reviewers (for anyone else it
//     doesn't exist: 404);
//   * a banned poster's opportunities: only the reviewers.
//
// Logos live in Cloudinary. A new logo is uploaded BEFORE the transaction and deleted
// again if the transaction fails; a replaced or deleted logo is removed AFTER the
// commit (a leftover file is logged, never a reason to fail the request).
import { notifyNotice } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../db/psql.ts";
import {
  sendOpportunityApprovedEmail,
  sendOpportunityRejectedEmail,
} from "../email/email.service.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  LOGO_MAX_DIMENSION,
  LOGO_SUBFOLDER,
  OPPORTUNITY_TAG_LIST_MAX_SIZE,
  PENDING_MAX_PER_MEMBER,
  REPORTS_TO_HOLD_FOR_REVIEW,
  ROLES_THAT_CAN_DELETE_ANY_OPPORTUNITY,
  ROLES_THAT_CAN_EDIT_ANY_OPPORTUNITY,
  ROLES_THAT_PUBLISH_OPPORTUNITIES_DIRECTLY,
  ROLES_THAT_REVIEW_OPPORTUNITIES,
} from "./opportunities.types.ts";
import type {
  CloseOpportunityResult,
  CreateOpportunityResult,
  DeleteOpportunityResult,
  EmploymentType,
  GetOpportunityResult,
  IncomingLogo,
  NewOpportunityInput,
  OpportunityChangesInput,
  OpportunityDetail,
  OpportunityListCursor,
  OpportunityListFilters,
  OpportunityListPage,
  OpportunityReportItem,
  OpportunityReportPage,
  OpportunityStatus,
  OpportunitySummary,
  OpportunityTagCount,
  ReportListCursor,
  ReportOpportunityResult,
  ReportReason,
  ReportStatus,
  ResolveReportResult,
  ReviewOpportunityResult,
  SalaryPeriod,
  UpdateOpportunityResult,
  WorkMode,
} from "./opportunities.types.ts";

// One opportunity as the list and detail queries read it.
type OpportunityRow = {
  id: string;
  poster_id: string | null;
  status: OpportunityStatus;
  title: string;
  company_name: string;
  company_website: string | null;
  company_logo_url: string | null;
  location: string;
  employment_type: EmploymentType;
  work_mode: WorkMode;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: SalaryPeriod | null;
  summary: string;
  tags: string[];
  is_closed: boolean;
  closes_at: string;
  published_at: string | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
  held_for_reports: boolean;
  open_reports_count: string;
  viewer_reported: boolean;
  // false = the poster is banned.
  poster_visible: boolean;
  poster_username: string | null;
  poster_display_name: string | null;
  poster_avatar_url: string | null;
};

type OpportunityDetailRow = OpportunityRow & {
  description: string;
  responsibilities: string[];
  qualifications: string[];
  apply_url: string | null;
  apply_email: string | null;
};

type OpportunityListRow = OpportunityRow & {
  // The value the list is sorted by, as exact text for the cursor.
  sort_date: string;
};

type ReportRow = {
  id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_display_name: string | null;
  reporter_avatar_url: string | null;
  opportunity_id: string;
  opportunity_title: string;
  opportunity_company_name: string;
  opportunity_status: OpportunityStatus;
};

// ===========================================================================
// GET /opportunities/:opportunityId
// ===========================================================================
// viewerId / viewerRole are null when logged out.
export const getOpportunity = async (
  opportunityId: string,
  viewerId: string | null,
  viewerRole: UserRole | null,
): Promise<GetOpportunityResult> => {
  let result;
  try {
    result = await pool.query<OpportunityDetailRow>(
      `SELECT o.id,
              o.poster_id,
              o.status,
              o.title,
              o.company_name,
              o.company_website,
              o.company_logo_url,
              o.location,
              o.employment_type,
              o.work_mode,
              o.salary_min,
              o.salary_max,
              o.salary_currency,
              o.salary_period,
              o.summary,
              o.description,
              o.responsibilities,
              o.qualifications,
              o.apply_url,
              o.apply_email,
              ARRAY(
                SELECT t.name
                  FROM opportunity_tags ot
                  JOIN tags t ON t.id = ot.tag_id
                 WHERE ot.opportunity_id = o.id
                 ORDER BY t.name
              ) AS tags,
              o.closes_at <= now() AS is_closed,
              to_char(o.closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closes_at,
              to_char(o.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(o.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS submitted_at,
              to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(o.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(o.reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS reviewed_at,
              o.rejection_reason,
              o.held_for_reports_at IS NOT NULL AS held_for_reports,
              (SELECT count(*)
                 FROM opportunity_reports r
                WHERE r.opportunity_id = o.id
                  AND r.status = 'open') AS open_reports_count,
              EXISTS (SELECT 1
                        FROM opportunity_reports r
                       WHERE r.opportunity_id = o.id
                         AND r.reporter_id = $2::uuid
                         AND r.status = 'open') AS viewer_reported,
              (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
                AS poster_visible,
              u.username AS poster_username,
              u.display_name AS poster_display_name,
              u.avatar_url AS poster_avatar_url
         FROM opportunities o
         LEFT JOIN users u ON u.id = o.poster_id AND u.delete_after IS NULL
        WHERE o.id = $1
          AND o.removed_at IS NULL`,
      [opportunityId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_GET] Reading opportunity ${opportunityId} for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }

  let isReviewer = false;
  if (viewerRole !== null && ROLES_THAT_REVIEW_OPPORTUNITIES.includes(viewerRole)) {
    isReviewer = true;
  }
  let isPoster = false;
  if (viewerId !== null && row.poster_id === viewerId) {
    isPoster = true;
  }

  // A banned poster's opportunities are hidden from everyone but the reviewers.
  if (!row.poster_visible && !isReviewer) {
    return { outcome: "not_found" };
  }
  // Pending and rejected ones exist only for their poster and the reviewers.
  if (row.status !== "published" && !isPoster && !isReviewer) {
    return { outcome: "not_found" };
  }

  let poster = null;
  if (row.poster_id !== null && row.poster_username !== null && row.poster_display_name !== null) {
    poster = {
      id: row.poster_id,
      username: row.poster_username,
      displayName: row.poster_display_name,
      avatarUrl: row.poster_avatar_url,
    };
  }

  let salary = null;
  if (row.salary_min !== null && row.salary_currency !== null && row.salary_period !== null) {
    salary = {
      min: row.salary_min,
      max: row.salary_max,
      currency: row.salary_currency,
      period: row.salary_period,
    };
  }

  let review = null;
  if (isPoster || isReviewer) {
    let openReportsCount = null;
    if (isReviewer) {
      openReportsCount = Number(row.open_reports_count);
    }
    review = {
      rejectionReason: row.rejection_reason,
      reviewedAt: row.reviewed_at,
      heldForReports: row.held_for_reports,
      openReportsCount: openReportsCount,
    };
  }

  let viewer = null;
  if (viewerId !== null && viewerRole !== null) {
    let canEdit = isPoster;
    if (ROLES_THAT_CAN_EDIT_ANY_OPPORTUNITY.includes(viewerRole)) {
      canEdit = true;
    }
    let canDelete = isPoster;
    if (ROLES_THAT_CAN_DELETE_ANY_OPPORTUNITY.includes(viewerRole)) {
      canDelete = true;
    }
    viewer = {
      canEdit: canEdit,
      canDelete: canDelete,
      canReview: isReviewer,
      hasReported: row.viewer_reported,
    };
  }

  const opportunity: OpportunityDetail = {
    id: row.id,
    title: row.title,
    companyName: row.company_name,
    companyWebsite: row.company_website,
    companyLogoUrl: row.company_logo_url,
    location: row.location,
    employmentType: row.employment_type,
    workMode: row.work_mode,
    salary: salary,
    summary: row.summary,
    tags: row.tags,
    poster: poster,
    status: row.status,
    isClosed: row.is_closed,
    closesAt: row.closes_at,
    publishedAt: row.published_at,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    review: review,
    description: row.description,
    responsibilities: row.responsibilities,
    qualifications: row.qualifications,
    applyUrl: row.apply_url,
    applyEmail: row.apply_email,
    viewer: viewer,
  };

  return { outcome: "found", opportunity: opportunity };
};

// ===========================================================================
// GET /opportunities   (public list, "mine", review queue)
// ===========================================================================
// Keyset pagination (no OFFSET): each scope and sort has its own SQL text and index.
//   all + newest        published and open, newest published first
//   all + closing-soon  published and open, closing soonest first
//   mine                the viewer's own, any status, newest created first
//   review              pending, oldest submission first (first come, first served)
// The controller has checked that mine has a viewer and review a reviewer.
export const listOpportunities = async (
  filters: OpportunityListFilters,
  viewerId: string | null,
  viewerRole: UserRole | null,
  cursor: OpportunityListCursor | null,
  limit: number,
): Promise<OpportunityListPage> => {
  // Only these fixed SQL fragments ever go into the SQL text.
  let sortColumn = "o.published_at";
  let direction = "DESC";
  let comparison = "<";
  let scopeCondition = `o.status = 'published'
          AND o.closes_at > now()
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`;
  if (filters.scope === "all" && filters.sort === "closing-soon") {
    sortColumn = "o.closes_at";
    direction = "ASC";
    comparison = ">";
  }
  if (filters.scope === "mine") {
    sortColumn = "o.created_at";
    direction = "DESC";
    comparison = "<";
    scopeCondition = "o.poster_id = $1::uuid";
  }
  if (filters.scope === "review") {
    sortColumn = "o.submitted_at";
    direction = "ASC";
    comparison = ">";
    scopeCondition = "o.status = 'pending'";
  }

  let cursorDate = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorDate = cursor.sortDate;
    cursorId = cursor.id;
  }

  // $1 viewer, $2 search, $3 employment type, $4 work mode, $5 tags (any of them),
  // $6 / $7 cursor, $8 limit + 1.
  const sql = `
       SELECT o.id,
              o.poster_id,
              o.status,
              o.title,
              o.company_name,
              o.company_website,
              o.company_logo_url,
              o.location,
              o.employment_type,
              o.work_mode,
              o.salary_min,
              o.salary_max,
              o.salary_currency,
              o.salary_period,
              o.summary,
              ARRAY(
                SELECT t.name
                  FROM opportunity_tags ot
                  JOIN tags t ON t.id = ot.tag_id
                 WHERE ot.opportunity_id = o.id
                 ORDER BY t.name
              ) AS tags,
              o.closes_at <= now() AS is_closed,
              to_char(o.closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closes_at,
              to_char(o.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(o.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS submitted_at,
              to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(o.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(o.reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS reviewed_at,
              to_char(${sortColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_date,
              o.rejection_reason,
              o.held_for_reports_at IS NOT NULL AS held_for_reports,
              (SELECT count(*)
                 FROM opportunity_reports r
                WHERE r.opportunity_id = o.id
                  AND r.status = 'open') AS open_reports_count,
              EXISTS (SELECT 1
                        FROM opportunity_reports r
                       WHERE r.opportunity_id = o.id
                         AND r.reporter_id = $1::uuid
                         AND r.status = 'open') AS viewer_reported,
              (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
                AS poster_visible,
              u.username AS poster_username,
              u.display_name AS poster_display_name,
              u.avatar_url AS poster_avatar_url
         FROM opportunities o
         LEFT JOIN users u ON u.id = o.poster_id AND u.delete_after IS NULL
        WHERE o.removed_at IS NULL
          AND ${scopeCondition}
          AND ($2::text IS NULL OR o.search_vector @@ post_search_query($2::text))
          AND ($3::text IS NULL OR o.employment_type = $3::text)
          AND ($4::text IS NULL OR o.work_mode = $4::text)
          AND (
            cardinality($5::text[]) = 0
            OR EXISTS (SELECT 1
                         FROM opportunity_tags ot2
                         JOIN tags t2 ON t2.id = ot2.tag_id
                        WHERE ot2.opportunity_id = o.id
                          AND t2.name = ANY ($5::text[]))
          )
          AND ($7::uuid IS NULL OR (${sortColumn}, o.id) ${comparison} ($6::timestamptz, $7::uuid))
        ORDER BY ${sortColumn} ${direction}, o.id ${direction}
        LIMIT $8`;

  let result;
  try {
    result = await pool.query<OpportunityListRow>(sql, [
      viewerId,
      filters.search,
      filters.employmentType,
      filters.workMode,
      filters.tags,
      cursorDate,
      cursorId,
      limit + 1,
    ]);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_LIST] Listing opportunities (viewer ${String(viewerId)}, filters ${JSON.stringify(filters)}, cursor ${JSON.stringify(cursor)}, limit ${limit}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = result.rows.length > limit;
  let rows = result.rows;
  if (hasMore) {
    rows = result.rows.slice(0, limit);
  }

  let isReviewer = false;
  if (viewerRole !== null && ROLES_THAT_REVIEW_OPPORTUNITIES.includes(viewerRole)) {
    isReviewer = true;
  }

  const opportunities: OpportunitySummary[] = [];
  for (const row of rows) {
    let poster = null;
    if (row.poster_id !== null && row.poster_username !== null && row.poster_display_name !== null) {
      poster = {
        id: row.poster_id,
        username: row.poster_username,
        displayName: row.poster_display_name,
        avatarUrl: row.poster_avatar_url,
      };
    }

    let salary = null;
    if (row.salary_min !== null && row.salary_currency !== null && row.salary_period !== null) {
      salary = {
        min: row.salary_min,
        max: row.salary_max,
        currency: row.salary_currency,
        period: row.salary_period,
      };
    }

    let isPoster = false;
    if (viewerId !== null && row.poster_id === viewerId) {
      isPoster = true;
    }
    let review = null;
    if (isPoster || isReviewer) {
      let openReportsCount = null;
      if (isReviewer) {
        openReportsCount = Number(row.open_reports_count);
      }
      review = {
        rejectionReason: row.rejection_reason,
        reviewedAt: row.reviewed_at,
        heldForReports: row.held_for_reports,
        openReportsCount: openReportsCount,
      };
    }

    opportunities.push({
      id: row.id,
      title: row.title,
      companyName: row.company_name,
      companyWebsite: row.company_website,
      companyLogoUrl: row.company_logo_url,
      location: row.location,
      employmentType: row.employment_type,
      workMode: row.work_mode,
      salary: salary,
      summary: row.summary,
      tags: row.tags,
      poster: poster,
      status: row.status,
      isClosed: row.is_closed,
      closesAt: row.closes_at,
      publishedAt: row.published_at,
      submittedAt: row.submitted_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      review: review,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: OpportunityListCursor = {
      scope: filters.scope,
      sort: filters.sort,
      sortDate: lastRow.sort_date,
      id: lastRow.id,
    };
    try {
      nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_LIST] Encoding the next cursor after opportunity ${lastRow.id} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  return { opportunities: opportunities, nextCursor: nextCursor };
};

// ===========================================================================
// GET /opportunities/tags   (tags of the open opportunities, most used first)
// ===========================================================================
export const listOpportunityTags = async (): Promise<OpportunityTagCount[]> => {
  let result;
  try {
    result = await pool.query<{ name: string; opportunities_count: string }>(
      `SELECT t.name, count(*) AS opportunities_count
         FROM opportunity_tags ot
         JOIN tags t ON t.id = ot.tag_id
         JOIN opportunities o ON o.id = ot.opportunity_id
         LEFT JOIN users u ON u.id = o.poster_id AND u.delete_after IS NULL
        WHERE o.removed_at IS NULL
          AND o.status = 'published'
          AND o.closes_at > now()
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
        GROUP BY t.name
        ORDER BY opportunities_count DESC, t.name ASC
        LIMIT $1`,
      [OPPORTUNITY_TAG_LIST_MAX_SIZE],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_TAGS] Listing the tags of open opportunities failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const tags: OpportunityTagCount[] = [];
  for (const row of result.rows) {
    tags.push({ name: row.name, opportunitiesCount: Number(row.opportunities_count) });
  }
  return tags;
};

// ===========================================================================
// POST /opportunities
// ===========================================================================
// Content creators and admins publish at once; every other member's opportunity waits
// for review (at most PENDING_MAX_PER_MEMBER waiting at a time).
export const createOpportunity = async (
  posterId: string,
  posterRole: UserRole,
  input: NewOpportunityInput,
  logo: IncomingLogo | null,
): Promise<CreateOpportunityResult> => {
  let publishesDirectly = false;
  if (ROLES_THAT_PUBLISH_OPPORTUNITIES_DIRECTLY.includes(posterRole)) {
    publishesDirectly = true;
  }

  // --- 1. The pending limit, checked BEFORE uploading anything (and again, locked, in
  // the transaction).
  if (!publishesDirectly) {
    let pendingResult;
    try {
      pendingResult = await pool.query<{ pending_count: string }>(
        "SELECT count(*) AS pending_count FROM opportunities WHERE poster_id = $1 AND status = 'pending' AND removed_at IS NULL",
        [posterId],
      );
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Counting the pending opportunities of user ${posterId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const pendingRow = pendingResult.rows[0];
    if (pendingRow !== undefined && Number(pendingRow.pending_count) >= PENDING_MAX_PER_MEMBER) {
      return { outcome: "too_many_pending" };
    }
  }

  // --- 2. Upload the logo -------------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (logo !== null) {
    try {
      const base64Logo = logo.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${logo.contentType};base64,${base64Logo}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${LOGO_SUBFOLDER}`,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: LOGO_MAX_DIMENSION,
            height: LOGO_MAX_DIMENSION,
            crop: "limit",
            quality: "auto",
          },
        ],
      });
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Cloudinary upload of a logo (user ${posterId}, ${logo.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      if (typeof err === "object" && err !== null && "http_code" in err && err.http_code === 400) {
        return { outcome: "invalid_image" };
      }
      return { outcome: "upload_failed" };
    }
  }

  // --- 3. Save ----------------------------------------------------------------------------
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Getting a database connection (user ${posterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[OPPORTUNITIES_CREATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let tooManyPending = false;
  let opportunityId: string | null = null;

  try {
    try {
      await client.query("BEGIN");

      // Locking the member's row makes two submissions at the same moment wait for each
      // other, so both can't slip under the pending limit.
      await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [posterId]);

      if (!publishesDirectly) {
        const pendingResult = await client.query<{ pending_count: string }>(
          "SELECT count(*) AS pending_count FROM opportunities WHERE poster_id = $1 AND status = 'pending' AND removed_at IS NULL",
          [posterId],
        );
        const pendingRow = pendingResult.rows[0];
        if (pendingRow !== undefined && Number(pendingRow.pending_count) >= PENDING_MAX_PER_MEMBER) {
          tooManyPending = true;
        }
      }

      if (!tooManyPending) {
        let status: OpportunityStatus = "pending";
        if (publishesDirectly) {
          status = "published";
        }
        let logoUrl = null;
        let logoPublicId = null;
        if (uploaded !== null) {
          logoUrl = uploaded.secure_url;
          logoPublicId = uploaded.public_id;
        }
        let salaryMin = null;
        let salaryMax = null;
        let salaryCurrency = null;
        let salaryPeriod = null;
        if (input.salary !== null) {
          salaryMin = input.salary.min;
          salaryMax = input.salary.max;
          salaryCurrency = input.salary.currency;
          salaryPeriod = input.salary.period;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO opportunities (
             poster_id, status, title, company_name, company_website,
             company_logo_url, company_logo_public_id, location, employment_type, work_mode,
             salary_min, salary_max, salary_currency, salary_period,
             summary, description, responsibilities, qualifications,
             apply_url, apply_email, closes_at, published_at
           )
           VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9, $10,
             $11::integer, $12::integer, $13, $14,
             $15, $16, $17::text[], $18::text[],
             $19, $20, $21::timestamptz,
             CASE WHEN $2 = 'published' THEN now() ELSE NULL END
           )
           RETURNING id`,
          [
            posterId,
            status,
            input.title,
            input.companyName,
            input.companyWebsite,
            logoUrl,
            logoPublicId,
            input.location,
            input.employmentType,
            input.workMode,
            salaryMin,
            salaryMax,
            salaryCurrency,
            salaryPeriod,
            input.summary,
            input.description,
            input.responsibilities,
            input.qualifications,
            input.applyUrl,
            input.applyEmail,
            input.closesAt,
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          throw new Error("INSERT INTO opportunities returned no row");
        }
        opportunityId = insertedRow.id;

        if (input.tags.length > 0) {
          // Create the tags nobody used yet, then link all of them.
          await client.query(
            `INSERT INTO tags (name)
             SELECT unnest($1::text[])
             ON CONFLICT (name) DO NOTHING`,
            [input.tags],
          );
          await client.query(
            `INSERT INTO opportunity_tags (opportunity_id, tag_id)
             SELECT $1, t.id FROM tags t WHERE t.name = ANY ($2::text[])`,
            [opportunityId, input.tags],
          );
        }
      }

      if (tooManyPending) {
        await client.query("ROLLBACK");
      } else {
        await client.query("COMMIT");
      }
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Saving an opportunity for user ${posterId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[OPPORTUNITIES_CREATE] ROLLBACK failed for user ${posterId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[OPPORTUNITIES_CREATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
          );
        }
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (tooManyPending || opportunityId === null) {
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[OPPORTUNITIES_CREATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    return { outcome: "too_many_pending" };
  }

  let readBack;
  try {
    readBack = await getOpportunity(opportunityId, posterId, posterRole);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Reading back created opportunity ${opportunityId} (user ${posterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`Opportunity ${opportunityId} was saved but can't be read back`);
  }
  return { outcome: "created", opportunity: readBack.opportunity };
};

// ===========================================================================
// PATCH /opportunities/:opportunityId
// ===========================================================================
// The poster can always edit; a super admin can edit anyone's.
// What the edit does to the status:
//   * the poster is a content creator or admin: published (unless reports are holding
//     it for review: then it stays pending until a reviewer looks);
//   * the poster is a member: back to pending (re-review), unless ONLY the closing
//     date changed on a non-rejected listing (a rejected listing edited with a new
//     closing date is resubmitted so an expired rejected post can be reviewed again);
//   * someone else (super admin) edits: the status stays as it is.
export const updateOpportunity = async (
  userId: string,
  role: UserRole,
  opportunityId: string,
  changes: OpportunityChangesInput,
  logo: IncomingLogo | null,
): Promise<UpdateOpportunityResult> => {
  let roleCanEditAny = false;
  if (ROLES_THAT_CAN_EDIT_ANY_OPPORTUNITY.includes(role)) {
    roleCanEditAny = true;
  }
  let isReviewer = false;
  if (ROLES_THAT_REVIEW_OPPORTUNITIES.includes(role)) {
    isReviewer = true;
  }

  // Did anything but the closing date change?
  let contentChanged = false;
  if (
    changes.title !== undefined ||
    changes.companyName !== undefined ||
    changes.companyWebsite !== undefined ||
    changes.location !== undefined ||
    changes.employmentType !== undefined ||
    changes.workMode !== undefined ||
    changes.salary !== undefined ||
    changes.description !== undefined ||
    changes.responsibilities !== undefined ||
    changes.qualifications !== undefined ||
    changes.applyUrl !== undefined ||
    changes.applyEmail !== undefined ||
    changes.tags !== undefined ||
    changes.removeLogo ||
    logo !== null
  ) {
    contentChanged = true;
  }

  // --- 1. Check BEFORE uploading anything ---------------------------------------------
  let precheck;
  try {
    precheck = await pool.query<{ poster_id: string | null; status: OpportunityStatus }>(
      "SELECT poster_id, status FROM opportunities WHERE id = $1 AND removed_at IS NULL",
      [opportunityId],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Reading opportunity ${opportunityId} (edit by user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const precheckRow = precheck.rows[0];
  if (precheckRow === undefined) {
    return { outcome: "not_found" };
  }
  if (precheckRow.poster_id !== userId && !roleCanEditAny) {
    // Someone else's pending or rejected opportunity doesn't exist for this viewer.
    if (precheckRow.status !== "published" && !isReviewer) {
      return { outcome: "not_found" };
    }
    return { outcome: "forbidden" };
  }

  // --- 2. Upload the new logo -----------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (logo !== null) {
    try {
      const base64Logo = logo.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${logo.contentType};base64,${base64Logo}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${LOGO_SUBFOLDER}`,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: LOGO_MAX_DIMENSION,
            height: LOGO_MAX_DIMENSION,
            crop: "limit",
            quality: "auto",
          },
        ],
      });
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_UPDATE] Cloudinary upload of a logo for opportunity ${opportunityId} (user ${userId}, ${logo.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      if (typeof err === "object" && err !== null && "http_code" in err && err.http_code === 400) {
        return { outcome: "invalid_image" };
      }
      return { outcome: "upload_failed" };
    }
  }

  // --- 3. Save ----------------------------------------------------------------------------
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Getting a database connection for opportunity ${opportunityId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let abortOutcome: "not_found" | "forbidden" | "too_many_pending" | "no_way_to_apply" | null = null;
  // The logo that is replaced or removed: deleted from Cloudinary after the commit.
  let oldLogoPublicId: string | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{
        poster_id: string | null;
        status: OpportunityStatus;
        held_for_reports: boolean;
        company_logo_public_id: string | null;
        apply_url: string | null;
        apply_email: string | null;
      }>(
        `SELECT o.poster_id,
                o.status,
                o.held_for_reports_at IS NOT NULL AS held_for_reports,
                o.company_logo_public_id,
                o.apply_url,
                o.apply_email
           FROM opportunities o
          WHERE o.id = $1
            AND o.removed_at IS NULL
            FOR UPDATE`,
        [opportunityId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.poster_id !== userId && !roleCanEditAny) {
        abortOutcome = "forbidden";
      }

      // How to apply after the edit: at least a link or an email must be left.
      if (abortOutcome === null && lockedRow !== undefined) {
        let applyUrlAfter = lockedRow.apply_url;
        if (changes.applyUrl !== undefined) {
          applyUrlAfter = changes.applyUrl;
        }
        let applyEmailAfter = lockedRow.apply_email;
        if (changes.applyEmail !== undefined) {
          applyEmailAfter = changes.applyEmail;
        }
        if (applyUrlAfter === null && applyEmailAfter === null) {
          abortOutcome = "no_way_to_apply";
        }
      }

      // The status after the edit (see the rules above the function).
      let newStatus: OpportunityStatus = "pending";
      let resubmitted = false;
      if (abortOutcome === null && lockedRow !== undefined) {
        newStatus = lockedRow.status;
        if (lockedRow.poster_id === userId) {
          let posterPublishesDirectly = false;
          if (ROLES_THAT_PUBLISH_OPPORTUNITIES_DIRECTLY.includes(role)) {
            posterPublishesDirectly = true;
          }
          if (posterPublishesDirectly) {
            if (lockedRow.held_for_reports) {
              newStatus = "pending";
            } else {
              newStatus = "published";
            }
          } else if (contentChanged || (lockedRow.status === "rejected" && changes.closesAt !== undefined)) {
            newStatus = "pending";
            if (lockedRow.status !== "pending") {
              resubmitted = true;
            }
          }
        }

        // Going back to review counts against the member's pending limit.
        if (resubmitted) {
          await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
          const pendingResult = await client.query<{ pending_count: string }>(
            `SELECT count(*) AS pending_count
               FROM opportunities
              WHERE poster_id = $1
                AND status = 'pending'
                AND removed_at IS NULL
                AND id <> $2`,
            [userId, opportunityId],
          );
          const pendingRow = pendingResult.rows[0];
          if (pendingRow !== undefined && Number(pendingRow.pending_count) >= PENDING_MAX_PER_MEMBER) {
            abortOutcome = "too_many_pending";
          }
        }
      }

      if (abortOutcome === null && lockedRow !== undefined) {
        let logoChanges = false;
        let logoUrl = null;
        let logoPublicId = null;
        if (uploaded !== null) {
          logoChanges = true;
          logoUrl = uploaded.secure_url;
          logoPublicId = uploaded.public_id;
          oldLogoPublicId = lockedRow.company_logo_public_id;
        } else if (changes.removeLogo && lockedRow.company_logo_public_id !== null) {
          logoChanges = true;
          oldLogoPublicId = lockedRow.company_logo_public_id;
        }

        let salaryMin = null;
        let salaryMax = null;
        let salaryCurrency = null;
        let salaryPeriod = null;
        if (changes.salary !== undefined && changes.salary !== null) {
          salaryMin = changes.salary.min;
          salaryMax = changes.salary.max;
          salaryCurrency = changes.salary.currency;
          salaryPeriod = changes.salary.period;
        }

        await client.query(
          `UPDATE opportunities
              SET title                  = CASE WHEN $2::boolean THEN $3 ELSE title END,
                  company_name           = CASE WHEN $4::boolean THEN $5 ELSE company_name END,
                  company_website        = CASE WHEN $6::boolean THEN $7 ELSE company_website END,
                  location               = CASE WHEN $8::boolean THEN $9 ELSE location END,
                  employment_type        = CASE WHEN $10::boolean THEN $11 ELSE employment_type END,
                  work_mode              = CASE WHEN $12::boolean THEN $13 ELSE work_mode END,
                  salary_min             = CASE WHEN $14::boolean THEN $15::integer ELSE salary_min END,
                  salary_max             = CASE WHEN $14::boolean THEN $16::integer ELSE salary_max END,
                  salary_currency        = CASE WHEN $14::boolean THEN $17 ELSE salary_currency END,
                  salary_period          = CASE WHEN $14::boolean THEN $18 ELSE salary_period END,
                  summary                = CASE WHEN $19::boolean THEN $20 ELSE summary END,
                  description            = CASE WHEN $19::boolean THEN $21 ELSE description END,
                  responsibilities       = CASE WHEN $22::boolean THEN $23::text[] ELSE responsibilities END,
                  qualifications         = CASE WHEN $24::boolean THEN $25::text[] ELSE qualifications END,
                  apply_url              = CASE WHEN $26::boolean THEN $27 ELSE apply_url END,
                  apply_email            = CASE WHEN $28::boolean THEN $29 ELSE apply_email END,
                  closes_at              = CASE WHEN $30::boolean THEN $31::timestamptz ELSE closes_at END,
                  company_logo_url       = CASE WHEN $32::boolean THEN $33 ELSE company_logo_url END,
                  company_logo_public_id = CASE WHEN $32::boolean THEN $34 ELSE company_logo_public_id END,
                  status                 = $35,
                  published_at           = CASE WHEN $35 = 'published' THEN COALESCE(published_at, now()) ELSE published_at END,
                  submitted_at           = CASE WHEN $36::boolean THEN now() ELSE submitted_at END,
                  rejection_reason       = CASE WHEN $35 = 'rejected' THEN rejection_reason ELSE NULL END
            WHERE id = $1`,
          [
            opportunityId,
            changes.title !== undefined,
            changes.title ?? null,
            changes.companyName !== undefined,
            changes.companyName ?? null,
            changes.companyWebsite !== undefined,
            changes.companyWebsite ?? null,
            changes.location !== undefined,
            changes.location ?? null,
            changes.employmentType !== undefined,
            changes.employmentType ?? null,
            changes.workMode !== undefined,
            changes.workMode ?? null,
            changes.salary !== undefined,
            salaryMin,
            salaryMax,
            salaryCurrency,
            salaryPeriod,
            changes.description !== undefined,
            changes.summary ?? null,
            changes.description ?? null,
            changes.responsibilities !== undefined,
            changes.responsibilities ?? null,
            changes.qualifications !== undefined,
            changes.qualifications ?? null,
            changes.applyUrl !== undefined,
            changes.applyUrl ?? null,
            changes.applyEmail !== undefined,
            changes.applyEmail ?? null,
            changes.closesAt !== undefined,
            changes.closesAt ?? null,
            logoChanges,
            logoUrl,
            logoPublicId,
            newStatus,
            resubmitted,
          ],
        );

        if (changes.tags !== undefined) {
          await client.query("DELETE FROM opportunity_tags WHERE opportunity_id = $1", [opportunityId]);
          if (changes.tags.length > 0) {
            await client.query(
              `INSERT INTO tags (name)
               SELECT unnest($1::text[])
               ON CONFLICT (name) DO NOTHING`,
              [changes.tags],
            );
            await client.query(
              `INSERT INTO opportunity_tags (opportunity_id, tag_id)
               SELECT $1, t.id FROM tags t WHERE t.name = ANY ($2::text[])`,
              [opportunityId, changes.tags],
            );
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_UPDATE] Editing opportunity ${opportunityId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[OPPORTUNITIES_UPDATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
          );
        }
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] Deleting the logo upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    return { outcome: abortOutcome };
  }

  if (oldLogoPublicId !== null) {
    try {
      await cloudinary.uploader.destroy(oldLogoPublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      // The edit is saved; a leftover file is not worth failing for.
      process.stderr.write(
        `[OPPORTUNITIES_UPDATE] Deleting the old logo ${oldLogoPublicId} of opportunity ${opportunityId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let readBack;
  try {
    readBack = await getOpportunity(opportunityId, userId, role);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Reading back updated opportunity ${opportunityId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`Opportunity ${opportunityId} was saved but can't be read back`);
  }
  return { outcome: "updated", opportunity: readBack.opportunity };
};

// ===========================================================================
// POST /opportunities/:opportunityId/close
// ===========================================================================
// Closes it now (the poster found someone, or the job is gone). The poster or a
// moderator. To reopen, the poster edits the closing date.
export const closeOpportunity = async (
  userId: string,
  role: UserRole,
  opportunityId: string,
): Promise<CloseOpportunityResult> => {
  let roleCanCloseAny = false;
  if (ROLES_THAT_CAN_DELETE_ANY_OPPORTUNITY.includes(role)) {
    roleCanCloseAny = true;
  }

  let result;
  try {
    result = await pool.query<{ poster_id: string | null; status: OpportunityStatus; is_closed: boolean; closed_now: boolean }>(
      `WITH target AS (
         SELECT id, poster_id, status, closes_at <= now() AS is_closed
           FROM opportunities
          WHERE id = $1
            AND removed_at IS NULL
       ),
       closed AS (
         UPDATE opportunities o
            SET closes_at = now()
           FROM target t
          WHERE o.id = t.id
            AND NOT t.is_closed
            AND (t.poster_id = $2::uuid OR $3::boolean)
          RETURNING o.id
       )
       SELECT t.poster_id,
              t.status,
              t.is_closed,
              EXISTS (SELECT 1 FROM closed) AS closed_now
         FROM target t`,
      [opportunityId, userId, roleCanCloseAny],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CLOSE] Closing opportunity ${opportunityId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  if (row.poster_id !== userId && !roleCanCloseAny) {
    let isReviewer = false;
    if (ROLES_THAT_REVIEW_OPPORTUNITIES.includes(role)) {
      isReviewer = true;
    }
    if (row.status !== "published" && !isReviewer) {
      return { outcome: "not_found" };
    }
    return { outcome: "forbidden" };
  }
  if (!row.closed_now) {
    return { outcome: "already_closed" };
  }

  let readBack;
  try {
    readBack = await getOpportunity(opportunityId, userId, role);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CLOSE] Reading back closed opportunity ${opportunityId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`Opportunity ${opportunityId} was closed but can't be read back`);
  }
  return { outcome: "closed", opportunity: readBack.opportunity };
};

// ===========================================================================
// DELETE /opportunities/:opportunityId
// ===========================================================================
// The poster, or a moderator. Its tags links and reports go with it (CASCADE); the logo
// is deleted from Cloudinary after the commit.
export const deleteOpportunity = async (
  userId: string,
  role: UserRole,
  opportunityId: string,
): Promise<DeleteOpportunityResult> => {
  let roleCanDeleteAny = false;
  if (ROLES_THAT_CAN_DELETE_ANY_OPPORTUNITY.includes(role)) {
    roleCanDeleteAny = true;
  }

  let result;
  try {
    result = await pool.query<{
      poster_id: string | null;
      status: OpportunityStatus;
      deleted: boolean;
      logo_public_id: string | null;
    }>(
      `WITH target AS (
         SELECT id, poster_id, status, company_logo_public_id
           FROM opportunities
          WHERE id = $1
            AND removed_at IS NULL
       ),
       deleted AS (
         DELETE FROM opportunities o
          USING target t
          WHERE o.id = t.id
            AND (t.poster_id = $2::uuid OR $3::boolean)
          RETURNING o.id, o.title, o.company_name
       ),
       -- Deleted by someone other than the poster: moderation, recorded in the same
       -- statement (so both happen or neither).
       logged AS (
         INSERT INTO moderation_actions
           (actor_id, actor_username, actor_role, action, target_type, target_id,
            subject_user_id, subject_username, details)
         SELECT a.id, a.username, $4, 'opportunity.delete', 'opportunity', d.id,
                t.poster_id, su.username,
                jsonb_build_object('title', d.title, 'companyName', d.company_name)
           FROM deleted d
           JOIN target t ON t.id = d.id
           JOIN users a ON a.id = $2::uuid
           LEFT JOIN users su ON su.id = t.poster_id
          WHERE t.poster_id IS DISTINCT FROM $2::uuid
       )
       SELECT t.poster_id,
              t.status,
              EXISTS (SELECT 1 FROM deleted) AS deleted,
              t.company_logo_public_id AS logo_public_id
         FROM target t`,
      [opportunityId, userId, roleCanDeleteAny, role],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_DELETE] Deleting opportunity ${opportunityId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  if (!row.deleted) {
    let isReviewer = false;
    if (ROLES_THAT_REVIEW_OPPORTUNITIES.includes(role)) {
      isReviewer = true;
    }
    if (row.status !== "published" && !isReviewer) {
      return { outcome: "not_found" };
    }
    return { outcome: "forbidden" };
  }

  if (row.poster_id !== userId) {
    process.stdout.write(
      `[OPPORTUNITIES_DELETE] Opportunity ${opportunityId} was deleted by moderator ${userId} (role ${role}), not by its poster (in the moderation log).\n`,
    );
  }

  if (row.logo_public_id !== null) {
    try {
      await cloudinary.uploader.destroy(row.logo_public_id, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_DELETE] Deleting the logo ${row.logo_public_id} of opportunity ${opportunityId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  return { outcome: "deleted" };
};

// ===========================================================================
// POST /opportunities/:opportunityId/approve   (reviewers)
// ===========================================================================
// Publishes a pending opportunity. Open reports on it are dismissed (a reviewer looked
// at it and found it fine).
export const approveOpportunity = async (
  reviewerId: string,
  reviewerRole: UserRole,
  opportunityId: string,
): Promise<ReviewOpportunityResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_APPROVE] Getting a database connection for opportunity ${opportunityId} (reviewer ${reviewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "not_pending" | "already_closed" | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ status: OpportunityStatus; is_closed: boolean }>(
        "SELECT status, closes_at <= now() AS is_closed FROM opportunities WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [opportunityId],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.status !== "pending") {
        abortOutcome = "not_pending";
      } else if (lockedRow.is_closed) {
        // Its closing date passed while it waited: the poster must pick a new date.
        abortOutcome = "already_closed";
      }

      if (abortOutcome === null) {
        await client.query(
          `UPDATE opportunities
              SET status = 'published',
                  published_at = COALESCE(published_at, now()),
                  reviewed_by = $2,
                  reviewed_at = now(),
                  rejection_reason = NULL,
                  held_for_reports_at = NULL
            WHERE id = $1`,
          [opportunityId, reviewerId],
        );
        await client.query(
          `UPDATE opportunity_reports
              SET status = 'dismissed',
                  resolved_by = $2,
                  resolved_at = now(),
                  resolution_note = 'Reviewed and approved.'
            WHERE opportunity_id = $1
              AND status = 'open'`,
          [opportunityId, reviewerId],
        );
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, details)
           SELECT a.id, a.username, $3, 'opportunity.approve', 'opportunity', o.id,
                  o.poster_id, su.username,
                  jsonb_build_object('title', o.title, 'companyName', o.company_name)
             FROM opportunities o
             JOIN users a ON a.id = $2
             LEFT JOIN users su ON su.id = o.poster_id
            WHERE o.id = $1`,
          [opportunityId, reviewerId, reviewerRole],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_APPROVE] Approving opportunity ${opportunityId} (reviewer ${reviewerId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[OPPORTUNITIES_APPROVE] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  let readBack;
  try {
    readBack = await getOpportunity(opportunityId, reviewerId, reviewerRole);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_APPROVE] Reading back approved opportunity ${opportunityId} (reviewer ${reviewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`Opportunity ${opportunityId} was approved but can't be read back`);
  }

  // Tell the poster, in the background: the decision is saved either way, so a failure
  // here is logged and nothing more.
  let posterResult = null;
  try {
    posterResult = await pool.query<{ id: string; email: string; display_name: string; title: string; can_email: boolean }>(
      `SELECT u.id, u.email, u.display_name, o.title,
              (u.email_verified_at IS NOT NULL) AS can_email
         FROM opportunities o
         JOIN users u ON u.id = o.poster_id
        WHERE o.id = $1
          AND u.delete_after IS NULL`,
      [opportunityId],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_APPROVE] Reading the poster of opportunity ${opportunityId} for the approval email failed, no email sent: ${inspect(err, { depth: null })}\n`,
    );
  }
  const poster = posterResult?.rows[0];
  // The bell (in-app), even when they can't be emailed.
  if (poster !== undefined && poster.id !== reviewerId) {
    try {
      await notifyNotice({
        recipientId: poster.id,
        type: "OPPORTUNITY_APPROVED",
        title: `Your opportunity "${poster.title}" was approved and is live.`,
        body: null,
        link: `/opportunities/${opportunityId}`,
        postId: null,
        opportunityId: opportunityId,
      });
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_APPROVE] Notifying the poster of opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (poster !== undefined && poster.id !== reviewerId && poster.can_email) {
    sendOpportunityApprovedEmail(poster.email, poster.display_name, poster.title, opportunityId).catch(
      (err: unknown) => {
        process.stderr.write(
          `[OPPORTUNITIES_APPROVE] Background approval email for opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
        );
      },
    );
  }

  return { outcome: "done", opportunity: readBack.opportunity };
};

// ===========================================================================
// POST /opportunities/:opportunityId/reject   (reviewers)
// ===========================================================================
// Rejects a pending opportunity, or takes down a published one. The poster sees the
// reason and can edit it to resubmit. Open reports on it are marked resolved.
export const rejectOpportunity = async (
  reviewerId: string,
  reviewerRole: UserRole,
  opportunityId: string,
  reason: string,
): Promise<ReviewOpportunityResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REJECT] Getting a database connection for opportunity ${opportunityId} (reviewer ${reviewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "already_rejected" | null = null;
  // For the poster's email: refused while pending, or taken down after publishing.
  let statusBefore: OpportunityStatus | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ status: OpportunityStatus }>(
        "SELECT status FROM opportunities WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [opportunityId],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined) {
        abortOutcome = "not_found";
      } else if (lockedRow.status === "rejected") {
        abortOutcome = "already_rejected";
      } else {
        statusBefore = lockedRow.status;
      }

      if (abortOutcome === null) {
        await client.query(
          `UPDATE opportunities
              SET status = 'rejected',
                  reviewed_by = $2,
                  reviewed_at = now(),
                  rejection_reason = $3,
                  held_for_reports_at = NULL
            WHERE id = $1`,
          [opportunityId, reviewerId, reason],
        );
        await client.query(
          `UPDATE opportunity_reports
              SET status = 'resolved',
                  resolved_by = $2,
                  resolved_at = now(),
                  resolution_note = 'The opportunity was rejected.'
            WHERE opportunity_id = $1
              AND status = 'open'`,
          [opportunityId, reviewerId],
        );
        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $3, 'opportunity.reject', 'opportunity', o.id,
                  o.poster_id, su.username, $4,
                  jsonb_build_object('title', o.title, 'companyName', o.company_name,
                                     'statusBefore', $5::text)
             FROM opportunities o
             JOIN users a ON a.id = $2
             LEFT JOIN users su ON su.id = o.poster_id
            WHERE o.id = $1`,
          [opportunityId, reviewerId, reviewerRole, reason, lockedRow?.status ?? null],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_REJECT] Rejecting opportunity ${opportunityId} (reviewer ${reviewerId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[OPPORTUNITIES_REJECT] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  let readBack;
  try {
    readBack = await getOpportunity(opportunityId, reviewerId, reviewerRole);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REJECT] Reading back rejected opportunity ${opportunityId} (reviewer ${reviewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`Opportunity ${opportunityId} was rejected but can't be read back`);
  }

  // Tell the poster, in the background: the decision is saved either way, so a failure
  // here is logged and nothing more.
  let posterResult = null;
  try {
    posterResult = await pool.query<{ id: string; email: string; display_name: string; title: string; can_email: boolean }>(
      `SELECT u.id, u.email, u.display_name, o.title,
              (u.email_verified_at IS NOT NULL) AS can_email
         FROM opportunities o
         JOIN users u ON u.id = o.poster_id
        WHERE o.id = $1
          AND u.delete_after IS NULL`,
      [opportunityId],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REJECT] Reading the poster of opportunity ${opportunityId} for the rejection email failed, no email sent: ${inspect(err, { depth: null })}\n`,
    );
  }
  const poster = posterResult?.rows[0];
  if (poster !== undefined && poster.id !== reviewerId) {
    try {
      await notifyNotice({
        recipientId: poster.id,
        type: "OPPORTUNITY_REJECTED",
        title: `Your opportunity "${poster.title}" was not approved.`,
        body: `Reason: ${reason}`,
        link: `/opportunities/${opportunityId}`,
        postId: null,
        opportunityId: opportunityId,
      });
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_REJECT] Notifying the poster of opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  if (poster !== undefined && poster.id !== reviewerId && poster.can_email) {
    sendOpportunityRejectedEmail(
      poster.email,
      poster.display_name,
      poster.title,
      reason,
      opportunityId,
      statusBefore === "published",
    ).catch((err: unknown) => {
      process.stderr.write(
        `[OPPORTUNITIES_REJECT] Background rejection email for opportunity ${opportunityId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "done", opportunity: readBack.opportunity };
};

// ===========================================================================
// POST /opportunities/:opportunityId/reports
// ===========================================================================
// One open report per member per opportunity. REPORTS_TO_HOLD_FOR_REVIEW open reports
// from different members send a published opportunity back to the review queue.
export const reportOpportunity = async (
  reporterId: string,
  opportunityId: string,
  reason: ReportReason,
  details: string | null,
): Promise<ReportOpportunityResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT] Getting a database connection for opportunity ${opportunityId} (reporter ${reporterId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "own_opportunity" | "already_reported" | null = null;
  let heldForReview = false;

  try {
    try {
      await client.query("BEGIN");

      // Locking the opportunity makes reports on it wait for each other: the "already
      // reported" check and the hold count below can't race.
      const locked = await client.query<{ poster_id: string | null; status: OpportunityStatus; poster_visible: boolean }>(
        `SELECT o.poster_id,
                o.status,
                (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
                  AS poster_visible
           FROM opportunities o
           LEFT JOIN users u ON u.id = o.poster_id AND u.delete_after IS NULL
          WHERE o.id = $1
            AND o.removed_at IS NULL
            FOR UPDATE OF o`,
        [opportunityId],
      );
      const lockedRow = locked.rows[0];
      if (lockedRow === undefined || lockedRow.status !== "published" || !lockedRow.poster_visible) {
        abortOutcome = "not_found";
      } else if (lockedRow.poster_id === reporterId) {
        abortOutcome = "own_opportunity";
      }

      if (abortOutcome === null) {
        const existing = await client.query(
          `SELECT 1
             FROM opportunity_reports
            WHERE opportunity_id = $1
              AND reporter_id = $2
              AND status = 'open'`,
          [opportunityId, reporterId],
        );
        if (existing.rows.length > 0) {
          abortOutcome = "already_reported";
        }
      }

      if (abortOutcome === null) {
        await client.query(
          `INSERT INTO opportunity_reports (opportunity_id, reporter_id, reason, details)
           VALUES ($1, $2, $3, $4)`,
          [opportunityId, reporterId, reason, details],
        );

        const counted = await client.query<{ reporters_count: string }>(
          `SELECT count(DISTINCT reporter_id) AS reporters_count
             FROM opportunity_reports
            WHERE opportunity_id = $1
              AND status = 'open'
              AND reporter_id IS NOT NULL`,
          [opportunityId],
        );
        const countedRow = counted.rows[0];
        if (countedRow !== undefined && Number(countedRow.reporters_count) >= REPORTS_TO_HOLD_FOR_REVIEW) {
          await client.query(
            `UPDATE opportunities
                SET status = 'pending',
                    held_for_reports_at = now(),
                    submitted_at = now()
              WHERE id = $1`,
            [opportunityId],
          );
          heldForReview = true;
        }

        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_REPORT] Reporting opportunity ${opportunityId} (reporter ${reporterId}, reason ${reason}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[OPPORTUNITIES_REPORT] ROLLBACK failed for opportunity ${opportunityId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  if (heldForReview) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT] Opportunity ${opportunityId} reached ${REPORTS_TO_HOLD_FOR_REVIEW} open reports and is held for review.\n`,
    );
  }

  return { outcome: "reported", heldForReview: heldForReview };
};

// ===========================================================================
// GET /opportunities/reports   (reviewers)
// ===========================================================================
// Newest first, one status at a time (open by default).
export const listReports = async (
  status: ReportStatus,
  cursor: ReportListCursor | null,
  limit: number,
): Promise<OpportunityReportPage> => {
  let cursorCreatedAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorCreatedAt = cursor.createdAt;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<ReportRow>(
      `SELECT r.id,
              r.reason,
              r.details,
              r.status,
              r.resolution_note,
              to_char(r.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS resolved_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              u.id AS reporter_id,
              u.username AS reporter_username,
              u.display_name AS reporter_display_name,
              u.avatar_url AS reporter_avatar_url,
              o.id AS opportunity_id,
              o.title AS opportunity_title,
              o.company_name AS opportunity_company_name,
              o.status AS opportunity_status
         FROM opportunity_reports r
         JOIN opportunities o ON o.id = r.opportunity_id
         LEFT JOIN users u ON u.id = r.reporter_id AND u.delete_after IS NULL
        WHERE r.status = $1
          AND ($3::uuid IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $4`,
      [status, cursorCreatedAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORTS_LIST] Listing ${status} reports (cursor ${JSON.stringify(cursor)}, limit ${limit}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = result.rows.length > limit;
  let rows = result.rows;
  if (hasMore) {
    rows = result.rows.slice(0, limit);
  }

  const reports: OpportunityReportItem[] = [];
  for (const row of rows) {
    let reporter = null;
    if (row.reporter_id !== null && row.reporter_username !== null && row.reporter_display_name !== null) {
      reporter = {
        id: row.reporter_id,
        username: row.reporter_username,
        displayName: row.reporter_display_name,
        avatarUrl: row.reporter_avatar_url,
      };
    }
    reports.push({
      id: row.id,
      reason: row.reason,
      details: row.details,
      status: row.status,
      reporter: reporter,
      opportunity: {
        id: row.opportunity_id,
        title: row.opportunity_title,
        companyName: row.opportunity_company_name,
        status: row.opportunity_status,
      },
      resolutionNote: row.resolution_note,
      resolvedAt: row.resolved_at,
      createdAt: row.created_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: ReportListCursor = {
      status: status,
      createdAt: lastRow.created_at,
      id: lastRow.id,
    };
    try {
      nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_REPORTS_LIST] Encoding the next cursor after report ${lastRow.id} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  return { reports: reports, nextCursor: nextCursor };
};

// ===========================================================================
// PATCH /opportunities/reports/:reportId   (reviewers)
// ===========================================================================
// resolved = acted on it; dismissed = nothing wrong. Only an open report can be closed.
export const resolveReport = async (
  reviewerId: string,
  reviewerRole: UserRole,
  reportId: string,
  status: "resolved" | "dismissed",
  note: string | null,
): Promise<ResolveReportResult> => {
  let result;
  try {
    result = await pool.query<ReportRow & { found: boolean; changed: boolean }>(
      `WITH target AS (
         SELECT id, status FROM opportunity_reports WHERE id = $1
       ),
       changed AS (
         UPDATE opportunity_reports r
            SET status = $2,
                resolved_by = $3,
                resolved_at = now(),
                resolution_note = $4
           FROM target t
          WHERE r.id = t.id
            AND t.status = 'open'
          RETURNING r.id, r.status, r.resolution_note, r.resolved_at, r.opportunity_id, r.reason
       ),
       -- Recorded in the moderation log, in the same statement.
       logged AS (
         INSERT INTO moderation_actions
           (actor_id, actor_username, actor_role, action, target_type, target_id,
            subject_user_id, subject_username, reason, details)
         SELECT a.id, a.username, $5, 'opportunity.report_resolve', 'opportunity', c.opportunity_id,
                o.poster_id, su.username, $4,
                jsonb_build_object('reportId', c.id, 'status', c.status, 'reportReason', c.reason,
                                   'title', o.title)
           FROM changed c
           JOIN opportunities o ON o.id = c.opportunity_id
           JOIN users a ON a.id = $3::uuid
           LEFT JOIN users su ON su.id = o.poster_id
       )
       SELECT EXISTS (SELECT 1 FROM target) AS found,
              EXISTS (SELECT 1 FROM changed) AS changed,
              r.id,
              r.reason,
              r.details,
              c.status,
              c.resolution_note,
              to_char(c.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS resolved_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              u.id AS reporter_id,
              u.username AS reporter_username,
              u.display_name AS reporter_display_name,
              u.avatar_url AS reporter_avatar_url,
              o.id AS opportunity_id,
              o.title AS opportunity_title,
              o.company_name AS opportunity_company_name,
              o.status AS opportunity_status
         FROM (SELECT 1) AS always
         LEFT JOIN changed c ON true
         LEFT JOIN opportunity_reports r ON r.id = c.id
         LEFT JOIN opportunities o ON o.id = r.opportunity_id
         LEFT JOIN users u ON u.id = r.reporter_id AND u.delete_after IS NULL`,
      [reportId, status, reviewerId, note, reviewerRole],
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT_RESOLVE] Marking report ${reportId} as ${status} (reviewer ${reviewerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined || !row.found) {
    return { outcome: "not_found" };
  }
  if (!row.changed) {
    return { outcome: "already_resolved" };
  }

  let reporter = null;
  if (row.reporter_id !== null && row.reporter_username !== null && row.reporter_display_name !== null) {
    reporter = {
      id: row.reporter_id,
      username: row.reporter_username,
      displayName: row.reporter_display_name,
      avatarUrl: row.reporter_avatar_url,
    };
  }

  return {
    outcome: "done",
    report: {
      id: row.id,
      reason: row.reason,
      details: row.details,
      status: row.status,
      reporter: reporter,
      opportunity: {
        id: row.opportunity_id,
        title: row.opportunity_title,
        companyName: row.opportunity_company_name,
        status: row.opportunity_status,
      },
      resolutionNote: row.resolution_note,
      resolvedAt: row.resolved_at,
      createdAt: row.created_at,
    },
  };
};
