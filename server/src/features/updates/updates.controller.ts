// src/features/updates/updates.controller.ts
//
// HTTP layer of the updates feature (news about Far Farm Land itself).
//   GET    /updates                   newest first, one page, ?category=   (optionalAuth)
//   GET    /updates/latest-version    the newest version an update named   (public)
//   GET    /updates/:updateId         one update                           (optionalAuth)
//   POST   /updates                   post, JSON                           (requireAuth, requireVerifiedEmail)
//   PATCH  /updates/:updateId         edit, JSON                           (requireAuth, requireVerifiedEmail)
//   DELETE /updates/:updateId         delete                               (requireAuth)
//
// Posting: content creators and both admin roles. Editing / deleting: the author
// (while their role can still post), or either admin role for anyone's update.
//
// Writes count against UPDATE_WRITE per account and fail CLOSED (503) when Redis is down.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  REDIS_KEY_PREFIX,
  UPDATE_WRITE_LIMIT_PER_ACCOUNT,
  UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  createUpdateBodySchema,
  updateIdSchema,
  updateListCursorSchema,
  updateListQuerySchema,
  updateUpdateBodySchema,
} from "./updates.schema.ts";
import {
  createUpdate,
  deleteUpdate,
  getLatestVersion,
  getUpdate,
  listUpdates,
  updateUpdate,
} from "./updates.service.ts";
import { ROLES_THAT_POST_UPDATES } from "./updates.types.ts";
import type { UpdateListCursor } from "./updates.types.ts";

// ===========================================================================
// GET /updates   (optionalAuth)
// ===========================================================================
export const listUpdatesController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedQuery = updateListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let category = null;
  if (query.category !== undefined) {
    category = query.category;
  }

  let cursor: UpdateListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[UPDATES_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the updates." },
      });
      return;
    }
    const parsedCursor = updateListCursorSchema.safeParse(decoded);
    // A cursor only works with the category filter it was made for.
    if (!parsedCursor.success || parsedCursor.data.category !== category) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the updates." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let viewerId: string | null = null;
  let viewerRole: UserRole | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
    viewerRole = req.authUser.role;
  }

  let page;
  try {
    page = await listUpdates(viewerId, viewerRole, category, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_LIST] Listing updates for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the updates. Please try again." },
    });
    return;
  }

  res.status(200).json({ updates: page.updates, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /updates/latest-version   (public)
// ===========================================================================
export const getLatestVersionController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  let latest;
  try {
    latest = await getLatestVersion();
  } catch (err) {
    process.stderr.write(
      `[UPDATES_LATEST_VERSION] Reading the latest version failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the app version. Please try again." },
    });
    return;
  }

  res.status(200).json({ version: latest.version, updateId: latest.updateId });
};

// ===========================================================================
// GET /updates/:updateId   (optionalAuth)
// ===========================================================================
export const getUpdateController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedId = updateIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }

  let viewerId: string | null = null;
  let viewerRole: UserRole | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
    viewerRole = req.authUser.role;
  }

  let update;
  try {
    update = await getUpdate(parsedId.data, viewerId, viewerRole);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_GET] Reading update ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this update. Please try again." },
    });
    return;
  }

  if (update === null) {
    res.status(404).json({
      error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." },
    });
    return;
  }

  res.status(200).json({ update });
};

// ===========================================================================
// POST /updates   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createUpdateController = async (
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
      error: { code: "FORBIDDEN", message: "Only content creators and admins can post updates." },
    });
    return;
  }

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the update as JSON." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:update-write:account:${authUser.userId}`,
      UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_CREATE] Update write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  const parsedBody = createUpdateBodySchema.safeParse(req.body);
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
  const body = parsedBody.data;

  let version = null;
  if (body.version !== undefined) {
    version = body.version;
  }

  let result;
  try {
    result = await createUpdate(authUser.userId, authUser.role, {
      title: body.title,
      content: body.content,
      category: body.category,
      version,
    });
  } catch (err) {
    process.stderr.write(
      `[UPDATES_CREATE] Creating an update for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't post the update. Please try again." },
    });
    return;
  }

  if (result.outcome === "version_taken") {
    res.status(409).json({
      error: {
        code: "VERSION_TAKEN",
        message: "Another update already announces this version.",
        fields: { version: ["Another update already announces this version."] },
      },
    });
    return;
  }

  res.status(201).json({ update: result.update });
};

// ===========================================================================
// PATCH /updates/:updateId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateUpdateController = async (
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
      error: { code: "FORBIDDEN", message: "Only content creators and admins can edit updates." },
    });
    return;
  }

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the changes as JSON." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:update-write:account:${authUser.userId}`,
      UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_UPDATE] Update write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  const parsedBody = updateUpdateBodySchema.safeParse(req.body);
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
  const body = parsedBody.data;

  let result;
  try {
    result = await updateUpdate(authUser.userId, authUser.role, updateId, {
      title: body.title,
      content: body.content,
      category: body.category,
      version: body.version,
    });
  } catch (err) {
    process.stderr.write(
      `[UPDATES_UPDATE] Editing update ${updateId} (user ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save the update. Please try again." },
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
      error: { code: "FORBIDDEN", message: "You can only edit your own updates." },
    });
    return;
  }
  if (result.outcome === "version_taken") {
    res.status(409).json({
      error: {
        code: "VERSION_TAKEN",
        message: "Another update already announces this version.",
        fields: { version: ["Another update already announces this version."] },
      },
    });
    return;
  }

  res.status(200).json({ update: result.update });
};

// ===========================================================================
// DELETE /updates/:updateId   (requireAuth)
// ===========================================================================
export const deleteUpdateController = async (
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
      error: { code: "FORBIDDEN", message: "Only content creators and admins can delete updates." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:update-write:account:${authUser.userId}`,
      UPDATE_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_DELETE] Update write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await deleteUpdate(authUser.userId, authUser.role, updateId);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_DELETE] Deleting update ${updateId} (user ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete the update. Please try again." },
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
      error: { code: "FORBIDDEN", message: "You can only delete your own updates." },
    });
    return;
  }

  res.status(204).end();
};
