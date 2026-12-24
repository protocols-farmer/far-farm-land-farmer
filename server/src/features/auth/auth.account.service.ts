// src/features/auth/auth.account.service.ts
//
// Account security, the data side: change of email address, active sessions and
// connected Google/GitHub accounts. Controllers (auth.account.controller.ts) handle
// HTTP; this file handles the database and Redis.
//
// Expected outcomes (wrong code, email taken, ...) are RETURNED as { outcome: "..." }.
// Only unexpected failures are THROWN.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";
import argon2 from "argon2";
import pg from "pg";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import {
  ACCESS_TOKEN_TTL_MINUTES,
  EMAIL_SEND_COOLDOWN_LADDER_SECONDS,
  EMAIL_SEND_COOLDOWN_RESET_HOURS,
  EMAIL_VERIFICATION_CODE_TTL_MINUTES,
  EMAIL_VERIFICATION_MAX_ATTEMPTS,
  OTP_HMAC_SECRET,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import {
  sendEmailChangeCodeEmail,
  sendEmailChangeRequestedEmail,
  sendEmailChangedEmail,
  sendProviderLinkedEmail,
} from "../email/email.service.ts";
import {
  EMAIL_CHANGE_RECENT_LOGIN_MINUTES,
  LINK_PROVIDER_RECENT_LOGIN_MINUTES,
  PG_UNIQUE_VIOLATION,
} from "./auth.types.ts";
import type { OAuthProvider, SessionInfo } from "./auth.types.ts";
import type { OAuthIdentity } from "./auth.oauth.service.ts";

// Active sessions listed at most. One person rarely has more than a handful; a cap
// keeps one account with thousands of stale logins from producing a huge response.
const SESSIONS_LIST_LIMIT = 100;

// ===========================================================================
// Change of email address
// ===========================================================================
//
// 1. POST /auth/email/change          { newEmail, password? }
//      The owner proves it is them (password, or a recent Google/GitHub login).
//      A 6-digit code goes to the NEW address; a heads-up goes to the OLD one.
//      Nothing changes yet: the request waits in email_change_requests.
// 2. POST /auth/email/change/confirm  { code }
//      The code proves the new inbox is theirs. One transaction swaps the email and
//      marks it verified.
//
// The account keeps its current, working email until step 2. Changing the address
// first and verifying later would let a typo lock the person out of their account.

export type RequestEmailChangeResult =
  | { outcome: "sent"; pendingEmail: string; nextAllowedInSeconds: number }
  | { outcome: "same_email" }
  | { outcome: "email_taken" }
  | { outcome: "password_required" }
  | { outcome: "wrong_password" }
  | { outcome: "recent_login_required" }
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "send_failed" }
  | { outcome: "user_not_found" };

export const requestEmailChange = async (
  userId: string,
  currentSessionId: string,
  newEmail: string,
  password: string | undefined,
): Promise<RequestEmailChangeResult> => {
  let userResult;
  try {
    userResult = await pool.query<{
      email: string;
      email_verified_at: Date | null;
      password_hash: string | null;
    }>(
      "SELECT email, email_verified_at, password_hash FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }
  if (user.email === newEmail) {
    return { outcome: "same_email" };
  }

  // Re-authentication: whoever holds a stolen session must not be able to move the
  // account to their own inbox and then reset the password from there.
  if (user.password_hash !== null) {
    if (password === undefined || password === "") {
      return { outcome: "password_required" };
    }
    let matches = false;
    try {
      matches = await argon2.verify(user.password_hash, password);
    } catch (err) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Verifying the password of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (!matches) {
      return { outcome: "wrong_password" };
    }
  } else {
    // No password (Google/GitHub only): the session must have started recently.
    // The session id is the refresh token family; its first row was created at login.
    let sessionResult;
    try {
      sessionResult = await pool.query<{ started_at: Date | null }>(
        "SELECT min(created_at) AS started_at FROM refresh_tokens WHERE family_id = $1 AND user_id = $2",
        [currentSessionId, userId],
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Reading the start of session ${currentSessionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const startedAt = sessionResult.rows[0]?.started_at ?? null;
    if (startedAt === null) {
      return { outcome: "recent_login_required" };
    }
    const ageMs = Date.now() - startedAt.getTime();
    if (ageMs > EMAIL_CHANGE_RECENT_LOGIN_MINUTES * 60 * 1000) {
      return { outcome: "recent_login_required" };
    }
  }

  // Saying "taken" here is fine: the caller is logged in, re-authenticated and rate
  // limited, so this can't be used to list who has an account. The unique index is
  // still the real guard at confirm time (two people racing for one address).
  let takenResult;
  try {
    takenResult = await pool.query(
      "SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2",
      [newEmail, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Checking whether the new email of user ${userId} is taken failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if ((takenResult.rowCount ?? 0) > 0) {
    return { outcome: "email_taken" };
  }

  // Escalating cooldown, separate from the verification email's: 1 min, 2, 5, 15, 60...
  const cooldownKey = `${REDIS_KEY_PREFIX}cooldown:email-change:${userId}:until`;
  const levelKey = `${REDIS_KEY_PREFIX}cooldown:email-change:${userId}:level`;

  let remaining = 0;
  try {
    remaining = await redis.ttl(cooldownKey);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Reading the send cooldown of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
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
      `[AUTH_EMAIL_CHANGE] Reading the cooldown level of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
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
    reserved = await redis.setIfNotExistsWithExpiry(cooldownKey, "1", cooldownSeconds);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Reserving the send slot of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (!reserved) {
    let raceRemaining = 0;
    try {
      raceRemaining = await redis.ttl(cooldownKey);
    } catch (err) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Reading the cooldown after a lost race for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return { outcome: "cooldown", retryAfterSeconds: Math.max(raceRemaining, 1) };
  }

  try {
    await redis.incrementWithSlidingExpiry(levelKey, EMAIL_SEND_COOLDOWN_RESET_HOURS * 3600);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Raising the cooldown level of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let code = "";
  let codeHash = "";
  try {
    code = String(randomInt(0, 1000000)).padStart(6, "0");
    // Bound to the user AND the new address: the code can't be replayed on another
    // account, and can't confirm a different address than the one it was sent to.
    codeHash = createHmac("sha256", OTP_HMAC_SECRET)
      .update(`${userId}:email-change:${newEmail}:${code}`)
      .digest("hex");
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Generating the email change code for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // One pending change per user: a new request replaces the old one (and its code).
  try {
    await pool.query(
      `INSERT INTO email_change_requests (user_id, new_email, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))
       ON CONFLICT (user_id) DO UPDATE
         SET new_email = EXCLUDED.new_email,
             code_hash = EXCLUDED.code_hash,
             expires_at = EXCLUDED.expires_at,
             created_at = now()`,
      [userId, newEmail, codeHash, EMAIL_VERIFICATION_CODE_TTL_MINUTES],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Storing the email change request of user ${userId} failed, releasing the cooldown so they can retry: ${inspect(err, { depth: null })}\n`,
    );
    // Nothing was sent: the person must not have to wait to try again.
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    throw err;
  }

  // A new code gets a fresh set of attempts.
  try {
    await redis.del(`${REDIS_KEY_PREFIX}otp:email-change-attempts:${userId}`);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] Resetting the code attempts of user ${userId} failed, removing the unsent request and releasing the cooldown: ${inspect(err, { depth: null })}\n`,
    );
    // No code was sent, so no "pending" address may be left behind (Settings would
    // ask for a code that never arrives), and the person must be able to retry now.
    try {
      await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
    } catch (deleteError) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Removing the unsent email change request of user ${userId} failed: ${inspect(deleteError, { depth: null })}\n`,
      );
    }
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    throw err;
  }

  try {
    await sendEmailChangeCodeEmail(newEmail, code, EMAIL_VERIFICATION_CODE_TTL_MINUTES);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE] The email change code for user ${userId} could not be sent, removing the request and releasing the cooldown so they can retry: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
    } catch (deleteError) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Removing the unsent email change request of user ${userId} failed: ${inspect(deleteError, { depth: null })}\n`,
      );
    }
    try {
      await redis.del(cooldownKey);
    } catch (releaseError) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Releasing the cooldown of user ${userId} failed: ${inspect(releaseError, { depth: null })}\n`,
      );
    }
    return { outcome: "send_failed" };
  }

  // Heads-up to the current address, only if it is proven to be theirs. The new
  // address is partly hidden (j***@example.com) in case this inbox is shared.
  if (user.email_verified_at !== null) {
    const atIndex = newEmail.indexOf("@");
    const maskedNewEmail = `${newEmail.slice(0, 1)}***${newEmail.slice(atIndex)}`;
    // Not awaited: the person should not wait for, or fail because of, a notice.
    sendEmailChangeRequestedEmail(user.email, maskedNewEmail).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE] Background email change notice to the old address of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "sent", pendingEmail: newEmail, nextAllowedInSeconds: cooldownSeconds };
};

export type ConfirmEmailChangeResult =
  | { outcome: "changed" }
  | { outcome: "no_active_code" }
  | { outcome: "wrong_code"; attemptsLeft: number }
  | { outcome: "too_many_attempts" }
  | { outcome: "email_taken" }
  | { outcome: "user_not_found" };

export const confirmEmailChange = async (
  userId: string,
  code: string,
): Promise<ConfirmEmailChangeResult> => {
  let found;
  try {
    found = await pool.query<{
      email: string;
      email_verified_at: Date | null;
      new_email: string | null;
      code_hash: string | null;
      code_expired: boolean | null;
    }>(
      `SELECT u.email,
              u.email_verified_at,
              r.new_email,
              r.code_hash,
              (r.expires_at <= now()) AS code_expired
         FROM users u
         LEFT JOIN email_change_requests r ON r.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Reading the email change request of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "user_not_found" };
  }
  if (row.new_email === null || row.code_hash === null || row.code_expired === true) {
    return { outcome: "no_active_code" };
  }

  const attemptsKey = `${REDIS_KEY_PREFIX}otp:email-change-attempts:${userId}`;
  let attempts;
  try {
    attempts = await redis.incrementInFixedWindow(
      attemptsKey,
      EMAIL_VERIFICATION_CODE_TTL_MINUTES * 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Counting a code attempt for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (attempts.count > EMAIL_VERIFICATION_MAX_ATTEMPTS) {
    try {
      await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
    } catch (err) {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE_CONFIRM] Deleting the burned request of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    return { outcome: "too_many_attempts" };
  }

  let codeMatches = false;
  try {
    const expectedHash = createHmac("sha256", OTP_HMAC_SECRET)
      .update(`${userId}:email-change:${row.new_email}:${code}`)
      .digest();
    const storedHash = Buffer.from(row.code_hash, "hex");
    if (storedHash.length === expectedHash.length) {
      codeMatches = timingSafeEqual(storedHash, expectedHash);
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Comparing the code of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (!codeMatches) {
    const attemptsLeft = EMAIL_VERIFICATION_MAX_ATTEMPTS - attempts.count;
    if (attemptsLeft <= 0) {
      try {
        await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
      } catch (err) {
        process.stderr.write(
          `[AUTH_EMAIL_CHANGE_CONFIRM] Deleting the burned request of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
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
      `[AUTH_EMAIL_CHANGE_CONFIRM] Getting a database connection to change the email of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let changed = false;
  try {
    try {
      await client.query("BEGIN");
      // "AND email = $3": the email must still be the one read above, so two confirms
      // racing each other can't both apply.
      const updated = await client.query(
        `UPDATE users SET email = $2, email_verified_at = now()
          WHERE id = $1 AND email = $3`,
        [userId, row.new_email, row.email],
      );
      await client.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
      // A verification code sent to the old address means nothing any more.
      await client.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
      // A password reset link sitting in the OLD inbox must not work after the move:
      // otherwise whoever reads that inbox could still take over the account.
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [userId],
      );
      await client.query("COMMIT");
      changed = updated.rowCount === 1;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_EMAIL_CHANGE_CONFIRM] ROLLBACK failed for user ${userId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      // Someone else registered or moved to this address since the code was sent.
      if (
        err instanceof pg.DatabaseError &&
        err.code === PG_UNIQUE_VIOLATION &&
        err.constraint === "users_email_lower_key"
      ) {
        process.stdout.write(
          `[AUTH_EMAIL_CHANGE_CONFIRM] The new email of user ${userId} was taken by another account before confirming.\n`,
        );
        try {
          await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
        } catch (deleteError) {
          process.stderr.write(
            `[AUTH_EMAIL_CHANGE_CONFIRM] Deleting the dead request of user ${userId} failed: ${inspect(deleteError, { depth: null })}\n`,
          );
        }
        return { outcome: "email_taken" };
      }
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE_CONFIRM] Changing the email of user ${userId} failed, rolled back: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  } finally {
    client.release();
  }

  if (!changed) {
    // The email changed in between (a parallel confirm won). The request is gone now.
    return { outcome: "no_active_code" };
  }

  try {
    await redis.del(attemptsKey);
  } catch (err) {
    // The email IS changed at this point; a leftover counter expires on its own.
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CONFIRM] Clearing the attempt counter of user ${userId} failed (not fatal): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (row.email_verified_at !== null) {
    const atIndex = row.new_email.indexOf("@");
    const maskedNewEmail = `${row.new_email.slice(0, 1)}***${row.new_email.slice(atIndex)}`;
    // Not awaited: the change is done whatever happens to this notice.
    sendEmailChangedEmail(row.email, maskedNewEmail).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_EMAIL_CHANGE_CONFIRM] Background email changed notice to the old address of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "changed" };
};

export const cancelEmailChange = async (userId: string): Promise<void> => {
  try {
    await pool.query("DELETE FROM email_change_requests WHERE user_id = $1", [userId]);
  } catch (err) {
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CANCEL] Deleting the email change request of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  try {
    await redis.del(`${REDIS_KEY_PREFIX}otp:email-change-attempts:${userId}`);
  } catch (err) {
    // The request is gone, so the counter has nothing left to protect.
    process.stderr.write(
      `[AUTH_EMAIL_CHANGE_CANCEL] Clearing the attempt counter of user ${userId} failed (not fatal): ${inspect(err, { depth: null })}\n`,
    );
  }
};

// ===========================================================================
// Active sessions
// ===========================================================================
//
// A session is a refresh token family: one login on one device. Each refresh rotates
// the token, adding a row to the family, so:
//   started      = the family's first row (the login)
//   last active  = its newest row (the last refresh, so within ACCESS_TOKEN_TTL_MINUTES)
//   alive        = it still has a token that is not revoked and not expired
// The device and network shown are the newest row's, since they can change over time.

export const listActiveSessions = async (
  userId: string,
  currentSessionId: string,
): Promise<SessionInfo[]> => {
  let result;
  try {
    result = await pool.query<{
      family_id: string;
      started_at: Date;
      last_active_at: Date;
      user_agent: string | null;
      ip: string | null;
    }>(
      `SELECT family_id,
              min(created_at) AS started_at,
              max(created_at) AS last_active_at,
              (array_agg(user_agent ORDER BY created_at DESC))[1] AS user_agent,
              (array_agg(host(created_ip) ORDER BY created_at DESC))[1] AS ip
         FROM refresh_tokens
        WHERE user_id = $1
        GROUP BY family_id
       HAVING bool_or(revoked_at IS NULL AND expires_at > now() AND family_expires_at > now())
        ORDER BY max(created_at) DESC
        LIMIT $2`,
      [userId, SESSIONS_LIST_LIMIT],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_LIST] Listing the sessions of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const sessions: SessionInfo[] = [];
  for (const row of result.rows) {
    sessions.push({
      id: row.family_id,
      current: row.family_id === currentSessionId,
      startedAt: row.started_at.toISOString(),
      lastActiveAt: row.last_active_at.toISOString(),
      userAgent: row.user_agent,
      ip: row.ip,
    });
  }
  return sessions;
};

export type RevokeSessionResult =
  | { outcome: "revoked" }
  | { outcome: "is_current" }
  | { outcome: "not_found" };

export const revokeSessionById = async (
  userId: string,
  currentSessionId: string,
  sessionId: string,
): Promise<RevokeSessionResult> => {
  // Ending the session you are using is "log out", which also clears the cookies.
  if (sessionId === currentSessionId) {
    return { outcome: "is_current" };
  }

  // "user_id = $1" makes sure nobody can end someone else's session by guessing an id.
  let result;
  try {
    result = await pool.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout'
        WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL`,
      [userId, sessionId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_REVOKE] Revoking session ${sessionId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if ((result.rowCount ?? 0) === 0) {
    return { outcome: "not_found" };
  }

  // Kill that device's access token now instead of in up to 15 minutes. The database
  // revocation above already happened, so a Redis failure only means the old window.
  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}revoked:sid:${sessionId}`,
      "1",
      ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_SESSIONS_REVOKE] Marking access tokens of session ${sessionId} (user ${userId}) revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
    );
  }

  return { outcome: "revoked" };
};

// ===========================================================================
// Connected accounts (Google / GitHub)
// ===========================================================================

export type LinkReauthenticationResult =
  | { outcome: "confirmed" }
  | { outcome: "password_required" }
  | { outcome: "wrong_password" }
  | { outcome: "recent_login_required" }
  | { outcome: "user_not_found" };

// Before connecting a provider: whoever holds a stolen session must not be able to
// add their own Google/GitHub and keep a way in after the owner changes the password
// ("sudo mode", as GitHub and Google do it).
export const confirmIdentityForLinking = async (
  userId: string,
  currentSessionId: string,
  password: string | undefined,
): Promise<LinkReauthenticationResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ password_hash: string | null }>(
      "SELECT password_hash FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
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
        `[AUTH_OAUTH_LINK_START] Verifying the password of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (!matches) {
      return { outcome: "wrong_password" };
    }
    return { outcome: "confirmed" };
  }

  // No password (Google/GitHub only): the session must have started recently.
  // The session id is the refresh token family; its first row was created at login.
  let sessionResult;
  try {
    sessionResult = await pool.query<{ started_at: Date | null }>(
      "SELECT min(created_at) AS started_at FROM refresh_tokens WHERE family_id = $1 AND user_id = $2",
      [currentSessionId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK_START] Reading the start of session ${currentSessionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const startedAt = sessionResult.rows[0]?.started_at ?? null;
  if (startedAt === null) {
    return { outcome: "recent_login_required" };
  }
  const ageMs = Date.now() - startedAt.getTime();
  if (ageMs > LINK_PROVIDER_RECENT_LOGIN_MINUTES * 60 * 1000) {
    return { outcome: "recent_login_required" };
  }
  return { outcome: "confirmed" };
};

export type LinkProviderResult =
  | { outcome: "linked" }
  | { outcome: "already_linked" }
  | { outcome: "in_use" }
  | { outcome: "provider_already_linked" }
  | { outcome: "user_not_found" };

// Called from the OAuth callback when the flow was started from Settings by a
// logged-in user. Unlike login, no email matching happens: the person already proved
// who they are (their session started this flow, bound to this browser by the state
// cookie) and the provider proved the other side. The provider email may differ.
export const linkOAuthIdentity = async (
  userId: string,
  identity: OAuthIdentity,
): Promise<LinkProviderResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ email: string; email_verified_at: Date | null }>(
      "SELECT email, email_verified_at FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK] Reading user ${userId} before linking ${identity.provider} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }

  let ownerResult;
  try {
    ownerResult = await pool.query<{ user_id: string }>(
      "SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2",
      [identity.provider, identity.providerUserId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK] Looking up the owner of ${identity.provider} account ${identity.providerUserId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const owner = ownerResult.rows[0];
  if (owner !== undefined) {
    if (owner.user_id === userId) {
      try {
        await pool.query(
          "DELETE FROM oauth_disconnected_providers WHERE user_id = $1 AND provider = $2",
          [userId, identity.provider],
        );
      } catch (err) {
        process.stderr.write(
          `[AUTH_OAUTH_LINK] Clearing the disconnected mark of ${identity.provider} for user ${userId} failed (the provider IS connected): ${inspect(err, { depth: null })}\n`,
        );
      }
      return { outcome: "already_linked" };
    }
    // Never move a provider account from one user to another: that would take
    // over the other person's login.
    return { outcome: "in_use" };
  }

  let providerEmail: string | null = null;
  if (identity.emailVerified) {
    providerEmail = identity.email;
  }

  try {
    await pool.query(
      `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, provider_email, last_used_at)
       VALUES ($1, $2, $3, $4, now())`,
      [userId, identity.provider, identity.providerUserId, providerEmail],
    );
  } catch (err) {
    if (err instanceof pg.DatabaseError && err.code === PG_UNIQUE_VIOLATION) {
      if (err.constraint === "oauth_accounts_user_provider_key") {
        // This user already has a DIFFERENT Google (or GitHub) account connected.
        return { outcome: "provider_already_linked" };
      }
      if (err.constraint === "oauth_accounts_provider_user_key") {
        // Linked to someone in the instant between the lookup and this insert.
        return { outcome: "in_use" };
      }
    }
    process.stderr.write(
      `[AUTH_OAUTH_LINK] Linking ${identity.provider} account ${identity.providerUserId} to user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Connected on purpose again: matching by email may work again for this provider.
  // The link above already exists, so a failure here is only logged: at worst a
  // later login by email match is refused and they log in another way.
  try {
    await pool.query(
      "DELETE FROM oauth_disconnected_providers WHERE user_id = $1 AND provider = $2",
      [userId, identity.provider],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LINK] Clearing the disconnected mark of ${identity.provider} for user ${userId} failed (the provider IS connected): ${inspect(err, { depth: null })}\n`,
    );
  }

  // Tell the owner: a provider added by someone holding a stolen session would give
  // them a lasting way in, so the real owner must hear about it.
  if (user.email_verified_at !== null) {
    let providerName = "GitHub";
    if (identity.provider === "google") {
      providerName = "Google";
    }
    sendProviderLinkedEmail(user.email, providerName).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_OAUTH_LINK] Background ${identity.provider} connected notice for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  return { outcome: "linked" };
};

export type UnlinkProviderResult =
  | { outcome: "unlinked" }
  | { outcome: "not_linked" }
  | { outcome: "last_login_method" }
  | { outcome: "user_not_found" };

// Refuses to remove the last way to log in (no password and no other provider):
// that would lock the person out of their own account for good.
export const unlinkOAuthProvider = async (
  userId: string,
  provider: OAuthProvider,
): Promise<UnlinkProviderResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_UNLINK] Getting a database connection to unlink ${provider} from user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  try {
    try {
      await client.query("BEGIN");

      // Lock the user row: two unlink requests at once (Google and GitHub) must not
      // both pass the "another login method remains" check.
      const userResult = await client.query<{ has_password: boolean }>(
        "SELECT (password_hash IS NOT NULL) AS has_password FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );
      const user = userResult.rows[0];
      if (user === undefined) {
        await client.query("ROLLBACK");
        return { outcome: "user_not_found" };
      }

      const linkedResult = await client.query<{ provider: OAuthProvider }>(
        "SELECT provider FROM oauth_accounts WHERE user_id = $1",
        [userId],
      );
      let isLinked = false;
      for (const linkedRow of linkedResult.rows) {
        if (linkedRow.provider === provider) {
          isLinked = true;
        }
      }
      if (!isLinked) {
        await client.query("ROLLBACK");
        return { outcome: "not_linked" };
      }
      if (!user.has_password && linkedResult.rows.length <= 1) {
        await client.query("ROLLBACK");
        return { outcome: "last_login_method" };
      }

      await client.query("DELETE FROM oauth_accounts WHERE user_id = $1 AND provider = $2", [
        userId,
        provider,
      ]);
      // Remember it was on purpose: the next "Log in with" this provider must not
      // connect it again just because the email matches.
      await client.query(
        `INSERT INTO oauth_disconnected_providers (user_id, provider)
         VALUES ($1, $2)
         ON CONFLICT (user_id, provider) DO UPDATE SET disconnected_at = now()`,
        [userId, provider],
      );
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_UNLINK] Unlinking ${provider} from user ${userId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_OAUTH_UNLINK] ROLLBACK failed for user ${userId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  return { outcome: "unlinked" };
};
