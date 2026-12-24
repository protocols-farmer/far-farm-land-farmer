// src/features/appeals/appeals.controller.ts
//
// The member's side of appeals (no login: they are suspended or banned).
//   POST /appeals/status   { token }            what is in force and the appeal state
//   POST /appeals          { token, message }   send the appeal (once per sanction)
// The token is the appealToken from the ACCOUNT_BANNED login answer. POST, not GET:
// the token must never sit in a URL (logs, history).
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import {
  APPEAL_LIMIT_PER_IP,
  APPEAL_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { redis } from "../../db/redis.ts";
import { appealStatusBodySchema, submitAppealBodySchema } from "./appeals.schema.ts";
import { getAppealStatus, submitAppeal } from "./appeals.service.ts";

// ===========================================================================
// POST /appeals/status
// ===========================================================================
export const appealStatusController = async (req: Request, res: Response): Promise<void> => {
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:appeal:ip:${req.rateLimitIp}`,
      APPEAL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[APPEALS_STATUS] Rate limit check failed for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > APPEAL_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many appeal requests. Please wait a bit and try again.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  const parsedBody = appealStatusBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "APPEAL_TOKEN_INVALID",
        message: "This link has expired. Please log in again to see or send your appeal.",
      },
    });
    return;
  }

  let result;
  try {
    result = await getAppealStatus(parsedBody.data.token);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_STATUS] Reading an appeal state failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load your appeal. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: {
        code: "APPEAL_TOKEN_INVALID",
        message: "This link has expired. Please log in again to see or send your appeal.",
      },
    });
    return;
  }
  res.status(200).json(result.status);
};

// ===========================================================================
// POST /appeals
// ===========================================================================
export const submitAppealController = async (req: Request, res: Response): Promise<void> => {
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:appeal:ip:${req.rateLimitIp}`,
      APPEAL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Rate limit check failed for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > APPEAL_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many appeal requests. Please wait a bit and try again.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  const parsedBody = submitAppealBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    const fields = z.flattenError(parsedBody.error).fieldErrors;
    if (fields.token !== undefined) {
      res.status(400).json({
        error: {
          code: "APPEAL_TOKEN_INVALID",
          message: "This link has expired. Please log in again to send your appeal.",
        },
      });
      return;
    }
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: fields,
      },
    });
    return;
  }

  let result;
  try {
    result = await submitAppeal(parsedBody.data.token, parsedBody.data.message);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Sending an appeal failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your appeal. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: {
        code: "APPEAL_TOKEN_INVALID",
        message: "This link has expired. Please log in again to send your appeal.",
      },
    });
    return;
  }
  if (result.outcome === "not_sanctioned") {
    res.status(409).json({
      error: {
        code: "NOT_SANCTIONED",
        message: "Your account isn't suspended or banned any more. You can log in normally.",
      },
    });
    return;
  }
  if (result.outcome === "already_appealed") {
    res.status(409).json({
      error: {
        code: "ALREADY_APPEALED",
        message: "You've already appealed this decision. We'll email you the answer.",
      },
    });
    return;
  }
  res.status(201).json(result.status);
};
