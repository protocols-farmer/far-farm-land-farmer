// src/features/follows/follows.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  followController,
  followersController,
  followingController,
  followStatusController,
  unfollowController,
} from "./follows.controller.ts";

export const followsRouter: Router = Router();

// Follows change at any moment: never serve a stale copy from a cache.
followsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Following someone needs a verified email (keeps throwaway spam accounts out).
// Unfollowing doesn't, so anyone can always clean up their list.
followsRouter.put("/:userId", requireAuth, requireVerifiedEmail, followController);
followsRouter.delete("/:userId", requireAuth, unfollowController);

followsRouter.get("/:userId/status", requireAuth, followStatusController);
followsRouter.get("/:userId/followers", followersController);
followsRouter.get("/:userId/following", followingController);
