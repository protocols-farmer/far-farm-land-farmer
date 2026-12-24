// src/features/auth/auth.account.controller.ts
//
// Account security, the HTTP side: change of email address, active sessions and
// connected Google/GitHub accounts. Validation, rate limits and status codes live
// here; the data work is in auth.account.service.ts.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  EMAIL_SEND_LIMIT_PER_IP,
  EMAIL_SEND_LIMIT_WINDOW_SECONDS,
  GITHUB_ENABLED,
  GOOGLE_ENABLED,
  OAUTH_LIMIT_PER_IP,
  OAUTH_LIMIT_WINDOW_SECONDS,
  PROFILE_LIMIT_PER_ACCOUNT,
  PROFILE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  VERIFY_EMAIL_LIMIT_PER_ACCOUNT,
  VERIFY_EMAIL_LIMIT_PER_IP,
  VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import {
  changeEmailSchema,
  confirmEmailChangeSchema,
  linkProviderSchema,
  oauthProviderParamSchema,
  sessionIdParamSchema,
} from "./auth.schema.ts";
import {
  cancelEmailChange,
  confirmEmailChange,
  confirmIdentityForLinking,
  listActiveSessions,
  requestEmailChange,
  revokeSessionById,
  unlinkOAuthProvider,
} from "./auth.account.service.ts";
import {
  getLoginLockSeconds,
  getPublicProfile,
  recordLoginFailure,
} from "./auth.service.ts";
import { startOAuth } from "./auth.oauth.service.ts";
import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_COOKIE_PATH,
  OAUTH_STATE_TTL_SECONDS,
} from "./auth.types.ts";

// ===========================================================================
// POST /auth/email/change   (requireAuth)
// ===========================================================================
// No verified email needed: fixing a mistyped address is exactly what an unverified
// account may need to do.
export const requestEmailChangeController = async (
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

  const parsed = changeEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:emailsend:ip:${req.rateLimitIp}`,
      EMAIL_SEND_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Email send rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Emails are temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > EMAIL_SEND_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many emails requested from your network. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  // The password typed here is a password guess like any login: it shares the
  // account's login lockout, so a stolen session can't brute force it here instead.
  const lockSubject = `user:${authUser.userId}`;
  let lockSeconds = 0;
  try {
    lockSeconds = await getLoginLockSeconds(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Reading the lockout of ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (lockSeconds > 0) {
    res.setHeader("Retry-After", String(lockSeconds));
    res.status(429).json({
      error: {
        code: "ACCOUNT_LOCKED",
        message: `Too many wrong passwords. Please try again in ${Math.ceil(lockSeconds / 60)} minute(s), or reset your password.`,
        retryAfterSeconds: lockSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await requestEmailChange(
      authUser.userId,
      authUser.sessionId,
      parsed.data.newEmail,
      parsed.data.password,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Requesting an email change for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't start the email change. Please try again." },
    });
    return;
  }

  if (result.outcome === "sent") {
    res.status(200).json({
      sent: true,
      pendingEmail: result.pendingEmail,
      nextAllowedInSeconds: result.nextAllowedInSeconds,
    });
    return;
  }
  if (result.outcome === "same_email") {
    res.status(400).json({
      error: {
        code: "SAME_EMAIL",
        message: "That's already your email.",
        fields: { newEmail: ["That's already your email."] },
      },
    });
    return;
  }
  if (result.outcome === "email_taken") {
    res.status(409).json({
      error: {
        code: "EMAIL_TAKEN",
        message: "Another account already uses this email.",
        fields: { newEmail: ["Another account already uses this email."] },
      },
    });
    return;
  }
  if (result.outcome === "password_required") {
    res.status(400).json({
      error: {
        code: "PASSWORD_REQUIRED",
        message: "Please enter your password.",
        fields: { password: ["Please enter your password."] },
      },
    });
    return;
  }
  if (result.outcome === "wrong_password") {
    let failure;
    try {
      failure = await recordLoginFailure(lockSubject, req.rateLimitIp);
    } catch (err) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Recording a wrong password for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(503).json({
        error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
      });
      return;
    }
    if (failure.lockedForSeconds > 0) {
      res.setHeader("Retry-After", String(failure.lockedForSeconds));
      res.status(429).json({
        error: {
          code: "ACCOUNT_LOCKED",
          message: `Too many wrong passwords. Please try again in ${Math.ceil(failure.lockedForSeconds / 60)} minute(s), or reset your password.`,
          retryAfterSeconds: failure.lockedForSeconds,
        },
      });
      return;
    }
    res.status(400).json({
      error: {
        code: "WRONG_PASSWORD",
        message: "Your password isn't right.",
        fields: { password: ["Your password isn't right."] },
      },
    });
    return;
  }
  if (result.outcome === "recent_login_required") {
    res.status(403).json({
      error: {
        code: "RECENT_LOGIN_REQUIRED",
        message: "For your security, please log in again, then change your email.",
      },
    });
    return;
  }
  if (result.outcome === "cooldown") {
    res.setHeader("Retry-After", String(result.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "EMAIL_COOLDOWN",
        message: `Please wait ${result.retryAfterSeconds} seconds before asking for another code.`,
        retryAfterSeconds: result.retryAfterSeconds,
      },
    });
    return;
  }
  if (result.outcome === "send_failed") {
    res.status(502).json({
      error: {
        code: "EMAIL_SEND_FAILED",
        message: "We couldn't send the email right now. Please try again in a moment.",
      },
    });
    return;
  }
  res.status(401).json({
    error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
  });
};

// ===========================================================================
// POST /auth/email/change/confirm   (requireAuth)
// ===========================================================================
export const confirmEmailChangeController = async (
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

  const parsed = confirmEmailChangeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please enter the 6-digit code from the email.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  // Own keys, not the verification ones: using up one flow's attempts must not
  // block the other.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:email-change-confirm:account:${authUser.userId}`,
      VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Confirm rate limit (account) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > VERIFY_EMAIL_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:email-change-confirm:ip:${req.rateLimitIp}`,
      VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Confirm rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > VERIFY_EMAIL_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts from your network. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await confirmEmailChange(authUser.userId, parsed.data.code);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Confirming the email change of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't check your code. Please try again." },
    });
    return;
  }

  if (result.outcome === "wrong_code") {
    res.status(400).json({
      error: {
        code: "WRONG_CODE",
        message: `That code isn't right. You have ${result.attemptsLeft} attempt(s) left.`,
        attemptsLeft: result.attemptsLeft,
      },
    });
    return;
  }
  if (result.outcome === "too_many_attempts") {
    res.status(429).json({
      error: {
        code: "TOO_MANY_ATTEMPTS",
        message: "Too many wrong codes. Please start the email change again.",
      },
    });
    return;
  }
  if (result.outcome === "no_active_code") {
    res.status(400).json({
      error: {
        code: "CODE_EXPIRED",
        message: "This code has expired or was replaced. Please start the email change again.",
      },
    });
    return;
  }
  if (result.outcome === "email_taken") {
    res.status(409).json({
      error: {
        code: "EMAIL_TAKEN",
        message: "Another account started using this email in the meantime. Please choose another one.",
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

  let profile;
  try {
    profile = await getPublicProfile(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Reading the profile of user ${authUser.userId} after the change failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.status(200).json({ changed: true, user: profile });
};

// ===========================================================================
// DELETE /auth/email/change   (requireAuth)
// ===========================================================================
export const cancelEmailChangeController = async (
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

  try {
    await cancelEmailChange(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CANCEL] Cancelling the email change of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't cancel the email change. Please try again." },
    });
    return;
  }

  // Idempotent: cancelling when nothing is pending is still "nothing is pending".
  res.status(200).json({ cancelled: true });
};

// ===========================================================================
// GET /auth/sessions   (requireAuth)
// ===========================================================================
export const listSessionsController = async (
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

  let sessions;
  try {
    sessions = await listActiveSessions(authUser.userId, authUser.sessionId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_LIST] Listing the sessions of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load your sessions. Please try again." },
    });
    return;
  }

  res.status(200).json({ sessions: sessions });
};

// ===========================================================================
// DELETE /auth/sessions/:sessionId   (requireAuth)
// ===========================================================================
export const revokeSessionController = async (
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

  const parsedParams = sessionIdParamSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(404).json({
      error: { code: "SESSION_NOT_FOUND", message: "This session has already ended." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_REVOKE] Profile rate limit unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await revokeSessionById(
      authUser.userId,
      authUser.sessionId,
      parsedParams.data.sessionId,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_REVOKE] Ending session ${parsedParams.data.sessionId} of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't end that session. Please try again." },
    });
    return;
  }

  if (result.outcome === "is_current") {
    res.status(400).json({
      error: {
        code: "CURRENT_SESSION",
        message: "This is the device you're using. Use \"Log out\" to end it.",
      },
    });
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "SESSION_NOT_FOUND", message: "This session has already ended." },
    });
    return;
  }

  res.status(200).json({ revoked: true });
};

// ===========================================================================
// POST /auth/oauth/:provider/link   (requireAuth, requireVerifiedEmail)
// ===========================================================================
// A POST from the app, not a link the browser follows: a plain GET could be fired by
// any other site (an <img> tag) to start linking in the victim's logged-in browser.
// The answer is the provider's URL; the app then sends the browser there. The state
// cookie set here binds the flow to this browser, like a normal login.
export const oauthLinkStartController = async (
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

  const parsedParams = oauthProviderParamSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "We couldn't find what you were looking for." },
    });
    return;
  }
  const provider = parsedParams.data.provider;

  let providerEnabled = false;
  if (provider === "google") {
    providerEnabled = GOOGLE_ENABLED;
  }
  if (provider === "github") {
    providerEnabled = GITHUB_ENABLED;
  }
  if (!providerEnabled) {
    res.status(503).json({
      error: { code: "PROVIDER_UNAVAILABLE", message: "This login method isn't available right now." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:oauth:ip:${req.rateLimitIp}`,
      OAUTH_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] OAuth rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > OAUTH_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts from your network. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  // Express leaves the body undefined when nothing (or no JSON) was sent.
  const parsedBody = linkProviderSchema.safeParse(req.body ?? {});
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

  // The password typed here is a password guess like any login: it shares the
  // account's login lockout.
  const lockSubject = `user:${authUser.userId}`;
  let lockSeconds = 0;
  try {
    lockSeconds = await getLoginLockSeconds(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] Reading the lockout of ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (lockSeconds > 0) {
    res.setHeader("Retry-After", String(lockSeconds));
    res.status(429).json({
      error: {
        code: "ACCOUNT_LOCKED",
        message: `Too many wrong passwords. Please try again in ${Math.ceil(lockSeconds / 60)} minute(s), or reset your password.`,
        retryAfterSeconds: lockSeconds,
      },
    });
    return;
  }

  let confirmation;
  try {
    confirmation = await confirmIdentityForLinking(
      authUser.userId,
      authUser.sessionId,
      parsedBody.data.password,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] Confirming the identity of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't start connecting your account. Please try again." },
    });
    return;
  }

  if (confirmation.outcome === "password_required") {
    res.status(400).json({
      error: {
        code: "PASSWORD_REQUIRED",
        message: "Please enter your password.",
        fields: { password: ["Please enter your password."] },
      },
    });
    return;
  }
  if (confirmation.outcome === "wrong_password") {
    let failure;
    try {
      failure = await recordLoginFailure(lockSubject, req.rateLimitIp);
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_LINK_START] Recording a wrong password for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(503).json({
        error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
      });
      return;
    }
    if (failure.lockedForSeconds > 0) {
      res.setHeader("Retry-After", String(failure.lockedForSeconds));
      res.status(429).json({
        error: {
          code: "ACCOUNT_LOCKED",
          message: `Too many wrong passwords. Please try again in ${Math.ceil(failure.lockedForSeconds / 60)} minute(s), or reset your password.`,
          retryAfterSeconds: failure.lockedForSeconds,
        },
      });
      return;
    }
    res.status(400).json({
      error: {
        code: "WRONG_PASSWORD",
        message: "Your password isn't right.",
        fields: { password: ["Your password isn't right."] },
      },
    });
    return;
  }
  if (confirmation.outcome === "recent_login_required") {
    res.status(403).json({
      error: {
        code: "RECENT_LOGIN_REQUIRED",
        message: "For your security, please log in again, then connect the account.",
      },
    });
    return;
  }
  if (confirmation.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let started;
  try {
    started = await startOAuth(provider, authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] Starting ${provider} linking for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't start connecting your account. Please try again." },
    });
    return;
  }

  // SameSite=Lax (always): the provider sends the browser back with a top-level GET.
  res.cookie(OAUTH_STATE_COOKIE, started.state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge: OAUTH_STATE_TTL_SECONDS * 1000,
  });
  res.status(200).json({ authorizationUrl: started.authorizationUrl });
};

// ===========================================================================
// DELETE /auth/oauth/:provider   (requireAuth)
// ===========================================================================
export const oauthUnlinkController = async (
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

  const parsedParams = oauthProviderParamSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "We couldn't find what you were looking for." },
    });
    return;
  }
  const provider = parsedParams.data.provider;

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_UNLINK] Profile rate limit unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await unlinkOAuthProvider(authUser.userId, provider);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_UNLINK] Disconnecting ${provider} from user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't disconnect this account. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_linked") {
    res.status(404).json({
      error: { code: "NOT_LINKED", message: "This account isn't connected." },
    });
    return;
  }
  if (result.outcome === "last_login_method") {
    res.status(409).json({
      error: {
        code: "LAST_LOGIN_METHOD",
        message: "This is your only way to log in. Set a password or connect another account first.",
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

  let profile;
  try {
    profile = await getPublicProfile(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_UNLINK] Reading the profile of user ${authUser.userId} after disconnecting failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.status(200).json({ unlinked: true, user: profile });
};
