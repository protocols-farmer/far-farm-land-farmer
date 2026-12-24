// src/features/admin/admin.issues.controller.ts
//
// Bug and security reports (after requireAuth + requireAdmin + limitAdminWrites, see
// admin.routes.ts).
//
//   GET    /admin/issue-reports                                  ?status &type &severity &q &cursor &limit
//   GET    /admin/issue-reports/:issueId
//   PATCH  /admin/issue-reports/:issueId                         { status?, severity?, adminNotes?, reply? }
//   POST   /admin/issue-reports/:issueId/delete                  { reason }
//   GET    /admin/issue-reports/:issueId/attachments/:attachmentId
//            an image -> 302 to a private Cloudinary link that expires
//            a text file -> the file, always as a download
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import {
  adminIdSchema,
  adminIssueListQuerySchema,
  adminListCursorSchema,
  deleteIssueReportBodySchema,
  updateIssueReportBodySchema,
} from "./admin.schema.ts";
import {
  deleteIssueReport,
  getAdminIssueReport,
  getIssueAttachmentFile,
  listAdminIssueReports,
  updateIssueReport,
} from "./admin.issues.service.ts";
import type {
  AdminListCursor,
  DeleteIssueReportResult,
  IssueAttachmentFile,
  UpdateIssueReportResult,
} from "./admin.types.ts";

// ===========================================================================
// GET /admin/issue-reports
// ===========================================================================
export const listAdminIssueReportsController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminIssueListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_ISSUES_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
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
    page = await listAdminIssueReports(
      {
        status: query.status ?? null,
        type: query.type ?? null,
        severity: query.severity ?? null,
        q: query.q ?? null,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_LIST] Listing issue reports failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the reports. Please try again." },
    });
    return;
  }
  res.status(200).json({ reports: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/issue-reports/:issueId
// ===========================================================================
export const getAdminIssueReportController = async (req: Request, res: Response): Promise<void> => {
  const parsedId = adminIdSchema.safeParse(req.params["issueId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }

  let report;
  try {
    report = await getAdminIssueReport(parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_GET] Reading issue report ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

// ===========================================================================
// PATCH /admin/issue-reports/:issueId
// ===========================================================================
export const updateIssueReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["issueId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }
  const parsedBody = updateIssueReportBodySchema.safeParse(req.body);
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

  let result: UpdateIssueReportResult;
  try {
    result = await updateIssueReport(authUser.userId, authUser.role, parsedId.data, {
      status: body.status,
      severity: body.severity,
      adminNotes: body.adminNotes,
      reply: body.reply,
    });
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_UPDATE] Changing issue report ${parsedId.data} (admin ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your changes. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }
  if (result.outcome === "reply_needs_handled_status") {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { reply: ["A reply goes with \"fixed\" or \"dismissed\": the reporter reads it with the outcome."] },
      },
    });
    return;
  }
  res.status(200).json({ report: result.report, changed: result.changed });
};

// ===========================================================================
// POST /admin/issue-reports/:issueId/delete
// ===========================================================================
export const deleteIssueReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["issueId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }
  const parsedBody = deleteIssueReportBodySchema.safeParse(req.body);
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

  let result: DeleteIssueReportResult;
  try {
    result = await deleteIssueReport(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_DELETE] Deleting issue report ${parsedId.data} (admin ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this report. Please try again." },
    });
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "ISSUE_REPORT_NOT_FOUND", message: "We couldn't find that report." } });
    return;
  }
  res.status(204).end();
};

// ===========================================================================
// GET /admin/issue-reports/:issueId/attachments/:attachmentId
// ===========================================================================
export const getIssueAttachmentController = async (req: Request, res: Response): Promise<void> => {
  const parsedIssueId = adminIdSchema.safeParse(req.params["issueId"]);
  const parsedAttachmentId = adminIdSchema.safeParse(req.params["attachmentId"]);
  if (!parsedIssueId.success || !parsedAttachmentId.success) {
    res.status(404).json({ error: { code: "ATTACHMENT_NOT_FOUND", message: "We couldn't find that file." } });
    return;
  }

  let file: IssueAttachmentFile | null;
  try {
    file = await getIssueAttachmentFile(parsedIssueId.data, parsedAttachmentId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_FILE] Opening file ${parsedAttachmentId.data} of issue report ${parsedIssueId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't open this file. Please try again." },
    });
    return;
  }
  if (file === null) {
    res.status(404).json({ error: { code: "ATTACHMENT_NOT_FOUND", message: "We couldn't find that file." } });
    return;
  }

  if (file.kind === "image") {
    res.redirect(302, file.url);
    return;
  }

  // Always a download, never shown by the browser: a .log or .json written by someone
  // else is not trusted. The name is kept ASCII-safe in "filename" and exact in
  // "filename*" (RFC 6266).
  const asciiName = file.fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", `${file.contentType}; charset=utf-8`);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).send(file.text);
};
