// src/features/updates/updates.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  optionalAuth,
  requireAuth,
  requireVerifiedEmail,
} from "../auth/auth.middleware.ts";
import {
  createUpdateController,
  deleteUpdateController,
  getLatestVersionController,
  getUpdateController,
  listUpdatesController,
  updateUpdateController,
} from "./updates.controller.ts";
import {
  emailUpdateController,
  getUpdateEmailStatusController,
  updateEmailTestController,
} from "./updates.email.controller.ts";

export const updatesRouter: Router = Router();

// Answers depend on who is asking (viewer.canEdit / canDelete): never cache them.
updatesRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// /latest-version before /:updateId, or it would be read as an id.
updatesRouter.get("/", optionalAuth, listUpdatesController);
updatesRouter.get("/latest-version", getLatestVersionController);
updatesRouter.get("/:updateId", optionalAuth, getUpdateController);

updatesRouter.post("/", requireAuth, requireVerifiedEmail, createUpdateController);
updatesRouter.patch("/:updateId", requireAuth, requireVerifiedEmail, updateUpdateController);
updatesRouter.delete("/:updateId", requireAuth, deleteUpdateController);

// Emailing an update to its subscribers (campaigns): see updates.email.service.ts.
updatesRouter.post("/email-test", requireAuth, requireVerifiedEmail, updateEmailTestController);
updatesRouter.get("/:updateId/email", requireAuth, getUpdateEmailStatusController);
updatesRouter.post("/:updateId/email", requireAuth, requireVerifiedEmail, emailUpdateController);
