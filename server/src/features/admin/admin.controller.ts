// src/features/admin/admin.controller.ts
//
// HTTP layer of the admin area. Every route runs after requireAuth + requireAdmin
// (role read fresh from the database) and limitAdminWrites (see admin.routes.ts).
//
//   GET    /admin/dashboard                         every number of the dashboard
//   GET    /admin/actions                           moderation log, filters, pages
//
//   GET    /admin/users                             members: search, role, status, verified
//   GET    /admin/users/:userId                     one member, sanctions, recent actions
//   POST   /admin/users/:userId/suspend             { reason, durationDays }
//   POST   /admin/users/:userId/ban                 { reason }
//   POST   /admin/users/:userId/unban               { reason }  lifts a suspension or ban
//   POST   /admin/users/:userId/logout-all          { reason }
//   PATCH  /admin/users/:userId/role                { role, reason }  (super admin)
//
//   GET    /admin/posts | /comments | /opportunities | /updates          lists
//   GET    /admin/posts/:id | /opportunities/:id | /updates/:id          one item
//   POST   /admin/<kind>/:id/remove                 { reason }
//   POST   /admin/<kind>/:id/restore                { reason? }
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import type { UserRole } from "../auth/auth.types.ts";
import {
  adminCommentListQuerySchema,
  adminIdSchema,
  adminListCursorSchema,
  adminOpportunityListQuerySchema,
  adminPostListQuerySchema,
  adminUpdateListQuerySchema,
  adminUserListQuerySchema,
  changeRoleBodySchema,
  moderationLogQuerySchema,
  reasonBodySchema,
  removeBodySchema,
  restoreBodySchema,
  suspendBodySchema,
} from "./admin.schema.ts";
import { getDashboard, listModerationActions } from "./admin.service.ts";
import {
  changeUserRole,
  getAdminUserDetail,
  liftUserSanction,
  listAdminUsers,
  logOutUserEverywhere,
  sanctionUser,
} from "./admin.users.service.ts";
import {
  getAdminOpportunity,
  getAdminPost,
  getAdminUpdate,
  listAdminComments,
  listAdminOpportunities,
  listAdminPosts,
  listAdminUpdates,
  removeComment,
  removeOpportunity,
  removePost,
  removeUpdate,
  restoreComment,
  restoreOpportunity,
  restorePost,
  restoreUpdate,
} from "./admin.content.service.ts";
import { SUPER_ADMIN_ROLE } from "./admin.types.ts";
import type { AdminListCursor, RemoveContentResult, RestoreContentResult } from "./admin.types.ts";

// ===========================================================================
// GET /admin/dashboard
// ===========================================================================
export const getDashboardController = async (req: Request, res: Response): Promise<void> => {
  let dashboard;
  try {
    dashboard = await getDashboard();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_DASHBOARD] Building the dashboard failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the dashboard. Please try again." },
    });
    return;
  }
  res.status(200).json({ dashboard: dashboard });
};

// ===========================================================================
// GET /admin/actions
// ===========================================================================
export const listModerationActionsController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = moderationLogQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_LOG_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listModerationActions(
      {
        action: query.action ?? null,
        targetType: query.targetType ?? null,
        targetId: query.targetId ?? null,
        actorId: query.actorId ?? null,
        subjectUserId: query.subjectUserId ?? null,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_LOG_LIST] Reading the moderation log failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the moderation log. Please try again." },
    });
    return;
  }
  res.status(200).json({ actions: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/users
// ===========================================================================
export const listAdminUsersController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminUserListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_USERS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let verified = null;
  if (query.verified === "true") {
    verified = true;
  } else if (query.verified === "false") {
    verified = false;
  }

  let page;
  try {
    page = await listAdminUsers(
      {
        q: query.q ?? null,
        role: query.role ?? null,
        status: query.status ?? null,
        verified: verified,
        sort: query.sort,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LIST] Listing members failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the members. Please try again." },
    });
    return;
  }
  res.status(200).json({ users: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/users/:userId
// ===========================================================================
export const getAdminUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }

  let user;
  try {
    user = await getAdminUserDetail(parsedId.data, authUser.userId, authUser.role);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_GET] Reading member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this member. Please try again." },
    });
    return;
  }
  if (user === null) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  res.status(200).json({ user: user });
};

// ===========================================================================
// POST /admin/users/:userId/suspend
// ===========================================================================
export const suspendUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsedBody = suspendBodySchema.safeParse(req.body);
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
    result = await sanctionUser(
      authUser.userId,
      authUser.role,
      parsedId.data,
      "suspension",
      parsedBody.data.reason,
      parsedBody.data.durationDays,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_SUSPEND] Suspending member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't suspend this member. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({ error: { code: "CANNOT_ACT_ON_SELF", message: "You can't suspend your own account." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to suspend this account." },
    });
    return;
  }
  if (result.outcome === "already_banned") {
    res.status(409).json({
      error: {
        code: "ALREADY_BANNED",
        message: "This account is banned already. Lift the ban first if you want to suspend it instead.",
      },
    });
    return;
  }
  res.status(200).json({ user: result.user });
};

// ===========================================================================
// POST /admin/users/:userId/ban
// ===========================================================================
export const banUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsedBody = reasonBodySchema.safeParse(req.body);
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
    result = await sanctionUser(authUser.userId, authUser.role, parsedId.data, "ban", parsedBody.data.reason, null);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_BAN] Banning member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't ban this member. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({ error: { code: "CANNOT_ACT_ON_SELF", message: "You can't ban your own account." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to ban this account." },
    });
    return;
  }
  if (result.outcome === "already_banned") {
    res.status(409).json({ error: { code: "ALREADY_BANNED", message: "This account is banned already." } });
    return;
  }
  res.status(200).json({ user: result.user });
};

// ===========================================================================
// POST /admin/users/:userId/unban
// ===========================================================================
export const unbanUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsedBody = reasonBodySchema.safeParse(req.body);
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
    result = await liftUserSanction(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_UNBAN] Lifting the sanction of member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't reinstate this member. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({ error: { code: "CANNOT_ACT_ON_SELF", message: "You can't do this to your own account." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to reinstate this account." },
    });
    return;
  }
  if (result.outcome === "not_sanctioned") {
    res.status(409).json({
      error: { code: "NOT_SANCTIONED", message: "This account isn't suspended or banned." },
    });
    return;
  }
  res.status(200).json({ user: result.user });
};

// ===========================================================================
// POST /admin/users/:userId/logout-all
// ===========================================================================
export const logOutUserEverywhereController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsedBody = reasonBodySchema.safeParse(req.body);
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
    result = await logOutUserEverywhere(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_LOGOUT] Logging out member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't log this member out. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({
      error: {
        code: "CANNOT_ACT_ON_SELF",
        message: "To end your own sessions, use \"Log out everywhere\" in your settings.",
      },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to log this account out." },
    });
    return;
  }
  res.status(200).json({ sessionsEnded: result.sessionsEnded });
};

// ===========================================================================
// PATCH /admin/users/:userId/role
// ===========================================================================
export const changeUserRoleController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  if (authUser.role !== SUPER_ADMIN_ROLE) {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Only a super admin can change roles." },
    });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsedBody = changeRoleBodySchema.safeParse(req.body);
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
    result = await changeUserRole(
      authUser.userId,
      authUser.role,
      parsedId.data,
      parsedBody.data.role as UserRole,
      parsedBody.data.reason,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_USERS_ROLE] Changing the role of member ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't change this role. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  if (result.outcome === "self") {
    res.status(400).json({ error: { code: "CANNOT_ACT_ON_SELF", message: "You can't change your own role." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "The role of a super admin can't be changed here." },
    });
    return;
  }
  if (result.outcome === "same_role") {
    res.status(409).json({ error: { code: "SAME_ROLE", message: "This member already has that role." } });
    return;
  }
  res.status(200).json({ user: result.user });
};

// ===========================================================================
// GET /admin/posts
// ===========================================================================
export const listAdminPostsController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminPostListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_POSTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listAdminPosts(
      {
        q: query.q ?? null,
        state: query.state,
        category: query.category ?? null,
        authorId: query.authorId ?? null,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_LIST] Listing posts failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the posts. Please try again." },
    });
    return;
  }
  res.status(200).json({ posts: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/posts/:postId
// ===========================================================================
export const getAdminPostController = async (req: Request, res: Response): Promise<void> => {
  const parsedId = adminIdSchema.safeParse(req.params["postId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  let post;
  try {
    post = await getAdminPost(parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_GET] Reading post ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this post. Please try again." },
    });
    return;
  }
  if (post === null) {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  res.status(200).json({ post: post });
};

// ===========================================================================
// POST /admin/posts/:postId/remove
// ===========================================================================
export const removePostController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["postId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  const parsedBody = removeBodySchema.safeParse(req.body);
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

  let result: RemoveContentResult;
  try {
    result = await removePost(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_REMOVE] Removing post ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to remove this post." },
    });
    return;
  }
  if (result.outcome === "already_removed") {
    res.status(409).json({ error: { code: "ALREADY_REMOVED", message: "This post is removed already." } });
    return;
  }
  res.status(200).json({ removal: result.removal });
};

// ===========================================================================
// POST /admin/posts/:postId/restore
// ===========================================================================
export const restorePostController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["postId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  // An empty body is fine here: the reason is optional.
  const parsedBody = restoreBodySchema.safeParse(req.body ?? {});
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

  let result: RestoreContentResult;
  try {
    result = await restorePost(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason ?? null);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_POSTS_RESTORE] Restoring post ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't put this post back. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to put this post back." },
    });
    return;
  }
  if (result.outcome === "not_removed") {
    res.status(409).json({ error: { code: "NOT_REMOVED", message: "This post isn't removed." } });
    return;
  }
  res.status(200).json({ restored: true });
};

// ===========================================================================
// GET /admin/comments
// ===========================================================================
export const listAdminCommentsController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminCommentListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_COMMENTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listAdminComments(
      {
        q: query.q ?? null,
        state: query.state,
        postId: query.postId ?? null,
        authorId: query.authorId ?? null,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_LIST] Listing comments failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the comments. Please try again." },
    });
    return;
  }
  res.status(200).json({ comments: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// POST /admin/comments/:commentId/remove
// ===========================================================================
export const removeCommentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["commentId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }
  const parsedBody = removeBodySchema.safeParse(req.body);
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

  let result: RemoveContentResult;
  try {
    result = await removeComment(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_REMOVE] Removing comment ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove this comment. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to remove this comment." },
    });
    return;
  }
  if (result.outcome === "already_removed") {
    res.status(409).json({ error: { code: "ALREADY_REMOVED", message: "This comment is removed already." } });
    return;
  }
  res.status(200).json({ removal: result.removal });
};

// ===========================================================================
// POST /admin/comments/:commentId/restore
// ===========================================================================
export const restoreCommentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["commentId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }
  const parsedBody = restoreBodySchema.safeParse(req.body ?? {});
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

  let result: RestoreContentResult;
  try {
    result = await restoreComment(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason ?? null);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_COMMENTS_RESTORE] Restoring comment ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't put this comment back. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "COMMENT_NOT_FOUND", message: "We couldn't find that comment." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to put this comment back." },
    });
    return;
  }
  if (result.outcome === "not_removed") {
    res.status(409).json({ error: { code: "NOT_REMOVED", message: "This comment isn't removed." } });
    return;
  }
  res.status(200).json({ restored: true });
};

// ===========================================================================
// GET /admin/opportunities
// ===========================================================================
export const listAdminOpportunitiesController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminOpportunityListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_OPPORTUNITIES_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listAdminOpportunities(
      {
        q: query.q ?? null,
        state: query.state,
        status: query.status ?? null,
        employmentType: query.employmentType ?? null,
        workMode: query.workMode ?? null,
        reported: query.reported === "true",
        posterId: query.posterId ?? null,
      },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_LIST] Listing opportunities failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the opportunities. Please try again." },
    });
    return;
  }
  res.status(200).json({ opportunities: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/opportunities/:opportunityId
// ===========================================================================
export const getAdminOpportunityController = async (req: Request, res: Response): Promise<void> => {
  const parsedId = adminIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  let opportunity;
  try {
    opportunity = await getAdminOpportunity(parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_GET] Reading opportunity ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this opportunity. Please try again." },
    });
    return;
  }
  if (opportunity === null) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  res.status(200).json({ opportunity: opportunity });
};

// ===========================================================================
// POST /admin/opportunities/:opportunityId/remove
// ===========================================================================
export const removeOpportunityController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  const parsedBody = removeBodySchema.safeParse(req.body);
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

  let result: RemoveContentResult;
  try {
    result = await removeOpportunity(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_REMOVE] Removing opportunity ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove this opportunity. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to remove this opportunity." },
    });
    return;
  }
  if (result.outcome === "already_removed") {
    res.status(409).json({ error: { code: "ALREADY_REMOVED", message: "This opportunity is removed already." } });
    return;
  }
  res.status(200).json({ removal: result.removal });
};

// ===========================================================================
// POST /admin/opportunities/:opportunityId/restore
// ===========================================================================
export const restoreOpportunityController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["opportunityId"]);
  if (!parsedId.success) {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  const parsedBody = restoreBodySchema.safeParse(req.body ?? {});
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

  let result: RestoreContentResult;
  try {
    result = await restoreOpportunity(
      authUser.userId,
      authUser.role,
      parsedId.data,
      parsedBody.data.reason ?? null,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_OPPORTUNITIES_RESTORE] Restoring opportunity ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't put this opportunity back. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({
      error: { code: "OPPORTUNITY_NOT_FOUND", message: "We couldn't find that opportunity." },
    });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to put this opportunity back." },
    });
    return;
  }
  if (result.outcome === "not_removed") {
    res.status(409).json({ error: { code: "NOT_REMOVED", message: "This opportunity isn't removed." } });
    return;
  }
  res.status(200).json({ restored: true });
};

// ===========================================================================
// GET /admin/updates
// ===========================================================================
export const listAdminUpdatesController = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = adminUpdateListQuerySchema.safeParse(req.query);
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

  let cursor: AdminListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[ADMIN_UPDATES_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = adminListCursorSchema.safeParse(decoded);
    if (!parsedCursor.success) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let page;
  try {
    page = await listAdminUpdates(
      { q: query.q ?? null, state: query.state, category: query.category ?? null },
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_LIST] Listing updates failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the updates. Please try again." },
    });
    return;
  }
  res.status(200).json({ updates: page.items, nextCursor: page.nextCursor });
};

// ===========================================================================
// GET /admin/updates/:updateId
// ===========================================================================
export const getAdminUpdateController = async (req: Request, res: Response): Promise<void> => {
  const parsedId = adminIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  let update;
  try {
    update = await getAdminUpdate(parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_GET] Reading update ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this update. Please try again." },
    });
    return;
  }
  if (update === null) {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  res.status(200).json({ update: update });
};

// ===========================================================================
// POST /admin/updates/:updateId/remove
// ===========================================================================
export const removeUpdateController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  const parsedBody = removeBodySchema.safeParse(req.body);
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

  let result: RemoveContentResult;
  try {
    result = await removeUpdate(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_REMOVE] Removing update ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove this update. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to remove this update." },
    });
    return;
  }
  if (result.outcome === "already_removed") {
    res.status(409).json({ error: { code: "ALREADY_REMOVED", message: "This update is removed already." } });
    return;
  }
  res.status(200).json({ removal: result.removal });
};

// ===========================================================================
// POST /admin/updates/:updateId/restore
// ===========================================================================
export const restoreUpdateController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }
  const parsedId = adminIdSchema.safeParse(req.params["updateId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  const parsedBody = restoreBodySchema.safeParse(req.body ?? {});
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

  let result: RestoreContentResult;
  try {
    result = await restoreUpdate(authUser.userId, authUser.role, parsedId.data, parsedBody.data.reason ?? null);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_UPDATES_RESTORE] Restoring update ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't put this update back. Please try again." },
    });
    return;
  }

  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "UPDATE_NOT_FOUND", message: "We couldn't find that update." } });
    return;
  }
  if (result.outcome === "forbidden_target") {
    res.status(403).json({
      error: { code: "FORBIDDEN_TARGET", message: "You don't have permission to put this update back." },
    });
    return;
  }
  if (result.outcome === "not_removed") {
    res.status(409).json({ error: { code: "NOT_REMOVED", message: "This update isn't removed." } });
    return;
  }
  res.status(200).json({ restored: true });
};
