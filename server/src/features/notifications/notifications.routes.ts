// src/features/notifications/notifications.routes.ts
//
// The bell. Personal and live: never cached. Everything needs a login; nothing needs a
// verified email (reading what happened to your own things is always allowed).
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth } from "../auth/auth.middleware.ts";
import {
  deleteNotificationController,
  getPreferencesController,
  listNotificationsController,
  markAllReadController,
  markReadController,
  unreadCountController,
  updatePreferencesController,
} from "./notifications.controller.ts";

export const notificationsRouter: Router = Router();

notificationsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

notificationsRouter.get("/", requireAuth, listNotificationsController);
notificationsRouter.get("/unread-count", requireAuth, unreadCountController);
notificationsRouter.get("/preferences", requireAuth, getPreferencesController);
notificationsRouter.patch("/preferences", requireAuth, updatePreferencesController);
notificationsRouter.patch("/read-all", requireAuth, markAllReadController);
notificationsRouter.patch("/:id/read", requireAuth, markReadController);
notificationsRouter.delete("/:id", requireAuth, deleteNotificationController);
