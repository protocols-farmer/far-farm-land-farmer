// src/features/follows/follows.controller.ts
//
// HTTP layer of the follows feature.
//   PUT    /follows/:userId            follow    (requireAuth, requireVerifiedEmail)
//   DELETE /follows/:userId            unfollow  (requireAuth)
//   GET    /follows/:userId/status     does the logged-in user follow them, and back?
//   GET    /follows/:userId/followers  public list, newest first, in pages
//   GET    /follows/:userId/following  public list, newest first, in pages
//
// Follow and unfollow count against the per-account FOLLOW rate limit (anti
// follow-spam). Like the other limits it fails CLOSED (503) when Redis is down.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  FOLLOW_LIMIT_PER_ACCOUNT,
  FOLLOW_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import {
  followListCursorSchema,
  followListQuerySchema,
  followUserIdSchema,
} from "./follows.schema.ts";
import {
  followUser,
  getFollowStatus,
  listFollowers,
  listFollowing,
  unfollowUser,
} from "./follows.service.ts";
import type { FollowListCursor } from "./follows.types.ts";

// ===========================================================================
// PUT /follows/:userId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const followController = async (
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

  const parsedUserId = followUserIdSchema.safeParse(req.params["userId"]);
  if (!parsedUserId.success) {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:follow:account:${authUser.userId}`,
      FOLLOW_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOW] Follow rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > FOLLOW_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've followed and unfollowed a lot of people in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await followUser(authUser.userId, parsedUserId.data);
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOW] User ${authUser.userId} following ${parsedUserId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't follow this person. Please try again." },
    });
    return;
  }

  if (result.outcome === "cannot_follow_self") {
    res.status(400).json({
      error: { code: "CANNOT_FOLLOW_SELF", message: "You can't follow yourself." },
    });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  res.status(200).json({ following: true, followersCount: result.followersCount });
};

// ===========================================================================
// DELETE /follows/:userId   (requireAuth)
// ===========================================================================
export const unfollowController = async (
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

  const parsedUserId = followUserIdSchema.safeParse(req.params["userId"]);
  if (!parsedUserId.success) {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:follow:account:${authUser.userId}`,
      FOLLOW_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] Follow rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > FOLLOW_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've followed and unfollowed a lot of people in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unfollowUser(authUser.userId, parsedUserId.data);
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] User ${authUser.userId} unfollowing ${parsedUserId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't unfollow this person. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  res.status(200).json({ following: false, followersCount: result.followersCount });
};

// ===========================================================================
// GET /follows/:userId/status   (requireAuth)
// ===========================================================================
export const followStatusController = async (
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

  const parsedUserId = followUserIdSchema.safeParse(req.params["userId"]);
  if (!parsedUserId.success) {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  let status;
  try {
    status = await getFollowStatus(authUser.userId, parsedUserId.data);
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_STATUS] Follow status of ${authUser.userId} and ${parsedUserId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  res.status(200).json({ following: status.following, followsYou: status.followsYou });
};

// ===========================================================================
// GET /follows/:userId/followers   (public)
// ===========================================================================
export const followersController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedUserId = followUserIdSchema.safeParse(req.params["userId"]);
  if (!parsedUserId.success) {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  const parsedQuery = followListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "That page link isn't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }

  let cursor: FollowListCursor | null = null;
  if (parsedQuery.data.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(parsedQuery.data.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[FOLLOWS_FOLLOWERS] Unreadable cursor for user ${parsedUserId.data} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = followListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let result;
  try {
    result = await listFollowers(parsedUserId.data, cursor, parsedQuery.data.limit);
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWERS] Listing the followers of ${parsedUserId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this list. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  res.status(200).json({ users: result.page.users, nextCursor: result.page.nextCursor });
};

// ===========================================================================
// GET /follows/:userId/following   (public)
// ===========================================================================
export const followingController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedUserId = followUserIdSchema.safeParse(req.params["userId"]);
  if (!parsedUserId.success) {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  const parsedQuery = followListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "That page link isn't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }

  let cursor: FollowListCursor | null = null;
  if (parsedQuery.data.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(parsedQuery.data.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[FOLLOWS_FOLLOWING] Unreadable cursor for user ${parsedUserId.data} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = followListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let result;
  try {
    result = await listFollowing(parsedUserId.data, cursor, parsedQuery.data.limit);
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWING] Listing who ${parsedUserId.data} follows failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this list. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(404).json({
      error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." },
    });
    return;
  }

  res.status(200).json({ users: result.page.users, nextCursor: result.page.nextCursor });
};
