// src/features/auth/auth.controller.ts
//
// HTTP layer of auth: validation (zod), rate limits (Redis), cookies, status codes.
// Rate limits count per ACCOUNT first, then a looser per-IP limit on top, so one person
// hammering their account can't get a whole school's shared IP blocked.
// Auth rate limits fail CLOSED: if Redis is down we answer 503 rather than allow
// unlimited password guessing.
//
// Access cookie lifetime: the browser keeps the access cookie as long as the refresh
// cookie (REFRESH_TOKEN_TTL_DAYS), while the JWT inside it still expires after
// ACCESS_TOKEN_TTL_MINUTES. If the cookie disappeared together with the JWT, a user
// coming back after 15 minutes would send no access cookie at all, get UNAUTHENTICATED
// and look logged out although their refresh cookie is still valid. Keeping the
// cookie means requireAuth sees the expired JWT and answers ACCESS_TOKEN_EXPIRED, which
// tells the frontend to call /auth/refresh. Security is unchanged: an expired JWT is
// refused, and httpOnly + Secure + SameSite still apply.
import type { Request, Response } from "express";
import { createHash } from "node:crypto";
import { inspect } from "node:util";
import argon2 from "argon2";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import { getPublicSiteSettings } from "../site/site.service.ts";
import { issueAppealToken } from "../appeals/appeals.service.ts";
import {
  CLIENT_URL,
  COOKIE_SAME_SITE,
  EMAIL_SEND_LIMIT_PER_IP,
  EMAIL_SEND_LIMIT_WINDOW_SECONDS,
  GITHUB_ENABLED,
  GOOGLE_ENABLED,
  LOGIN_LIMIT_PER_ACCOUNT,
  LOGIN_LIMIT_PER_IP,
  LOGIN_LIMIT_WINDOW_SECONDS,
  OAUTH_LIMIT_PER_IP,
  OAUTH_LIMIT_WINDOW_SECONDS,
  PROFILE_LIMIT_PER_ACCOUNT,
  PROFILE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  REFRESH_LIMIT_PER_ACCOUNT,
  REFRESH_LIMIT_PER_IP,
  REFRESH_LIMIT_WINDOW_SECONDS,
  REFRESH_TOKEN_TTL_DAYS,
  RESET_PASSWORD_LIMIT_PER_IP,
  RESET_PASSWORD_LIMIT_WINDOW_SECONDS,
  REGISTER_LIMIT_PER_EMAIL,
  REGISTER_LIMIT_PER_IP,
  REGISTER_LIMIT_WINDOW_SECONDS,
  VERIFY_EMAIL_LIMIT_PER_ACCOUNT,
  VERIFY_EMAIL_LIMIT_PER_IP,
  VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import {
  changePasswordSchema,
  deleteAccountSchema,
  forgotPasswordSchema,
  loginSchema,
  oauthCallbackQuerySchema,
  oauthProviderParamSchema,
  resetPasswordSchema,
  restoreAccountSchema,
  registerSchema,
  verifyEmailSchema,
} from "./auth.schema.ts";
import {
  changePassword,
  checkPasswordBreached,
  clearLoginFailures,
  createSession,
  createUserWithPassword,
  deleteAccount,
  findRefreshTokenOwner,
  issueAccountRestoreToken,
  restoreScheduledAccount,
  findUserForLogin,
  getLoginLockSeconds,
  getPublicProfile,
  issueVerificationCode,
  recordLoginFailure,
  recordSuccessfulLogin,
  reservePasswordResetCooldown,
  resetPasswordWithToken,
  revokeAllUserSessions,
  revokeSessionByRefreshToken,
  rotateRefreshToken,
  sendPasswordResetIfAccountExists,
  verifyEmailCode,
} from "./auth.service.ts";
import {
  consumeOAuthState,
  fetchGithubIdentity,
  fetchGoogleIdentity,
  loginWithOAuthIdentity,
  startOAuth,
} from "./auth.oauth.service.ts";
import { linkOAuthIdentity } from "./auth.account.service.ts";
import type { OAuthIdentity } from "./auth.oauth.service.ts";
import { verifyTurnstileToken } from "./auth.turnstile.service.ts";
import { sendAccountDeletedEmail } from "../email/email.service.ts";
import {
  ACCESS_TOKEN_COOKIE,
  ARGON2_OPTIONS,
  DUMMY_PASSWORD_HASH,
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_COOKIE_PATH,
  OAUTH_STATE_TTL_SECONDS,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE_PATH,
} from "./auth.types.ts";

// Where the browser lands after Google/GitHub login.
const OAUTH_SUCCESS_URL = `${CLIENT_URL}/profile`;
const OAUTH_FAILURE_URL = `${CLIENT_URL}/login`;
// Login with Google/GitHub on an account scheduled for deletion lands here.
const OAUTH_RESTORE_URL = `${CLIENT_URL}/restore-account`;
// Where the browser lands after connecting Google/GitHub from Settings.
const OAUTH_LINK_RESULT_URL = `${CLIENT_URL}/settings`;

// ===========================================================================
// POST /auth/register
// ===========================================================================
export const registerController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = registerSchema.safeParse(req.body);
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
  const email = parsed.data.email;
  const password = parsed.data.password;
  const ip = req.ip ?? null;
  const userAgent = req.get("user-agent") ?? null;

  // Admins can close sign-ups (Settings in the admin area). Checked first, before the
  // rate limits and the password work, so the answer is immediate.
  let siteSettings;
  try {
    siteSettings = await getPublicSiteSettings();
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Reading whether registrations are open failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't create your account. Please try again." },
    });
    return;
  }
  if (!siteSettings.registrations.open) {
    let closedMessage = "New accounts can't be created right now. Please check back later.";
    if (siteSettings.registrations.closedMessage !== null) {
      closedMessage = siteSettings.registrations.closedMessage;
    }
    res.status(403).json({
      error: { code: "REGISTRATIONS_CLOSED", message: closedMessage },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:register:ip:${req.rateLimitIp}`,
      REGISTER_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Registration rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Registration is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > REGISTER_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many registrations from your network. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let turnstileResult;
  try {
    turnstileResult = await verifyTurnstileToken(parsed.data.turnstileToken, ip, "register");
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Turnstile verification unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Verification is temporarily unavailable. Please try again in a minute.",
      },
    });
    return;
  }
  if (turnstileResult.outcome === "missing_token" || turnstileResult.outcome === "failed") {
    if (turnstileResult.outcome === "failed") {
      process.stderr.write(
        `[AUTH_REGISTER] Turnstile check failed (requestId=${req.requestId}, codes=${turnstileResult.errorCodes.join(",") || "none"}).\n`,
      );
    }
    res.status(400).json({
      error: {
        code: "BOT_CHECK_FAILED",
        message: "Please complete the verification check and try again.",
      },
    });
    return;
  }

  let emailHash = "";
  try {
    emailHash = createHash("sha256").update(email).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Hashing the email for rate limiting failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:register:email:${emailHash}`,
      REGISTER_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Registration rate limit (email) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Registration is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > REGISTER_LIMIT_PER_EMAIL) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many registration attempts for this email. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let breachCheck;
  try {
    breachCheck = await checkPasswordBreached(password);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Breached-password check crashed, continuing without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    breachCheck = { outcome: "check_skipped" as const };
  }
  if (breachCheck.outcome === "breached") {
    res.status(400).json({
      error: {
        code: "PASSWORD_BREACHED",
        message: "This password has appeared in a data breach, so it's easy to guess. Please choose a different one.",
        fields: { password: ["This password has appeared in a data breach. Please choose a different one."] },
      },
    });
    return;
  }

  let passwordHash = "";
  try {
    passwordHash = await argon2.hash(password, ARGON2_OPTIONS);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Hashing the password failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  let created;
  try {
    created = await createUserWithPassword(email, passwordHash);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Creating the user failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't create your account. Please try again." },
    });
    return;
  }

  if (created.outcome === "email_taken") {
    res.status(409).json({
      error: {
        code: "EMAIL_TAKEN",
        message: "An account with this email already exists. Try logging in instead.",
      },
    });
    return;
  }

  let session;
  try {
    session = await createSession(created.userId, created.role, ip, userAgent);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Creating the session for new user ${created.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Your account was created, but we couldn't log you in. Please log in.",
      },
    });
    return;
  }

  // The account exists either way; a failed email just means the user taps "resend".
  let verificationEmailSent = false;
  try {
    const issued = await issueVerificationCode(created.userId);
    verificationEmailSent = issued.outcome === "sent";
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Sending the first verification code to user ${created.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let profile;
  try {
    profile = await getPublicProfile(created.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REGISTER] Reading the profile of new user ${created.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: session.refreshExpiresAt.getTime() - Date.now(),
  });

  res.status(201).json({
    user: profile,
    verificationEmailSent: verificationEmailSent,
  });
};

// ===========================================================================
// POST /auth/login
// ===========================================================================
export const loginController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please enter your email or username and your password.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }
  const identifier = parsed.data.identifier;
  const password = parsed.data.password;
  const ip = req.ip ?? null;
  const userAgent = req.get("user-agent") ?? null;

  let identifierHash = "";
  try {
    identifierHash = createHash("sha256")
      .update(identifier.toLowerCase())
      .digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Hashing the identifier failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  // Keyed by account + network, not by account alone: an account-only limit would let
  // any stranger block someone's login with a few requests. Attackers rotating IPs
  // are caught by the account-wide brake inside recordLoginFailure.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:login:account:${identifierHash}|${req.rateLimitIp}`,
      LOGIN_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Login rate limit (account) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > LOGIN_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many login attempts for this account. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:login:ip:${req.rateLimitIp}`,
      LOGIN_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Login rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > LOGIN_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many login attempts from your network. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let user;
  try {
    user = await findUserForLogin(identifier);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Looking up the user failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  let lockSubject = `unknown:${identifierHash}`;
  if (user !== null) {
    lockSubject = `user:${user.id}`;
  }

  let lockSeconds = 0;
  try {
    lockSeconds = await getLoginLockSeconds(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Reading the lockout of ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (lockSeconds > 0) {
    res.setHeader("Retry-After", String(lockSeconds));
    res.status(429).json({
      error: {
        code: "ACCOUNT_LOCKED",
        message: `Too many failed attempts. Please try again in ${Math.ceil(lockSeconds / 60)} minute(s), or reset your password.`,
        retryAfterSeconds: lockSeconds,
      },
    });
    return;
  }

  // Always run argon2, even with no user or no password, so timing reveals nothing.
  let passwordIsValid = false;
  try {
    if (user !== null && user.password_hash !== null) {
      passwordIsValid = await argon2.verify(user.password_hash, password);
    } else {
      await argon2.verify(DUMMY_PASSWORD_HASH, password);
      passwordIsValid = false;
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Verifying the password for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  if (!passwordIsValid || user === null) {
    let failure;
    try {
      failure = await recordLoginFailure(lockSubject, req.rateLimitIp);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOGIN] Recording a failed login for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(503).json({
        error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
      });
      return;
    }
    if (failure.lockedForSeconds > 0) {
      res.setHeader("Retry-After", String(failure.lockedForSeconds));
      res.status(429).json({
        error: {
          code: "ACCOUNT_LOCKED",
          message: `Too many failed attempts. Please try again in ${Math.ceil(failure.lockedForSeconds / 60)} minute(s), or reset your password.`,
          retryAfterSeconds: failure.lockedForSeconds,
        },
      });
      return;
    }
    res.status(401).json({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Incorrect email/username or password.",
      },
    });
    return;
  }

  // Ban check only after the password is right, so a guesser learns nothing.
  let isBanned = false;
  if (user.status === "banned") {
    if (user.banned_until === null || user.banned_until.getTime() > Date.now()) {
      isBanned = true;
    }
  }
  if (isBanned) {
    try {
      await revokeAllUserSessions(user.id, "banned", null);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOGIN] Revoking sessions of banned user ${user.id} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    let bannedUntil: string | null = null;
    if (user.banned_until !== null) {
      bannedUntil = user.banned_until.toISOString();
    }
    // The password was right: they may appeal. Without the code (Redis down) the
    // answer is the same, only without the way to appeal for now.
    let appealToken: string | null = null;
    try {
      appealToken = await issueAppealToken(user.id);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOGIN] Issuing an appeal code for banned user ${user.id} failed, answering without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    res.status(403).json({
      error: {
        code: "ACCOUNT_BANNED",
        message: "This account has been suspended.",
        bannedUntil: bannedUntil,
        reason: user.ban_reason,
        appealToken: appealToken,
      },
    });
    return;
  }

  try {
    await clearLoginFailures(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Clearing failures of ${lockSubject} failed, continuing login (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  // Scheduled for deletion: the password was right, so the owner is offered to keep
  // the account. No session yet; a one-time restore token instead, spent on
  // POST /auth/account/restore. Past delete_after the account is gone (the hourly
  // cleanup just hasn't removed the row yet): answered like an unknown account.
  if (user.delete_after !== null) {
    if (user.delete_after.getTime() <= Date.now()) {
      res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Incorrect email/username or password.",
        },
      });
      return;
    }
    let restoreToken;
    try {
      restoreToken = await issueAccountRestoreToken(user.id);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOGIN] Issuing a restore token for user ${user.id} (scheduled for deletion) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(503).json({
        error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
      });
      return;
    }
    res.status(403).json({
      error: {
        code: "ACCOUNT_PENDING_DELETION",
        message: "This account is scheduled to be deleted.",
        deleteAfter: user.delete_after.toISOString(),
        restoreToken: restoreToken,
      },
    });
    return;
  }

  try {
    await recordSuccessfulLogin(user.id);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Recording the login of user ${user.id} failed, continuing (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let session;
  try {
    session = await createSession(user.id, user.role, ip, userAgent);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Creating the session of user ${user.id} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't log you in. Please try again." },
    });
    return;
  }

  let profile;
  try {
    profile = await getPublicProfile(user.id);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Reading the profile of user ${user.id} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: session.refreshExpiresAt.getTime() - Date.now(),
  });

  res.status(200).json({ user: profile });
};

// ===========================================================================
// POST /auth/refresh
// ===========================================================================
export const refreshController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const cookies = req.cookies as Record<string, string | undefined>;
  const refreshToken = cookies[REFRESH_TOKEN_COOKIE];
  const ip = req.ip ?? null;
  const userAgent = req.get("user-agent") ?? null;

  if (refreshToken === undefined || refreshToken === "") {
    res.status(401).json({
      error: { code: "SESSION_EXPIRED", message: "Your session has ended. Please log in again." },
    });
    return;
  }

  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:refresh:ip:${req.rateLimitIp}`,
      REFRESH_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Refresh rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > REFRESH_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You're going a bit fast. Please wait a moment and try again.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  let ownerId: string | null = null;
  try {
    ownerId = await findRefreshTokenOwner(refreshToken);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Looking up the refresh token owner failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  if (ownerId !== null) {
    let accountLimit;
    try {
      accountLimit = await redis.incrementInFixedWindow(
        `${REDIS_KEY_PREFIX}rl:refresh:account:${ownerId}`,
        REFRESH_LIMIT_WINDOW_SECONDS,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_REFRESH] Refresh rate limit (account ${ownerId}) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(503).json({
        error: { code: "SERVICE_UNAVAILABLE", message: "Login is temporarily unavailable. Please try again in a minute." },
      });
      return;
    }
    if (accountLimit.count > REFRESH_LIMIT_PER_ACCOUNT) {
      res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "You're going a bit fast. Please wait a moment and try again.",
          retryAfterSeconds: accountLimit.ttlSeconds,
        },
      });
      return;
    }
  }

  let rotation;
  try {
    rotation = await rotateRefreshToken(refreshToken, ip, userAgent);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Rotating the refresh token failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  if (rotation.outcome === "rotated") {
    res.cookie(ACCESS_TOKEN_COOKIE, rotation.accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: COOKIE_SAME_SITE,
      path: "/",
      maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    res.cookie(REFRESH_TOKEN_COOKIE, rotation.refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: COOKIE_SAME_SITE,
      path: REFRESH_TOKEN_COOKIE_PATH,
      maxAge: rotation.refreshExpiresAt.getTime() - Date.now(),
    });
    res.status(200).json({ refreshed: true });
    return;
  }

  if (rotation.outcome === "grace") {
    // The other tab's response already set the new refresh cookie; only renew access.
    res.cookie(ACCESS_TOKEN_COOKIE, rotation.accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: COOKIE_SAME_SITE,
      path: "/",
      maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    res.status(200).json({ refreshed: true });
    return;
  }

  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
  });

  if (rotation.outcome === "banned") {
    let bannedUntil: string | null = null;
    if (rotation.bannedUntil !== null) {
      bannedUntil = rotation.bannedUntil.toISOString();
    }
    let appealToken: string | null = null;
    try {
      appealToken = await issueAppealToken(rotation.userId);
    } catch (err) {
      process.stderr.write(
        `[AUTH_REFRESH] Issuing an appeal code for banned user ${rotation.userId} failed, answering without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    res.status(403).json({
      error: {
        code: "ACCOUNT_BANNED",
        message: "This account has been suspended.",
        bannedUntil: bannedUntil,
        reason: rotation.banReason,
        appealToken: appealToken,
      },
    });
    return;
  }

  // "invalid" and "reuse_detected" look the same to the client on purpose.
  res.status(401).json({
    error: { code: "SESSION_EXPIRED", message: "Your session has ended. Please log in again." },
  });
};

// ===========================================================================
// POST /auth/logout
// ===========================================================================
export const logoutController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const cookies = req.cookies as Record<string, string | undefined>;
  const refreshToken = cookies[REFRESH_TOKEN_COOKIE];

  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
  });

  if (refreshToken === undefined || refreshToken === "") {
    res.status(200).json({ loggedOut: true });
    return;
  }

  try {
    await revokeSessionByRefreshToken(refreshToken);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT] Revoking the session failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "You're logged out on this device, but we couldn't end the session on our side. Please try again.",
      },
    });
    return;
  }

  res.status(200).json({ loggedOut: true });
};

// ===========================================================================
// POST /auth/logout-all   (requireAuth)
// ===========================================================================
export const logoutAllController = async (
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

  let revokedCount = 0;
  try {
    revokedCount = await revokeAllUserSessions(authUser.userId, "logout_all", null);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT_ALL] Revoking all sessions of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't log you out everywhere. Please try again." },
    });
    return;
  }

  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
  });

  res.status(200).json({ loggedOut: true, sessionsRevoked: revokedCount });
};

// ===========================================================================
// GET /auth/me   (requireAuth)
// ===========================================================================
export const meController = async (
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

  let profile;
  try {
    profile = await getPublicProfile(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_ME] Reading the profile of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load your profile. Please try again." },
    });
    return;
  }

  if (profile === null) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: profile });
};

// ===========================================================================
// POST /auth/email/verification/send   (requireAuth)
// ===========================================================================
export const sendVerificationCodeController = async (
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

  // Per-account limit here is the escalating cooldown inside issueVerificationCode.
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:emailsend:ip:${req.rateLimitIp}`,
      EMAIL_SEND_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Email send rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  let issued;
  try {
    issued = await issueVerificationCode(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Issuing a code for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't send your code. Please try again." },
    });
    return;
  }

  if (issued.outcome === "sent") {
    res.status(200).json({
      sent: true,
      nextAllowedInSeconds: issued.nextAllowedInSeconds,
    });
    return;
  }
  if (issued.outcome === "cooldown") {
    res.setHeader("Retry-After", String(issued.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "EMAIL_COOLDOWN",
        message: `Please wait ${issued.retryAfterSeconds} seconds before asking for another code.`,
        retryAfterSeconds: issued.retryAfterSeconds,
      },
    });
    return;
  }
  if (issued.outcome === "already_verified") {
    res.status(409).json({
      error: { code: "ALREADY_VERIFIED", message: "Your email is already verified." },
    });
    return;
  }
  if (issued.outcome === "send_failed") {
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
// POST /auth/email/verification/verify   (requireAuth)
// ===========================================================================
export const verifyEmailController = async (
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

  const parsed = verifyEmailSchema.safeParse(req.body);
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:verify:account:${authUser.userId}`,
      VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Verify rate limit (account) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Verification is temporarily unavailable. Please try again in a minute." },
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
      `${REDIS_KEY_PREFIX}rl:verify:ip:${req.rateLimitIp}`,
      VERIFY_EMAIL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Verify rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Verification is temporarily unavailable. Please try again in a minute." },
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

  let verification;
  try {
    verification = await verifyEmailCode(authUser.userId, parsed.data.code);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Verifying the code of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't check your code. Please try again." },
    });
    return;
  }

  if (verification.outcome === "wrong_code") {
    res.status(400).json({
      error: {
        code: "WRONG_CODE",
        message: `That code isn't right. You have ${verification.attemptsLeft} attempt(s) left.`,
        attemptsLeft: verification.attemptsLeft,
      },
    });
    return;
  }
  if (verification.outcome === "too_many_attempts") {
    res.status(429).json({
      error: {
        code: "TOO_MANY_ATTEMPTS",
        message: "Too many wrong codes. Please ask for a new code.",
      },
    });
    return;
  }
  if (verification.outcome === "no_active_code") {
    res.status(400).json({
      error: {
        code: "CODE_EXPIRED",
        message: "This code has expired or was replaced. Please ask for a new code.",
      },
    });
    return;
  }
  if (verification.outcome === "user_not_found") {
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
      `[AUTH_VERIFY_CODE] Reading the profile of user ${authUser.userId} after verifying failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.status(200).json({
    verified: true,
    alreadyVerified: verification.outcome === "already_verified",
    user: profile,
  });
};

// ===========================================================================
// POST /auth/password/forgot
// ===========================================================================
export const forgotPasswordController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please enter a valid email address.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }
  const email = parsed.data.email;
  const ip = req.ip ?? null;

  // Per-account limit is the escalating cooldown on this email (checked next).
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:emailsend:ip:${req.rateLimitIp}`,
      EMAIL_SEND_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Email send rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Password reset is temporarily unavailable. Please try again in a minute." },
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

  let turnstileResult;
  try {
    turnstileResult = await verifyTurnstileToken(parsed.data.turnstileToken, ip, "forgot-password");
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Turnstile verification unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Verification is temporarily unavailable. Please try again in a minute.",
      },
    });
    return;
  }
  if (turnstileResult.outcome === "missing_token" || turnstileResult.outcome === "failed") {
    if (turnstileResult.outcome === "failed") {
      process.stderr.write(
        `[AUTH_RESET_REQUEST] Turnstile check failed (requestId=${req.requestId}, codes=${turnstileResult.errorCodes.join(",") || "none"}).\n`,
      );
    }
    res.status(400).json({
      error: {
        code: "BOT_CHECK_FAILED",
        message: "Please complete the verification check and try again.",
      },
    });
    return;
  }

  let cooldown;
  try {
    cooldown = await reservePasswordResetCooldown(email);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Reset cooldown unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Password reset is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (cooldown.outcome === "cooldown") {
    res.setHeader("Retry-After", String(cooldown.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "EMAIL_COOLDOWN",
        message: `Please wait ${cooldown.retryAfterSeconds} seconds before asking for another link.`,
        retryAfterSeconds: cooldown.retryAfterSeconds,
      },
    });
    return;
  }

  // Answer first, then do the work, so the response is identical (content AND timing)
  // whether or not the email has an account.
  const requestId = req.requestId;
  sendPasswordResetIfAccountExists(email, ip).catch((err: unknown) => {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Background reset email failed (requestId=${requestId}): ${inspect(err, { depth: null })}\n`,
    );
  });

  res.status(200).json({
    message: "If an account exists for that email, we've sent a link to reset the password.",
    nextAllowedInSeconds: cooldown.nextAllowedInSeconds,
  });
};

// ===========================================================================
// POST /auth/password/reset
// ===========================================================================
export const resetPasswordController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = resetPasswordSchema.safeParse(req.body);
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

  // The token is 256 random bits, so guessing is hopeless; the IP limit just stops
  // someone burning our CPU on argon2.
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:reset:ip:${req.rateLimitIp}`,
      RESET_PASSWORD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Reset rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "Password reset is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > RESET_PASSWORD_LIMIT_PER_IP) {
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

  let breachCheck;
  try {
    breachCheck = await checkPasswordBreached(parsed.data.password);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Breached-password check crashed, continuing without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    breachCheck = { outcome: "check_skipped" as const };
  }
  if (breachCheck.outcome === "breached") {
    res.status(400).json({
      error: {
        code: "PASSWORD_BREACHED",
        message: "This password has appeared in a data breach, so it's easy to guess. Please choose a different one.",
        fields: { password: ["This password has appeared in a data breach. Please choose a different one."] },
      },
    });
    return;
  }

  let newPasswordHash = "";
  try {
    newPasswordHash = await argon2.hash(parsed.data.password, ARGON2_OPTIONS);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Hashing the new password failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  let result;
  try {
    result = await resetPasswordWithToken(parsed.data.token, newPasswordHash, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Resetting the password failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't reset your password. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_token") {
    res.status(400).json({
      error: {
        code: "INVALID_RESET_LINK",
        message: "This reset link is invalid, already used or expired. Please ask for a new one.",
      },
    });
    return;
  }

  // Every session was revoked; clear this browser's cookies too.
  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
  });

  res.status(200).json({
    reset: true,
    message: "Your password has been changed. Please log in with your new password.",
  });
};

// ===========================================================================
// POST /auth/password/change   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const changePasswordController = async (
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

  const parsed = changePasswordSchema.safeParse(req.body);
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Profile rate limit unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  let breachCheck;
  try {
    breachCheck = await checkPasswordBreached(parsed.data.newPassword);
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Breached-password check crashed, continuing without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    breachCheck = { outcome: "check_skipped" as const };
  }
  if (breachCheck.outcome === "breached") {
    res.status(400).json({
      error: {
        code: "PASSWORD_BREACHED",
        message: "This password has appeared in a data breach, so it's easy to guess. Please choose a different one.",
        fields: { newPassword: ["This password has appeared in a data breach. Please choose a different one."] },
      },
    });
    return;
  }

  // Guessing the current password is a password guess like any login: it shares the
  // account's login lockout, so a stolen session can't brute force it here instead.
  const lockSubject = `user:${authUser.userId}`;
  let lockSeconds = 0;
  try {
    lockSeconds = await getLoginLockSeconds(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Reading the lockout of ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await changePassword(
      authUser.userId,
      authUser.sessionId,
      parsed.data.currentPassword,
      parsed.data.newPassword,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Changing the password of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't change your password. Please try again." },
    });
    return;
  }

  if (result.outcome === "current_password_required") {
    res.status(400).json({
      error: {
        code: "CURRENT_PASSWORD_REQUIRED",
        message: "Please enter your current password.",
        fields: { currentPassword: ["Please enter your current password."] },
      },
    });
    return;
  }
  if (result.outcome === "wrong_current_password") {
    let failure;
    try {
      failure = await recordLoginFailure(lockSubject, req.rateLimitIp);
    } catch (err) {
      process.stderr.write(
        `[AUTH_CHANGE_PASSWORD] Recording a wrong current password for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
        message: "Your current password isn't right.",
        fields: { currentPassword: ["Your current password isn't right."] },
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

  res.status(200).json({
    changed: true,
    otherSessionsRevoked: result.otherSessionsRevoked,
  });
};

// ===========================================================================
// GET /auth/oauth/:provider/start
// ===========================================================================
export const oauthStartController = async (
  req: Request,
  res: Response,
): Promise<void> => {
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
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=provider_unavailable`);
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
      `[AUTH_OAUTH_START] OAuth rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }
  if (ipLimit.count > OAUTH_LIMIT_PER_IP) {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=rate_limited`);
    return;
  }

  let started;
  try {
    started = await startOAuth(provider, null);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_START] Starting ${provider} login failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }

  // SameSite=Lax (always, whatever COOKIE_SAME_SITE is): the provider sends the browser
  // back with a top-level GET, which Lax allows and Strict would block.
  res.cookie(OAUTH_STATE_COOKIE, started.state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge: OAUTH_STATE_TTL_SECONDS * 1000,
  });
  res.redirect(302, started.authorizationUrl);
};

// ===========================================================================
// GET /auth/oauth/:provider/callback
// ===========================================================================
export const oauthCallbackController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedParams = oauthProviderParamSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "We couldn't find what you were looking for." },
    });
    return;
  }
  const provider = parsedParams.data.provider;
  const ip = req.ip ?? null;
  const userAgent = req.get("user-agent") ?? null;

  const cookies = req.cookies as Record<string, string | undefined>;
  const stateFromCookie = cookies[OAUTH_STATE_COOKIE];

  // The state cookie is single use whatever happens next.
  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: OAUTH_STATE_COOKIE_PATH,
  });

  const parsedQuery = oauthCallbackQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=invalid_request`);
    return;
  }

  // The user pressed "Cancel" at Google/GitHub.
  if (parsedQuery.data.error !== undefined) {
    // If they were connecting an account from Settings, send them back there rather
    // than to the login page. The state tells us which flow it was (and is used up).
    let cancelledLinking = false;
    if (
      parsedQuery.data.state !== undefined &&
      stateFromCookie !== undefined &&
      stateFromCookie !== ""
    ) {
      let cancelledState;
      try {
        cancelledState = await consumeOAuthState(provider, parsedQuery.data.state, stateFromCookie);
      } catch (err) {
        process.stderr.write(
          `[AUTH_OAUTH_CALLBACK] Checking the ${provider} state of a cancelled flow failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
        );
        cancelledState = null;
      }
      if (cancelledState !== null && cancelledState.outcome === "valid" && cancelledState.linkUserId !== null) {
        cancelledLinking = true;
      }
    }
    if (cancelledLinking) {
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linkError=access_denied`);
      return;
    }
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=access_denied`);
    return;
  }

  const code = parsedQuery.data.code;
  const stateFromQuery = parsedQuery.data.state;
  if (
    code === undefined ||
    stateFromQuery === undefined ||
    stateFromCookie === undefined ||
    stateFromCookie === ""
  ) {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=state_invalid`);
    return;
  }

  let stateCheck;
  try {
    stateCheck = await consumeOAuthState(provider, stateFromQuery, stateFromCookie);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] Checking the ${provider} state failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }
  if (stateCheck.outcome === "invalid") {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] Rejected a ${provider} callback with an invalid or reused state (requestId=${req.requestId}, ip=${req.ip}).\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=state_invalid`);
    return;
  }

  const linkUserId = stateCheck.linkUserId;

  let identity: OAuthIdentity;
  try {
    if (provider === "google") {
      identity = await fetchGoogleIdentity(code, stateCheck.codeVerifier, stateCheck.nonce);
    } else {
      identity = await fetchGithubIdentity(code, stateCheck.codeVerifier);
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] Getting the ${provider} identity failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    if (linkUserId !== null) {
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linkError=provider_error`);
      return;
    }
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=provider_error`);
    return;
  }

  // Connecting a provider from Settings (the flow was started by a logged-in user).
  // No new session: the browser already has one. Back to Settings with the result.
  if (linkUserId !== null) {
    let linkResult;
    try {
      linkResult = await linkOAuthIdentity(linkUserId, identity);
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_CALLBACK] Connecting ${provider} account ${identity.providerUserId} to user ${linkUserId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linkError=temporarily_unavailable`);
      return;
    }
    if (linkResult.outcome === "linked" || linkResult.outcome === "already_linked") {
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linked=${provider}`);
      return;
    }
    if (linkResult.outcome === "in_use") {
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linkError=in_use`);
      return;
    }
    if (linkResult.outcome === "provider_already_linked") {
      res.redirect(302, `${OAUTH_LINK_RESULT_URL}?linkError=provider_already_linked`);
      return;
    }
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }

  let loginResult;
  try {
    loginResult = await loginWithOAuthIdentity(identity);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] ${provider} login for provider user ${identity.providerUserId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }

  if (loginResult.outcome === "email_not_verified") {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=email_not_verified`);
    return;
  }
  if (loginResult.outcome === "provider_disconnected") {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=provider_disconnected`);
    return;
  }
  if (loginResult.outcome === "registrations_closed") {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=registrations_closed`);
    return;
  }
  // Banned: the login page shows the ban and, with the appeal code (in the fragment,
  // never sent to a server), the way to appeal.
  if (loginResult.outcome === "banned") {
    let appealToken: string | null = null;
    try {
      appealToken = await issueAppealToken(loginResult.userId);
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_CALLBACK] Issuing an appeal code for banned user ${loginResult.userId} failed, redirecting without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    if (appealToken === null) {
      res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=account_banned`);
      return;
    }
    const fragment = new URLSearchParams({ appealToken: appealToken });
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=account_banned#${fragment.toString()}`);
    return;
  }
  // Scheduled for deletion: no session, the owner is offered to keep the account.
  // The token travels in the URL fragment, which browsers never send to any server
  // (so it stays out of logs and Referer headers); the page reads it and clears it.
  if (loginResult.outcome === "pending_deletion") {
    let restoreToken;
    try {
      restoreToken = await issueAccountRestoreToken(loginResult.userId);
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_CALLBACK] Issuing a restore token for user ${loginResult.userId} (scheduled for deletion) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
      return;
    }
    const fragment = new URLSearchParams({
      token: restoreToken,
      deleteAfter: loginResult.deleteAfter.toISOString(),
    });
    res.redirect(302, `${OAUTH_RESTORE_URL}#${fragment.toString()}`);
    return;
  }
  if (loginResult.outcome === "account_gone") {
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }

  try {
    await recordSuccessfulLogin(loginResult.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] Recording the login of user ${loginResult.userId} failed, continuing (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let session;
  try {
    session = await createSession(loginResult.userId, loginResult.role, ip, userAgent);
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_CALLBACK] Creating the session of user ${loginResult.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.redirect(302, `${OAUTH_FAILURE_URL}?oauthError=temporarily_unavailable`);
    return;
  }

  res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: session.refreshExpiresAt.getTime() - Date.now(),
  });

  res.redirect(302, OAUTH_SUCCESS_URL);
};

// ===========================================================================
// POST /auth/account/delete   (requireAuth)
// ===========================================================================
// POST, not DELETE: the request carries the password in its body, and a body on DELETE
// has no defined meaning in HTTP (RFC 9110), so some proxies and tools drop it.
// No verified email needed: everyone must be able to leave.
export const deleteAccountController = async (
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

  const parsed = deleteAccountSchema.safeParse(req.body);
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Profile rate limit unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  // Guessing the password here is a password guess like any login: it shares the
  // account's login lockout, so a stolen session can't brute force it here instead.
  const lockSubject = `user:${authUser.userId}`;
  let lockSeconds = 0;
  try {
    lockSeconds = await getLoginLockSeconds(lockSubject, req.rateLimitIp);
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Reading the lockout of ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await deleteAccount(
      authUser.userId,
      authUser.sessionId,
      parsed.data.password,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Deleting the account of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete your account. Please try again." },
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
        `[AUTH_DELETE_ACCOUNT] Recording a wrong password for ${lockSubject} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
        message: "For your security, please log in again, then delete your account.",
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

  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
  });

  // The deletion is scheduled whatever happens to this email, so it is sent in the
  // background and a failure is only logged.
  if (result.emailVerified) {
    const requestId = req.requestId;
    const deletedUserId = authUser.userId;
    sendAccountDeletedEmail(result.email, result.displayName, result.deleteAfter).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_DELETE_ACCOUNT] Background account deleted email for user ${deletedUserId} failed (requestId=${requestId}): ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  res.status(200).json({ scheduled: true, deleteAfter: result.deleteAfter.toISOString() });
};

// ===========================================================================
// POST /auth/account/restore   (no session: the restore token is the proof)
// ===========================================================================
// "Keep my account" after a correct login on an account scheduled for deletion. The
// token comes from that login (password, Google or GitHub), works once and only for a
// few minutes. Cancels the deletion and logs the owner in, like a normal login.
export const restoreAccountController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const ip = req.ip ?? null;
  const userAgent = req.get("user-agent") ?? null;

  const parsed = restoreAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "RESTORE_TOKEN_INVALID",
        message: "This has expired. Please log in again to keep your account.",
      },
    });
    return;
  }

  // Same budget as logins from this network: the token is 256 random bits, so this
  // only stops a flood, not a realistic guess.
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:account-restore:ip:${req.rateLimitIp}`,
      LOGIN_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Restore rate limit (ip) unavailable (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > LOGIN_LIMIT_PER_IP) {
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
    result = await restoreScheduledAccount(parsed.data.restoreToken);
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Restoring an account failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't keep your account. Please log in again and try once more." },
    });
    return;
  }

  if (result.outcome === "invalid_token" || result.outcome === "not_scheduled") {
    res.status(400).json({
      error: {
        code: "RESTORE_TOKEN_INVALID",
        message: "This has expired. Please log in again to keep your account.",
      },
    });
    return;
  }
  if (result.outcome === "banned") {
    let bannedUntil: string | null = null;
    if (result.bannedUntil !== null) {
      bannedUntil = result.bannedUntil.toISOString();
    }
    let appealToken: string | null = null;
    try {
      appealToken = await issueAppealToken(result.userId);
    } catch (err) {
      process.stderr.write(
        `[AUTH_ACCOUNT_RESTORE] Issuing an appeal code for banned user ${result.userId} failed, answering without it (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    res.status(403).json({
      error: {
        code: "ACCOUNT_BANNED",
        message: "This account has been suspended.",
        bannedUntil: bannedUntil,
        reason: result.banReason,
        appealToken: appealToken,
      },
    });
    return;
  }

  process.stdout.write(
    `[AUTH_ACCOUNT_RESTORE] User ${result.userId} kept their account, its deletion is cancelled (requestId=${req.requestId}).\n`,
  );

  try {
    await recordSuccessfulLogin(result.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Recording the login of user ${result.userId} failed, continuing (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let session;
  try {
    session = await createSession(result.userId, result.role, ip, userAgent);
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Creating the session of user ${result.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    // The account is kept already: only the login is missing.
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Your account is kept, but we couldn't log you in. Please log in again." },
    });
    return;
  }

  let profile;
  try {
    profile = await getPublicProfile(result.userId);
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Reading the profile of user ${result.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    profile = null;
  }

  res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: "/",
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: COOKIE_SAME_SITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: session.refreshExpiresAt.getTime() - Date.now(),
  });

  res.status(200).json({ user: profile });
};
