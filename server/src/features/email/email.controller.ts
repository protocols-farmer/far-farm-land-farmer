// src/features/email/email.controller.ts
import type { Request, Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  PROFILE_LIMIT_PER_ACCOUNT,
  PROFILE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  RESEND_WEBHOOK_LIMIT_PER_IP,
  RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS,
  RESEND_WEBHOOK_SECRET,
  UNSUBSCRIBE_LIMIT_PER_IP,
  UNSUBSCRIBE_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import {
  getEmailPreferences,
  getUnsubscribeInfo,
  recordEmailSuppression,
  unsubscribeWithToken,
  updateEmailPreferences,
} from "./email.topics.service.ts";
import {
  unsubscribeBodySchema,
  unsubscribeTokenSchema,
  updateEmailPreferencesSchema,
} from "./email.schema.ts";

// How old a webhook call may be (its signed timestamp) before it is refused as a replay.
const WEBHOOK_TOLERANCE_SECONDS = 300;

// ===========================================================================
// GET /email/preferences   (requireAuth)
// ===========================================================================
export const getPreferencesController = async (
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

  let preferences;
  try {
    preferences = await getEmailPreferences(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CONTROLLER] getPreferences failed for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "We couldn't load your email settings. Please try again.",
      },
    });
    return;
  }

  if (preferences === null) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ preferences });
};

// ===========================================================================
// PATCH /email/preferences   (requireAuth)
// ===========================================================================
export const updatePreferencesController = async (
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

  const parsed = updateEmailPreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check your email settings and try again.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  // Counts against the same per-account budget as other settings changes.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CONTROLLER] Settings rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await updateEmailPreferences(
      authUser.userId,
      parsed.data.topics,
      parsed.data.opportunityFilters,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CONTROLLER] updatePreferences failed for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "We couldn't save your email settings. Please try again.",
      },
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
      error: {
        code: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email before subscribing to our emails.",
      },
    });
    return;
  }

  res.status(200).json({ preferences: result.preferences });
};

// ===========================================================================
// GET /email/unsubscribe?token=   (public: the link in an email)
// ===========================================================================
// Our unsubscribe page asks first ("Unsubscribe h****@example.com from Platform
// updates?"): link scanners in mail apps open links, so a plain GET must never
// unsubscribe anyone.
export const getUnsubscribeInfoController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedToken = unsubscribeTokenSchema.safeParse(req.query["token"]);
  if (!parsedToken.success) {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:unsubscribe:ip:${req.rateLimitIp}`,
      UNSUBSCRIBE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Rate limit unavailable for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > UNSUBSCRIBE_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await getUnsubscribeInfo(parsedToken.data);
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Reading an unsubscribe link failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't open this link. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  res.status(200).json({
    unsubscribe: { topic: result.topic, email: result.email, subscribed: result.subscribed },
  });
};

// ===========================================================================
// POST /email/unsubscribe   (public: our page's "Unsubscribe" button)
// ===========================================================================
export const unsubscribeController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = unsubscribeBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:unsubscribe:ip:${req.rateLimitIp}`,
      UNSUBSCRIBE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Rate limit unavailable for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > UNSUBSCRIBE_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unsubscribeWithToken(parsed.data.token, "unsubscribe_page");
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Unsubscribing from our page failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't unsubscribe you. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  res.status(200).json({ unsubscribed: { topic: result.topic } });
};

// ===========================================================================
// POST /email/unsubscribe/one-click?token=   (public: the mail app's own button)
// ===========================================================================
// RFC 8058: the List-Unsubscribe header points here and Gmail, Yahoo, Apple Mail... POST
// "List-Unsubscribe=One-Click" from their servers. The token is in the URL; the body
// carries nothing we need. Any 2xx means "done" to them.
export const oneClickUnsubscribeController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedToken = unsubscribeTokenSchema.safeParse(req.query["token"]);
  if (!parsedToken.success) {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:unsubscribe:ip:${req.rateLimitIp}`,
      UNSUBSCRIBE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Rate limit unavailable for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > UNSUBSCRIBE_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unsubscribeWithToken(parsedToken.data, "one_click");
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] One-click unsubscribe failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't unsubscribe you. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: { code: "INVALID_UNSUBSCRIBE_LINK", message: "This unsubscribe link is not valid." },
    });
    return;
  }

  res.status(200).json({ unsubscribed: { topic: result.topic } });
};

// ===========================================================================
// POST /email/webhooks/resend   (Resend's servers)
// ===========================================================================
// Resend signs each call the Svix way: HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw
// body>" with the secret after "whsec_" (base64). app.ts keeps the raw body for this path.
// Handled: email.bounced (permanent only), email.complained, email.suppressed. Anything
// else is acknowledged and ignored. A database failure answers 500 so Resend retries.
export const resendWebhookController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (RESEND_WEBHOOK_SECRET === "") {
    res.status(503).json({
      error: { code: "WEBHOOK_NOT_CONFIGURED", message: "This webhook is not set up here." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:resend-webhook:ip:${req.rateLimitIp}`,
      RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_WEBHOOK] Rate limit unavailable for ip=${req.ip} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Temporarily unavailable." },
    });
    return;
  }
  if (ipLimit.count > RESEND_WEBHOOK_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: { code: "RATE_LIMITED", message: "Too many requests.", retryAfterSeconds: ipLimit.ttlSeconds },
    });
    return;
  }

  const rawBody = req.body;
  const svixId = req.headers["svix-id"];
  const svixTimestamp = req.headers["svix-timestamp"];
  const svixSignature = req.headers["svix-signature"];
  if (
    !Buffer.isBuffer(rawBody) ||
    typeof svixId !== "string" ||
    typeof svixTimestamp !== "string" ||
    typeof svixSignature !== "string"
  ) {
    res.status(400).json({
      error: { code: "INVALID_WEBHOOK", message: "Missing signature or body." },
    });
    return;
  }

  const timestampSeconds = Number(svixTimestamp);
  if (
    !Number.isInteger(timestampSeconds) ||
    Math.abs(Date.now() / 1000 - timestampSeconds) > WEBHOOK_TOLERANCE_SECONDS
  ) {
    res.status(400).json({
      error: { code: "INVALID_WEBHOOK", message: "Signature timestamp out of range." },
    });
    return;
  }

  let expectedSignature;
  try {
    expectedSignature = createHmac(
      "sha256",
      Buffer.from(RESEND_WEBHOOK_SECRET.slice("whsec_".length), "base64"),
    )
      .update(`${svixId}.${svixTimestamp}.`)
      .update(rawBody)
      .digest();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_WEBHOOK] Computing the signature of webhook ${svixId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Could not check the signature." },
    });
    return;
  }

  // The header may hold several signatures ("v1,<base64> v1,<base64>") during a secret
  // rotation: one match is enough.
  let signatureMatches = false;
  for (const part of svixSignature.split(" ")) {
    const [version, value] = part.split(",");
    if (version !== "v1" || value === undefined) {
      continue;
    }
    const given = Buffer.from(value, "base64");
    if (given.length === expectedSignature.length && timingSafeEqual(given, expectedSignature)) {
      signatureMatches = true;
    }
  }
  if (!signatureMatches) {
    process.stderr.write(
      `[EMAIL_WEBHOOK] Refused webhook ${svixId} with a bad signature (requestId=${req.requestId}, ip=${req.ip}).\n`,
    );
    res.status(401).json({
      error: { code: "INVALID_WEBHOOK", message: "Bad signature." },
    });
    return;
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch (err) {
    process.stderr.write(
      `[EMAIL_WEBHOOK] Webhook ${svixId} is not JSON (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(400).json({
      error: { code: "INVALID_WEBHOOK", message: "Body is not JSON." },
    });
    return;
  }

  const parsedEvent = z
    .object({
      type: z.string(),
      data: z
        .object({
          email_id: z.string(),
          to: z.array(z.string()),
          bounce: z.object({ type: z.string(), message: z.string().optional() }).optional(),
          suppressed: z.object({ type: z.string().optional(), message: z.string().optional() }).optional(),
        })
        .optional(),
    })
    .safeParse(event);
  if (!parsedEvent.success || parsedEvent.data.data === undefined) {
    // Something we don't use (or a shape we don't know): acknowledge, so Resend stops.
    res.status(200).json({ received: true });
    return;
  }

  const type = parsedEvent.data.type;
  const data = parsedEvent.data.data;

  let reason: "bounced" | "complained" | null = null;
  let details = "";
  if (type === "email.bounced" && data.bounce !== undefined && data.bounce.type === "Permanent") {
    reason = "bounced";
    details = data.bounce.message ?? "Permanent bounce";
  }
  if (type === "email.complained") {
    reason = "complained";
    details = "Marked as spam";
  }
  if (type === "email.suppressed") {
    reason = "bounced";
    details = data.suppressed?.message ?? "Suppressed by Resend";
  }
  if (reason === null) {
    res.status(200).json({ received: true });
    return;
  }

  for (const to of data.to) {
    try {
      await recordEmailSuppression(to, reason, data.email_id, details);
    } catch (err) {
      process.stderr.write(
        `[EMAIL_WEBHOOK] Recording ${type} for ${to} (webhook ${svixId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "Could not record the event." },
      });
      return;
    }
  }

  res.status(200).json({ received: true });
};
