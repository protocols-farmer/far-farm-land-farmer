// src/features/opportunities/opportunities.controller.ts
//
// HTTP layer of the opportunities feature.
//   GET    /opportunities                          list: scope=all (public), mine, review (reviewers)  (optionalAuth)
//   GET    /opportunities/tags                     tags of the open opportunities           (optionalAuth)
//   GET    /opportunities/reports                  reports, newest first (reviewers)        (requireAuth)
//   PATCH  /opportunities/reports/:reportId        resolve or dismiss a report (reviewers)  (requireAuth)
//   GET    /opportunities/:opportunityId           one opportunity                          (optionalAuth)
//   POST   /opportunities                          create, multipart   (requireAuth, requireVerifiedEmail)
//   PATCH  /opportunities/:opportunityId           edit, multipart     (requireAuth, requireVerifiedEmail)
//   DELETE /opportunities/:opportunityId           delete              (requireAuth)
//   POST   /opportunities/:opportunityId/close     close it now        (requireAuth)
//   POST   /opportunities/:opportunityId/approve   publish (reviewers) (requireAuth)
//   POST   /opportunities/:opportunityId/reject    reject or take down, with a reason (reviewers) (requireAuth)
//   POST   /opportunities/:opportunityId/reports   report it           (requireAuth, requireVerifiedEmail)
//
// Create and edit take multipart/form-data: text fields plus an optional company logo
// in the "logo" field. tags, responsibilities and qualifications are JSON arrays sent
// as text. The description is rich text from the editor and is SANITIZED here, before
// it is ever saved (no images, links https or mailto only).
//
// Create, edit, close and delete count against the per-account OPPORTUNITY_WRITE limit,
// reports against OPPORTUNITY_REPORT. Like the other limits they fail CLOSED (503) when
// Redis is down. Reviewing is not limited (only the two admin roles can).
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT,
  OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS,
  OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT,
  OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { tagNameSchema } from "../posts/posts.schema.ts";
import { DESCRIPTION_SANITIZE_OPTIONS, DESCRIPTION_TEXT_ONLY_OPTIONS } from "./opportunities.sanitize.ts";
import {
  createOpportunityFieldsSchema,
  listItemsSchema,
  opportunityIdSchema,
  opportunityListCursorSchema,
  opportunityListQuerySchema,
  opportunityTagListSchema,
  rejectOpportunitySchema,
  reportIdSchema,
  reportListCursorSchema,
  reportListQuerySchema,
  reportOpportunitySchema,
  resolveReportSchema,
  updateOpportunityFieldsSchema,
} from "./opportunities.schema.ts";
import {
  approveOpportunity,
  closeOpportunity,
  createOpportunity,
  deleteOpportunity,
  getOpportunity,
  listOpportunities,
  listOpportunityTags,
  listReports,
  rejectOpportunity,
  reportOpportunity,
  resolveReport,
  updateOpportunity,
} from "./opportunities.service.ts";
import {
  CLOSES_IN_DEFAULT_DAYS,
  CLOSES_IN_MAX_DAYS,
  DESCRIPTION_HTML_MAX_LENGTH,
  DESCRIPTION_TEXT_MAX_LENGTH,
  DESCRIPTION_TEXT_MIN_LENGTH,
  LOGO_FIELD,
  LOGO_MAX_BYTES,
  OPPORTUNITY_FIELD_MAX_BYTES,
  OPPORTUNITY_FIELDS_MAX_COUNT,
  OPPORTUNITY_TAGS_MAX_COUNT,
  PENDING_MAX_PER_MEMBER,
  REPORT_OTHER_DETAILS_MIN_LENGTH,
  ROLES_THAT_REVIEW_OPPORTUNITIES,
  SALARY_MAX_VALUE,
  SUMMARY_MAX_LENGTH,
} from "./opportunities.types.ts";
import type {
  AllowedLogoType,
  IncomingLogo,
  OpportunityListCursor,
  ReportListCursor,
  SalaryInput,
} from "./opportunities.types.ts";

// Multipart parser for create and edit: text fields plus at most ONE logo, in memory
// (straight to Cloudinary, nothing touches the disk).
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LOGO_MAX_BYTES,
    files: 1,
    fields: OPPORTUNITY_FIELDS_MAX_COUNT,
    fieldSize: OPPORTUNITY_FIELD_MAX_BYTES,
    parts: 1 + OPPORTUNITY_FIELDS_MAX_COUNT,
  },
}).single(LOGO_FIELD);

// ===========================================================================
// GET /opportunities   (optionalAuth)
// ===========================================================================
export const listOpportunitiesController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedQuery = opportunityListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let viewerId: string | null = null;
  let viewerRole = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
    viewerRole = req.authUser.role;
  }

  // "mine" needs an account; the review queue needs a reviewer.
  if (query.scope !== "all" && (viewerId === null || viewerRole === null)) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (query.scope === "review" && (viewerRole === null || !ROLES_THAT_REVIEW_OPPORTUNITIES.includes(viewerRole))) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only reviewers can see the review queue." },
    });
    return;
  }

  const tags: string[] = [];
  if (query.tags !== undefined && query.tags.trim() !== "") {
    for (const rawTag of query.tags.split(",")) {
      if (rawTag.trim() === "") {
        continue;
      }
      const parsedTag = tagNameSchema.safeParse(rawTag);
      if (!parsedTag.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Some of the filters aren't valid.",
            fields: { tags: ["Tags can only use letters, numbers and hyphens."] },
          },
        });
        return;
      }
      if (!tags.includes(parsedTag.data)) {
        tags.push(parsedTag.data);
      }
    }
  }
  if (tags.length > OPPORTUNITY_TAGS_MAX_COUNT) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: { tags: [`You can filter by up to ${OPPORTUNITY_TAGS_MAX_COUNT} tags.`] },
      },
    });
    return;
  }

  // Only letters and numbers are searched: "++" alone is no search at all.
  let search: string | null = null;
  if (query.q !== undefined && /[\p{L}\p{N}]/u.test(query.q)) {
    search = query.q;
  }

  let cursor: OpportunityListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = opportunityListCursorSchema.safeParse(decoded);
    // A cursor only works with the list and sort order it was made for.
    if (
      !parsedCursor.success ||
      parsedCursor.data.scope !== query.scope ||
      parsedCursor.data.sort !== query.sort
    ) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let employmentType = null;
  if (query.employmentType !== undefined) {
    employmentType = query.employmentType;
  }
  let workMode = null;
  if (query.workMode !== undefined) {
    workMode = query.workMode;
  }

  let page;
  try {
    page = await listOpportunities(
      {
        scope: query.scope,
        sort: query.sort,
        search: search,
        employmentType: employmentType,
        workMode: workMode,
        tags: tags,
      },
      viewerId,
      viewerRole,
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_LIST] Listing opportunities for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the opportunities. Please try again." },
    });
    return;
  }

  res.status(200).json({ opportunities: page.opportunities, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /opportunities/tags   (optionalAuth)
// ===========================================================================
export const listOpportunityTagsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  let tags;
  try {
    tags = await listOpportunityTags();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_TAGS] Listing tags failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the tags. Please try again." },
    });
    return;
  }

  res.status(200).json({ tags: tags });
};

// ===========================================================================
// GET /opportunities/:opportunityId   (optionalAuth)
// ===========================================================================
export const getOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  let viewerId: string | null = null;
  let viewerRole = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
    viewerRole = req.authUser.role;
  }

  let result;
  try {
    result = await getOpportunity(parsedId.data, viewerId, viewerRole);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_GET] Reading opportunity ${parsedId.data} for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  res.status(200).json({ opportunity: result.opportunity });
};

// ===========================================================================
// POST /opportunities   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the opportunity as a form." },
    });
    return;
  }

  // Counted BEFORE the upload is read, so a flood of uploads is cut off early.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:opportunity-write:account:${authUser.userId}`,
      OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Opportunity write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've posted and changed a lot of opportunities in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      logoUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Reading the multipart body of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "The logo can be at most 2 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: "An opportunity can have one logo." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FIELD_VALUE") {
        res.status(413).json({
          error: { code: "FIELD_TOO_LARGE", message: "Some of the text is too long." },
        });
        return;
      }
    }
    res.status(400).json({
      error: { code: "INVALID_UPLOAD", message: "We couldn't read that form. Please try again." },
    });
    return;
  }

  // --- Text fields --------------------------------------------------------------------
  const parsedFields = createOpportunityFieldsSchema.safeParse(req.body);
  if (!parsedFields.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedFields.error).fieldErrors,
      },
    });
    return;
  }
  const fields = parsedFields.data;

  // Lists (JSON arrays as text). Left out = empty.
  let responsibilities: string[] = [];
  if (fields.responsibilities !== undefined && fields.responsibilities !== "") {
    let rawResponsibilities: unknown;
    try {
      rawResponsibilities = JSON.parse(fields.responsibilities);
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Unreadable responsibilities field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { responsibilities: ["This must be a list."] },
        },
      });
      return;
    }
    const parsedResponsibilities = listItemsSchema.safeParse(rawResponsibilities);
    if (!parsedResponsibilities.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { responsibilities: parsedResponsibilities.error.issues.map((issue) => issue.message) },
        },
      });
      return;
    }
    responsibilities = parsedResponsibilities.data;
  }

  let qualifications: string[] = [];
  if (fields.qualifications !== undefined && fields.qualifications !== "") {
    let rawQualifications: unknown;
    try {
      rawQualifications = JSON.parse(fields.qualifications);
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Unreadable qualifications field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { qualifications: ["This must be a list."] },
        },
      });
      return;
    }
    const parsedQualifications = listItemsSchema.safeParse(rawQualifications);
    if (!parsedQualifications.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { qualifications: parsedQualifications.error.issues.map((issue) => issue.message) },
        },
      });
      return;
    }
    qualifications = parsedQualifications.data;
  }

  const tags: string[] = [];
  if (fields.tags !== undefined && fields.tags !== "") {
    let rawTags: unknown;
    try {
      rawTags = JSON.parse(fields.tags);
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_CREATE] Unreadable tags field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { tags: ["Tags must be a list."] },
        },
      });
      return;
    }
    const parsedTagList = opportunityTagListSchema.safeParse(rawTags);
    if (!parsedTagList.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { tags: z.flattenError(parsedTagList.error).formErrors },
        },
      });
      return;
    }
    for (const rawTag of parsedTagList.data) {
      const parsedTag = tagNameSchema.safeParse(rawTag);
      if (!parsedTag.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { tags: parsedTag.error.issues.map((issue) => issue.message) },
          },
        });
        return;
      }
      // Same tag twice ("Python" and "python") counts once.
      if (!tags.includes(parsedTag.data)) {
        tags.push(parsedTag.data);
      }
    }
  }

  // --- Description: sanitize, measure, summarize --------------------------------------
  let description;
  let descriptionText;
  try {
    description = sanitizeHtml(fields.description, DESCRIPTION_SANITIZE_OPTIONS);
    // A space after every block, so "<p>a</p><p>b</p>" reads "a b", not "ab".
    const spacedDescription = description.replace(/<\/(p|h1|h2|h3|li|div|blockquote|pre|tr|td|th)>|<br\s*\/?>/gi, "$& ");
    descriptionText = sanitizeHtml(spacedDescription, DESCRIPTION_TEXT_ONLY_OPTIONS)
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&amp;", "&")
      .replace(/\s+/g, " ")
      .trim();
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Sanitizing the description from user ${authUser.userId} (${fields.description.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this opportunity. Please try again." },
    });
    return;
  }
  if (descriptionText.length < DESCRIPTION_TEXT_MIN_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { description: [`The description must be at least ${DESCRIPTION_TEXT_MIN_LENGTH} characters.`] },
      },
    });
    return;
  }
  if (descriptionText.length > DESCRIPTION_TEXT_MAX_LENGTH || description.length > DESCRIPTION_HTML_MAX_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { description: [`The description can be at most ${DESCRIPTION_TEXT_MAX_LENGTH} characters.`] },
      },
    });
    return;
  }
  // The start of the text, cut at a word, for lists.
  let summary = descriptionText;
  if (summary.length > SUMMARY_MAX_LENGTH) {
    const cut = summary.slice(0, SUMMARY_MAX_LENGTH - 1);
    const lastSpace = cut.lastIndexOf(" ");
    if (lastSpace > SUMMARY_MAX_LENGTH / 2) {
      summary = `${cut.slice(0, lastSpace)}…`;
    } else {
      summary = `${cut}…`;
    }
  }

  // --- Pay ----------------------------------------------------------------------------
  // Nothing at all, or a minimum with its currency and period (maximum optional).
  let salary: SalaryInput | null = null;
  const salaryMinText = fields.salaryMin ?? "";
  const salaryMaxText = fields.salaryMax ?? "";
  const salaryCurrencyText = fields.salaryCurrency ?? "";
  const salaryPeriodText = fields.salaryPeriod ?? "";
  if (salaryMinText !== "" || salaryMaxText !== "" || salaryCurrencyText !== "" || salaryPeriodText !== "") {
    const salaryErrors: Record<string, string[]> = {};
    if (salaryMinText === "") {
      salaryErrors["salaryMin"] = ["Please enter the lowest pay (or remove the pay)."];
    }
    if (salaryCurrencyText === "") {
      salaryErrors["salaryCurrency"] = ["Please choose a currency."];
    }
    if (salaryPeriodText === "") {
      salaryErrors["salaryPeriod"] = ["Please choose per hour, day, week, month or year."];
    }
    let salaryMin = 0;
    if (salaryMinText !== "") {
      salaryMin = Number(salaryMinText);
      if (salaryMin > SALARY_MAX_VALUE) {
        salaryErrors["salaryMin"] = ["That amount is too large."];
      }
    }
    let salaryMax: number | null = null;
    if (salaryMaxText !== "") {
      salaryMax = Number(salaryMaxText);
      if (salaryMax > SALARY_MAX_VALUE) {
        salaryErrors["salaryMax"] = ["That amount is too large."];
      } else if (salaryMax < salaryMin) {
        salaryErrors["salaryMax"] = ["The highest pay can't be lower than the lowest pay."];
      }
    }
    if (Object.keys(salaryErrors).length > 0) {
      res.status(400).json({
        error: { code: "VALIDATION_FAILED", message: "Please check the highlighted fields.", fields: salaryErrors },
      });
      return;
    }
    if (salaryPeriodText !== "") {
      salary = { min: salaryMin, max: salaryMax, currency: salaryCurrencyText, period: salaryPeriodText };
    }
  }

  // --- How to apply ---------------------------------------------------------------------
  let applyUrl = null;
  if (fields.applyUrl !== undefined && fields.applyUrl !== "") {
    applyUrl = fields.applyUrl;
  }
  let applyEmail = null;
  if (fields.applyEmail !== undefined && fields.applyEmail !== "") {
    applyEmail = fields.applyEmail.toLowerCase();
  }
  if (applyUrl === null && applyEmail === null) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { applyUrl: ["Please add a link or an email address where people can apply."] },
      },
    });
    return;
  }

  let companyWebsite = null;
  if (fields.companyWebsite !== undefined && fields.companyWebsite !== "") {
    companyWebsite = fields.companyWebsite;
  }

  // --- Closing date: from tomorrow to CLOSES_IN_MAX_DAYS ahead (UTC days) -------------
  const todayMidnight = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`).getTime();
  const firstAllowedDate = new Date(todayMidnight + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const lastAllowedDate = new Date(todayMidnight + CLOSES_IN_MAX_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let closesOnDate = new Date(todayMidnight + CLOSES_IN_DEFAULT_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (fields.closesAt !== undefined) {
    if (fields.closesAt < firstAllowedDate || fields.closesAt > lastAllowedDate) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { closesAt: [`Please choose a closing date between tomorrow and ${CLOSES_IN_MAX_DAYS} days from now.`] },
        },
      });
      return;
    }
    closesOnDate = fields.closesAt;
  }
  // It closes at the very end of that day.
  const closesAt = `${closesOnDate}T23:59:59.999Z`;

  // --- Logo (optional) -------------------------------------------------------------------
  let logo: IncomingLogo | null = null;
  if (req.file !== undefined) {
    if (!CLOUDINARY_ENABLED) {
      res.status(503).json({
        error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
      });
      return;
    }

    const fileBody = req.file.buffer;
    if (fileBody.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "The logo is empty. Please choose another file." },
      });
      return;
    }

    // Never trust the declared type: read the file's first bytes ("magic numbers").
    let detectedType: AllowedLogoType | null = null;
    if (fileBody.length >= 3 && fileBody[0] === 0xff && fileBody[1] === 0xd8 && fileBody[2] === 0xff) {
      detectedType = "image/jpeg";
    }
    if (
      fileBody.length >= 8 &&
      fileBody[0] === 0x89 &&
      fileBody[1] === 0x50 &&
      fileBody[2] === 0x4e &&
      fileBody[3] === 0x47 &&
      fileBody[4] === 0x0d &&
      fileBody[5] === 0x0a &&
      fileBody[6] === 0x1a &&
      fileBody[7] === 0x0a
    ) {
      detectedType = "image/png";
    }
    if (
      fileBody.length >= 12 &&
      fileBody[0] === 0x52 &&
      fileBody[1] === 0x49 &&
      fileBody[2] === 0x46 &&
      fileBody[3] === 0x46 &&
      fileBody[8] === 0x57 &&
      fileBody[9] === 0x45 &&
      fileBody[10] === 0x42 &&
      fileBody[11] === 0x50
    ) {
      detectedType = "image/webp";
    }

    if (detectedType === null) {
      res.status(415).json({
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP logo." },
      });
      return;
    }
    logo = { buffer: fileBody, contentType: detectedType };
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await createOpportunity(
      authUser.userId,
      authUser.role,
      {
        title: fields.title,
        companyName: fields.companyName,
        companyWebsite: companyWebsite,
        location: fields.location,
        employmentType: fields.employmentType,
        workMode: fields.workMode,
        salary: salary,
        summary: summary,
        description: description,
        responsibilities: responsibilities,
        qualifications: qualifications,
        applyUrl: applyUrl,
        applyEmail: applyEmail,
        tags: tags,
        closesAt: closesAt,
      },
      logo,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CREATE] Creating an opportunity for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "too_many_pending") {
    res.status(409).json({
      error: {
        code: "TOO_MANY_PENDING",
        message: `You already have ${PENDING_MAX_PER_MEMBER} opportunities waiting for review. Please wait until they are reviewed.`,
      },
    });
    return;
  }
  if (result.outcome === "invalid_image") {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "That logo couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload the logo. Please try again." },
    });
    return;
  }

  res.status(201).json({ opportunity: result.opportunity });
};

// ===========================================================================
// PATCH /opportunities/:opportunityId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
// Every field is optional: a missing field stays as it is. "" clears the website, the
// apply link or email, and (as salaryMin="") the pay.
export const updateOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  const opportunityId = parsedId.data;

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the opportunity as a form." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:opportunity-write:account:${authUser.userId}`,
      OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Opportunity write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've posted and changed a lot of opportunities in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      logoUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Reading the multipart body of user ${authUser.userId} for opportunity ${opportunityId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "The logo can be at most 2 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: "An opportunity can have one logo." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FIELD_VALUE") {
        res.status(413).json({
          error: { code: "FIELD_TOO_LARGE", message: "Some of the text is too long." },
        });
        return;
      }
    }
    res.status(400).json({
      error: { code: "INVALID_UPLOAD", message: "We couldn't read that form. Please try again." },
    });
    return;
  }

  // --- Text fields --------------------------------------------------------------------
  const parsedFields = updateOpportunityFieldsSchema.safeParse(req.body);
  if (!parsedFields.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedFields.error).fieldErrors,
      },
    });
    return;
  }
  const fields = parsedFields.data;

  let removeLogo = false;
  if (fields.removeLogo === "true") {
    removeLogo = true;
  }

  const salaryTouched =
    fields.salaryMin !== undefined ||
    fields.salaryMax !== undefined ||
    fields.salaryCurrency !== undefined ||
    fields.salaryPeriod !== undefined;

  if (
    fields.title === undefined &&
    fields.companyName === undefined &&
    fields.companyWebsite === undefined &&
    fields.location === undefined &&
    fields.employmentType === undefined &&
    fields.workMode === undefined &&
    !salaryTouched &&
    fields.description === undefined &&
    fields.responsibilities === undefined &&
    fields.qualifications === undefined &&
    fields.applyUrl === undefined &&
    fields.applyEmail === undefined &&
    fields.tags === undefined &&
    fields.closesAt === undefined &&
    !removeLogo &&
    req.file === undefined
  ) {
    res.status(400).json({
      error: { code: "NOTHING_TO_UPDATE", message: "There's nothing to change." },
    });
    return;
  }

  // Lists (JSON arrays as text). "" = empty list.
  let responsibilities: string[] | undefined = undefined;
  if (fields.responsibilities !== undefined) {
    responsibilities = [];
    if (fields.responsibilities !== "") {
      let rawResponsibilities: unknown;
      try {
        rawResponsibilities = JSON.parse(fields.responsibilities);
      } catch (err) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] Unreadable responsibilities field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
        );
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { responsibilities: ["This must be a list."] },
          },
        });
        return;
      }
      const parsedResponsibilities = listItemsSchema.safeParse(rawResponsibilities);
      if (!parsedResponsibilities.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { responsibilities: parsedResponsibilities.error.issues.map((issue) => issue.message) },
          },
        });
        return;
      }
      responsibilities = parsedResponsibilities.data;
    }
  }

  let qualifications: string[] | undefined = undefined;
  if (fields.qualifications !== undefined) {
    qualifications = [];
    if (fields.qualifications !== "") {
      let rawQualifications: unknown;
      try {
        rawQualifications = JSON.parse(fields.qualifications);
      } catch (err) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] Unreadable qualifications field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
        );
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { qualifications: ["This must be a list."] },
          },
        });
        return;
      }
      const parsedQualifications = listItemsSchema.safeParse(rawQualifications);
      if (!parsedQualifications.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { qualifications: parsedQualifications.error.issues.map((issue) => issue.message) },
          },
        });
        return;
      }
      qualifications = parsedQualifications.data;
    }
  }

  let tags: string[] | undefined = undefined;
  if (fields.tags !== undefined) {
    tags = [];
    if (fields.tags !== "") {
      let rawTags: unknown;
      try {
        rawTags = JSON.parse(fields.tags);
      } catch (err) {
        process.stderr.write(
          `[OPPORTUNITIES_UPDATE] Unreadable tags field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
        );
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { tags: ["Tags must be a list."] },
          },
        });
        return;
      }
      const parsedTagList = opportunityTagListSchema.safeParse(rawTags);
      if (!parsedTagList.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { tags: z.flattenError(parsedTagList.error).formErrors },
          },
        });
        return;
      }
      for (const rawTag of parsedTagList.data) {
        const parsedTag = tagNameSchema.safeParse(rawTag);
        if (!parsedTag.success) {
          res.status(400).json({
            error: {
              code: "VALIDATION_FAILED",
              message: "Please check the highlighted fields.",
              fields: { tags: parsedTag.error.issues.map((issue) => issue.message) },
            },
          });
          return;
        }
        if (!tags.includes(parsedTag.data)) {
          tags.push(parsedTag.data);
        }
      }
    }
  }

  // --- Description (with its summary) ---------------------------------------------------
  let description: string | undefined = undefined;
  let summary: string | undefined = undefined;
  if (fields.description !== undefined) {
    let descriptionText;
    try {
      description = sanitizeHtml(fields.description, DESCRIPTION_SANITIZE_OPTIONS);
      const spacedDescription = description.replace(/<\/(p|h1|h2|h3|li|div|blockquote|pre|tr|td|th)>|<br\s*\/?>/gi, "$& ");
      descriptionText = sanitizeHtml(spacedDescription, DESCRIPTION_TEXT_ONLY_OPTIONS)
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'")
        .replaceAll("&amp;", "&")
        .replace(/\s+/g, " ")
        .trim();
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_UPDATE] Sanitizing the description from user ${authUser.userId} for opportunity ${opportunityId} (${fields.description.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "We couldn't save this opportunity. Please try again." },
      });
      return;
    }
    if (descriptionText.length < DESCRIPTION_TEXT_MIN_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { description: [`The description must be at least ${DESCRIPTION_TEXT_MIN_LENGTH} characters.`] },
        },
      });
      return;
    }
    if (descriptionText.length > DESCRIPTION_TEXT_MAX_LENGTH || description.length > DESCRIPTION_HTML_MAX_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { description: [`The description can be at most ${DESCRIPTION_TEXT_MAX_LENGTH} characters.`] },
        },
      });
      return;
    }
    summary = descriptionText;
    if (summary.length > SUMMARY_MAX_LENGTH) {
      const cut = summary.slice(0, SUMMARY_MAX_LENGTH - 1);
      const lastSpace = cut.lastIndexOf(" ");
      if (lastSpace > SUMMARY_MAX_LENGTH / 2) {
        summary = `${cut.slice(0, lastSpace)}…`;
      } else {
        summary = `${cut}…`;
      }
    }
  }

  // --- Pay (changed as a whole) ---------------------------------------------------------
  let salary: SalaryInput | null | undefined = undefined;
  if (salaryTouched) {
    const salaryMinText = fields.salaryMin ?? "";
    const salaryMaxText = fields.salaryMax ?? "";
    const salaryCurrencyText = fields.salaryCurrency ?? "";
    const salaryPeriodText = fields.salaryPeriod ?? "";
    if (salaryMinText === "" && salaryMaxText === "" && salaryCurrencyText === "" && salaryPeriodText === "") {
      salary = null;
    } else {
      const salaryErrors: Record<string, string[]> = {};
      if (salaryMinText === "") {
        salaryErrors["salaryMin"] = ["Please enter the lowest pay (or remove the pay)."];
      }
      if (salaryCurrencyText === "") {
        salaryErrors["salaryCurrency"] = ["Please choose a currency."];
      }
      if (salaryPeriodText === "") {
        salaryErrors["salaryPeriod"] = ["Please choose per hour, day, week, month or year."];
      }
      let salaryMin = 0;
      if (salaryMinText !== "") {
        salaryMin = Number(salaryMinText);
        if (salaryMin > SALARY_MAX_VALUE) {
          salaryErrors["salaryMin"] = ["That amount is too large."];
        }
      }
      let salaryMax: number | null = null;
      if (salaryMaxText !== "") {
        salaryMax = Number(salaryMaxText);
        if (salaryMax > SALARY_MAX_VALUE) {
          salaryErrors["salaryMax"] = ["That amount is too large."];
        } else if (salaryMax < salaryMin) {
          salaryErrors["salaryMax"] = ["The highest pay can't be lower than the lowest pay."];
        }
      }
      if (Object.keys(salaryErrors).length > 0) {
        res.status(400).json({
          error: { code: "VALIDATION_FAILED", message: "Please check the highlighted fields.", fields: salaryErrors },
        });
        return;
      }
      if (salaryPeriodText !== "") {
        salary = { min: salaryMin, max: salaryMax, currency: salaryCurrencyText, period: salaryPeriodText };
      }
    }
  }

  // "" clears these.
  let companyWebsite: string | null | undefined = undefined;
  if (fields.companyWebsite !== undefined) {
    if (fields.companyWebsite === "") {
      companyWebsite = null;
    } else {
      companyWebsite = fields.companyWebsite;
    }
  }
  let applyUrl: string | null | undefined = undefined;
  if (fields.applyUrl !== undefined) {
    if (fields.applyUrl === "") {
      applyUrl = null;
    } else {
      applyUrl = fields.applyUrl;
    }
  }
  let applyEmail: string | null | undefined = undefined;
  if (fields.applyEmail !== undefined) {
    if (fields.applyEmail === "") {
      applyEmail = null;
    } else {
      applyEmail = fields.applyEmail.toLowerCase();
    }
  }

  // --- Closing date ------------------------------------------------------------------------
  let closesAt: string | undefined = undefined;
  if (fields.closesAt !== undefined) {
    const todayMidnight = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`).getTime();
    const firstAllowedDate = new Date(todayMidnight + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const lastAllowedDate = new Date(todayMidnight + CLOSES_IN_MAX_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (fields.closesAt < firstAllowedDate || fields.closesAt > lastAllowedDate) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { closesAt: [`Please choose a closing date between tomorrow and ${CLOSES_IN_MAX_DAYS} days from now.`] },
        },
      });
      return;
    }
    closesAt = `${fields.closesAt}T23:59:59.999Z`;
  }

  // --- Logo (optional) -------------------------------------------------------------------
  let logo: IncomingLogo | null = null;
  if (req.file !== undefined) {
    if (!CLOUDINARY_ENABLED) {
      res.status(503).json({
        error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
      });
      return;
    }

    const fileBody = req.file.buffer;
    if (fileBody.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "The logo is empty. Please choose another file." },
      });
      return;
    }

    let detectedType: AllowedLogoType | null = null;
    if (fileBody.length >= 3 && fileBody[0] === 0xff && fileBody[1] === 0xd8 && fileBody[2] === 0xff) {
      detectedType = "image/jpeg";
    }
    if (
      fileBody.length >= 8 &&
      fileBody[0] === 0x89 &&
      fileBody[1] === 0x50 &&
      fileBody[2] === 0x4e &&
      fileBody[3] === 0x47 &&
      fileBody[4] === 0x0d &&
      fileBody[5] === 0x0a &&
      fileBody[6] === 0x1a &&
      fileBody[7] === 0x0a
    ) {
      detectedType = "image/png";
    }
    if (
      fileBody.length >= 12 &&
      fileBody[0] === 0x52 &&
      fileBody[1] === 0x49 &&
      fileBody[2] === 0x46 &&
      fileBody[3] === 0x46 &&
      fileBody[8] === 0x57 &&
      fileBody[9] === 0x45 &&
      fileBody[10] === 0x42 &&
      fileBody[11] === 0x50
    ) {
      detectedType = "image/webp";
    }

    if (detectedType === null) {
      res.status(415).json({
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP logo." },
      });
      return;
    }
    logo = { buffer: fileBody, contentType: detectedType };
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await updateOpportunity(
      authUser.userId,
      authUser.role,
      opportunityId,
      {
        title: fields.title,
        companyName: fields.companyName,
        companyWebsite: companyWebsite,
        location: fields.location,
        employmentType: fields.employmentType,
        workMode: fields.workMode,
        salary: salary,
        summary: summary,
        description: description,
        responsibilities: responsibilities,
        qualifications: qualifications,
        applyUrl: applyUrl,
        applyEmail: applyEmail,
        tags: tags,
        closesAt: closesAt,
        removeLogo: removeLogo,
      },
      logo,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_UPDATE] Editing opportunity ${opportunityId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only edit your own opportunities." },
    });
    return;
  }
  if (result.outcome === "too_many_pending") {
    res.status(409).json({
      error: {
        code: "TOO_MANY_PENDING",
        message: `You already have ${PENDING_MAX_PER_MEMBER} opportunities waiting for review. Please wait until they are reviewed before sending this one back.`,
      },
    });
    return;
  }
  if (result.outcome === "no_way_to_apply") {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { applyUrl: ["Please keep a link or an email address where people can apply."] },
      },
    });
    return;
  }
  if (result.outcome === "invalid_image") {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "That logo couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload the logo. Please try again." },
    });
    return;
  }

  res.status(200).json({ opportunity: result.opportunity });
};

// ===========================================================================
// DELETE /opportunities/:opportunityId   (requireAuth)
// ===========================================================================
export const deleteOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:opportunity-write:account:${authUser.userId}`,
      OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_DELETE] Opportunity write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've posted and changed a lot of opportunities in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await deleteOpportunity(authUser.userId, authUser.role, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_DELETE] Deleting opportunity ${parsedId.data} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only delete your own opportunities." },
    });
    return;
  }

  res.status(204).end();
};

// ===========================================================================
// POST /opportunities/:opportunityId/close   (requireAuth)
// ===========================================================================
export const closeOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:opportunity-write:account:${authUser.userId}`,
      OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CLOSE] Opportunity write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've posted and changed a lot of opportunities in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await closeOpportunity(authUser.userId, authUser.role, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_CLOSE] Closing opportunity ${parsedId.data} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't close this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only close your own opportunities." },
    });
    return;
  }
  if (result.outcome === "already_closed") {
    res.status(409).json({
      error: { code: "ALREADY_CLOSED", message: "This opportunity is already closed." },
    });
    return;
  }

  res.status(200).json({ opportunity: result.opportunity });
};

// ===========================================================================
// POST /opportunities/:opportunityId/approve   (requireAuth, reviewers)
// ===========================================================================
export const approveOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (!ROLES_THAT_REVIEW_OPPORTUNITIES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only reviewers can approve opportunities." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  let result;
  try {
    result = await approveOpportunity(authUser.userId, authUser.role, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_APPROVE] Approving opportunity ${parsedId.data} by reviewer ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't approve this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "not_pending") {
    res.status(409).json({
      error: { code: "NOT_PENDING", message: "This opportunity isn't waiting for review." },
    });
    return;
  }
  if (result.outcome === "already_closed") {
    res.status(409).json({
      error: {
        code: "ALREADY_CLOSED",
        message: "Its closing date has passed. Reject it with a note asking the poster to choose a new date.",
      },
    });
    return;
  }
  if (result.outcome === "already_rejected") {
    res.status(409).json({
      error: { code: "NOT_PENDING", message: "This opportunity isn't waiting for review." },
    });
    return;
  }

  res.status(200).json({ opportunity: result.opportunity });
};

// ===========================================================================
// POST /opportunities/:opportunityId/reject   (requireAuth, reviewers)
// ===========================================================================
// Works on a pending opportunity (review) and on a published one (take it down).
export const rejectOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (!ROLES_THAT_REVIEW_OPPORTUNITIES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only reviewers can reject opportunities." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  const parsedBody = rejectOpportunitySchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }

  let result;
  try {
    result = await rejectOpportunity(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REJECT] Rejecting opportunity ${parsedId.data} by reviewer ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't reject this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "already_rejected") {
    res.status(409).json({
      error: { code: "ALREADY_REJECTED", message: "This opportunity is already rejected." },
    });
    return;
  }
  if (result.outcome === "not_pending" || result.outcome === "already_closed") {
    res.status(409).json({
      error: { code: "NOT_PENDING", message: "This opportunity can't be rejected right now." },
    });
    return;
  }

  res.status(200).json({ opportunity: result.opportunity });
};

// ===========================================================================
// POST /opportunities/:opportunityId/reports   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const reportOpportunityController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsedId = opportunityIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }

  const parsedBody = reportOpportunitySchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }
  const body = parsedBody.data;

  let details: string | null = null;
  if (body.details !== undefined && body.details !== "") {
    details = body.details;
  }
  // "Other" needs a few words, or the reviewers can't tell what is wrong.
  if (body.reason === "OTHER" && (details === null || details.length < REPORT_OTHER_DETAILS_MIN_LENGTH)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { details: [`Please tell us what is wrong (at least ${REPORT_OTHER_DETAILS_MIN_LENGTH} characters).`] },
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:opportunity-report:account:${authUser.userId}`,
      OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT] Report rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of reports today. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await reportOpportunity(authUser.userId, parsedId.data, body.reason, details);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT] Reporting opportunity ${parsedId.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your report. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "own_opportunity") {
    res.status(400).json({
      error: { code: "OWN_OPPORTUNITY", message: "You can't report your own opportunity." },
    });
    return;
  }
  if (result.outcome === "already_reported") {
    res.status(409).json({
      error: { code: "ALREADY_REPORTED", message: "You've already reported this. Our reviewers will look at it." },
    });
    return;
  }

  // Whether it was held for review is the reviewers' business, not the reporter's.
  res.status(204).end();
};

// ===========================================================================
// GET /opportunities/reports   (requireAuth, reviewers)
// ===========================================================================
export const listReportsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (!ROLES_THAT_REVIEW_OPPORTUNITIES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only reviewers can see reports." },
    });
    return;
  }

  const parsedQuery = reportListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let cursor: ReportListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[OPPORTUNITIES_REPORTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = reportListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success || parsedCursor.data.status !== query.status) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listReports(query.status, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORTS_LIST] Listing reports for reviewer ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the reports. Please try again." },
    });
    return;
  }

  res.status(200).json({ reports: page.reports, nextCursor: page.nextCursor });
};

// ===========================================================================
// PATCH /opportunities/reports/:reportId   (requireAuth, reviewers)
// ===========================================================================
export const resolveReportController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (!ROLES_THAT_REVIEW_OPPORTUNITIES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only reviewers can handle reports." },
    });
    return;
  }

  const parsedId = reportIdSchema.safeParse(req.params["reportId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "REPORT_NOT_FOUND", message: "We couldn't find that report." },
    });
    return;
  }

  const parsedBody = resolveReportSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }

  let note: string | null = null;
  if (parsedBody.data.note !== undefined) {
    note = parsedBody.data.note;
  }

  let result;
  try {
    result = await resolveReport(authUser.userId, authUser.role, parsedId.data, parsedBody.data.status, note);
  } catch (err) {
    process.stderr.write(
      `[OPPORTUNITIES_REPORT_RESOLVE] Resolving report ${parsedId.data} by reviewer ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't update this report. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "REPORT_NOT_FOUND", message: "We couldn't find that report." },
    });
    return;
  }
  if (result.outcome === "already_resolved") {
    res.status(409).json({
      error: { code: "ALREADY_RESOLVED", message: "This report was already handled." },
    });
    return;
  }

  res.status(200).json({ report: result.report });
};
