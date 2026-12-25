// src/features/auth/auth.service.ts
//
// Every database and Redis operation of the auth feature. Controllers handle HTTP
// (validation, rate limits, cookies, status codes); this file handles the data.
//
// Expected outcomes (wrong password, expired code, ...) are RETURNED as
// { outcome: "..." } objects. Only unexpected failures are THROWN.
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { inspect } from "node:util";
import argon2 from "argon2";
import { SignJWT } from "jose";
import pg from "pg";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS } from "../../db/cloudinary.ts";
import {
  ACCESS_TOKEN_SECRET,
  ACCESS_TOKEN_TTL_MINUTES,
  CLIENT_URL,
  CLOUDINARY_ENABLED,
  EMAIL_SEND_COOLDOWN_LADDER_SECONDS,
  EMAIL_SEND_COOLDOWN_RESET_HOURS,
  EMAIL_VERIFICATION_CODE_TTL_MINUTES,
  EMAIL_VERIFICATION_MAX_ATTEMPTS,
  LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK,
  LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES,
  LOGIN_ACCOUNT_LOCK_SECONDS,
  LOGIN_FAILURES_BEFORE_LOCK,
  LOGIN_FAILURE_WINDOW_MINUTES,
  LOGIN_LOCKOUT_LADDER_SECONDS,
  LOGIN_LOCKOUT_RESET_HOURS,
  OTP_HMAC_SECRET,
  PASSWORD_RESET_TOKEN_TTL_MINUTES,
  PWNED_PASSWORDS_CHECK_ENABLED,
  REDIS_KEY_PREFIX,
  REFRESH_REUSE_GRACE_SECONDS,
  REFRESH_SESSION_MAX_DAYS,
  REFRESH_TOKEN_TTL_DAYS,
} from "../../config/env.ts";
import {
  sendPasswordResetEmail,
  sendVerificationCodeEmail,
  sendWelcomeEmail,
} from "../email/email.service.ts";
import {
  ACCOUNT_DELETE_RECENT_LOGIN_MINUTES,
  ACCOUNT_DELETION_GRACE_DAYS,
  ACCOUNT_RESTORE_TOKEN_TTL_SECONDS,
  ARGON2_OPTIONS,
  JWT_AUDIENCE,
  JWT_ISSUER,
  PG_UNIQUE_VIOLATION,
  RESERVED_USERNAME_FRAGMENT,
  RESERVED_USERNAMES,
  USERNAME_GENERATION_ATTEMPTS,
  USERNAME_MAX_LENGTH,
} from "./auth.types.ts";
import type {
  OAuthProvider,
  PublicProfile,
  RefreshRevokedReason,
  UserRole,
  UserRow,
} from "./auth.types.ts";

const accessTokenKey = new TextEncoder().encode(ACCESS_TOKEN_SECRET);

// ===========================================================================
// Breached password check (Have I Been Pwned, range API)
// ===========================================================================

export type BreachCheckResult =
  | { outcome: "breached"; timesSeen: number }
  | { outcome: "not_breached" }
  | { outcome: "check_skipped" };

// k-anonymity: we send only the first 5 hex characters of the password's SHA-1. HIBP
// answers with every known hash suffix under that prefix (~800 lines) and we look for
// ours locally. "Add-Padding" makes every answer the same size, so even the response
// length leaks nothing. FAIL-OPEN: if HIBP is slow or down we log and allow the
// password, because a third-party outage must not block registrations.
export const checkPasswordBreached = async (
  password: string,
): Promise<BreachCheckResult> => {
  if (!PWNED_PASSWORDS_CHECK_ENABLED) {
    return { outcome: "check_skipped" };
  }

  let sha1Hex = "";
  try {
    sha1Hex = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  } catch (err) {
    process.stderr.write(
      `[AUTH_BREACH_CHECK] Hashing the password for the breach check failed: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "check_skipped" };
  }
  const prefix = sha1Hex.slice(0, 5);
  const suffix = sha1Hex.slice(5);

  let response: Response;
  try {
    response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: {
        "Add-Padding": "true",
        "User-Agent": "far-farm-land-api",
      },
      signal: AbortSignal.timeout(3000),
    });
  } catch (err) {
    process.stderr.write(
      `[AUTH_BREACH_CHECK] Have I Been Pwned is unreachable, allowing the password: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "check_skipped" };
  }

  if (!response.ok) {
    process.stderr.write(
      `[AUTH_BREACH_CHECK] Have I Been Pwned answered status ${response.status}, allowing the password.\n`,
    );
    return { outcome: "check_skipped" };
  }

  let body = "";
  try {
    body = await response.text();
  } catch (err) {
    process.stderr.write(
      `[AUTH_BREACH_CHECK] Reading the Have I Been Pwned response failed, allowing the password: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "check_skipped" };
  }

  // Each line is "HASHSUFFIX:COUNT". Padding lines have COUNT 0 and must be ignored.
  for (const line of body.split("\n")) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) {
      continue;
    }
    const lineSuffix = line.slice(0, separatorIndex).trim();
    const count = parseInt(line.slice(separatorIndex + 1).trim(), 10);
    if (lineSuffix === suffix && !Number.isNaN(count) && count > 0) {
      return { outcome: "breached", timesSeen: count };
    }
  }

  return { outcome: "not_breached" };
};

// ===========================================================================
// Registration
// ===========================================================================

export type CreateUserResult =
  | { outcome: "created"; userId: string; role: UserRole }
  | { outcome: "email_taken" };

// Inserts the user with an auto-generated username. The username is
// "<email local part, cleaned><random digits>". The UNIQUE index on lower(username)
// is the real guard: on a collision we simply try again with new digits.
export const createUserWithPassword = async (
  email: string,
  passwordHash: string,
): Promise<CreateUserResult> => {
  const atIndex = email.indexOf("@");
  let localPart = email.slice(0, atIndex);
  const plusIndex = localPart.indexOf("+");
  if (plusIndex !== -1) {
    localPart = localPart.slice(0, plusIndex);
  }

  // Keep only what usernames allow (a-z 0-9 _ .), collapse ".." and drop leading dots.
  let usernameBase = localPart.toLowerCase().replace(/[^a-z0-9._]/g, "");
  usernameBase = usernameBase.replace(/\.{2,}/g, ".");
  usernameBase = usernameBase.replace(/^\.+/, "");
  if (usernameBase.length < 2) {
    usernameBase = "farmer";
  }
  if (!/[a-z]/.test(usernameBase)) {
    usernameBase = "farmer";
  }
  const squashedBase = usernameBase.replaceAll(".", "").replaceAll("_", "");
  if (RESERVED_USERNAMES.includes(squashedBase)) {
    usernameBase = "farmer";
  }
  if (squashedBase.includes(RESERVED_USERNAME_FRAGMENT)) {
    usernameBase = "farmer";
  }

  for (let attempt = 1; attempt <= USERNAME_GENERATION_ATTEMPTS; attempt++) {
    // 4 digits first; if those keep colliding (popular name), widen to 6 digits.
    let suffix = "";
    try {
      if (attempt <= 4) {
        suffix = String(randomInt(1000, 10000));
      } else {
        suffix = String(randomInt(100000, 1000000));
      }
    } catch (err) {
      process.stderr.write(
        `[AUTH_REGISTER] Generating a random username suffix failed (attempt ${attempt}): ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    // Cut the base so base + digits fits USERNAME_MAX_LENGTH. A dot left at the end of
    // the base is fine: the digits follow it, so the username never ends with a dot.
    const baseForThisAttempt = usernameBase.slice(
      0,
      USERNAME_MAX_LENGTH - suffix.length,
    );
    const username = `${baseForThisAttempt}${suffix}`;
    // Display name starts equal to the username; the user can change it later.
    const displayName = username;

    try {
      const result = await pool.query<{ id: string; role: UserRole }>(
        `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, last_login_at)
         VALUES ($1, $2, $3, $4, now(), now())
         RETURNING id, role`,
        [email, username, displayName, passwordHash],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("INSERT INTO users returned no row.");
      }
      return { outcome: "created", userId: row.id, role: row.role };
    } catch (err) {
      if (
        err instanceof pg.DatabaseError &&
        err.code === PG_UNIQUE_VIOLATION &&
        err.constraint === "users_email_lower_key"
      ) {
        process.stdout.write(
          `[AUTH_REGISTER] Registration refused, email already registered: ${inspect(err, { depth: null })}\n`,
        );
        return { outcome: "email_taken" };
      }
      if (
        err instanceof pg.DatabaseError &&
        err.code === PG_UNIQUE_VIOLATION &&
        err.constraint === "users_username_lower_key"
      ) {
        process.stdout.write(
          `[AUTH_REGISTER] Username ${username} already taken, retrying (attempt ${attempt} of ${USERNAME_GENERATION_ATTEMPTS}): ${inspect(err, { depth: null })}\n`,
        );
        continue;
      }
      process.stderr.write(
        `[AUTH_REGISTER] Inserting user with username ${username} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  throw new Error(
    `Could not generate a unique username from base "${usernameBase}" after ${USERNAME_GENERATION_ATTEMPTS} attempts.`,
  );
};

// ===========================================================================
// Login
// ===========================================================================

// "@" means email (usernames can't contain it), anything else is a username.
export const findUserForLogin = async (
  identifier: string,
): Promise<UserRow | null> => {
  let result;
  try {
    if (identifier.includes("@")) {
      result = await pool.query<UserRow>(
        "SELECT * FROM users WHERE lower(email) = lower($1)",
        [identifier],
      );
    } else {
      result = await pool.query<UserRow>(
        "SELECT * FROM users WHERE lower(username) = lower($1)",
        [identifier],
      );
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Looking up the user for a login failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return row;
};

// Updates last_login_at, and lifts a temporary ban whose time is over.
export const recordSuccessfulLogin = async (userId: string): Promise<void> => {
  try {
    await pool.query(
      `UPDATE users
          SET last_login_at = now(),
              status = CASE
                WHEN status = 'banned' AND banned_until IS NOT NULL AND banned_until <= now() THEN 'active'
                ELSE status
              END,
              banned_until = CASE
                WHEN status = 'banned' AND banned_until IS NOT NULL AND banned_until <= now() THEN NULL
                ELSE banned_until
              END,
              ban_reason = CASE
                WHEN status = 'banned' AND banned_until IS NOT NULL AND banned_until <= now() THEN NULL
                ELSE ban_reason
              END,
              banned_at = CASE
                WHEN status = 'banned' AND banned_until IS NOT NULL AND banned_until <= now() THEN NULL
                ELSE banned_at
              END
        WHERE id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGIN] Recording the successful login of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Login lockout (Redis), two levels:
//
// 1. ACCOUNT + IP (the strict one, escalating ladder: 1 min, 5, 15, 60 by default).
//    Someone guessing from their own network only locks THEMSELVES out of this
//    account; the real owner on another network is untouched (OWASP: a lockout that
//    any stranger can trigger is a denial-of-service tool).
// 2. ACCOUNT only (the loose brake). Catches an attacker spreading guesses over many
//    IPs: after LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK failures within the window the
//    account is locked for a short, fixed LOGIN_ACCOUNT_LOCK_SECONDS (max 1 hour).
//
// accountSubject is "user:<id>" for a real account, or "unknown:<sha256 of
// identifier>" when nobody has that email/username, so unknown accounts behave
// exactly like real ones and reveal nothing. ip is req.rateLimitIp (IPv6 as /56).
// ---------------------------------------------------------------------------

export const getLoginLockSeconds = async (
  accountSubject: string,
  ip: string,
): Promise<number> => {
  const pairLockKey = `${REDIS_KEY_PREFIX}login:pair:lock:${accountSubject}|${ip}`;
  const accountLockKey = `${REDIS_KEY_PREFIX}login:account:lock:${accountSubject}`;

  let pairTtl = 0;
  try {
    pairTtl = await redis.ttl(pairLockKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOCKOUT] Reading the login lock of ${accountSubject} from ${ip} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let accountTtl = 0;
  try {
    accountTtl = await redis.ttl(accountLockKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOCKOUT] Reading the account-wide login lock of ${accountSubject} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let lockSeconds = 0;
  if (pairTtl > lockSeconds) {
    lockSeconds = pairTtl;
  }
  if (accountTtl > lockSeconds) {
    lockSeconds = accountTtl;
  }
  return lockSeconds;
};

// Counts one failure on both levels and locks a level when its threshold is reached.
// Returns the longest lock now in force (0 when nothing locked).
export const recordLoginFailure = async (
  accountSubject: string,
  ip: string,
): Promise<{ lockedForSeconds: number }> => {
  const pairFailuresKey = `${REDIS_KEY_PREFIX}login:pair:fails:${accountSubject}|${ip}`;
  const pairLockKey = `${REDIS_KEY_PREFIX}login:pair:lock:${accountSubject}|${ip}`;
  const pairLevelKey = `${REDIS_KEY_PREFIX}login:pair:locklevel:${accountSubject}|${ip}`;
  const accountFailuresKey = `${REDIS_KEY_PREFIX}login:account:fails:${accountSubject}`;
  const accountLockKey = `${REDIS_KEY_PREFIX}login:account:lock:${accountSubject}`;

  let lockedForSeconds = 0;

  // --- Level 1: account + IP, escalating ladder ---
  let pairFailures;
  try {
    pairFailures = await redis.incrementInFixedWindow(
      pairFailuresKey,
      LOGIN_FAILURE_WINDOW_MINUTES * 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOCKOUT] Counting a failed login for ${accountSubject} from ${ip} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (pairFailures.count >= LOGIN_FAILURES_BEFORE_LOCK) {
    let level = 0;
    try {
      level = await redis.incrementWithSlidingExpiry(
        pairLevelKey,
        LOGIN_LOCKOUT_RESET_HOURS * 3600,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOCKOUT] Raising the lockout level of ${accountSubject} from ${ip} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    let ladderIndex = level - 1;
    if (ladderIndex > LOGIN_LOCKOUT_LADDER_SECONDS.length - 1) {
      ladderIndex = LOGIN_LOCKOUT_LADDER_SECONDS.length - 1;
    }
    const pairLockSeconds = LOGIN_LOCKOUT_LADDER_SECONDS[ladderIndex];
    if (pairLockSeconds === undefined) {
      throw new Error(`Lockout ladder has no step ${ladderIndex}.`);
    }

    try {
      await redis.setWithExpiry(pairLockKey, "1", pairLockSeconds);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOCKOUT] Locking ${accountSubject} from ${ip} for ${pairLockSeconds}s failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    try {
      await redis.del(pairFailuresKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOCKOUT] Resetting the failure count of ${accountSubject} from ${ip} after locking failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    process.stdout.write(
      `[AUTH_LOCKOUT] ${accountSubject} locked from ${ip} for ${pairLockSeconds}s (lockout level ${level}).\n`,
    );
    lockedForSeconds = pairLockSeconds;
  }

  // --- Level 2: whole account, short fixed lock ---
  let accountFailures;
  try {
    accountFailures = await redis.incrementInFixedWindow(
      accountFailuresKey,
      LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES * 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOCKOUT] Counting an account-wide failed login for ${accountSubject} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (accountFailures.count >= LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK) {
    try {
      await redis.setWithExpiry(accountLockKey, "1", LOGIN_ACCOUNT_LOCK_SECONDS);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOCKOUT] Locking the whole account ${accountSubject} for ${LOGIN_ACCOUNT_LOCK_SECONDS}s failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    try {
      await redis.del(accountFailuresKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_LOCKOUT] Resetting the account-wide failure count of ${accountSubject} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    process.stderr.write(
      `[AUTH_SECURITY] ${LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK} failed logins on ${accountSubject} within ${LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES} min from many networks: whole account locked for ${LOGIN_ACCOUNT_LOCK_SECONDS}s (last ip ${ip}).\n`,
    );
    if (LOGIN_ACCOUNT_LOCK_SECONDS > lockedForSeconds) {
      lockedForSeconds = LOGIN_ACCOUNT_LOCK_SECONDS;
    }
  }

  return { lockedForSeconds: lockedForSeconds };
};

// After a successful login (or a right current password): the owner is here, so
// forget this network's failures and lock, and the account-wide failure count.
// An account-wide LOCK already in force is kept until it expires on its own.
export const clearLoginFailures = async (
  accountSubject: string,
  ip: string,
): Promise<void> => {
  try {
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:fails:${accountSubject}|${ip}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:lock:${accountSubject}|${ip}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:locklevel:${accountSubject}|${ip}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:account:fails:${accountSubject}`);
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOCKOUT] Clearing login failures of ${accountSubject} from ${ip} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ===========================================================================
// Sessions: access JWT + opaque refresh token
// ===========================================================================

export type NewSession = {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  sessionId: string;
};

// Starts a new login session (a new refresh token family).
export const createSession = async (
  userId: string,
  role: UserRole,
  ip: string | null,
  userAgent: string | null,
): Promise<NewSession> => {
  let refreshToken = "";
  let refreshTokenHash = "";
  let familyId = "";
  try {
    refreshToken = randomBytes(32).toString("base64url");
    refreshTokenHash = createHash("sha256").update(refreshToken).digest("hex");
    familyId = randomUUID();
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSION] Generating a refresh token for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let storedUserAgent: string | null = null;
  if (userAgent !== null) {
    storedUserAgent = userAgent.slice(0, 512);
  }

  let insertResult;
  try {
    insertResult = await pool.query<{ expires_at: Date }>(
      `INSERT INTO refresh_tokens
         (user_id, family_id, token_hash, expires_at, family_expires_at, created_ip, user_agent)
       VALUES
         ($1, $2, $3, now() + make_interval(days => $4::int), now() + make_interval(days => $5::int), $6, $7)
       RETURNING expires_at`,
      [
        userId,
        familyId,
        refreshTokenHash,
        REFRESH_TOKEN_TTL_DAYS,
        REFRESH_SESSION_MAX_DAYS,
        ip,
        storedUserAgent,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSION] Storing the refresh token of user ${userId} (family ${familyId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const insertedRow = insertResult.rows[0];
  if (insertedRow === undefined) {
    throw new Error("INSERT INTO refresh_tokens returned no row.");
  }

  let accessToken = "";
  try {
    // iat is whole seconds; iat_ms lets requireAuth catch a token issued in the same
    // second as a "log out everywhere", password reset or ban.
    accessToken = await new SignJWT({ role: role, sid: familyId, iat_ms: Date.now() })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(userId)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_MINUTES}m`)
      .sign(accessTokenKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSION] Signing the access token of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return {
    accessToken: accessToken,
    refreshToken: refreshToken,
    refreshExpiresAt: insertedRow.expires_at,
    sessionId: familyId,
  };
};

// Used by the refresh controller to rate limit per account before rotating.
export const findRefreshTokenOwner = async (
  refreshToken: string,
): Promise<string | null> => {
  let tokenHash = "";
  try {
    tokenHash = createHash("sha256").update(refreshToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Hashing a refresh token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let result;
  try {
    result = await pool.query<{ user_id: string }>(
      "SELECT user_id FROM refresh_tokens WHERE token_hash = $1",
      [tokenHash],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Looking up the owner of a refresh token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return row.user_id;
};

export type RotateResult =
  | {
      outcome: "rotated";
      userId: string;
      accessToken: string;
      refreshToken: string;
      refreshExpiresAt: Date;
    }
  | { outcome: "grace"; userId: string; accessToken: string }
  | { outcome: "invalid" }
  | { outcome: "reuse_detected"; userId: string }
  | {
      outcome: "banned";
      userId: string;
      bannedUntil: Date | null;
      banReason: string | null;
    };

// The heart of refresh-token security. Runs in one transaction with the token row
// locked (FOR UPDATE), so two simultaneous refreshes of the same token are serialised.
//
// - Live token            -> revoke it ('rotated'), issue a new one in the same family.
// - Rotated < grace ago   -> two tabs refreshed at once. The browser already holds the
//                            new refresh cookie from the other response, so we only
//                            hand out a fresh access token and touch nothing else.
// - Rotated > grace ago   -> someone replayed an old token: stolen. Revoke the family.
// - Revoked for any other reason, expired, unknown -> invalid.
// - Owner banned          -> revoke every session of the user.
//
// All time comparisons use the database clock, so server instances with slightly
// different clocks still agree.
export const rotateRefreshToken = async (
  refreshToken: string,
  ip: string | null,
  userAgent: string | null,
): Promise<RotateResult> => {
  let tokenHash = "";
  let newRefreshToken = "";
  let newRefreshTokenHash = "";
  try {
    tokenHash = createHash("sha256").update(refreshToken).digest("hex");
    newRefreshToken = randomBytes(32).toString("base64url");
    newRefreshTokenHash = createHash("sha256")
      .update(newRefreshToken)
      .digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Hashing or generating refresh tokens failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let storedUserAgent: string | null = null;
  if (userAgent !== null) {
    storedUserAgent = userAgent.slice(0, 512);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Getting a database connection for refresh failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let committedGrace: { userId: string; role: UserRole; familyId: string } | null = null;
  let committedRotation: {
    userId: string;
    role: UserRole;
    familyId: string;
    refreshExpiresAt: Date;
  } | null = null;

  try {
    try {
      await client.query("BEGIN");

      const found = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        family_expires_at: Date;
        revoked_reason: RefreshRevokedReason | null;
        is_revoked: boolean;
        within_grace: boolean;
        is_expired: boolean;
        role: UserRole;
        is_banned: boolean;
        banned_until: Date | null;
        ban_reason: string | null;
      }>(
        `SELECT rt.id,
                rt.user_id,
                rt.family_id,
                rt.family_expires_at,
                rt.revoked_reason,
                (rt.revoked_at IS NOT NULL) AS is_revoked,
                (rt.revoked_at IS NOT NULL AND rt.revoked_at > now() - make_interval(secs => $2::int)) AS within_grace,
                (rt.expires_at <= now() OR rt.family_expires_at <= now()) AS is_expired,
                u.role,
                (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now())) AS is_banned,
                u.banned_until,
                u.ban_reason
           FROM refresh_tokens rt
           JOIN users u ON u.id = rt.user_id
          WHERE rt.token_hash = $1
            FOR UPDATE OF rt`,
        [tokenHash, REFRESH_REUSE_GRACE_SECONDS],
      );

      const row = found.rows[0];

      if (row === undefined) {
        await client.query("ROLLBACK");
        return { outcome: "invalid" };
      }

      if (row.is_banned) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'banned'
            WHERE user_id = $1 AND revoked_at IS NULL`,
          [row.user_id],
        );
        await client.query("COMMIT");
        try {
          await redis.setWithExpiry(
            `${REDIS_KEY_PREFIX}revoked:user-before:${row.user_id}`,
            String(Date.now()),
            ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
          );
        } catch (markError) {
          process.stderr.write(
            `[AUTH_REFRESH] Marking access tokens of banned user ${row.user_id} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(markError, { depth: null })}\n`,
          );
        }
        return {
          outcome: "banned",
          userId: row.user_id,
          bannedUntil: row.banned_until,
          banReason: row.ban_reason,
        };
      }

      if (row.is_revoked && row.revoked_reason === "rotated" && row.within_grace) {
        // Only valid if the family still has a live token (not logged out since).
        const live = await client.query(
          `SELECT 1 FROM refresh_tokens
            WHERE family_id = $1 AND revoked_at IS NULL AND expires_at > now() AND family_expires_at > now()
            LIMIT 1`,
          [row.family_id],
        );
        await client.query("COMMIT");

        if (live.rows.length === 0) {
          return { outcome: "invalid" };
        }

        committedGrace = {
          userId: row.user_id,
          role: row.role,
          familyId: row.family_id,
        };
      } else if (row.is_revoked && row.revoked_reason === "rotated") {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'reuse_detected'
            WHERE family_id = $1 AND revoked_at IS NULL`,
          [row.family_id],
        );
        await client.query("COMMIT");
        process.stderr.write(
          `[AUTH_SECURITY] Refresh token reuse detected for user ${row.user_id}, family ${row.family_id} revoked (ip=${ip}, userAgent=${JSON.stringify(userAgent)}).\n`,
        );
        // The thief may hold a fresh access token of this session: kill it now.
        try {
          await redis.setWithExpiry(
            `${REDIS_KEY_PREFIX}revoked:sid:${row.family_id}`,
            "1",
            ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
          );
        } catch (markError) {
          process.stderr.write(
            `[AUTH_REFRESH] Marking access tokens of stolen session ${row.family_id} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(markError, { depth: null })}\n`,
          );
        }
        return { outcome: "reuse_detected", userId: row.user_id };
      } else if (row.is_revoked || row.is_expired) {
        await client.query("ROLLBACK");
        return { outcome: "invalid" };
      } else {
        // Sliding expiry, but never past the end of the whole session.
        const inserted = await client.query<{ id: string; expires_at: Date }>(
          `INSERT INTO refresh_tokens
             (user_id, family_id, token_hash, expires_at, family_expires_at, created_ip, user_agent)
           VALUES
             ($1, $2, $3, LEAST(now() + make_interval(days => $4::int), $5::timestamptz), $5::timestamptz, $6, $7)
           RETURNING id, expires_at`,
          [
            row.user_id,
            row.family_id,
            newRefreshTokenHash,
            REFRESH_TOKEN_TTL_DAYS,
            row.family_expires_at,
            ip,
            storedUserAgent,
          ],
        );
        const newRow = inserted.rows[0];
        if (newRow === undefined) {
          throw new Error("INSERT INTO refresh_tokens returned no row.");
        }

        await client.query(
          `UPDATE refresh_tokens
              SET revoked_at = now(), revoked_reason = 'rotated', replaced_by_id = $2
            WHERE id = $1`,
          [row.id, newRow.id],
        );

        await client.query("COMMIT");

        committedRotation = {
          userId: row.user_id,
          role: row.role,
          familyId: row.family_id,
          refreshExpiresAt: newRow.expires_at,
        };
      }
    } catch (err) {
      process.stderr.write(
        `[AUTH_REFRESH] Refresh token rotation failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_REFRESH] ROLLBACK after a failed rotation failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // Sign the new access token AFTER COMMIT and client release so a signing error never
  // attempts to roll back an already-committed rotation.
  if (committedGrace !== null) {
    let graceAccessToken: string;
    try {
      graceAccessToken = await new SignJWT({
        role: committedGrace.role,
        sid: committedGrace.familyId,
        iat_ms: Date.now(),
      })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(committedGrace.userId)
        .setIssuer(JWT_ISSUER)
        .setAudience(JWT_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${ACCESS_TOKEN_TTL_MINUTES}m`)
        .sign(accessTokenKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_REFRESH] Signing grace access token for user ${committedGrace.userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return {
      outcome: "grace",
      userId: committedGrace.userId,
      accessToken: graceAccessToken,
    };
  }

  if (committedRotation === null) {
    return { outcome: "invalid" };
  }

  let accessToken: string;
  try {
    accessToken = await new SignJWT({
      role: committedRotation.role,
      sid: committedRotation.familyId,
      iat_ms: Date.now(),
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(committedRotation.userId)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_MINUTES}m`)
      .sign(accessTokenKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_REFRESH] Signing rotated access token for user ${committedRotation.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return {
    outcome: "rotated",
    userId: committedRotation.userId,
    accessToken: accessToken,
    refreshToken: newRefreshToken,
    refreshExpiresAt: committedRotation.refreshExpiresAt,
  };
};

// Logout: revoke the whole family of the presented refresh token.
export const revokeSessionByRefreshToken = async (
  refreshToken: string,
): Promise<void> => {
  let tokenHash = "";
  try {
    tokenHash = createHash("sha256").update(refreshToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT] Hashing the refresh token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let familyResult;
  try {
    familyResult = await pool.query<{ family_id: string }>(
      "SELECT family_id FROM refresh_tokens WHERE token_hash = $1",
      [tokenHash],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT] Looking up the session family failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const familyRow = familyResult.rows[0];
  if (familyRow === undefined) {
    return;
  }

  try {
    await pool.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout'
        WHERE family_id = $1 AND revoked_at IS NULL`,
      [familyRow.family_id],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT] Revoking session family ${familyRow.family_id} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Kill this session's access token now instead of in up to 15 minutes. The database
  // revocation above already happened, so a Redis failure only means the old window.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:sid:${familyRow.family_id}`,
      "1",
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_LOGOUT] Marking access tokens of session ${familyRow.family_id} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
    );
  }
};

// Logout everywhere, password reset, password change (keeping the current session).
export const revokeAllUserSessions = async (
  userId: string,
  reason: RefreshRevokedReason,
  keepFamilyId: string | null,
): Promise<number> => {
  let result;
  try {
    if (keepFamilyId === null) {
      result = await pool.query<{ family_id: string }>(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2
          WHERE user_id = $1 AND revoked_at IS NULL
          RETURNING family_id`,
        [userId, reason],
      );
    } else {
      result = await pool.query<{ family_id: string }>(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2
          WHERE user_id = $1 AND revoked_at IS NULL AND family_id <> $3
          RETURNING family_id`,
        [userId, reason, keepFamilyId],
      );
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS] Revoking sessions of user ${userId} (reason ${reason}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Kill the access tokens too, not only the refresh tokens.
  if (keepFamilyId === null) {
    // Every session: one key "tokens issued before now are dead".
    try {
      await redis.setWithExpiry(
        `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
        String(Date.now()),
        ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_SESSIONS] Marking all access tokens of user ${userId} revoked (reason ${reason}) failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
      );
    }
  } else {
    // Every session but one: one key per revoked session.
    const revokedFamilies = new Set<string>();
    for (const row of result.rows) {
      revokedFamilies.add(row.family_id);
    }
    for (const familyId of revokedFamilies) {
      try {
        await redis.setWithExpiry(
          `${REDIS_KEY_PREFIX}revoked:sid:${familyId}`,
          "1",
          ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
        );
      } catch (err) {
        process.stderr.write(
          `[AUTH_SESSIONS] Marking access tokens of session ${familyId} (user ${userId}, reason ${reason}) revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
        );
      }
    }
  }

  return result.rowCount ?? 0;
};

// ===========================================================================
// Profile (what /auth/me returns)
// ===========================================================================

export const getPublicProfile = async (
  userId: string,
): Promise<PublicProfile | null> => {
  let result;
  try {
    result = await pool.query<
      UserRow & { linked_providers: OAuthProvider[]; pending_email: string | null }
    >(
      `SELECT u.*,
              COALESCE(
                (SELECT array_agg(o.provider ORDER BY o.provider) FROM oauth_accounts o WHERE o.user_id = u.id),
                ARRAY[]::text[]
              ) AS linked_providers,
              (SELECT r.new_email FROM email_change_requests r
                WHERE r.user_id = u.id AND r.expires_at > now()) AS pending_email
         FROM users u
        WHERE u.id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_PROFILE] Reading the profile of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    emailVerified: row.email_verified_at !== null,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    title: row.title,
    location: row.location,
    githubUrl: row.github_url,
    xUrl: row.x_url,
    websiteUrl: row.website_url,
    avatarUrl: row.avatar_url,
    bannerUrl: row.banner_url,
    role: row.role,
    hasPassword: row.password_hash !== null,
    theme: row.theme_preference,
    linkedProviders: row.linked_providers,
    pendingEmail: row.pending_email,
    createdAt: row.created_at.toISOString(),
  };
};

// ===========================================================================
// Email verification (6-digit code)
// ===========================================================================

export type IssueCodeResult =
  | { outcome: "sent"; nextAllowedInSeconds: number }
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "already_verified" }
  | { outcome: "send_failed" }
  | { outcome: "user_not_found" };

// Escalating cooldown: the first send is immediate, then the user must wait
// ladder[0] (1 min), then ladder[1] (2 min), 5, 15, 60, 60, ... The ladder position
// expires after EMAIL_SEND_COOLDOWN_RESET_HOURS without a send.
export const issueVerificationCode = async (
  userId: string,
): Promise<IssueCodeResult> => {
  let userResult;
  try {
    userResult = await pool.query<{
      email: string;
      email_verified_at: Date | null;
    }>("SELECT email, email_verified_at FROM users WHERE id = $1", [userId]);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Reading user ${userId} before sending a code failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }
  if (user.email_verified_at !== null) {
    return { outcome: "already_verified" };
  }

  const cooldownKey = `${REDIS_KEY_PREFIX}cooldown:verify:${userId}:until`;
  const levelKey = `${REDIS_KEY_PREFIX}cooldown:verify:${userId}:level`;

  let remaining = 0;
  try {
    remaining = await redis.ttl(cooldownKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Reading the send cooldown of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (remaining > 0) {
    return { outcome: "cooldown", retryAfterSeconds: remaining };
  }

  let levelText: string | null = null;
  try {
    levelText = await redis.get(levelKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Reading the cooldown level of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let level = 0;
  if (levelText !== null) {
    level = parseInt(levelText, 10);
    if (Number.isNaN(level)) {
      level = 0;
    }
  }
  let ladderIndex = level;
  if (ladderIndex > EMAIL_SEND_COOLDOWN_LADDER_SECONDS.length - 1) {
    ladderIndex = EMAIL_SEND_COOLDOWN_LADDER_SECONDS.length - 1;
  }
  const cooldownSeconds = EMAIL_SEND_COOLDOWN_LADDER_SECONDS[ladderIndex];
  if (cooldownSeconds === undefined) {
    throw new Error(`Email cooldown ladder has no step ${ladderIndex}.`);
  }

  // NX: if two requests race past the TTL check, only one wins the slot.
  let reserved = false;
  try {
    reserved = await redis.setIfNotExistsWithExpiry(
      cooldownKey,
      "1",
      cooldownSeconds,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Reserving the send slot of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (!reserved) {
    let raceRemaining = 0;
    try {
      raceRemaining = await redis.ttl(cooldownKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_VERIFY_SEND] Reading the cooldown after a lost race for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return { outcome: "cooldown", retryAfterSeconds: Math.max(raceRemaining, 1) };
  }

  try {
    await redis.incrementWithSlidingExpiry(
      levelKey,
      EMAIL_SEND_COOLDOWN_RESET_HOURS * 3600,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Raising the cooldown level of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let code = "";
  let codeHash = "";
  try {
    code = String(randomInt(0, 1000000)).padStart(6, "0");
    // HMAC with a server secret, bound to the user id: a leaked table row can't be
    // brute forced offline, and a code can't be replayed on another account.
    codeHash = createHmac("sha256", OTP_HMAC_SECRET)
      .update(`${userId}:${code}`)
      .digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Generating the verification code for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  try {
    await pool.query(
      `INSERT INTO email_verification_codes (user_id, code_hash, sent_to_email, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))
       ON CONFLICT (user_id) DO UPDATE
         SET code_hash = EXCLUDED.code_hash,
             sent_to_email = EXCLUDED.sent_to_email,
             expires_at = EXCLUDED.expires_at,
             created_at = now()`,
      [userId, codeHash, user.email, EMAIL_VERIFICATION_CODE_TTL_MINUTES],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Storing the verification code of user ${userId} failed, releasing the cooldown so they can retry: ${inspect(err, { depth: null })}\n`,
    );
    // Nothing was sent: the person must not have to wait to try again.
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_VERIFY_SEND] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    throw err;
  }

  // A new code gets a fresh set of attempts.
  try {
    await redis.del(`${REDIS_KEY_PREFIX}otp:attempts:${userId}`);
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] Resetting the code attempts of user ${userId} failed, releasing the cooldown so they can retry: ${inspect(err, { depth: null })}\n`,
    );
    // The new code was stored but never sent; asking again replaces it.
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_VERIFY_SEND] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    throw err;
  }

  try {
    await sendVerificationCodeEmail(
      user.email,
      code,
      EMAIL_VERIFICATION_CODE_TTL_MINUTES,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_SEND] The verification email for user ${userId} could not be sent, releasing the cooldown so they can retry: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_VERIFY_SEND] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    return { outcome: "send_failed" };
  }

  return { outcome: "sent", nextAllowedInSeconds: cooldownSeconds };
};

export type VerifyCodeResult =
  | { outcome: "verified" }
  | { outcome: "already_verified" }
  | { outcome: "no_active_code" }
  | { outcome: "wrong_code"; attemptsLeft: number }
  | { outcome: "too_many_attempts" }
  | { outcome: "user_not_found" };

export const verifyEmailCode = async (
  userId: string,
  code: string,
): Promise<VerifyCodeResult> => {
  let found;
  try {
    found = await pool.query<{
      email: string;
      display_name: string;
      email_verified_at: Date | null;
      code_hash: string | null;
      sent_to_email: string | null;
      code_expired: boolean | null;
    }>(
      `SELECT u.email,
              u.display_name,
              u.email_verified_at,
              c.code_hash,
              c.sent_to_email,
              (c.expires_at <= now()) AS code_expired
         FROM users u
         LEFT JOIN email_verification_codes c ON c.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Reading the code of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "user_not_found" };
  }
  if (row.email_verified_at !== null) {
    return { outcome: "already_verified" };
  }
  if (
    row.code_hash === null ||
    row.code_expired === true ||
    row.sent_to_email !== row.email
  ) {
    return { outcome: "no_active_code" };
  }

  const attemptsKey = `${REDIS_KEY_PREFIX}otp:attempts:${userId}`;
  let attempts;
  try {
    attempts = await redis.incrementInFixedWindow(
      attemptsKey,
      EMAIL_VERIFICATION_CODE_TTL_MINUTES * 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Counting a code attempt for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (attempts.count > EMAIL_VERIFICATION_MAX_ATTEMPTS) {
    try {
      await pool.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
    } catch (err) {
      process.stderr.write(
        `[AUTH_VERIFY_CODE] Deleting the burned code of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return { outcome: "too_many_attempts" };
  }

  let codeMatches = false;
  try {
    const expectedHash = createHmac("sha256", OTP_HMAC_SECRET)
      .update(`${userId}:${code}`)
      .digest();
    const storedHash = Buffer.from(row.code_hash, "hex");
    if (storedHash.length === expectedHash.length) {
      codeMatches = timingSafeEqual(storedHash, expectedHash);
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Comparing the code of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (!codeMatches) {
    const attemptsLeft = EMAIL_VERIFICATION_MAX_ATTEMPTS - attempts.count;
    if (attemptsLeft <= 0) {
      try {
        await pool.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
      } catch (err) {
        process.stderr.write(
          `[AUTH_VERIFY_CODE] Deleting the burned code of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      return { outcome: "too_many_attempts" };
    }
    return { outcome: "wrong_code", attemptsLeft: attemptsLeft };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Getting a database connection to verify user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let firstVerification = false;
  try {
    try {
      await client.query("BEGIN");
      // "AND email = $2" guards against the email having changed since the code was sent.
      const updated = await client.query(
        `UPDATE users SET email_verified_at = now()
          WHERE id = $1 AND email_verified_at IS NULL AND email = $2`,
        [userId, row.sent_to_email],
      );
      await client.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
      await client.query("COMMIT");
      firstVerification = updated.rowCount === 1;
    } catch (err) {
      process.stderr.write(
        `[AUTH_VERIFY_CODE] Marking user ${userId} verified failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_VERIFY_CODE] ROLLBACK failed for user ${userId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  try {
    await redis.del(attemptsKey);
  } catch (err) {
    // The email IS verified at this point; a leftover counter expires on its own.
    process.stderr.write(
      `[AUTH_VERIFY_CODE] Clearing the attempt counter of user ${userId} failed (not fatal): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (firstVerification) {
    // Not awaited: the user should not wait for (or fail because of) the welcome email.
    sendWelcomeEmail(row.email, row.display_name).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_VERIFY_CODE] Welcome email for user ${userId} failed (verification still succeeded): ${inspect(err, { depth: null })}\n`,
      );
    });
    return { outcome: "verified" };
  }

  return { outcome: "already_verified" };
};

// ===========================================================================
// Password reset
// ===========================================================================

export type ResetCooldownResult =
  | { outcome: "allowed"; nextAllowedInSeconds: number }
  | { outcome: "cooldown"; retryAfterSeconds: number };

// Keyed by a hash of the EMAIL, not by the user, and applied whether or not the
// account exists: the answer is identical for both, so it reveals nothing.
export const reservePasswordResetCooldown = async (
  email: string,
): Promise<ResetCooldownResult> => {
  let emailHash = "";
  try {
    emailHash = createHash("sha256").update(email).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_COOLDOWN] Hashing the email failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const cooldownKey = `${REDIS_KEY_PREFIX}cooldown:reset:${emailHash}:until`;
  const levelKey = `${REDIS_KEY_PREFIX}cooldown:reset:${emailHash}:level`;

  let remaining = 0;
  try {
    remaining = await redis.ttl(cooldownKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_COOLDOWN] Reading the reset cooldown of ${emailHash} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (remaining > 0) {
    return { outcome: "cooldown", retryAfterSeconds: remaining };
  }

  let levelText: string | null = null;
  try {
    levelText = await redis.get(levelKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_COOLDOWN] Reading the reset cooldown level of ${emailHash} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let level = 0;
  if (levelText !== null) {
    level = parseInt(levelText, 10);
    if (Number.isNaN(level)) {
      level = 0;
    }
  }
  let ladderIndex = level;
  if (ladderIndex > EMAIL_SEND_COOLDOWN_LADDER_SECONDS.length - 1) {
    ladderIndex = EMAIL_SEND_COOLDOWN_LADDER_SECONDS.length - 1;
  }
  const cooldownSeconds = EMAIL_SEND_COOLDOWN_LADDER_SECONDS[ladderIndex];
  if (cooldownSeconds === undefined) {
    throw new Error(`Email cooldown ladder has no step ${ladderIndex}.`);
  }

  let reserved = false;
  try {
    reserved = await redis.setIfNotExistsWithExpiry(
      cooldownKey,
      "1",
      cooldownSeconds,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_COOLDOWN] Reserving the reset slot of ${emailHash} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (!reserved) {
    let raceRemaining = 0;
    try {
      raceRemaining = await redis.ttl(cooldownKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_RESET_COOLDOWN] Reading the reset cooldown after a lost race for ${emailHash} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return { outcome: "cooldown", retryAfterSeconds: Math.max(raceRemaining, 1) };
  }

  try {
    await redis.incrementWithSlidingExpiry(
      levelKey,
      EMAIL_SEND_COOLDOWN_RESET_HOURS * 3600,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_COOLDOWN] Raising the reset cooldown level of ${emailHash} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return { outcome: "allowed", nextAllowedInSeconds: cooldownSeconds };
};

// Runs in the background after the controller already answered, so the response time
// is the same whether or not the account exists.
export const sendPasswordResetIfAccountExists = async (
  email: string,
  ip: string | null,
): Promise<void> => {
  let userResult;
  try {
    userResult = await pool.query<{ id: string; email: string }>(
      "SELECT id, email FROM users WHERE lower(email) = lower($1)",
      [email],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Looking up the account for a reset request failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const user = userResult.rows[0];
  if (user === undefined) {
    process.stdout.write(
      "[AUTH_RESET_REQUEST] Reset requested for an email with no account; nothing sent.\n",
    );
    return;
  }

  let token = "";
  let tokenHash = "";
  try {
    token = randomBytes(32).toString("base64url");
    tokenHash = createHash("sha256").update(token).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Generating the reset token for user ${user.id} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Getting a database connection for user ${user.id} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  try {
    try {
      await client.query("BEGIN");
      // Only the newest link works: older unused ones are closed.
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [user.id],
      );
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip)
         VALUES ($1, $2, now() + make_interval(mins => $3::int), $4)`,
        [user.id, tokenHash, PASSWORD_RESET_TOKEN_TTL_MINUTES, ip],
      );
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[AUTH_RESET_REQUEST] Storing the reset token of user ${user.id} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_RESET_REQUEST] ROLLBACK failed for user ${user.id}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // The token goes in the URL FRAGMENT (#), which browsers never send to any server
  // and never put in the Referer header, so it can't leak into logs or analytics.
  const resetLink = `${CLIENT_URL}/reset-password#token=${token}`;

  try {
    await sendPasswordResetEmail(
      user.email,
      resetLink,
      PASSWORD_RESET_TOKEN_TTL_MINUTES,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET_REQUEST] Sending the reset email to user ${user.id} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export type ResetPasswordResult =
  | { outcome: "reset"; userId: string }
  | { outcome: "invalid_token" };

// One transaction: consume the token (atomically, so it works exactly once), set the
// password, mark the email verified (opening the emailed link proves ownership), close
// other reset links, drop any pending code, and revoke every session.
export const resetPasswordWithToken = async (
  token: string,
  newPasswordHash: string,
  ip: string,
): Promise<ResetPasswordResult> => {
  let tokenHash = "";
  try {
    tokenHash = createHash("sha256").update(token).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Hashing the reset token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Getting a database connection for a reset failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let userId = "";
  let userEmail = "";
  let displayName = "";
  let firstVerification = false;

  try {
    try {
      await client.query("BEGIN");

      const consumed = await client.query<{ user_id: string }>(
        `UPDATE password_reset_tokens SET used_at = now()
          WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
          RETURNING user_id`,
        [tokenHash],
      );
      const consumedRow = consumed.rows[0];
      if (consumedRow === undefined) {
        await client.query("ROLLBACK");
        return { outcome: "invalid_token" };
      }
      userId = consumedRow.user_id;

      const before = await client.query<{
        email: string;
        display_name: string;
        email_verified_at: Date | null;
      }>(
        "SELECT email, display_name, email_verified_at FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );
      const beforeRow = before.rows[0];
      if (beforeRow === undefined) {
        throw new Error(`Reset token points at missing user ${userId}.`);
      }
      userEmail = beforeRow.email;
      displayName = beforeRow.display_name;
      firstVerification = beforeRow.email_verified_at === null;

      await client.query(
        `UPDATE users
            SET password_hash = $2,
                password_changed_at = now(),
                email_verified_at = COALESCE(email_verified_at, now())
          WHERE id = $1`,
        [userId, newPasswordHash],
      );
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [userId],
      );
      await client.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'password_reset'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );

      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[AUTH_RESET] Resetting the password (user ${userId || "unknown yet"}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_RESET] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // Every session was revoked in the transaction: kill their access tokens now too.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
      String(Date.now()),
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Marking all access tokens of user ${userId} revoked failed (password was still reset), they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
    );
  }

  // The owner just proved control of the inbox: lift the account-wide lock, and the
  // lock of the network they reset from. (Locks of OTHER networks are the attacker's
  // own and simply expire.)
  try {
    await redis.del(`${REDIS_KEY_PREFIX}login:account:fails:user:${userId}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:account:lock:user:${userId}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:fails:user:${userId}|${ip}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:lock:user:${userId}|${ip}`);
    await redis.del(`${REDIS_KEY_PREFIX}login:pair:locklevel:user:${userId}|${ip}`);
  } catch (err) {
    process.stderr.write(
      `[AUTH_RESET] Clearing the login lockout of user ${userId} failed (password was still reset): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (firstVerification) {
    sendWelcomeEmail(userEmail, displayName).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_RESET] Welcome email for user ${userId} failed (reset still succeeded): ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "reset", userId: userId };
};

// ===========================================================================
// Change / set password (logged in, verified email)
// ===========================================================================

export type ChangePasswordResult =
  | { outcome: "changed"; otherSessionsRevoked: number }
  | { outcome: "current_password_required" }
  | { outcome: "wrong_current_password" }
  | { outcome: "user_not_found" };

// Accounts with a password must give the current one. Google/GitHub accounts without
// a password set their first one here. Every OTHER session is signed out; the one
// making the change stays logged in.
export const changePassword = async (
  userId: string,
  currentSessionId: string,
  currentPassword: string | undefined,
  newPassword: string,
): Promise<ChangePasswordResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ password_hash: string | null }>(
      "SELECT password_hash FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }

  if (user.password_hash !== null) {
    if (currentPassword === undefined || currentPassword === "") {
      return { outcome: "current_password_required" };
    }
    let matches = false;
    try {
      matches = await argon2.verify(user.password_hash, currentPassword);
    } catch (err) {
      process.stderr.write(
        `[AUTH_CHANGE_PASSWORD] Verifying the current password of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (!matches) {
      return { outcome: "wrong_current_password" };
    }
  }

  let newHash = "";
  try {
    newHash = await argon2.hash(newPassword, ARGON2_OPTIONS);
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Hashing the new password of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_CHANGE_PASSWORD] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let revokedCount = 0;
  const revokedFamilies = new Set<string>();
  try {
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1",
        [userId, newHash],
      );
      const revoked = await client.query<{ family_id: string }>(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'password_changed'
          WHERE user_id = $1 AND revoked_at IS NULL AND family_id <> $2
          RETURNING family_id`,
        [userId, currentSessionId],
      );
      for (const row of revoked.rows) {
        revokedFamilies.add(row.family_id);
      }
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [userId],
      );
      await client.query("COMMIT");
      revokedCount = revoked.rowCount ?? 0;
    } catch (err) {
      process.stderr.write(
        `[AUTH_CHANGE_PASSWORD] Saving the new password of user ${userId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_CHANGE_PASSWORD] ROLLBACK failed for user ${userId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // The other sessions' access tokens die now too; this session keeps working.
  for (const familyId of revokedFamilies) {
    try {
      await redis.setWithExpiry(
        `${REDIS_KEY_PREFIX}revoked:sid:${familyId}`,
        "1",
        ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_CHANGE_PASSWORD] Marking access tokens of session ${familyId} (user ${userId}) revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  return { outcome: "changed", otherSessionsRevoked: revokedCount };
};

// ===========================================================================
// Delete account (logged in)
// ===========================================================================

export type DeleteAccountResult =
  | {
      outcome: "scheduled";
      email: string;
      emailVerified: boolean;
      displayName: string;
      deleteAfter: Date;
    }
  | { outcome: "password_required" }
  | { outcome: "wrong_password" }
  | { outcome: "recent_login_required" }
  | { outcome: "user_not_found" };

// Re-authentication before an action that can't be undone:
// - accounts with a password must type it (same lockout as login, in the controller);
// - Google/GitHub accounts without a password must be in a session that started less
//   than ACCOUNT_DELETE_RECENT_LOGIN_MINUTES ago, so a laptop left open for an hour
//   can't be used to delete the account. They simply log in again with the provider.
//
// This SCHEDULES the deletion ACCOUNT_DELETION_GRACE_DAYS ahead: the account is hidden
// and logged out everywhere right away, and logging in again before then offers to
// keep it. The hourly cleanup deletes it for good afterwards.
export const deleteAccount = async (
  userId: string,
  currentSessionId: string,
  password: string | undefined,
): Promise<DeleteAccountResult> => {
  let userResult;
  try {
    userResult = await pool.query<{
      email: string;
      email_verified_at: Date | null;
      display_name: string;
      password_hash: string | null;
    }>(
      "SELECT email, email_verified_at, display_name, password_hash FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }

  if (user.password_hash !== null) {
    if (password === undefined || password === "") {
      return { outcome: "password_required" };
    }
    let matches = false;
    try {
      matches = await argon2.verify(user.password_hash, password);
    } catch (err) {
      process.stderr.write(
        `[AUTH_DELETE_ACCOUNT] Verifying the password of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (!matches) {
      return { outcome: "wrong_password" };
    }
  } else {
    // The session id is the refresh token family; its first row was created at login.
    let sessionResult;
    try {
      sessionResult = await pool.query<{ started_at: Date | null }>(
        "SELECT min(created_at) AS started_at FROM refresh_tokens WHERE family_id = $1 AND user_id = $2",
        [currentSessionId, userId],
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_DELETE_ACCOUNT] Reading the start of session ${currentSessionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const startedAt = sessionResult.rows[0]?.started_at ?? null;
    if (startedAt === null) {
      return { outcome: "recent_login_required" };
    }
    const ageMs = Date.now() - startedAt.getTime();
    if (ageMs > ACCOUNT_DELETE_RECENT_LOGIN_MINUTES * 60 * 1000) {
      return { outcome: "recent_login_required" };
    }
  }

  // Scheduled, not deleted: the account is hidden and every session ends at once, in
  // one transaction. The row itself goes when delete_after has passed (hourly cleanup,
  // deleteScheduledAccountForGood below).
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Getting a database connection to schedule the deletion of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let deleteAfter: Date | null = null;
  try {
    try {
      await client.query("BEGIN");
      const scheduled = await client.query<{ delete_after: Date }>(
        `UPDATE users
            SET deletion_requested_at = now(),
                delete_after = now() + make_interval(days => $2)
          WHERE id = $1 AND delete_after IS NULL
          RETURNING delete_after`,
        [userId, ACCOUNT_DELETION_GRACE_DAYS],
      );
      const scheduledRow = scheduled.rows[0];
      if (scheduledRow === undefined) {
        // Deleted, or already scheduled, by a parallel request.
        await client.query("ROLLBACK");
        return { outcome: "user_not_found" };
      }
      deleteAfter = scheduledRow.delete_after;
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'account_deleted'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[AUTH_DELETE_ACCOUNT] Scheduling the deletion of user ${userId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_DELETE_ACCOUNT] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // The refresh tokens are revoked. Kill the access tokens still in browsers too, so no
  // tab keeps working for its remaining minutes. requireAuth refuses tokens issued
  // before this millisecond.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
      String(Date.now()),
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_DELETE_ACCOUNT] Marking the access tokens of user ${userId} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min (the sessions are already revoked): ${inspect(err, { depth: null })}\n`,
    );
  }

  return {
    outcome: "scheduled",
    email: user.email,
    emailVerified: user.email_verified_at !== null,
    displayName: user.display_name,
    deleteAfter: deleteAfter,
  };
};

// ===========================================================================
// Accounts scheduled for deletion: restore, or delete for good
// ===========================================================================

// A correct login (password, Google or GitHub) on an account scheduled for deletion
// creates no session. It gets this one-time token instead: the owner spends it on
// POST /auth/account/restore if they choose to keep the account. Only its SHA-256 is
// stored, in Redis, for ACCOUNT_RESTORE_TOKEN_TTL_SECONDS.
export const issueAccountRestoreToken = async (userId: string): Promise<string> => {
  let restoreToken: string;
  let restoreTokenHash: string;
  try {
    restoreToken = randomBytes(32).toString("base64url");
    restoreTokenHash = createHash("sha256").update(restoreToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Generating a restore token for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}account-restore:${restoreTokenHash}`,
      userId,
      ACCOUNT_RESTORE_TOKEN_TTL_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Storing a restore token for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return restoreToken;
};

export type RestoreAccountResult =
  | { outcome: "restored"; userId: string; role: UserRole }
  | { outcome: "invalid_token" }
  | { outcome: "not_scheduled" }
  | { outcome: "banned"; userId: string; bannedUntil: Date | null; banReason: string | null };

// Spends the token (GETDEL: it works once) and cancels the scheduled deletion. The
// controller then logs the owner in, like a normal login.
export const restoreScheduledAccount = async (
  restoreToken: string,
): Promise<RestoreAccountResult> => {
  let restoreTokenHash: string;
  try {
    restoreTokenHash = createHash("sha256").update(restoreToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Hashing a restore token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let userId: string | null = null;
  try {
    userId = await redis.getAndDelete(
      `${REDIS_KEY_PREFIX}account-restore:${restoreTokenHash}`,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Reading a restore token failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (userId === null) {
    return { outcome: "invalid_token" };
  }

  let result;
  try {
    // delete_after > now(): an account whose time is over is gone, even if the hourly
    // cleanup hasn't removed the row yet.
    result = await pool.query<{
      id: string;
      role: UserRole;
      is_banned: boolean;
      banned_until: Date | null;
      ban_reason: string | null;
    }>(
      `UPDATE users
          SET deletion_requested_at = NULL, delete_after = NULL
        WHERE id = $1 AND delete_after IS NOT NULL AND delete_after > now()
        RETURNING id, role,
                  (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
                  banned_until, ban_reason`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_RESTORE] Cancelling the scheduled deletion of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_scheduled" };
  }
  if (row.is_banned) {
    // Kept, but a ban still applies: no session.
    return { outcome: "banned", userId: row.id, bannedUntil: row.banned_until, banReason: row.ban_reason };
  }
  return { outcome: "restored", userId: row.id, role: row.role };
};

// The hard delete, for an account whose delete_after has passed. Run by the hourly
// cleanup. Every table that references the user (oauth_accounts, codes, tokens,
// follows, likes, saves...) is emptied by ON DELETE CASCADE; posts, comments,
// opportunities and updates keep existing with no author ("Deleted user").
// Returns false when there was nothing to delete (restored meanwhile, or already gone).
export const deleteScheduledAccountForGood = async (userId: string): Promise<boolean> => {
  let deleted;
  try {
    deleted = await pool.query<{
      avatar_public_id: string | null;
      banner_public_id: string | null;
    }>(
      `DELETE FROM users
        WHERE id = $1 AND delete_after IS NOT NULL AND delete_after <= now()
        RETURNING avatar_public_id, banner_public_id`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_ACCOUNT_PURGE] Deleting user ${userId} for good failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const deletedRow = deleted.rows[0];
  if (deletedRow === undefined) {
    return false;
  }

  // Images last: the account is already deleted, a Cloudinary failure only leaves an
  // orphan file, logged with its public_id for manual cleanup.
  if (deletedRow.avatar_public_id !== null) {
    if (CLOUDINARY_ENABLED) {
      try {
        await cloudinary.uploader.destroy(deletedRow.avatar_public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (err) {
        process.stderr.write(
          `[AUTH_ACCOUNT_PURGE] Deleting avatar ${deletedRow.avatar_public_id} of deleted user ${userId} from Cloudinary failed, it is now an orphan: ${inspect(err, { depth: null })}\n`,
        );
      }
    } else {
      process.stderr.write(
        `[AUTH_ACCOUNT_PURGE] Cloudinary is disabled, avatar ${deletedRow.avatar_public_id} of deleted user ${userId} is now an orphan.\n`,
      );
    }
  }
  if (deletedRow.banner_public_id !== null) {
    if (CLOUDINARY_ENABLED) {
      try {
        await cloudinary.uploader.destroy(deletedRow.banner_public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (err) {
        process.stderr.write(
          `[AUTH_ACCOUNT_PURGE] Deleting banner ${deletedRow.banner_public_id} of deleted user ${userId} from Cloudinary failed, it is now an orphan: ${inspect(err, { depth: null })}\n`,
        );
      }
    } else {
      process.stderr.write(
        `[AUTH_ACCOUNT_PURGE] Cloudinary is disabled, banner ${deletedRow.banner_public_id} of deleted user ${userId} is now an orphan.\n`,
      );
    }
  }

  return true;
};
