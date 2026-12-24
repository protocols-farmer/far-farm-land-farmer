// src/features/reports/reports.controller.ts
//
// HTTP layer of member reports.
//   POST /posts/:postId/reports            report a post      (requireAuth, requireVerifiedEmail)
//   POST /comments/:commentId/reports      report a comment   (requireAuth, requireVerifiedEmail)
//   POST /profile/u/:username/reports      report a profile   (requireAuth, requireVerifiedEmail)
// Body: { reason, details? }. "OTHER" needs details. 204 on success: whether it got
// hidden is the admins' business, not the reporter's.
//
// Every report counts against CONTENT_REPORT per account; fails CLOSED (503) when Redis
// is down.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CONTENT_REPORT_LIMIT_PER_ACCOUNT,
  CONTENT_REPORT_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { reportContentBodySchema, reportTargetIdSchema, reportUsernameSchema } from "./reports.schema.ts";
import { reportComment, reportPost, reportUser } from "./reports.service.ts";
import { CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH } from "./reports.types.ts";
import type { ReportContentResult } from "./reports.types.ts";

// ===========================================================================
// POST /posts/:postId/reports
// ===========================================================================
export const reportPostController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  const parsedTarget = reportTargetIdSchema.safeParse(req.params["postId"]);
  if (!parsedTarget.success) {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }

  const parsedBody = reportContentBodySchema.safeParse(req.body);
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
  // "Other" needs a few words, or the admins can't tell what is wrong.
  if (body.reason === "OTHER" && (details === null || details.length < CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { details: [`Please tell us what is wrong (at least ${CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH} characters).`] },
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:content-report:account:${authUser.userId}`,
      CONTENT_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[REPORTS_POST] Report rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > CONTENT_REPORT_LIMIT_PER_ACCOUNT) {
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

  let result: ReportContentResult;
  try {
    result = await reportPost(authUser.userId, parsedTarget.data, body.reason, details);
  } catch (err) {
    process.stderr.write(
      `[REPORTS_POST] Report of ${parsedTarget.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your report. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  if (result.outcome === "own_content") {
    res.status(400).json({ error: { code: "CANNOT_REPORT_OWN", message: "You can't report your own post." } });
    return;
  }
  if (result.outcome === "already_reported") {
    res.status(409).json({
      error: { code: "ALREADY_REPORTED", message: "You've already reported this. Our moderators will look at it." },
    });
    return;
  }
  res.status(204).end();
};

// ===========================================================================
// POST /comments/:commentId/reports
// ===========================================================================
export const reportCommentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  const parsedTarget = reportTargetIdSchema.safeParse(req.params["commentId"]);
  if (!parsedTarget.success) {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }

  const parsedBody = reportContentBodySchema.safeParse(req.body);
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
  // "Other" needs a few words, or the admins can't tell what is wrong.
  if (body.reason === "OTHER" && (details === null || details.length < CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { details: [`Please tell us what is wrong (at least ${CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH} characters).`] },
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:content-report:account:${authUser.userId}`,
      CONTENT_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[REPORTS_COMMENT] Report rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > CONTENT_REPORT_LIMIT_PER_ACCOUNT) {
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

  let result: ReportContentResult;
  try {
    result = await reportComment(authUser.userId, parsedTarget.data, body.reason, details);
  } catch (err) {
    process.stderr.write(
      `[REPORTS_COMMENT] Report of ${parsedTarget.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your report. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }
  if (result.outcome === "own_content") {
    res.status(400).json({ error: { code: "CANNOT_REPORT_OWN", message: "You can't report your own comment." } });
    return;
  }
  if (result.outcome === "already_reported") {
    res.status(409).json({
      error: { code: "ALREADY_REPORTED", message: "You've already reported this. Our moderators will look at it." },
    });
    return;
  }
  res.status(204).end();
};

// ===========================================================================
// POST /profile/u/:username/reports
// ===========================================================================
export const reportUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  const parsedTarget = reportUsernameSchema.safeParse(req.params["username"]);
  if (!parsedTarget.success) {
    res.status(404).json({ error: { code: "PROFILE_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }

  const parsedBody = reportContentBodySchema.safeParse(req.body);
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
  // "Other" needs a few words, or the admins can't tell what is wrong.
  if (body.reason === "OTHER" && (details === null || details.length < CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { details: [`Please tell us what is wrong (at least ${CONTENT_REPORT_OTHER_DETAILS_MIN_LENGTH} characters).`] },
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:content-report:account:${authUser.userId}`,
      CONTENT_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[REPORTS_USER] Report rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > CONTENT_REPORT_LIMIT_PER_ACCOUNT) {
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

  let result: ReportContentResult;
  try {
    result = await reportUser(authUser.userId, parsedTarget.data, body.reason, details);
  } catch (err) {
    process.stderr.write(
      `[REPORTS_USER] Report of ${parsedTarget.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your report. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "PROFILE_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "own_content") {
    res.status(400).json({ error: { code: "CANNOT_REPORT_OWN", message: "You can't report your own profile." } });
    return;
  }
  if (result.outcome === "already_reported") {
    res.status(409).json({
      error: { code: "ALREADY_REPORTED", message: "You've already reported this. Our moderators will look at it." },
    });
    return;
  }
  res.status(204).end();
};
