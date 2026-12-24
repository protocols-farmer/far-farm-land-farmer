// src/features/comments/comments.controller.ts
//
// HTTP layer of the comments feature.
//   GET    /posts/:postId/comments          top-level comments, one page   (optionalAuth)
//   POST   /posts/:postId/comments          comment on a post, JSON         (requireAuth, requireVerifiedEmail)
//   GET    /comments/:commentId             one comment (deep links)        (optionalAuth)
//   GET    /comments/:commentId/replies     direct replies, one page        (optionalAuth)
//   POST   /comments/:commentId/replies     reply, JSON                     (requireAuth, requireVerifiedEmail)
//   PATCH  /comments/:commentId             edit own comment, JSON          (requireAuth, requireVerifiedEmail)
//   DELETE /comments/:commentId             delete                          (requireAuth)
//   PUT    /comments/:commentId/like        like                            (requireAuth, requireVerifiedEmail)
//   DELETE /comments/:commentId/like        unlike                          (requireAuth)
//
// Lists are paged with a cursor: pass back nextCursor to get the next page (null =
// no more). Comments never include their replies: each one has repliesCount, and the
// client asks for /replies when the reader opens them.
//
// Writes count against COMMENT_WRITE per account; likes against POST_REACTION (one
// shared limit for all likes). Both fail CLOSED (503) when Redis is down.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  COMMENT_WRITE_LIMIT_PER_ACCOUNT,
  COMMENT_WRITE_LIMIT_WINDOW_SECONDS,
  POST_REACTION_LIMIT_PER_ACCOUNT,
  POST_REACTION_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { postIdSchema } from "../posts/posts.schema.ts";
import {
  commentBodySchema,
  commentIdSchema,
  commentListCursorSchema,
  commentListQuerySchema,
  replyListQuerySchema,
} from "./comments.schema.ts";
import {
  createComment,
  deleteComment,
  getComment,
  likeComment,
  listComments,
  listReplies,
  replyToComment,
  unlikeComment,
  updateComment,
} from "./comments.service.ts";
import { COMMENT_MENTIONS_MAX_COUNT } from "./comments.types.ts";
import type { CommentListCursor } from "./comments.types.ts";

// ===========================================================================
// GET /posts/:postId/comments   (optionalAuth)
// ===========================================================================
export const listCommentsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  const parsedQuery = commentListQuerySchema.safeParse(req.query);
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

  let cursor: CommentListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the comments." },
      });
      return;
    }
    const parsedCursor = commentListCursorSchema.safeParse(decoded);
    // A cursor only works with the sort order it was made for.
    if (!parsedCursor.success || parsedCursor.data.sort !== query.sort) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the comments." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  let result;
  try {
    result = await listComments(parsedPostId.data, viewerId, query.sort, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIST] Listing comments of post ${parsedPostId.data} for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the comments. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ comments: result.page.comments, nextCursor: result.page.nextCursor });
};

// ===========================================================================
// POST /posts/:postId/comments   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createCommentController = async (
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

  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  const postId = parsedPostId.data;

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the comment as JSON." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:comment-write:account:${authUser.userId}`,
      COMMENT_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_CREATE] Comment write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > COMMENT_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've written a lot of comments in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  const parsedBody = commentBodySchema.safeParse(req.body);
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

  let result;
  try {
    result = await createComment(authUser.userId, postId, parsedBody.data.text);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_CREATE] User ${authUser.userId} commenting on post ${postId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't post your comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "author_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (result.outcome === "too_many_mentions") {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { text: [`You can mention up to ${COMMENT_MENTIONS_MAX_COUNT} people in one comment.`] },
      },
    });
    return;
  }

  res.status(201).json({ comment: result.comment });
};

// ===========================================================================
// GET /comments/:commentId   (optionalAuth)
// ===========================================================================
export const getCommentController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  let result;
  try {
    result = await getComment(parsedCommentId.data, viewerId);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_GET] Reading comment ${parsedCommentId.data} for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  res.status(200).json({ comment: result.comment });
};

// ===========================================================================
// GET /comments/:commentId/replies   (optionalAuth)
// ===========================================================================
export const listRepliesController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  const parsedQuery = replyListQuerySchema.safeParse(req.query);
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

  let cursor: CommentListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[COMMENTS_REPLIES] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the replies." },
      });
      return;
    }
    const parsedCursor = commentListCursorSchema.safeParse(decoded);
    // Replies are always oldest first.
    if (!parsedCursor.success || parsedCursor.data.sort !== "oldest") {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the replies." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  let result;
  try {
    result = await listReplies(parsedCommentId.data, viewerId, cursor, query.limit);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLIES] Listing replies of comment ${parsedCommentId.data} for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the replies. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  res.status(200).json({ comments: result.page.comments, nextCursor: result.page.nextCursor });
};

// ===========================================================================
// POST /comments/:commentId/replies   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const replyToCommentController = async (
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

  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }
  const commentId = parsedCommentId.data;

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the reply as JSON." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:comment-write:account:${authUser.userId}`,
      COMMENT_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLY] Comment write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > COMMENT_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've written a lot of comments in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  const parsedBody = commentBodySchema.safeParse(req.body);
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

  let result;
  try {
    result = await replyToComment(authUser.userId, commentId, parsedBody.data.text);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_REPLY] User ${authUser.userId} replying to comment ${commentId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't post your reply. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment. It may have been deleted." },
    });
    return;
  }
  if (result.outcome === "author_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }
  if (result.outcome === "too_many_mentions") {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { text: [`You can mention up to ${COMMENT_MENTIONS_MAX_COUNT} people in one comment.`] },
      },
    });
    return;
  }

  res.status(201).json({ comment: result.comment });
};

// ===========================================================================
// PATCH /comments/:commentId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateCommentController = async (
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

  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }
  const commentId = parsedCommentId.data;

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the comment as JSON." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:comment-write:account:${authUser.userId}`,
      COMMENT_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UPDATE] Comment write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > COMMENT_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've written a lot of comments in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  const parsedBody = commentBodySchema.safeParse(req.body);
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

  let result;
  try {
    result = await updateComment(authUser.userId, commentId, parsedBody.data.text);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UPDATE] User ${authUser.userId} editing comment ${commentId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only edit your own comments." },
    });
    return;
  }
  if (result.outcome === "too_many_mentions") {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { text: [`You can mention up to ${COMMENT_MENTIONS_MAX_COUNT} people in one comment.`] },
      },
    });
    return;
  }

  res.status(200).json({ comment: result.comment });
};

// ===========================================================================
// DELETE /comments/:commentId   (requireAuth)
// ===========================================================================
export const deleteCommentController = async (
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

  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }
  const commentId = parsedCommentId.data;

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:comment-write:account:${authUser.userId}`,
      COMMENT_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_DELETE] Comment write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > COMMENT_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've changed a lot of comments in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await deleteComment(authUser.userId, authUser.role, commentId);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_DELETE] User ${authUser.userId} deleting comment ${commentId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only delete your own comments, or comments on your own posts." },
    });
    return;
  }

  // kept: true = it had replies and now shows as "[deleted]" in its thread.
  res.status(200).json({ deleted: true, kept: result.kept });
};

// ===========================================================================
// PUT /comments/:commentId/like   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const likeCommentController = async (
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

  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIKE] Reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked a lot of things in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await likeComment(authUser.userId, parsedCommentId.data);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_LIKE] User ${authUser.userId} liking comment ${parsedCommentId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't like this comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  res.status(200).json({ liked: result.liked, likesCount: result.likesCount });
};

// ===========================================================================
// DELETE /comments/:commentId/like   (requireAuth)
// ===========================================================================
export const unlikeCommentController = async (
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

  const parsedCommentId = commentIdSchema.safeParse(req.params["commentId"]);
  if (!parsedCommentId.success) {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UNLIKE] Reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked a lot of things in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unlikeComment(authUser.userId, parsedCommentId.data);
  } catch (err) {
    process.stderr.write(
      `[COMMENTS_UNLIKE] User ${authUser.userId} unliking comment ${parsedCommentId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove your like. Please try again." },
    });
    return;
  }

  if (result.outcome === "comment_not_found") {
    res.status(404).json({
      error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." },
    });
    return;
  }

  res.status(200).json({ liked: result.liked, likesCount: result.likesCount });
};
