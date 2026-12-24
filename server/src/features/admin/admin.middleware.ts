// src/features/admin/admin.middleware.ts
//
// requireAdmin      -> (after requireAuth) the account is an admin RIGHT NOW. The role
//                      in the access token can be up to one token lifetime old, so the
//                      role, ban and deletion state are read from the database on every
//                      admin request. req.authUser.role is replaced by that fresh role.
// limitAdminWrites  -> (after requireAdmin) every change counts against
//                      ADMIN_WRITE per admin account. Fails CLOSED (503) when Redis is
//                      down: a stolen admin session must not get unlimited actions.
import type { Request, Response, NextFunction } from "express";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import {
  ADMIN_WRITE_LIMIT_PER_ACCOUNT,
  ADMIN_WRITE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { ADMIN_ROLES } from "./admin.types.ts";

export const requireAdmin = async (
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
    result = await pool.query<{
      role: UserRole;
      is_banned: boolean;
      scheduled_for_deletion: boolean;
    }>(
      `SELECT role,
              (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
              delete_after IS NOT NULL AS scheduled_for_deletion
         FROM users
        WHERE id = $1`,
      [authUser.userId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_REQUIRE] Reading the role of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  const row = result.rows[0];
  if (row === undefined || row.is_banned || row.scheduled_for_deletion) {
    // A banned or deleted account has no session left; this only catches the last
    // minutes of an old access token.
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let isAdmin = false;
  for (const adminRole of ADMIN_ROLES) {
    if (adminRole === row.role) {
      isAdmin = true;
    }
  }
  if (!isAdmin) {
    // Logged (not an error): someone without the role reached an admin endpoint.
    process.stdout.write(
      `[ADMIN_REQUIRE] User ${authUser.userId} (role ${row.role}) was refused ${req.method} ${req.originalUrl} (requestId=${req.requestId}).\n`,
    );
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "This is only for admins." },
    });
    return;
  }

  req.authUser = {
    userId: authUser.userId,
    role: row.role,
    sessionId: authUser.sessionId,
  };
  next();
};

export const limitAdminWrites = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (req.method === "GET" || req.method === "HEAD") {
    next();
    return;
  }
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:admin-write:account:${authUser.userId}`,
      ADMIN_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_WRITE_LIMIT] Admin write limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > ADMIN_WRITE_LIMIT_PER_ACCOUNT) {
    process.stderr.write(
      `[ADMIN_WRITE_LIMIT] Admin ${authUser.userId} went over ${ADMIN_WRITE_LIMIT_PER_ACCOUNT} actions in ${ADMIN_WRITE_LIMIT_WINDOW_SECONDS}s (requestId=${req.requestId}).\n`,
    );
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many admin actions in a short time. Please wait a little.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }
  next();
};
