// src/features/profile/profile.routes.ts
import express, { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  deleteAvatarController,
  deleteBannerController,
  getPublicProfileController,
  updateProfileController,
  updateThemeController,
  uploadAvatarController,
  uploadBannerController,
} from "./profile.controller.ts";
import {
  ALLOWED_IMAGE_CONTENT_TYPES,
  AVATAR_MAX_BYTES,
  BANNER_MAX_BYTES,
} from "./profile.types.ts";
import { reportUserController } from "../reports/reports.controller.ts";

export const profileRouter: Router = Router();

// Profiles change at any moment: never serve a stale copy from a cache.
profileRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

profileRouter.get("/u/:username", getPublicProfileController);
// Reports (admins handle them in /admin/reports).
profileRouter.post("/u/:username/reports", requireAuth, requireVerifiedEmail, reportUserController);

profileRouter.patch(
  "/",
  requireAuth,
  requireVerifiedEmail,
  updateProfileController,
);

// The colour theme: any logged-in member, verified or not (it only changes how the
// site looks for them).
profileRouter.put("/theme", requireAuth, updateThemeController);

// The image parser runs AFTER requireAuth and requireVerifiedEmail, so a logged-out
// or unverified client can't make the server read megabytes of body. A body above
// the limit is answered 413 by the final error handler in app.ts.
profileRouter.put(
  "/avatar",
  requireAuth,
  requireVerifiedEmail,
  express.raw({ type: [...ALLOWED_IMAGE_CONTENT_TYPES], limit: AVATAR_MAX_BYTES }),
  uploadAvatarController,
);
profileRouter.delete(
  "/avatar",
  requireAuth,
  requireVerifiedEmail,
  deleteAvatarController,
);

profileRouter.put(
  "/banner",
  requireAuth,
  requireVerifiedEmail,
  express.raw({ type: [...ALLOWED_IMAGE_CONTENT_TYPES], limit: BANNER_MAX_BYTES }),
  uploadBannerController,
);
profileRouter.delete(
  "/banner",
  requireAuth,
  requireVerifiedEmail,
  deleteBannerController,
);
