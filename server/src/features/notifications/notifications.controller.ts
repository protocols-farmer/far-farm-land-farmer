// src/features/notifications/notifications.controller.ts
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { publishToUser } from "../chat/chat.events.ts";
import {
  notificationIdSchema,
  notificationPreferencesSchema,
  notificationsQuerySchema,
} from "./notifications.schema.ts";
import {
  countUnread,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  readNotificationPreferences,
  saveNotificationPreferences,
} from "./notifications.service.ts";

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const notFound = (res: Response): void => {
  res.status(404).json({ error: { code: "NOTIFICATION_NOT_FOUND", message: "That notification doesn't exist any more." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

// ===========================================================================
// GET /notifications
// ===========================================================================
export const listNotificationsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = notificationsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "That page link isn't valid.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  let cursor: { updatedAt: string; id: string } | null = null;
  if (parsed.data.cursor !== undefined) {
    const [updatedAt, id] = parsed.data.cursor.split("|");
    if (updatedAt !== undefined && id !== undefined) {
      cursor = { updatedAt: updatedAt, id: id };
    }
  }
  try {
    const page = await listNotifications(authUser.userId, {
      unreadOnly: parsed.data.unread === "true",
      cursor: cursor,
      limit: parsed.data.limit,
    });
    res.status(200).json({ data: page.notifications, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_LIST] ${authUser.userId} listing failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your notifications. Please try again.");
  }
};

// ===========================================================================
// GET /notifications/unread-count
// ===========================================================================
export const unreadCountController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const count = await countUnread(authUser.userId);
    res.status(200).json({ data: { unreadCount: count } });
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_COUNT] ${authUser.userId} counting failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't count your notifications. Please try again.");
  }
};

// ===========================================================================
// PATCH /notifications/:id/read
// ===========================================================================
export const markReadController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = notificationIdSchema.safeParse(req.params["id"]);
  if (!parsedId.success) {
    notFound(res);
    return;
  }
  let result;
  try {
    result = await markNotificationRead(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_READ] ${authUser.userId} reading ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update the notification. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    notFound(res);
    return;
  }
  // Their other tabs update the bell too.
  await publishToUser(authUser.userId, "", "NOTIFICATIONS_READ", { notificationId: parsedId.data });
  res.status(200).json({ data: { id: parsedId.data, read: true } });
};

// ===========================================================================
// PATCH /notifications/read-all
// ===========================================================================
export const markAllReadController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let changed;
  try {
    changed = await markAllNotificationsRead(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_READ_ALL] ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update your notifications. Please try again.");
    return;
  }
  await publishToUser(authUser.userId, "", "NOTIFICATIONS_READ", { all: true });
  res.status(200).json({ data: { marked: changed } });
};

// ===========================================================================
// DELETE /notifications/:id
// ===========================================================================
export const deleteNotificationController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = notificationIdSchema.safeParse(req.params["id"]);
  if (!parsedId.success) {
    notFound(res);
    return;
  }
  let result;
  try {
    result = await deleteNotification(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_DELETE] ${authUser.userId} deleting ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove the notification. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    notFound(res);
    return;
  }
  await publishToUser(authUser.userId, "", "NOTIFICATIONS_READ", { notificationId: parsedId.data, removed: true });
  res.status(204).end();
};

// ===========================================================================
// GET / PATCH /notifications/preferences
// ===========================================================================
export const getPreferencesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const preferences = await readNotificationPreferences(authUser.userId);
    res.status(200).json({ data: preferences });
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_PREFS] ${authUser.userId} reading failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your notification settings. Please try again.");
  }
};

export const updatePreferencesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = notificationPreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Those settings aren't valid.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }
  try {
    const preferences = await saveNotificationPreferences(authUser.userId, parsed.data);
    res.status(200).json({ data: preferences });
  } catch (err) {
    process.stderr.write(
      `[NOTIFICATIONS_PREFS] ${authUser.userId} saving failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save your notification settings. Please try again.");
  }
};
