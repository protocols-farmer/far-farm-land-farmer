// src/features/chat/chat.controller.ts
//
// HTTP layer of chat (all requireAuth; changes also requireVerifiedEmail where noted
// in chat.routes.ts). Live events go out after each change, through chat.events.ts.
//   GET    /chat/rooms                                 the lobby
//   POST   /chat/rooms                                 create a room   (CHAT_ROOM_CREATE limit)
//   POST   /chat/rooms/dm                              a friend's direct message room
//   GET    /chat/rooms/:id                             one room
//   POST   /chat/rooms/:id/join                        join (or change your colour)
//   POST   /chat/rooms/:id/leave                       leave (not the owner)
//   PATCH  /chat/rooms/:id/slow-mode                   owner only
//   POST   /chat/rooms/:id/attachments                 upload one file   (CHAT_UPLOAD limit)
//   GET    /chat/rooms/:id/messages                    history, or search with ?q=
//   PATCH  /chat/rooms/:id/members/:userId/permissions red moderators
//   GET    /chat/rooms/:id/members/search              @mentions and command targets
//   GET    /chat/rooms/:id/sanctions                   running bans and timeouts (moderators)
//   POST   /chat/rooms/:id/reports                     report a message   (CHAT_REPORT limit)
//   GET    /chat/rooms/:id/reports                     the room's reports (moderators)
//   PATCH  /chat/rooms/:id/reports/:reportId/status    close a report (moderators)
//   GET    /chat/rooms/:id/activity                    the activity log (moderators)
//   GET    /chat/polls/:id                             a poll
//   POST   /chat/polls/:id/vote                        vote once
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CHAT_REPORT_LIMIT_PER_ACCOUNT,
  CHAT_REPORT_LIMIT_WINDOW_SECONDS,
  CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT,
  CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS,
  CHAT_UPLOAD_LIMIT_PER_ACCOUNT,
  CHAT_UPLOAD_LIMIT_WINDOW_SECONDS,
  CLOUDINARY_ENABLED,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { getDirectMessageRoom } from "../friends/friends.service.ts";
import { markOfflineInRoom, publishToMembers, publishToRoom, publishToUser } from "./chat.events.ts";
import {
  activityQuerySchema,
  chatIdSchema,
  createRoomBodySchema,
  directRoomBodySchema,
  editRoomBodySchema,
  joinRoomBodySchema,
  memberSearchQuerySchema,
  messagesQuerySchema,
  muteRoomBodySchema,
  MESSAGE_LIMITS,
  panelPageQuerySchema,
  permissionsBodySchema,
  reportBodySchema,
  reportStatusBodySchema,
  roomListQuerySchema,
  slowModeBodySchema,
  transferRoomBodySchema,
  voteBodySchema,
} from "./chat.schema.ts";
import { listConversations, listUnread, markRoomRead, setRoomMute } from "./chat.unread.service.ts";
import { createIceServers } from "./chat.calls.ts";
import { deleteRoom, editRoom, transferRoom } from "./chat.owner.service.ts";
import {
  createRoom,
  getPoll,
  getRoomForUser,
  joinRoom,
  leaveRoom,
  listMessages,
  listRooms,
  searchMembers,
  searchMessages,
  setMemberPermissions,
  setSlowMode,
  uploadAttachment,
  uploadVoiceMessage,
  votePoll,
} from "./chat.rooms.service.ts";
import { closeReport, listActiveSanctions, listActivity, listReports, submitReport } from "./chat.moderation.service.ts";
import { readRoomModeratorIds } from "./chat.messages.service.ts";
import {
  ATTACHMENT_FIELD,
  ATTACHMENT_MAX_BYTES,
  VOICE_DURATION_FIELD,
  VOICE_MESSAGE_MAX_SECONDS,
} from "./chat.types.ts";

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const roomNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "ROOM_NOT_FOUND", message: "We couldn't find that room." } });
};

const notMember = (res: Response): void => {
  res.status(403).json({ error: { code: "NOT_A_MEMBER", message: "Join the room first." } });
};

const notModerator = (res: Response): void => {
  res.status(403).json({ error: { code: "NOT_A_MODERATOR", message: "Only this room's moderators can see this." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

// One file per request, kept in memory and sent straight to Cloudinary.
const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1, fields: 0, parts: 1 },
}).single(ATTACHMENT_FIELD);

// A voice message: the recording, and how long the browser timed it (used only when
// Cloudinary can't measure the file itself).
const voiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1, fields: 1, parts: 2, fieldSize: 32 },
}).single(ATTACHMENT_FIELD);

// ===========================================================================
// GET /chat/rooms
// ===========================================================================
export const listRoomsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = roomListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  const likeQuery = (parsed.data.q ?? "").replace(/[\\%_]/g, "\\$&");
  try {
    const page = await listRooms({
      userId: authUser.userId,
      scope: parsed.data.scope,
      likeQuery: likeQuery,
      category: parsed.data.category ?? null,
      cursor: parsed.data.cursor ?? null,
      limit: parsed.data.limit,
    });
    res.status(200).json({ data: page.rooms, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOMS_LIST] Listing rooms for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the rooms. Please try again.");
  }
};

// ===========================================================================
// GET /chat/rooms/:id
// ===========================================================================
export const getRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  try {
    const result = await getRoomForUser(parsedId.data, authUser.userId);
    if (result.outcome === "room_not_found") {
      roomNotFound(res);
      return;
    }
    res.status(200).json({ data: result.room });
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_GET] Reading room ${parsedId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load this room. Please try again.");
  }
};

// ===========================================================================
// POST /chat/rooms
// ===========================================================================
export const createRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = createRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-room-create:account:${authUser.userId}`,
      CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_CREATE] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've created a lot of rooms in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let description: string | null = null;
  if (parsed.data.description !== undefined && parsed.data.description !== "") {
    description = parsed.data.description;
  }
  try {
    const result = await createRoom(authUser.userId, {
      name: parsed.data.name,
      description: description,
      category: parsed.data.category,
      slowModeSeconds: parsed.data.slowModeDelay ?? 0,
    });
    if (result.outcome === "name_taken") {
      res.status(409).json({
        error: {
          code: "ROOM_NAME_TAKEN",
          message: "A room with that name already exists.",
          fields: { name: ["A room with that name already exists."] },
        },
      });
      return;
    }
    // The owner's open tabs start getting the new room's unread updates.
    await publishToUser(authUser.userId, result.room.id, "ROOM_JOINED", { roomId: result.room.id, isDirectMessage: false });
    res.status(201).json({ data: result.room });
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_CREATE] ${authUser.userId} creating a room failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't create the room. Please try again.");
  }
};

// ===========================================================================
// POST /chat/rooms/dm
// ===========================================================================
export const directRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = directRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick a friend.", parsed.error);
    return;
  }
  try {
    const result = await getDirectMessageRoom(authUser.userId, parsed.data.targetUserId);
    if (result.outcome !== "found") {
      res.status(403).json({ error: { code: "NOT_FRIENDS", message: "You can only send direct messages to friends." } });
      return;
    }
    const room = await getRoomForUser(result.roomId, authUser.userId);
    if (room.outcome === "room_not_found") {
      roomNotFound(res);
      return;
    }
    await publishToUser(authUser.userId, result.roomId, "ROOM_JOINED", { roomId: result.roomId, isDirectMessage: true });
    await publishToUser(parsed.data.targetUserId, result.roomId, "ROOM_JOINED", {
      roomId: result.roomId,
      isDirectMessage: true,
    });
    res.status(200).json({ data: room.room });
  } catch (err) {
    process.stderr.write(
      `[CHAT_DM] ${authUser.userId} opening a direct message room failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open the conversation. Please try again.");
  }
};

// ===========================================================================
// POST /chat/rooms/:id/join
// ===========================================================================
export const joinRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = joinRoomBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Pick a colour.", parsed.error);
    return;
  }
  let result;
  try {
    result = await joinRoom(authUser.userId, parsedId.data, parsed.data.textColor ?? null);
  } catch (err) {
    process.stderr.write(
      `[CHAT_JOIN] ${authUser.userId} joining ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't join the room. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "banned") {
    res.status(403).json({ error: { code: "BANNED_FROM_ROOM", message: "You're banned from this room." } });
    return;
  }
  if (result.joinMessage !== null) {
    await publishToRoom(parsedId.data, "NEW_MESSAGE", result.joinMessage);
  }
  if (result.rosterEntry !== null) {
    await publishToRoom(parsedId.data, "USER_JOINED", { user: result.rosterEntry });
  }
  // Their tabs start getting this room's unread updates.
  await publishToUser(authUser.userId, parsedId.data, "ROOM_JOINED", { roomId: parsedId.data, isDirectMessage: false });
  res.status(200).json({ data: result.member });
};

// ===========================================================================
// POST /chat/rooms/:id/leave
// ===========================================================================
export const leaveRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  let result;
  try {
    result = await leaveRoom(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[CHAT_LEAVE] ${authUser.userId} leaving ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't leave the room. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "is_direct_message") {
    res.status(400).json({ error: { code: "CANNOT_LEAVE_DM", message: "Direct messages can't be left." } });
    return;
  }
  if (result.outcome === "is_class_room") {
    res.status(400).json({
      error: { code: "CANNOT_LEAVE_CLASS_ROOM", message: "This chat belongs to a class. Leave the class to leave its chat." },
    });
    return;
  }
  if (result.outcome === "is_owner") {
    res.status(400).json({ error: { code: "OWNER_CANNOT_LEAVE", message: "You own this room. Hand it to another member first, or delete it." } });
    return;
  }
  if (result.outcome === "not_member") {
    res.status(400).json({ error: { code: "NOT_A_MEMBER", message: "You're not in this room." } });
    return;
  }
  // Their open tabs stop following the room; the others see them go.
  await publishToUser(authUser.userId, parsedId.data, "ROOM_LEFT", { roomId: parsedId.data });
  await publishToRoom(parsedId.data, "USER_LEFT", { user: { id: authUser.userId } });
  await markOfflineInRoom(parsedId.data, authUser.userId);
  res.status(200).json({ data: null });
};

// ===========================================================================
// PATCH /chat/rooms/:id/slow-mode
// ===========================================================================
export const slowModeController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = slowModeBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick off, 5s, 10s, 30s, 1m or 5m.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setSlowMode(authUser.userId, parsedId.data, parsed.data.seconds);
  } catch (err) {
    process.stderr.write(
      `[CHAT_SLOW_MODE] ${authUser.userId} changing slow mode of ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't change slow mode. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    res.status(403).json({ error: { code: "NOT_ROOM_OWNER", message: "Only the room's owner can change slow mode." } });
    return;
  }
  if (result.outcome === "changed") {
    if (result.announcement !== null) {
      await publishToRoom(parsedId.data, "SYSTEM_ALERT", result.announcement);
    }
    await publishToRoom(parsedId.data, "ROOM_UPDATED", { slowModeDelay: result.seconds });
  }
  res.status(200).json({ data: { slowModeDelay: result.seconds } });
};

// ===========================================================================
// POST /chat/rooms/:id/attachments
// ===========================================================================
export const uploadAttachmentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  if (!CLOUDINARY_ENABLED) {
    res.status(503).json({ error: { code: "UPLOADS_DISABLED", message: "Sending files is turned off right now." } });
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-upload:account:${authUser.userId}`,
      CHAT_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_UPLOAD] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > CHAT_UPLOAD_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of files in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      attachmentUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_UPLOAD] Reading the upload of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }
  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: { code: "FILE_TOO_LARGE", message: `Each file can be at most ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB.` },
      });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "Send one file at a time." } });
    return;
  }
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a file to send." } });
    return;
  }
  if (file.size === 0) {
    res.status(400).json({ error: { code: "EMPTY_FILE", message: `"${file.originalname}" is empty.` } });
    return;
  }

  let result;
  try {
    result = await uploadAttachment(authUser.userId, parsedId.data, {
      buffer: file.buffer,
      originalName: file.originalname,
      mimeType: file.mimetype,
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_UPLOAD] Saving the file of ${authUser.userId} in ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't send that file. Please try again.");
    return;
  }
  if (result.outcome === "not_member") {
    res.status(403).json({ error: { code: "NOT_A_MEMBER", message: "Join the room to send files." } });
    return;
  }
  if (result.outcome === "timed_out") {
    res.status(403).json({ error: { code: "TIMED_OUT", message: "You're timed out for a bit." } });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({ error: { code: "UPLOAD_FAILED", message: "We couldn't store that file. Please try again." } });
    return;
  }
  res.status(201).json({ data: result.attachment });
};

// ===========================================================================
// GET /chat/calls/ice-servers
// ===========================================================================
export const iceServersController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let result;
  try {
    result = await createIceServers(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[CHAT_CALL] Preparing a call for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't prepare the call. Please try again.");
    return;
  }
  if (result.outcome === "rate_limited") {
    res.setHeader("Retry-After", String(result.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've started a lot of calls in a short time. Please try again later.",
        retryAfterSeconds: result.retryAfterSeconds,
      },
    });
    return;
  }
  if (result.outcome === "service_unavailable") {
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (result.outcome === "relay_unavailable") {
    res.status(503).json({
      error: { code: "CALLS_UNAVAILABLE", message: "Calls are unavailable right now. Please try again in a minute." },
    });
    return;
  }
  // Passwords inside: never kept by anything in between.
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ data: { iceServers: result.iceServers, relay: result.relay } });
};

// ===========================================================================
// POST /chat/rooms/:id/voice-messages
// ===========================================================================
export const uploadVoiceMessageController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  if (!CLOUDINARY_ENABLED) {
    res.status(503).json({ error: { code: "UPLOADS_DISABLED", message: "Sending voice messages is turned off right now." } });
    return;
  }

  // Same limit as files: a voice message is one more upload.
  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-upload:account:${authUser.userId}`,
      CHAT_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_VOICE] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > CHAT_UPLOAD_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of files in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      voiceUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_VOICE] Reading the voice message of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }
  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: { code: "FILE_TOO_LARGE", message: `A voice message can be at most ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB.` },
      });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "Send one recording at a time." } });
    return;
  }
  const file = req.file;
  if (file === undefined || file.size === 0) {
    res.status(400).json({ error: { code: "NO_FILE", message: "The recording is empty." } });
    return;
  }
  const body: unknown = req.body;
  let rawDuration: unknown = undefined;
  if (typeof body === "object" && body !== null && VOICE_DURATION_FIELD in body) {
    rawDuration = (body as Record<string, unknown>)[VOICE_DURATION_FIELD];
  }
  const parsedDuration = z.coerce
    .number()
    .int()
    .min(1)
    .max(VOICE_MESSAGE_MAX_SECONDS * 1000 + 1000)
    .safeParse(rawDuration);
  if (!parsedDuration.success) {
    res.status(400).json({
      error: { code: "INVALID_DURATION", message: `A voice message can be at most ${VOICE_MESSAGE_MAX_SECONDS / 60} minutes.` },
    });
    return;
  }

  let result;
  try {
    result = await uploadVoiceMessage(authUser.userId, parsedId.data, {
      buffer: file.buffer,
      mimeType: file.mimetype,
      recordedDurationMs: parsedDuration.data,
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_VOICE] Saving the voice message of ${authUser.userId} in ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't send that voice message. Please try again.");
    return;
  }
  if (result.outcome === "not_member") {
    res.status(403).json({ error: { code: "NOT_A_MEMBER", message: "Join the room to send voice messages." } });
    return;
  }
  if (result.outcome === "timed_out") {
    res.status(403).json({ error: { code: "TIMED_OUT", message: "You're timed out for a bit." } });
    return;
  }
  if (result.outcome === "not_audio") {
    res.status(400).json({ error: { code: "NOT_AUDIO", message: "That recording isn't sound we can play." } });
    return;
  }
  if (result.outcome === "too_long") {
    res.status(400).json({
      error: { code: "TOO_LONG", message: `A voice message can be at most ${VOICE_MESSAGE_MAX_SECONDS / 60} minutes.` },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({ error: { code: "UPLOAD_FAILED", message: "We couldn't store that voice message. Please try again." } });
    return;
  }
  res.status(201).json({ data: result.attachment });
};

// ===========================================================================
// GET /chat/rooms/:id/messages
// ===========================================================================
export const listMessagesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = messagesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  try {
    if (parsed.data.q !== undefined) {
      const likeQuery = parsed.data.q.replace(/[\\%_]/g, "\\$&");
      const limit = Math.min(parsed.data.limit ?? MESSAGE_LIMITS.searchDefault, MESSAGE_LIMITS.searchMax);
      const result = await searchMessages(authUser.userId, parsedId.data, likeQuery, parsed.data.page, limit);
      if (result.outcome === "not_member") {
        notMember(res);
        return;
      }
      res.status(200).json({ data: result.messages, meta: result.meta });
      return;
    }
    const result = await listMessages(
      authUser.userId,
      parsedId.data,
      parsed.data.before ?? null,
      parsed.data.limit ?? MESSAGE_LIMITS.history,
    );
    if (result.outcome === "not_member") {
      notMember(res);
      return;
    }
    res.status(200).json({ data: result.messages, nextCursor: result.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[CHAT_MESSAGES] Reading messages of ${parsedId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the messages. Please try again.");
  }
};

// ===========================================================================
// PATCH /chat/rooms/:id/members/:userId/permissions
// ===========================================================================
export const setPermissionsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedRoomId = chatIdSchema.safeParse(req.params["roomId"]);
  const parsedUserId = chatIdSchema.safeParse(req.params["userId"]);
  if (!parsedRoomId.success || !parsedUserId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = permissionsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Unknown permission.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setMemberPermissions(authUser.userId, parsedRoomId.data, parsedUserId.data, parsed.data.permissions);
  } catch (err) {
    process.stderr.write(
      `[CHAT_PERMISSIONS] ${authUser.userId} changing permissions in ${parsedRoomId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't change the permissions. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "not_allowed") {
    res.status(403).json({ error: { code: "NOT_ALLOWED", message: "Only red moderators can give or take permissions." } });
    return;
  }
  if (result.outcome === "member_not_found") {
    res.status(404).json({ error: { code: "MEMBER_NOT_FOUND", message: "That person isn't in this room." } });
    return;
  }
  if (result.outcome === "cannot_act_on_member") {
    res.status(403).json({ error: { code: "NOT_ALLOWED", message: "You can't change this member's permissions." } });
    return;
  }
  await publishToRoom(parsedRoomId.data, "ROSTER_UPDATED", {
    userId: result.member.userId,
    role: result.member.role,
    permissions: result.member.permissions,
  });
  res.status(200).json({ data: result.member });
};

// ===========================================================================
// GET /chat/rooms/:id/members/search
// ===========================================================================
export const searchMembersController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = memberSearchQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  const likeQuery = parsed.data.q.replace(/^@/, "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const result = await searchMembers(authUser.userId, parsedId.data, likeQuery, parsed.data.cursor ?? null, parsed.data.limit);
    if (result.outcome === "not_member") {
      notMember(res);
      return;
    }
    res.status(200).json({ data: result.members, nextCursor: result.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[CHAT_MEMBERS_SEARCH] Searching members of ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't search the members. Please try again.");
  }
};

// ===========================================================================
// GET /chat/rooms/:id/sanctions
// ===========================================================================
export const listSanctionsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = panelPageQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That page isn't valid.", parsed.error);
    return;
  }
  try {
    const result = await listActiveSanctions(authUser.userId, parsedId.data, parsed.data.page, parsed.data.limit);
    if (result.outcome === "not_moderator") {
      notModerator(res);
      return;
    }
    res.status(200).json({ data: result.sanctions, meta: result.meta });
  } catch (err) {
    process.stderr.write(
      `[CHAT_SANCTIONS] Listing sanctions of ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the bans and timeouts. Please try again.");
  }
};

// ===========================================================================
// POST /chat/rooms/:id/reports
// ===========================================================================
export const submitReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = reportBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-report:account:${authUser.userId}`,
      CHAT_REPORT_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORT] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > CHAT_REPORT_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of reports in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await submitReport(authUser.userId, parsedId.data, parsed.data.messageId, parsed.data.reason);
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORT] ${authUser.userId} reporting in ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't send the report. Please try again.");
    return;
  }
  if (result.outcome === "not_member") {
    res.status(403).json({ error: { code: "NOT_A_MEMBER", message: "Join the room to report messages." } });
    return;
  }
  if (result.outcome === "message_not_found") {
    res.status(404).json({ error: { code: "MESSAGE_NOT_FOUND", message: "That message doesn't exist any more." } });
    return;
  }
  if (result.outcome === "own_message") {
    res.status(400).json({ error: { code: "OWN_MESSAGE", message: "You can't report your own message." } });
    return;
  }
  if (result.outcome === "already_reported") {
    res.status(409).json({ error: { code: "ALREADY_REPORTED", message: "You already reported this message." } });
    return;
  }
  // The room's moderators see the new report in their panel.
  try {
    const moderatorIds = await readRoomModeratorIds(parsedId.data);
    for (const moderatorId of moderatorIds) {
      await publishToUser(moderatorId, parsedId.data, "NEW_REPORT", { reportId: result.report.id });
    }
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORT] Telling the moderators of ${parsedId.data} about a report failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: result.report });
};

// ===========================================================================
// GET /chat/rooms/:id/reports
// ===========================================================================
export const listReportsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = panelPageQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That page isn't valid.", parsed.error);
    return;
  }
  try {
    const result = await listReports(authUser.userId, parsedId.data, parsed.data.page, parsed.data.limit);
    if (result.outcome === "not_moderator") {
      notModerator(res);
      return;
    }
    res.status(200).json({ data: result.reports, meta: result.meta });
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORTS] Listing reports of ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the reports. Please try again.");
  }
};

// ===========================================================================
// PATCH /chat/rooms/:id/reports/:reportId/status
// ===========================================================================
export const closeReportController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedRoomId = chatIdSchema.safeParse(req.params["roomId"]);
  const parsedReportId = chatIdSchema.safeParse(req.params["reportId"]);
  if (!parsedRoomId.success || !parsedReportId.success) {
    res.status(404).json({ error: { code: "REPORT_NOT_FOUND", message: "That report doesn't exist." } });
    return;
  }
  const parsed = reportStatusBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let notes: string | null = null;
  if (parsed.data.adminNotes !== undefined && parsed.data.adminNotes !== "") {
    notes = parsed.data.adminNotes;
  }
  let result;
  try {
    result = await closeReport(authUser.userId, parsedRoomId.data, parsedReportId.data, parsed.data.status, notes);
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORT_CLOSE] ${authUser.userId} closing ${parsedReportId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update the report. Please try again.");
    return;
  }
  if (result.outcome === "not_moderator") {
    notModerator(res);
    return;
  }
  if (result.outcome === "report_not_found") {
    res.status(404).json({ error: { code: "REPORT_NOT_FOUND", message: "That report doesn't exist." } });
    return;
  }
  if (result.outcome === "already_closed") {
    res.status(409).json({ error: { code: "REPORT_CLOSED", message: "That report is already closed." } });
    return;
  }
  // The other moderators' panels refresh.
  try {
    const moderatorIds = await readRoomModeratorIds(parsedRoomId.data);
    for (const moderatorId of moderatorIds) {
      if (moderatorId !== authUser.userId) {
        await publishToUser(moderatorId, parsedRoomId.data, "NEW_REPORT", { reportId: result.report.id });
      }
    }
  } catch (err) {
    process.stderr.write(
      `[CHAT_REPORT_CLOSE] Telling the moderators of ${parsedRoomId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: result.report });
};

// ===========================================================================
// GET /chat/rooms/:id/activity
// ===========================================================================
export const listActivityController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = activityQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  const likeQuery = parsed.data.q.replace(/^@/, "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const result = await listActivity({
      userId: authUser.userId,
      roomId: parsedId.data,
      likeQuery: likeQuery,
      group: parsed.data.group ?? null,
      cursor: parsed.data.cursor ?? null,
      limit: parsed.data.limit,
    });
    if (result.outcome === "not_moderator") {
      notModerator(res);
      return;
    }
    res.status(200).json({ data: result.entries, nextCursor: result.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[CHAT_ACTIVITY] Reading activity of ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the activity. Please try again.");
  }
};

// ===========================================================================
// GET /chat/polls/:id   and   POST /chat/polls/:id/vote
// ===========================================================================
export const getPollController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["pollId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "POLL_NOT_FOUND", message: "We couldn't find that poll." } });
    return;
  }
  try {
    const result = await getPoll(authUser.userId, parsedId.data);
    if (result.outcome === "poll_not_found") {
      res.status(404).json({ error: { code: "POLL_NOT_FOUND", message: "We couldn't find that poll." } });
      return;
    }
    res.status(200).json({ data: result.poll });
  } catch (err) {
    process.stderr.write(
      `[CHAT_POLL] Reading poll ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the poll. Please try again.");
  }
};

export const votePollController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["pollId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "POLL_NOT_FOUND", message: "We couldn't find that poll." } });
    return;
  }
  const parsed = voteBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick an option.", parsed.error);
    return;
  }
  let result;
  try {
    result = await votePoll(authUser.userId, parsedId.data, parsed.data.optionIndex);
  } catch (err) {
    process.stderr.write(
      `[CHAT_POLL_VOTE] ${authUser.userId} voting in ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save your vote. Please try again.");
    return;
  }
  if (result.outcome === "poll_not_found") {
    res.status(404).json({ error: { code: "POLL_NOT_FOUND", message: "We couldn't find that poll." } });
    return;
  }
  if (result.outcome === "invalid_option") {
    res.status(400).json({ error: { code: "INVALID_OPTION", message: "That option doesn't exist." } });
    return;
  }
  if (result.outcome === "already_voted") {
    res.status(409).json({ error: { code: "ALREADY_VOTED", message: "You already voted." } });
    return;
  }
  // Everyone's own view differs (their vote), so the room only hears "it changed".
  await publishToRoom(result.roomId, "POLL_UPDATED", { pollId: parsedId.data });
  res.status(200).json({ data: result.poll });
};

// ===========================================================================
// GET /chat/unread
// ===========================================================================
export const listUnreadController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const unread = await listUnread(authUser.userId);
    res.status(200).json({ data: unread });
  } catch (err) {
    process.stderr.write(
      `[CHAT_UNREAD] ${authUser.userId} reading unread counts failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your unread messages. Please try again.");
  }
};

// ===========================================================================
// GET /chat/conversations
// ===========================================================================
export const listConversationsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const conversations = await listConversations(authUser.userId);
    res.status(200).json({ data: conversations });
  } catch (err) {
    process.stderr.write(
      `[CHAT_CONVERSATIONS] ${authUser.userId} listing conversations failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your conversations. Please try again.");
  }
};

// ===========================================================================
// POST /chat/rooms/:roomId/read
// ===========================================================================
export const markReadController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  let result;
  try {
    result = await markRoomRead(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[CHAT_READ] ${authUser.userId} marking ${parsedId.data} read failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update the room. Please try again.");
    return;
  }
  if (result.outcome === "not_member") {
    notMember(res);
    return;
  }
  // Their other tabs clear the badge too.
  await publishToUser(authUser.userId, parsedId.data, "ROOM_READ", { roomId: parsedId.data, lastReadAt: result.lastReadAt });
  res.status(200).json({ data: { roomId: parsedId.data, lastReadAt: result.lastReadAt } });
};

// ===========================================================================
// PUT /chat/rooms/:roomId/mute
// ===========================================================================
export const muteRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = muteRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick 8 hours, 1 week or until you unmute.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setRoomMute(authUser.userId, parsedId.data, parsed.data.duration);
  } catch (err) {
    process.stderr.write(
      `[CHAT_MUTE] ${authUser.userId} muting ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't change notifications for this chat. Please try again.");
    return;
  }
  if (result.outcome === "not_member") {
    notMember(res);
    return;
  }
  await publishToUser(authUser.userId, parsedId.data, "ROOM_MUTED", { roomId: parsedId.data, mutedUntil: result.mutedUntil });
  res.status(200).json({ data: { roomId: parsedId.data, mutedUntil: result.mutedUntil } });
};

// ===========================================================================
// PATCH /chat/rooms/:roomId
// ===========================================================================
export const editRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = editRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Check the highlighted fields.", parsed.error);
    return;
  }
  let description: string | null = null;
  if (parsed.data.description !== undefined && parsed.data.description !== null && parsed.data.description !== "") {
    description = parsed.data.description;
  }
  let result;
  try {
    result = await editRoom(authUser.userId, parsedId.data, {
      name: parsed.data.name,
      description: description,
      category: parsed.data.category,
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_EDIT] ${authUser.userId} editing ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save the room. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "is_class_room") {
    res.status(400).json({
      error: { code: "CLASS_ROOM_MANAGED", message: "This chat belongs to a class. Edit the class instead." },
    });
    return;
  }
  if (result.outcome === "not_owner") {
    res.status(403).json({ error: { code: "NOT_ROOM_OWNER", message: "Only the room's owner can edit it." } });
    return;
  }
  if (result.outcome === "name_taken") {
    res.status(409).json({
      error: { code: "ROOM_NAME_TAKEN", message: "A room with that name already exists.", fields: { name: ["Already taken."] } },
    });
    return;
  }
  if (result.outcome === "edited") {
    // Members' lobbies and sidebars show the new name too.
    await publishToMembers(parsedId.data, "ROOM_UPDATED", { roomId: parsedId.data });
  }
  res.status(200).json({ data: result.room });
};

// ===========================================================================
// DELETE /chat/rooms/:roomId
// ===========================================================================
export const deleteRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteRoom(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_DELETE] ${authUser.userId} deleting ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't delete the room. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "is_class_room") {
    res.status(400).json({
      error: { code: "CLASS_ROOM_MANAGED", message: "This chat belongs to a class. Delete the class instead." },
    });
    return;
  }
  if (result.outcome === "not_owner") {
    res.status(403).json({ error: { code: "NOT_ROOM_OWNER", message: "Only the room's owner can delete it." } });
    return;
  }
  // Members' tabs leave the room and drop it from their lists.
  await publishToMembers(parsedId.data, "ROOM_DELETED", { roomId: parsedId.data, name: result.name });
  res.status(204).end();
};

// ===========================================================================
// POST /chat/rooms/:roomId/transfer
// ===========================================================================
export const transferRoomController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = chatIdSchema.safeParse(req.params["roomId"]);
  if (!parsedId.success) {
    roomNotFound(res);
    return;
  }
  const parsed = transferRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick a member.", parsed.error);
    return;
  }
  let result;
  try {
    result = await transferRoom(authUser.userId, parsedId.data, parsed.data.userId);
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_TRANSFER] ${authUser.userId} transferring ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't hand the room over. Please try again.");
    return;
  }
  if (result.outcome === "room_not_found") {
    roomNotFound(res);
    return;
  }
  if (result.outcome === "is_class_room") {
    res.status(400).json({
      error: { code: "CLASS_ROOM_MANAGED", message: "This chat belongs to a class and can't be handed over separately." },
    });
    return;
  }
  if (result.outcome === "not_owner") {
    res.status(403).json({ error: { code: "NOT_ROOM_OWNER", message: "Only the room's owner can hand it over." } });
    return;
  }
  if (result.outcome === "target_not_member") {
    res.status(404).json({ error: { code: "NOT_A_MEMBER", message: "That person isn't in this room." } });
    return;
  }
  if (result.outcome === "target_is_owner") {
    res.status(400).json({ error: { code: "ALREADY_OWNER", message: "You already own this room." } });
    return;
  }
  if (result.announcement !== null) {
    await publishToRoom(parsedId.data, "SYSTEM_ALERT", result.announcement);
  }
  await publishToRoom(parsedId.data, "ROSTER_UPDATED", { userId: result.newOwnerId });
  await publishToMembers(parsedId.data, "ROOM_UPDATED", { roomId: parsedId.data });
  res.status(200).json({ data: { roomId: parsedId.data, ownerId: result.newOwnerId } });
};
