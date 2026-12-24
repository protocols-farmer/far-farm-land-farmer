// src/features/friends/friends.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  acceptFriendRequestController,
  blockUserController,
  cancelFriendRequestController,
  listAllBlockedController,
  listAllFriendsController,
  listBlockedPageController,
  listFriendsPageController,
  listPendingController,
  listReceivedRequestsController,
  listSentRequestsController,
  rejectFriendRequestController,
  removeFriendController,
  sendFriendRequestController,
  unblockUserController,
} from "./friends.controller.ts";

export const friendsRouter: Router = Router();

// Personal and changing at any moment: never cached.
friendsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

friendsRouter.get("/", requireAuth, listAllFriendsController);
friendsRouter.get("/pending", requireAuth, listPendingController);
friendsRouter.get("/list", requireAuth, listFriendsPageController);
friendsRouter.get("/requests/received", requireAuth, listReceivedRequestsController);
friendsRouter.get("/requests/sent", requireAuth, listSentRequestsController);
friendsRouter.get("/blocked", requireAuth, listBlockedPageController);
friendsRouter.get("/block", requireAuth, listAllBlockedController);

// Asking needs a verified email (keeps throwaway spam accounts out). Answering,
// cancelling, removing and blocking don't, so anyone can always clean up.
friendsRouter.post("/request", requireAuth, requireVerifiedEmail, sendFriendRequestController);
friendsRouter.post("/accept/:requestId", requireAuth, acceptFriendRequestController);
friendsRouter.post("/reject/:requestId", requireAuth, rejectFriendRequestController);
friendsRouter.delete("/requests/:requestId", requireAuth, cancelFriendRequestController);
friendsRouter.post("/block", requireAuth, blockUserController);
friendsRouter.delete("/block/:userId", requireAuth, unblockUserController);
friendsRouter.delete("/:userId", requireAuth, removeFriendController);
