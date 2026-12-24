// src/features/issues/issues.controller.ts
//
// Members' bug and security reports.
//   POST /issue-reports            multipart: title, description, reproductionSteps?, type,
//                                  severity, attachments (0-5 files)
//                                  (requireAuth, requireVerifiedEmail) -> 201 { report }
//   GET  /issue-reports/mine       your reports, newest first (requireAuth)
//   GET  /issue-reports/:issueId   one of yours (requireAuth); someone else's is 404
//
// Files are checked here: images by their first bytes (JPG, PNG, WebP, at most 8 MB);
// text files by their name (.txt, .log, .json), at most 1 MB, valid UTF-8, no NUL.
// Everything is checked, and the rate limit counted, before anything is uploaded.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  ISSUE_REPORT_LIMIT_PER_ACCOUNT,
  ISSUE_REPORT_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import {
  createIssueReportFieldsSchema,
  issueIdSchema,
  issueListCursorSchema,
  myIssueReportsQuerySchema,
} from "./issues.schema.ts";
import { createIssueReport, getMyIssueReport, listMyIssueReports } from "./issues.service.ts";
import {
  ISSUE_ATTACHMENTS_FIELD,
  ISSUE_ATTACHMENTS_MAX_COUNT,
  ISSUE_FIELD_MAX_BYTES,
  ISSUE_FIELDS_MAX_COUNT,
  ISSUE_FILE_NAME_MAX_LENGTH,
  ISSUE_IMAGE_MAX_BYTES,
  ISSUE_TEXT_EXTENSIONS,
  ISSUE_TEXT_MAX_BYTES,
  ISSUE_USER_AGENT_MAX_LENGTH,
} from "./issues.types.ts";
import type {
  AllowedIssueImageType,
  CreateIssueReportResult,
  IncomingIssueAttachment,
  IssueListCursor,
} from "./issues.types.ts";

// Files stay in memory (at most 5 x 8 MB) and go straight to Cloudinary or the
// database; nothing touches the disk.
const issueAttachmentsUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: ISSUE_IMAGE_MAX_BYTES,
    files: ISSUE_ATTACHMENTS_MAX_COUNT,
    fields: ISSUE_FIELDS_MAX_COUNT,
    fieldSize: ISSUE_FIELD_MAX_BYTES,
    parts: ISSUE_ATTACHMENTS_MAX_COUNT + ISSUE_FIELDS_MAX_COUNT,
  },
}).array(ISSUE_ATTACHMENTS_FIELD, ISSUE_ATTACHMENTS_MAX_COUNT);

// ===========================================================================
// POST /issue-reports
// ===========================================================================
export const createIssueReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      issueAttachmentsUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Reading the multipart body of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "ATTACHMENT_TOO_LARGE", message: "Each image can be at most 8 MB, and each text file 1 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: {
            code: "TOO_MANY_ATTACHMENTS",
            message: `A report can have at most ${ISSUE_ATTACHMENTS_MAX_COUNT} files.`,
          },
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
  const parsedFields = createIssueReportFieldsSchema.safeParse(req.body);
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

  let reproductionSteps: string | null = null;
  if (fields.reproductionSteps !== undefined && fields.reproductionSteps !== "") {
    reproductionSteps = fields.reproductionSteps;
  }

  // The browser, to help reproduce a bug. Control characters dropped, length capped.
  let userAgent: string | null = null;
  const rawUserAgent = req.get("user-agent");
  if (rawUserAgent !== undefined) {
    const cleanedUserAgent = rawUserAgent.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, ISSUE_USER_AGENT_MAX_LENGTH);
    if (cleanedUserAgent !== "") {
      userAgent = cleanedUserAgent;
    }
  }

  // --- Files --------------------------------------------------------------------------
  let files: Express.Multer.File[] = [];
  if (Array.isArray(req.files)) {
    files = req.files;
  }

  const attachments: IncomingIssueAttachment[] = [];
  let hasImage = false;
  for (const file of files) {
    const body = file.buffer;

    // The name is shown to admins: keep only the last path part, no control characters.
    let fileName = file.originalname.replace(/[\u0000-\u001F\u007F]/g, "");
    const lastSlash = Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\"));
    if (lastSlash !== -1) {
      fileName = fileName.slice(lastSlash + 1);
    }
    fileName = fileName.trim().slice(0, ISSUE_FILE_NAME_MAX_LENGTH);
    if (fileName === "") {
      fileName = "file";
    }

    if (body.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_ATTACHMENT", message: `${fileName} is empty. Please choose another file.` },
      });
      return;
    }

    // Never trust the declared type: read the file's first bytes ("magic numbers").
    let detectedImageType: AllowedIssueImageType | null = null;
    if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
      detectedImageType = "image/jpeg";
    }
    if (
      body.length >= 8 &&
      body[0] === 0x89 &&
      body[1] === 0x50 &&
      body[2] === 0x4e &&
      body[3] === 0x47 &&
      body[4] === 0x0d &&
      body[5] === 0x0a &&
      body[6] === 0x1a &&
      body[7] === 0x0a
    ) {
      detectedImageType = "image/png";
    }
    if (
      body.length >= 12 &&
      body[0] === 0x52 &&
      body[1] === 0x49 &&
      body[2] === 0x46 &&
      body[3] === 0x46 &&
      body[8] === 0x57 &&
      body[9] === 0x45 &&
      body[10] === 0x42 &&
      body[11] === 0x50
    ) {
      detectedImageType = "image/webp";
    }

    if (detectedImageType !== null) {
      hasImage = true;
      attachments.push({ kind: "image", fileName: fileName, contentType: detectedImageType, buffer: body });
      continue;
    }

    // Not an image: only plain text files with a known extension.
    const lowerName = fileName.toLowerCase();
    let isTextName = false;
    for (const extension of ISSUE_TEXT_EXTENSIONS) {
      if (lowerName.endsWith(extension)) {
        isTextName = true;
      }
    }
    if (!isTextName) {
      res.status(415).json({
        error: {
          code: "UNSUPPORTED_ATTACHMENT",
          message: `${fileName} can't be attached. Please use JPG, PNG or WebP images, or .txt, .log or .json files.`,
        },
      });
      return;
    }
    if (body.length > ISSUE_TEXT_MAX_BYTES) {
      res.status(413).json({
        error: { code: "ATTACHMENT_TOO_LARGE", message: `${fileName} is too big: text files can be at most 1 MB.` },
      });
      return;
    }

    let text = "";
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch (err) {
      process.stdout.write(
        `[ISSUES_CREATE] File ${fileName} of user ${authUser.userId} is not valid UTF-8 text (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(415).json({
        error: { code: "UNSUPPORTED_ATTACHMENT", message: `${fileName} isn't a plain text file.` },
      });
      return;
    }
    // Binary files can still decode as UTF-8; NUL never appears in text (and Postgres
    // can't store it).
    if (text.includes("\u0000")) {
      res.status(415).json({
        error: { code: "UNSUPPORTED_ATTACHMENT", message: `${fileName} isn't a plain text file.` },
      });
      return;
    }

    let textContentType: "text/plain" | "application/json" = "text/plain";
    if (lowerName.endsWith(".json")) {
      textContentType = "application/json";
    }
    attachments.push({
      kind: "text",
      fileName: fileName,
      contentType: textContentType,
      text: text,
      sizeBytes: body.length,
    });
  }

  if (hasImage && !CLOUDINARY_ENABLED) {
    res.status(503).json({
      error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
    });
    return;
  }

  // --- Rate limit (before any upload) -------------------------------------------------
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:issue-report:account:${authUser.userId}`,
      ISSUE_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Issue report rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > ISSUE_REPORT_LIMIT_PER_ACCOUNT) {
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

  // --- Save -----------------------------------------------------------------------------
  let result: CreateIssueReportResult;
  try {
    result = await createIssueReport(
      authUser.userId,
      {
        type: fields.type,
        severity: fields.severity,
        title: fields.title,
        description: fields.description,
        reproductionSteps: reproductionSteps,
        userAgent: userAgent,
      },
      attachments,
    );
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Saving the report of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your report. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "One of the images couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your files. Please try again." },
    });
    return;
  }
  if (result.outcome === "reporter_not_found") {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  res.status(201).json({ report: result.report });
};

// ===========================================================================
// GET /issue-reports/mine
// ===========================================================================
export const listMyIssueReportsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  const parsedQuery = myIssueReportsQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let cursor: IssueListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ISSUES_LIST_MINE] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = issueListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listMyIssueReports(authUser.userId, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[ISSUES_LIST_MINE] Listing the reports of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load your reports. Please try again." },
    });
    return;
  }
  res.status(200).json({ reports: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /issue-reports/:issueId
// ===========================================================================
export const getMyIssueReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = issueIdSchema.safeParse(req.params["issueId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }

  let report;
  try {
    report = await getMyIssueReport(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ISSUES_GET] Reading report ${parsedId.data} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this report. Please try again." },
    });
    return;
  }
  if (report === null) {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }
  res.status(200).json({ report: report });
};
