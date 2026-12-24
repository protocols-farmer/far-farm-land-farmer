// src/features/chat/chat.routes.ts
//
// REST side of chat. Sending, editing, deleting, reacting and moderating go over the
// live connection (chat.socket.ts). Reads need a login; changes also need a verified
// email (keeps throwaway spam accounts out), except leaving a room.
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  closeReportController,
  createRoomController,
  deleteRoomController,
  directRoomController,
  editRoomController,
  getPollController,
  getRoomController,
  joinRoomController,
  leaveRoomController,
  listActivityController,
  listConversationsController,
  listMessagesController,
  listReportsController,
  listRoomsController,
  listSanctionsController,
  listUnreadController,
  markReadController,
  muteRoomController,
  searchMembersController,
  setPermissionsController,
  slowModeController,
  submitReportController,
  transferRoomController,
  uploadAttachmentController,
  uploadVoiceMessageController,
  iceServersController,
  votePollController,
} from "./chat.controller.ts";

export const chatRouter: Router = Router();

// Personal and live: never cached.
chatRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

chatRouter.get("/rooms", requireAuth, listRoomsController);
chatRouter.post("/rooms", requireAuth, requireVerifiedEmail, createRoomController);
chatRouter.post("/rooms/dm", requireAuth, requireVerifiedEmail, directRoomController);
chatRouter.get("/unread", requireAuth, listUnreadController);
chatRouter.get("/conversations", requireAuth, listConversationsController);
chatRouter.get("/calls/ice-servers", requireAuth, requireVerifiedEmail, iceServersController);
chatRouter.get("/rooms/:roomId", requireAuth, getRoomController);
chatRouter.patch("/rooms/:roomId", requireAuth, requireVerifiedEmail, editRoomController);
chatRouter.delete("/rooms/:roomId", requireAuth, requireVerifiedEmail, deleteRoomController);
chatRouter.post("/rooms/:roomId/transfer", requireAuth, requireVerifiedEmail, transferRoomController);
// Reading and muting are personal: no verified email needed (like leaving).
chatRouter.post("/rooms/:roomId/read", requireAuth, markReadController);
chatRouter.put("/rooms/:roomId/mute", requireAuth, muteRoomController);
chatRouter.post("/rooms/:roomId/join", requireAuth, requireVerifiedEmail, joinRoomController);
chatRouter.post("/rooms/:roomId/leave", requireAuth, leaveRoomController);
chatRouter.patch("/rooms/:roomId/slow-mode", requireAuth, requireVerifiedEmail, slowModeController);
chatRouter.post("/rooms/:roomId/attachments", requireAuth, requireVerifiedEmail, uploadAttachmentController);
chatRouter.post("/rooms/:roomId/voice-messages", requireAuth, requireVerifiedEmail, uploadVoiceMessageController);
chatRouter.get("/rooms/:roomId/messages", requireAuth, listMessagesController);
chatRouter.patch(
  "/rooms/:roomId/members/:userId/permissions",
  requireAuth,
  requireVerifiedEmail,
  setPermissionsController,
);
chatRouter.get("/rooms/:roomId/members/search", requireAuth, searchMembersController);
chatRouter.get("/rooms/:roomId/sanctions", requireAuth, listSanctionsController);
chatRouter.post("/rooms/:roomId/reports", requireAuth, requireVerifiedEmail, submitReportController);
chatRouter.get("/rooms/:roomId/reports", requireAuth, listReportsController);
chatRouter.patch("/rooms/:roomId/reports/:reportId/status", requireAuth, requireVerifiedEmail, closeReportController);
chatRouter.get("/rooms/:roomId/activity", requireAuth, listActivityController);
chatRouter.get("/polls/:pollId", requireAuth, getPollController);
chatRouter.post("/polls/:pollId/vote", requireAuth, requireVerifiedEmail, votePollController);
