// src/features/site/site.middleware.ts
//
// blockWritesDuringMaintenance -> mounted first on /api/v1 (api.routes.ts). While
//   maintenance is on, every change (POST/PATCH/PUT/DELETE) is refused with
//   503 MAINTENANCE_MODE, except:
//     - the account-safety list in site.types.ts (log in/out, refresh, password,
//       ending a session), for everyone;
//     - anything by an admin. The access token says who is asking; its role can be up
//       to one token lifetime old, so the role is read again from the database (as
//       requireAdmin does). The route's own requireAuth still checks revocation.
//   Reads (GET/HEAD/OPTIONS) always go through: the site stays readable.
//
//   An EXPIRED access token is answered 401 ACCESS_TOKEN_EXPIRED, exactly as
//   requireAuth does: the website then refreshes and retries, and an admin goes
//   through on the retry. Letting it through instead would let a stale cookie skip the
//   gate on routes without requireAuth (register, appeals, ...).
//
//   If the settings can't be read the change is refused (503): writes need the
//   database anyway, and an admin who switched maintenance on expects it to hold.
import type { Request, Response, NextFunction } from "express";
import { jwtVerify, errors as joseErrors } from "jose";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { ACCESS_TOKEN_SECRET } from "../../config/env.ts";
import { ACCESS_TOKEN_COOKIE, JWT_AUDIENCE, JWT_ISSUER } from "../auth/auth.types.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { ADMIN_ROLES } from "../admin/admin.types.ts";
import { MAINTENANCE_ALLOWED_SESSION_PREFIX, MAINTENANCE_ALLOWED_WRITES } from "./site.types.ts";

const accessTokenKey = new TextEncoder().encode(ACCESS_TOKEN_SECRET);

export const blockWritesDuringMaintenance = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const method = req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }

  // req.path is relative to /api/v1 here, e.g. "/auth/login".
  const routeKey = `${method} ${req.path}`;
  if (MAINTENANCE_ALLOWED_WRITES.includes(routeKey)) {
    next();
    return;
  }
  if (method === "DELETE" && req.path.startsWith(MAINTENANCE_ALLOWED_SESSION_PREFIX)) {
    next();
    return;
  }

  let settings;
  try {
    settings = await pool.query<{ maintenance_enabled: boolean; maintenance_message: string | null }>(
      "SELECT maintenance_enabled, maintenance_message FROM site_settings WHERE singleton",
    );
  } catch (err) {
    process.stderr.write(
      `[SITE_MAINTENANCE] Reading the maintenance switch for ${routeKey} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }

  const settingsRow = settings.rows[0];
  if (settingsRow === undefined || !settingsRow.maintenance_enabled) {
    next();
    return;
  }

  // --- Maintenance is on: only an admin goes further. ------------------------------
  const maintenanceBody = {
    error: {
      code: "MAINTENANCE_MODE",
      message: "Far Farm Land is under maintenance: you can look around, but changes are paused for now. Please try again soon.",
      maintenanceMessage: settingsRow.maintenance_message,
    },
  };

  const cookies = req.cookies as Record<string, string | undefined>;
  const token = cookies[ACCESS_TOKEN_COOKIE];
  if (token === undefined || token === "") {
    res.status(503).json(maintenanceBody);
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
      `[SITE_MAINTENANCE] Invalid access token on ${routeKey} during maintenance (requestId=${req.requestId}, ip=${req.ip}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json(maintenanceBody);
    return;
  }

  const userId = payload.sub;
  const claimedRole = payload["role"];
  let claimsAdmin = false;
  for (const adminRole of ADMIN_ROLES) {
    if (adminRole === claimedRole) {
      claimsAdmin = true;
    }
  }
  if (typeof userId !== "string" || !claimsAdmin) {
    res.status(503).json(maintenanceBody);
    return;
  }

  let account;
  try {
    account = await pool.query<{ role: UserRole; is_banned: boolean; scheduled_for_deletion: boolean }>(
      `SELECT role,
              (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
              delete_after IS NOT NULL AS scheduled_for_deletion
         FROM users
        WHERE id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[SITE_MAINTENANCE] Reading the role of user ${userId} for ${routeKey} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }

  const accountRow = account.rows[0];
  if (accountRow === undefined || accountRow.is_banned || accountRow.scheduled_for_deletion) {
    res.status(503).json(maintenanceBody);
    return;
  }
  let isAdminNow = false;
  for (const adminRole of ADMIN_ROLES) {
    if (adminRole === accountRow.role) {
      isAdminNow = true;
    }
  }
  if (!isAdminNow) {
    res.status(503).json(maintenanceBody);
    return;
  }

  next();
};
