// src/features/admin/admin.moderation.controller.ts
//
// Admin report queue and appeals (after requireAuth + requireAdmin + limitAdminWrites,
// see admin.routes.ts).
//
//   GET    /admin/reports                                    targets with open reports, oldest first
//   GET    /admin/reports/:targetType/:targetId              every report about one target
//   POST   /admin/reports/:targetType/:targetId/resolve      { decision, note }
//
//   GET    /admin/appeals                                    ?status=pending (default) | approved | rejected | closed
//   GET    /admin/appeals/:appealId
//   POST   /admin/appeals/:appealId/approve                  { note }  lifts the suspension / ban
//   POST   /admin/appeals/:appealId/reject                   { note }
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import {
  adminAppealListQuerySchema,
  adminIdSchema,
  adminListCursorSchema,
  adminReportQueueQuerySchema,
  adminReportTargetTypeSchema,
  decideAppealBodySchema,
  resolveReportsBodySchema,
} from "./admin.schema.ts";
import { getReportDetail, listReportQueue, resolveReports } from "./admin.reports.service.ts";
import { decideAppeal, getAppeal, listAppeals } from "./admin.appeals.service.ts";
import type { AdminListCursor, DecideAppealResult, ResolveReportsResult } from "./admin.types.ts";

// ===========================================================================
// GET /admin/reports
// ===========================================================================
export const listReportQueueController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminReportQueueQuerySchema.safeParse(req.query);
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
        `[ADMIN_REPORTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    page = await listReportQueue(
      { targetType: query.targetType ?? null, reason: query.reason ?? null },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_LIST] Reading the report queue failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the reports. Please try again." },
    });
    return;
  }
  res.status(200).json({ reports: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/reports/:targetType/:targetId
// ===========================================================================
export const getReportDetailController = async (req: Request, res: Response): Promise<void> => {
  const parsedType = adminReportTargetTypeSchema.safeParse(req.params["targetType"]);
  const parsedId = adminIdSchema.safeParse(req.params["targetId"]);
  if (!parsedType.success || !parsedId.success) {
    res.status(404).json({ error: { code: "REPORTS_NOT_FOUND", message: "We couldn't find these reports." } });
    return;
  }

  let detail;
  try {
    detail = await getReportDetail(parsedType.data, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_GET] Reading the reports about ${parsedType.data} ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load these reports. Please try again." },
    });
    return;
  }
  if (detail === null) {
    res.status(404).json({ error: { code: "REPORTS_NOT_FOUND", message: "We couldn't find these reports." } });
    return;
  }
  res.status(200).json(detail);
};

// ===========================================================================
// POST /admin/reports/:targetType/:targetId/resolve
// ===========================================================================
export const resolveReportsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedType = adminReportTargetTypeSchema.safeParse(req.params["targetType"]);
  const parsedId = adminIdSchema.safeParse(req.params["targetId"]);
  if (!parsedType.success || !parsedId.success) {
    res.status(404).json({ error: { code: "REPORTS_NOT_FOUND", message: "We couldn't find these reports." } });
    return;
  }
  const parsedBody = resolveReportsBodySchema.safeParse(req.body);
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

  let result: ResolveReportsResult;
  try {
    result = await resolveReports(
      authUser.userId,
      authUser.role,
      parsedType.data,
      parsedId.data,
      parsedBody.data.decision,
      parsedBody.data.note,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REPORTS_RESOLVE] Deciding on the reports about ${parsedType.data} ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your decision. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "REPORTS_NOT_FOUND", message: "We couldn't find what was reported." } });
    return;
  }
  if (result.outcome === "no_open_reports") {
    res.status(409).json({
      error: { code: "NO_OPEN_REPORTS", message: "There are no open reports about this any more." },
    });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({
      error: { code: "CANNOT_ACT_ON_SELF", message: "These reports are about you or your content: another admin should decide." },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to decide on these reports." },
    });
    return;
  }
  if (result.outcome === "not_applicable") {
    res.status(400).json({
      error: {
        code: "DECISION_NOT_APPLICABLE",
        message: "A member can't be removed. Suspend or ban them if needed, then mark the reports as resolved.",
      },
    });
    return;
  }
  if (result.outcome === "needs_decision") {
    res.status(409).json({
      error: {
        code: "HIDDEN_NEEDS_DECISION",
        message: "The reports are hiding this right now. Please either remove it or dismiss the reports.",
      },
    });
    return;
  }
  res.status(200).json({
    reportsClosed: result.reportsClosed,
    hiddenLifted: result.hiddenLifted,
    removed: result.removed,
  });
};

// ===========================================================================
// GET /admin/appeals
// ===========================================================================
export const listAppealsController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminAppealListQuerySchema.safeParse(req.query);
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
        `[ADMIN_APPEALS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    page = await listAppeals(query.status, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_LIST] Listing appeals failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the appeals. Please try again." },
    });
    return;
  }
  res.status(200).json({ appeals: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/appeals/:appealId
// ===========================================================================
export const getAppealController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["appealId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }

  let appeal;
  try {
    appeal = await getAppeal(parsedId.data, authUser.userId, authUser.role);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_GET] Reading appeal ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this appeal. Please try again." },
    });
    return;
  }
  if (appeal === null) {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }
  res.status(200).json({ appeal: appeal });
};

// ===========================================================================
// POST /admin/appeals/:appealId/approve
// ===========================================================================
export const approveAppealController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["appealId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }
  const parsedBody = decideAppealBodySchema.safeParse(req.body);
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

  let result: DecideAppealResult;
  try {
    result = await decideAppeal(authUser.userId, authUser.role, parsedId.data, "approve", parsedBody.data.note);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_APPROVE] Approving appeal ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your decision. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }
  if (result.outcome === "not_pending") {
    res.status(409).json({ error: { code: "APPEAL_ALREADY_DECIDED", message: "This appeal has already been decided." } });
    return;
  }
  if (result.outcome === "sanction_ended") {
    res.status(409).json({
      error: {
        code: "SANCTION_ENDED",
        message: "The suspension or ban has already ended, so the appeal was closed.",
      },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to decide this appeal." },
    });
    return;
  }
  if (result.outcome === "own_decision") {
    res.status(403).json({
      error: { code: "OWN_DECISION", message: "You gave this suspension or ban: another admin should decide the appeal." },
    });
    return;
  }
  res.status(200).json({ appeal: result.appeal });
};

// ===========================================================================
// POST /admin/appeals/:appealId/reject
// ===========================================================================
export const rejectAppealController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["appealId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }
  const parsedBody = decideAppealBodySchema.safeParse(req.body);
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

  let result: DecideAppealResult;
  try {
    result = await decideAppeal(authUser.userId, authUser.role, parsedId.data, "reject", parsedBody.data.note);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_APPEALS_REJECT] Rejecting appeal ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your decision. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "APPEAL_NOT_FOUND", message: "We couldn't find that appeal." } });
    return;
  }
  if (result.outcome === "not_pending") {
    res.status(409).json({ error: { code: "APPEAL_ALREADY_DECIDED", message: "This appeal has already been decided." } });
    return;
  }
  if (result.outcome === "sanction_ended") {
    res.status(409).json({
      error: {
        code: "SANCTION_ENDED",
        message: "The suspension or ban has already ended, so the appeal was closed.",
      },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to decide this appeal." },
    });
    return;
  }
  if (result.outcome === "own_decision") {
    res.status(403).json({
      error: { code: "OWN_DECISION", message: "You gave this suspension or ban: another admin should decide the appeal." },
    });
    return;
  }
  res.status(200).json({ appeal: result.appeal });
};
