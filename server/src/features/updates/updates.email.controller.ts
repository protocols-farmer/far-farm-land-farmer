// src/features/updates/updates.email.controller.ts
//
// Emailing updates (campaigns): see updates.email.service.ts.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT,
  EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  UPDATE_WRITE_LIMIT_PER_ACCOUNT,
  UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import { createUpdateBodySchema, updateIdSchema } from "./updates.schema.ts";
import {
  emailUpdateToSubscribers,
  getUpdateEmailStatus,
  sendUpdateTestEmail,
} from "./updates.email.service.ts";
import { ROLES_THAT_POST_UPDATES } from "./updates.types.ts";

// ===========================================================================
// GET /updates/:updateId/email   (requireAuth; staff who can change the update)
// ===========================================================================
export const getUpdateEmailStatusController = async (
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

  const parsedId = updateIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }
  const updateId = parsedId.data;

  let result;
  try {
    result = await getUpdateEmailStatus(authUser.userId, authUser.role, updateId);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Reading the email status of update ${updateId} (user ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the email details. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only the author or an admin can email this update." },
    });
    return;
  }

  res.status(200).json({ email: result.status });
};

// ===========================================================================
// POST /updates/:updateId/email   (requireAuth + verified; staff who can change it)
// ===========================================================================
export const emailUpdateController = async (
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

  const parsedId = updateIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }
  const updateId = parsedId.data;

  if (!ROLES_THAT_POST_UPDATES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only content creators and admins can email updates." },
    });
    return;
  }

  // Shares the update-write budget: emailing is one more change to an update.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:update-write:account:${authUser.userId}`,
      UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Update write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > UPDATE_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've changed a lot of updates in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await emailUpdateToSubscribers(authUser.userId, authUser.role, updateId);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Emailing update ${updateId} (user ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't email this update. Nothing was sent. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only the author or an admin can email this update." },
    });
    return;
  }
  if (result.outcome === "already_emailed") {
    res.status(409).json({
      error: {
        code: "ALREADY_EMAILED",
        message: "This update was already emailed to subscribers. An update can only be emailed once.",
        emailedAt: result.at,
      },
    });
    return;
  }

  res.status(202).json({ queued: { topic: result.topic, count: result.count } });
};

// ===========================================================================
// POST /updates/email-test   (requireAuth + verified; staff)
// ===========================================================================
// Body: the same as POST /updates (title, content, category, version), so the form can
// send its draft before publishing.
export const updateEmailTestController = async (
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

  if (!ROLES_THAT_POST_UPDATES.includes(authUser.role)) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only content creators and admins can send test emails." },
    });
    return;
  }

  const parsed = createUpdateBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the update before sending a test.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:email-test:account:${authUser.userId}`,
      EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL_TEST] Rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of test emails. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await sendUpdateTestEmail(authUser.userId, {
      title: parsed.data.title,
      content: parsed.data.content,
      category: parsed.data.category,
      version: parsed.data.version ?? null,
    });
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL_TEST] Sending a test email for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(502).json({
      error: { code: "EMAIL_SEND_FAILED", message: "We couldn't send the test email. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (result.outcome === "email_not_verified") {
    res.status(403).json({
      error: { code: "EMAIL_NOT_VERIFIED", message: "Please verify your email first." },
    });
    return;
  }

  res.status(200).json({ sentTo: result.to });
};
