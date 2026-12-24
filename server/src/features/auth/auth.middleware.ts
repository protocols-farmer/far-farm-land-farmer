// src/features/auth/auth.middleware.ts
//
// requireAuth           -> the request carries a valid access token cookie whose session
//                          has not been revoked (logout, logout-all, password reset or
//                          change, ban, token theft). Revocations live in Redis for one
//                          access-token lifetime; see "Revocation check" below.
// requireVerifiedEmail  -> (after requireAuth) the account's email is verified.
//                          Checked against the database, not the token, so it is
//                          correct the moment the user verifies.
// optionalAuth          -> like requireAuth, but a logged-out request goes through with
//                          req.authUser undefined (public endpoints; see the bottom).
import type { Request, Response, NextFunction } from "express";
import { jwtVerify, errors as joseErrors } from "jose";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { ACCESS_TOKEN_SECRET, REDIS_KEY_PREFIX } from "../../config/env.ts";
import {
  ACCESS_TOKEN_COOKIE,
  JWT_AUDIENCE,
  JWT_ISSUER,
  USER_ROLES,
} from "./auth.types.ts";
import type { UserRole } from "./auth.types.ts";

const accessTokenKey = new TextEncoder().encode(ACCESS_TOKEN_SECRET);

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const cookies = req.cookies as Record<string, string | undefined>;
  const token = cookies[ACCESS_TOKEN_COOKIE];

  if (token === undefined || token === "") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let payload;
  try {
    const verified = await jwtVerify(token, accessTokenKey, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    payload = verified.payload;
  } catch (err) {
    // An expired token is the normal case every 15 minutes: the frontend should call
    // /auth/refresh and retry. Anything else (bad signature, garbage) is logged.
    if (err instanceof joseErrors.JWTExpired) {
      res.status(401).json({
        error: {
          code: "ACCESS_TOKEN_EXPIRED",
          message: "Your session needs a refresh.",
        },
      });
      return;
    }
    process.stderr.write(
      `[AUTH_REQUIRE] Rejected an invalid access token (requestId=${req.requestId}, ip=${req.ip}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const userId = payload.sub;
  const role = payload["role"];
  const sessionId = payload["sid"];
  const issuedAt = payload.iat;

  let roleIsKnown = false;
  for (const knownRole of USER_ROLES) {
    if (knownRole === role) {
      roleIsKnown = true;
    }
  }

  if (
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    typeof issuedAt !== "number" ||
    !roleIsKnown
  ) {
    process.stderr.write(
      `[AUTH_REQUIRE] Access token with a valid signature but unexpected claims (requestId=${req.requestId}, sub=${String(userId)})\n`,
    );
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  // --- Revocation check -------------------------------------------------------
  // Two keys, read in ONE Redis round trip:
  //   revoked:sid:<sessionId>       this one session was ended (logout, theft, ...)
  //   revoked:user-before:<userId>  every token of the user issued before this unix
  //                                 millisecond is dead (logout-all, reset, ban, ...)
  // Both expire after one access-token lifetime: by then the tokens are dead anyway.
  //
  // If Redis is down we can't know. Reads (GET/HEAD) go through: login and refresh
  // already refuse while Redis is down, so no new tokens appear and any revoked one
  // dies within its remaining minutes. Changes (POST/PATCH/PUT/DELETE) are refused
  // with 503, because that is where a hijacked session could do damage.
  let revocationValues: (string | null)[] = [];
  let revocationCheckFailed = false;
  try {
    revocationValues = await redis.getMany([
      `${REDIS_KEY_PREFIX}revoked:sid:${sessionId}`,
      `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
    ]);
  } catch (err) {
    revocationCheckFailed = true;
    process.stderr.write(
      `[AUTH_REQUIRE] Revocation check unavailable for user ${userId}, session ${sessionId} (requestId=${req.requestId}, method=${req.method}): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (revocationCheckFailed) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(503).json({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "This is temporarily unavailable. Please try again in a minute.",
        },
      });
      return;
    }
  } else {
    const sessionRevoked = revocationValues[0];
    const userRevokedBefore = revocationValues[1];

    if (sessionRevoked !== null && sessionRevoked !== undefined) {
      res.status(401).json({
        error: { code: "SESSION_REVOKED", message: "You've been logged out. Please log in again." },
      });
      return;
    }

    if (userRevokedBefore !== null && userRevokedBefore !== undefined) {
      let revokedBeforeMs = parseInt(userRevokedBefore, 10);
      // Values written before the switch to milliseconds are unix seconds. They live
      // one access-token lifetime at most, so this only matters during the rollout.
      if (!Number.isNaN(revokedBeforeMs) && revokedBeforeMs < 1000000000000) {
        revokedBeforeMs = revokedBeforeMs * 1000;
      }

      // Milliseconds, so a token issued in the same second as the revocation is still
      // refused. Tokens signed before iat_ms existed fall back to iat (seconds), which
      // can only make them count as older, never let a revoked one through.
      let issuedAtMs = issuedAt * 1000;
      const issuedAtMsClaim = payload["iat_ms"];
      if (typeof issuedAtMsClaim === "number" && Number.isFinite(issuedAtMsClaim)) {
        issuedAtMs = issuedAtMsClaim;
      }

      if (Number.isNaN(revokedBeforeMs)) {
        process.stderr.write(
          `[AUTH_REQUIRE] Ignoring a malformed revoked:user-before value ${JSON.stringify(userRevokedBefore)} for user ${userId} (requestId=${req.requestId})\n`,
        );
      } else if (issuedAtMs < revokedBeforeMs) {
        res.status(401).json({
          error: { code: "SESSION_REVOKED", message: "You've been logged out. Please log in again." },
        });
        return;
      }
    }
  }

  req.authUser = {
    userId: userId,
    role: role as UserRole,
    sessionId: sessionId,
  };
  next();
};

export const requireVerifiedEmail = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let result;
  try {
    result = await pool.query<{ email_verified_at: Date | null }>(
      "SELECT email_verified_at FROM users WHERE id = $1",
      [authUser.userId],
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_REQUIRE_VERIFIED] Reading email_verified_at of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong on our side. Please try again.",
      },
    });
    return;
  }

  const row = result.rows[0];
  if (row === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  if (row.email_verified_at === null) {
    res.status(403).json({
      error: {
        code: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email first. We sent you a 6-digit code.",
      },
    });
    return;
  }

  next();
};

// optionalAuth -> for public endpoints that answer more when they know who is asking
//                 (posts: "did I like this?"). Logged out: the request goes through
//                 with req.authUser undefined. Logged in: req.authUser is set, exactly
//                 like requireAuth.
// Differences from requireAuth, on purpose:
//   * no cookie, a bad signature or unexpected claims -> treated as logged out (logged),
//     never a 401: a broken cookie must not lock anyone out of public pages;
//   * an EXPIRED token still answers 401 ACCESS_TOKEN_EXPIRED, so the frontend refreshes
//     and retries instead of silently showing the page as if logged out;
//   * a revoked session still answers 401 SESSION_REVOKED, so the frontend logs out;
//   * Redis down: GET/HEAD go through as the user (same as requireAuth); other methods
//     (view, share) go through as logged out instead of 503, because they are public.
export const optionalAuth = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const cookies = req.cookies as Record<string, string | undefined>;
  const token = cookies[ACCESS_TOKEN_COOKIE];

  if (token === undefined || token === "") {
    next();
    return;
  }

  let payload;
  try {
    const verified = await jwtVerify(token, accessTokenKey, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    payload = verified.payload;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) {
      res.status(401).json({
        error: {
          code: "ACCESS_TOKEN_EXPIRED",
          message: "Your session needs a refresh.",
        },
      });
      return;
    }
    process.stderr.write(
      `[AUTH_OPTIONAL] Ignoring an invalid access token, continuing logged out (requestId=${req.requestId}, ip=${req.ip}): ${inspect(err, { depth: null })}\n`,
    );
    next();
    return;
  }

  const userId = payload.sub;
  const role = payload["role"];
  const sessionId = payload["sid"];
  const issuedAt = payload.iat;

  let roleIsKnown = false;
  for (const knownRole of USER_ROLES) {
    if (knownRole === role) {
      roleIsKnown = true;
    }
  }

  if (
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    typeof issuedAt !== "number" ||
    !roleIsKnown
  ) {
    process.stderr.write(
      `[AUTH_OPTIONAL] Access token with a valid signature but unexpected claims, continuing logged out (requestId=${req.requestId}, sub=${String(userId)})\n`,
    );
    next();
    return;
  }

  // Same revocation check as requireAuth (see there).
  let revocationValues: (string | null)[] = [];
  let revocationCheckFailed = false;
  try {
    revocationValues = await redis.getMany([
      `${REDIS_KEY_PREFIX}revoked:sid:${sessionId}`,
      `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
    ]);
  } catch (err) {
    revocationCheckFailed = true;
    process.stderr.write(
      `[AUTH_OPTIONAL] Revocation check unavailable for user ${userId}, session ${sessionId} (requestId=${req.requestId}, method=${req.method}): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (revocationCheckFailed) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
  } else {
    const sessionRevoked = revocationValues[0];
    const userRevokedBefore = revocationValues[1];

    if (sessionRevoked !== null && sessionRevoked !== undefined) {
      res.status(401).json({
        error: { code: "SESSION_REVOKED", message: "You've been logged out. Please log in again." },
      });
      return;
    }

    if (userRevokedBefore !== null && userRevokedBefore !== undefined) {
      let revokedBeforeMs = parseInt(userRevokedBefore, 10);
      if (!Number.isNaN(revokedBeforeMs) && revokedBeforeMs < 1000000000000) {
        revokedBeforeMs = revokedBeforeMs * 1000;
      }

      let issuedAtMs = issuedAt * 1000;
      const issuedAtMsClaim = payload["iat_ms"];
      if (typeof issuedAtMsClaim === "number" && Number.isFinite(issuedAtMsClaim)) {
        issuedAtMs = issuedAtMsClaim;
      }

      if (Number.isNaN(revokedBeforeMs)) {
        process.stderr.write(
          `[AUTH_OPTIONAL] Ignoring a malformed revoked:user-before value ${JSON.stringify(userRevokedBefore)} for user ${userId} (requestId=${req.requestId})\n`,
        );
      } else if (issuedAtMs < revokedBeforeMs) {
        res.status(401).json({
          error: { code: "SESSION_REVOKED", message: "You've been logged out. Please log in again." },
        });
        return;
      }
    }
  }

  req.authUser = {
    userId: userId,
    role: role as UserRole,
    sessionId: sessionId,
  };
  next();
};
