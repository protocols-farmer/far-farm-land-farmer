// src/features/learn/learn.classes.controller.ts
//
// Learn, phase 3: classes, membership, join links, in-app invites, join requests,
// and the class shelf. All routes require a logged-in member; creating classes,
// joining/requesting/inviting/approving, and adding class materials also require a
// verified email (learn.routes.ts).
import type { Request, Response } from "express";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { cloudinary } from "../../db/cloudinary.ts";
import {
  LEARN_UPLOAD_LIMIT_PER_ACCOUNT,
  LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { markOfflineInRoom, publishToMembers, publishToRoom, publishToUser } from "../chat/chat.events.ts";
import { notifyNotice } from "../notifications/notifications.service.ts";
import {
  banClassMemberSchema,
  classHistoryQuerySchema,
  classJoinLinkSchema,
  copyDocumentToClassSchema,
  createClassSchema,
  createNoteSchema,
  inviteToClassSchema,
  learnIdSchema,
  learnJoinTokenSchema,
  listClassDocumentsQuerySchema,
  reorderClassDocumentSchema,
  updateClassDocumentSchema,
  updateClassSchema,
  uploadDocumentFieldsSchema,
} from "./learn.schema.ts";
import {
  acceptClassInvite,
  approveClassJoinRequest,
  banClassMember,
  cancelClassInvite,
  createClass,
  declineClassInvite,
  declineClassJoinRequest,
  deleteClass,
  getClassDetail,
  inviteToClass,
  joinClassByToken,
  leaveClass,
  listClasses,
  listClassHistory,
  listUserClassInvites,
  previewClassByJoinToken,
  removeClassMember,
  unbanClassMember,
  updateClass,
  updateClassJoinLink,
} from "./learn.classes.service.ts";
import {
  copyDocumentToClass,
  createClassNote,
  deleteClassDocument,
  getClassDocument,
  listClassDocuments,
  readClassDocumentFile,
  reorderClassDocument,
  updateClassDocument,
  uploadClassDocument,
} from "./learn.classes.documents.service.ts";
import {
  LEARN_FILE_FIELD,
  LEARN_FILE_MAX_BYTES,
  LEARN_UPLOAD_FIELD_MAX_BYTES,
  LEARN_UPLOAD_FIELDS_MAX_COUNT,
} from "./learn.types.ts";

const LEARN_FILE_LINK_TTL_SECONDS = 120;

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const classNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "CLASS_NOT_FOUND", message: "We couldn't find that class." } });
};

const notClassOwner = (res: Response): void => {
  res.status(403).json({ error: { code: "NOT_CLASS_OWNER", message: "Only the class owner can do that." } });
};

const documentNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "DOCUMENT_NOT_FOUND", message: "We couldn't find that document." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

const classDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_FILE_MAX_BYTES,
    files: 1,
    fields: LEARN_UPLOAD_FIELDS_MAX_COUNT,
    fieldSize: LEARN_UPLOAD_FIELD_MAX_BYTES,
    parts: 1 + LEARN_UPLOAD_FIELDS_MAX_COUNT,
  },
}).single(LEARN_FILE_FIELD);

// ===========================================================================
// GET /learn/classes
// ===========================================================================
export const listClassesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let classes;
  try {
    classes = await listClasses(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASSES_LIST] Listing classes for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your classes. Please try again.");
    return;
  }
  res.status(200).json({ data: { classes: classes } });
};

// ===========================================================================
// POST /learn/classes
// ===========================================================================
export const createClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = createClassSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createClass(authUser.userId, {
      name: parsed.data.name,
      description: parsed.data.description,
      joinLinkEnabled: parsed.data.joinLinkEnabled,
      joinLinkRequiresApproval: parsed.data.joinLinkRequiresApproval,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_CREATE] Creating a class for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't create the class. Please try again.");
    return;
  }
  if (result.outcome === "too_many") {
    res.status(409).json({
      error: { code: "TOO_MANY_CLASSES", message: "You've reached the most classes you can own. Delete one first." },
    });
    return;
  }
  try {
    await publishToUser(authUser.userId, result.chatRoomId, "ROOM_JOINED", {
      roomId: result.chatRoomId,
      isDirectMessage: false,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_CREATE] Publishing ROOM_JOINED for ${authUser.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: { class: result.learnClass } });
};

// ===========================================================================
// GET /learn/classes/invites
// ===========================================================================
export const listClassInvitesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let result;
  try {
    result = await listUserClassInvites(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITES] Listing invites for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your class invites. Please try again.");
    return;
  }
  res.status(200).json({ data: { invites: result.invites, requests: result.requests } });
};

// ===========================================================================
// POST /learn/classes/invites/:inviteId/accept
// ===========================================================================
export const acceptClassInviteController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const inviteId = learnIdSchema.safeParse(req.params["inviteId"]);
  if (!inviteId.success) {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "That invite is no longer available." } });
    return;
  }
  let result;
  try {
    result = await acceptClassInvite(authUser.userId, inviteId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_ACCEPT] User ${authUser.userId} accepting invite ${inviteId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't accept that invite. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "That invite is no longer available." } });
    return;
  }
  if (result.outcome === "banned") {
    res.status(403).json({ error: { code: "BANNED_FROM_CLASS", message: "You were banned from this class." } });
    return;
  }
  if (result.outcome === "class_full") {
    res.status(409).json({ error: { code: "CLASS_FULL", message: "This class is full." } });
    return;
  }
  try {
    if (result.joinMessage !== null) {
      await publishToRoom(result.chatRoomId, "NEW_MESSAGE", result.joinMessage);
    }
    if (result.rosterEntry !== null) {
      await publishToRoom(result.chatRoomId, "USER_JOINED", { user: result.rosterEntry });
    }
    await publishToUser(authUser.userId, result.chatRoomId, "ROOM_JOINED", {
      roomId: result.chatRoomId,
      isDirectMessage: false,
    });
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: result.classId }, authUser.userId);
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: result.classId });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_ACCEPT] Broadcasting join for ${authUser.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: result.ownerId,
      type: "LEARN_CLASS_MEMBER_JOINED",
      title: `New member in ${result.className}`,
      body: `@${result.memberUsername} accepted your invite and joined the class.`,
      link: `/learn/classes/${result.classId}?tab=members`,
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_ACCEPT] Notifying owner ${result.ownerId} of invite acceptance failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { class: result.learnClass } });
};

// ===========================================================================
// POST /learn/classes/invites/:inviteId/decline
// ===========================================================================
export const declineClassInviteController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const inviteId = learnIdSchema.safeParse(req.params["inviteId"]);
  if (!inviteId.success) {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "That invite is no longer available." } });
    return;
  }
  let result;
  try {
    result = await declineClassInvite(authUser.userId, inviteId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_DECLINE] User ${authUser.userId} declining invite ${inviteId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't decline that invite. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "That invite is no longer available." } });
    return;
  }
  try {
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: result.classId });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_DECLINE] Broadcasting decline to owner ${result.ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: result.ownerId,
      type: "LEARN_CLASS_INVITE_DECLINED",
      title: `Invite declined for ${result.className}`,
      body: `@${result.declinerUsername} declined your class invite.`,
      link: `/learn/classes/${result.classId}?tab=members&membersTab=pending`,
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_DECLINE] Notifying owner ${result.ownerId} of invite decline failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { declined: true } });
};

// ===========================================================================
// GET /learn/classes/join/:token
// ===========================================================================
export const previewClassJoinController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const token = learnJoinTokenSchema.safeParse(req.params["token"]);
  if (!token.success) {
    res.status(404).json({ error: { code: "JOIN_LINK_NOT_FOUND", message: "This invite link doesn't work anymore." } });
    return;
  }
  let result;
  try {
    result = await previewClassByJoinToken(authUser.userId, token.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_PREVIEW] Previewing join link for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that invite link. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "JOIN_LINK_NOT_FOUND", message: "This invite link doesn't work anymore." } });
    return;
  }
  res.status(200).json({ data: { preview: result.preview } });
};

// ===========================================================================
// POST /learn/classes/join/:token
// ===========================================================================
export const joinClassByTokenController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const token = learnJoinTokenSchema.safeParse(req.params["token"]);
  if (!token.success) {
    res.status(404).json({ error: { code: "JOIN_LINK_NOT_FOUND", message: "This invite link doesn't work anymore." } });
    return;
  }
  let result;
  try {
    result = await joinClassByToken(authUser.userId, token.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_JOIN] User ${authUser.userId} joining by link failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't join that class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "JOIN_LINK_NOT_FOUND", message: "This invite link doesn't work anymore." } });
    return;
  }
  if (result.outcome === "banned") {
    res.status(403).json({ error: { code: "BANNED_FROM_CLASS", message: "You were banned from this class." } });
    return;
  }
  if (result.outcome === "class_full") {
    res.status(409).json({ error: { code: "CLASS_FULL", message: "This class is full." } });
    return;
  }
  if (result.outcome === "already_member") {
    res.status(200).json({ data: { status: "already_member", class: result.learnClass } });
    return;
  }
  if (result.outcome === "already_requested") {
    res.status(200).json({ data: { status: "already_requested", requestId: result.requestId, classId: result.classId } });
    return;
  }
  if (result.outcome === "requested") {
    try {
      await notifyNotice({
        recipientId: result.ownerId,
        type: "LEARN_CLASS_JOIN_REQUEST",
        title: `Join request for ${result.className}`,
        body: `@${result.requesterUsername} asked to join your class.`,
        link: `/learn/classes/${result.classId}?tab=members&membersTab=pending`,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_JOIN] Notifying owner ${result.ownerId} of join request failed: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: result.classId });
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_CLASS_JOIN] Sending LEARN_SYNC to owner ${result.ownerId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
    res.status(202).json({ data: { status: "requested", requestId: result.requestId, classId: result.classId } });
    return;
  }

  try {
    if (result.joinMessage !== null) {
      await publishToRoom(result.chatRoomId, "NEW_MESSAGE", result.joinMessage);
    }
    if (result.rosterEntry !== null) {
      await publishToRoom(result.chatRoomId, "USER_JOINED", { user: result.rosterEntry });
    }
    await publishToUser(authUser.userId, result.chatRoomId, "ROOM_JOINED", {
      roomId: result.chatRoomId,
      isDirectMessage: false,
    });
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: result.classId }, authUser.userId);
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: result.classId });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_JOIN] Broadcasting join for ${authUser.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: result.ownerId,
      type: "LEARN_CLASS_MEMBER_JOINED",
      title: `New member in ${result.className}`,
      body: `@${result.memberUsername} joined via your join link.`,
      link: `/learn/classes/${result.classId}?tab=members`,
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_JOIN] Notifying owner ${result.ownerId} of link join failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { status: "joined", class: result.learnClass } });
};

// ===========================================================================
// GET /learn/classes/:classId
// ===========================================================================
export const getClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let result;
  try {
    result = await getClassDetail(authUser.userId, classId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_GET] Loading class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load that class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  res.status(200).json({ data: { class: result.learnClass } });
};

// ===========================================================================
// PATCH /learn/classes/:classId
// ===========================================================================
export const updateClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = updateClassSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateClass(authUser.userId, classId.data, {
      name: parsed.data.name,
      description: parsed.data.description,
      joinLinkRequiresApproval: parsed.data.joinLinkRequiresApproval,
      shelfWoodTone: parsed.data.shelfWoodTone,
      shelfDecoration: parsed.data.shelfDecoration,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UPDATE] Updating class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save the class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.chatChanged) {
    try {
      await publishToMembers(result.chatRoomId, "ROOM_UPDATED", { roomId: result.chatRoomId });
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_UPDATE] Broadcasting ROOM_UPDATED for ${result.chatRoomId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  try {
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_UPDATE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { class: result.learnClass } });
};

// ===========================================================================
// DELETE /learn/classes/:classId
// ===========================================================================
export const deleteClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteClass(authUser.userId, classId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DELETE] Deleting class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't delete the class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.chatRoomId !== "") {
    try {
      await publishToMembers(
        result.chatRoomId,
        "ROOM_DELETED",
        {
          roomId: result.chatRoomId,
          name: result.chatRoomName,
        },
        authUser.userId,
      );
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_DELETE] Broadcasting ROOM_DELETED for ${result.chatRoomId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/join-link
// ===========================================================================
export const updateClassJoinLinkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = classJoinLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the join link settings.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateClassJoinLink(authUser.userId, classId.data, {
      enabled: parsed.data.enabled,
      regenerate: parsed.data.regenerate,
      requiresApproval: parsed.data.requiresApproval,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_LINK] Updating join link of class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update the invite link. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  res.status(200).json({
    data: {
      joinToken: result.joinToken,
      joinLinkRequiresApproval: result.joinLinkRequiresApproval,
    },
  });
};

// ===========================================================================
// POST /learn/classes/:classId/invites
// ===========================================================================
export const inviteToClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = inviteToClassSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please enter a valid username.", parsed.error);
    return;
  }
  let result;
  try {
    result = await inviteToClass(authUser.userId, classId.data, parsed.data.username);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE] Inviting ${JSON.stringify(parsed.data.username)} to class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't send that invite. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find anyone with that username." } });
    return;
  }
  if (result.outcome === "cannot_invite") {
    res.status(403).json({ error: { code: "CANNOT_INVITE_USER", message: "You can't invite this person." } });
    return;
  }
  if (result.outcome === "banned") {
    res.status(409).json({
      error: {
        code: "USER_BANNED_FROM_CLASS",
        message: "That person is banned from this class. Unban them first to invite them.",
      },
    });
    return;
  }
  if (result.outcome === "already_member") {
    res.status(409).json({ error: { code: "ALREADY_MEMBER", message: "That person is already in this class." } });
    return;
  }
  if (result.outcome === "already_invited") {
    res.status(409).json({ error: { code: "ALREADY_INVITED", message: "You already invited that person." } });
    return;
  }
  if (result.outcome === "class_full") {
    res.status(409).json({ error: { code: "CLASS_FULL", message: "This class is full." } });
    return;
  }

  if (result.outcome === "joined") {
    try {
      if (result.joinMessage !== null) {
        await publishToRoom(result.chatRoomId, "NEW_MESSAGE", result.joinMessage);
      }
      if (result.rosterEntry !== null) {
        await publishToRoom(result.chatRoomId, "USER_JOINED", { user: result.rosterEntry });
      }
      await publishToUser(result.member.userId, result.chatRoomId, "ROOM_JOINED", {
        roomId: result.chatRoomId,
        isDirectMessage: false,
      });
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_INVITE] Broadcasting auto-approved join for ${result.member.userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await notifyNotice({
        recipientId: result.member.userId,
        type: "LEARN_CLASS_REQUEST_APPROVED",
        title: `You're in ${result.className}`,
        body: `Your request to join ${result.className} was approved.`,
        link: `/learn/classes/${classId.data}`,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_INVITE] Notifying ${result.member.userId} of approval failed: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await publishToUser(result.member.userId, "", "LEARN_SYNC", { classId: classId.data });
      await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_CLASS_INVITE] Sending LEARN_SYNC to ${result.member.userId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
    res.status(200).json({ data: { status: "joined", member: result.member } });
    return;
  }

  try {
    await notifyNotice({
      recipientId: result.invite.user.id,
      type: "LEARN_CLASS_INVITE",
      title: `Invited to ${result.className}`,
      body: `@${result.ownerUsername} invited you to join ${result.className}.`,
      link: "/learn/classes?tab=invites",
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE] Notifying ${result.invite.user.id} of invite failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.invite.user.id, "", "LEARN_SYNC", { classId: classId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE] Sending LEARN_SYNC to ${result.invite.user.id} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: { status: "invited", invite: result.invite } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/invites/:inviteId
// ===========================================================================
export const cancelClassInviteController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const inviteId = learnIdSchema.safeParse(req.params["inviteId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!inviteId.success) {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "We couldn't find that invite." } });
    return;
  }
  let result;
  try {
    result = await cancelClassInvite(authUser.userId, classId.data, inviteId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_CANCEL] Cancelling invite ${inviteId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't cancel that invite. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "invite_not_found") {
    res.status(404).json({ error: { code: "INVITE_NOT_FOUND", message: "We couldn't find that invite." } });
    return;
  }
  try {
    await publishToUser(result.invitedUserId, "", "LEARN_SYNC", { classId: classId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE_CANCEL] Sending LEARN_SYNC to ${result.invitedUserId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { cancelled: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/requests/:requestId/approve
// ===========================================================================
export const approveClassRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const requestId = learnIdSchema.safeParse(req.params["requestId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!requestId.success) {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "We couldn't find that join request." } });
    return;
  }
  let result;
  try {
    result = await approveClassJoinRequest(authUser.userId, classId.data, requestId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_APPROVE] Approving request ${requestId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't approve that request. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "request_not_found") {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "We couldn't find that join request." } });
    return;
  }
  if (result.outcome === "banned") {
    res.status(409).json({
      error: {
        code: "USER_BANNED_FROM_CLASS",
        message: "That person is banned from this class. Unban them first to approve their request.",
      },
    });
    return;
  }
  if (result.outcome === "class_full") {
    res.status(409).json({ error: { code: "CLASS_FULL", message: "This class is full." } });
    return;
  }

  try {
    if (result.joinMessage !== null) {
      await publishToRoom(result.chatRoomId, "NEW_MESSAGE", result.joinMessage);
    }
    if (result.rosterEntry !== null) {
      await publishToRoom(result.chatRoomId, "USER_JOINED", { user: result.rosterEntry });
    }
    await publishToUser(result.member.userId, result.chatRoomId, "ROOM_JOINED", {
      roomId: result.chatRoomId,
      isDirectMessage: false,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_APPROVE] Broadcasting join for ${result.member.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: result.member.userId,
      type: "LEARN_CLASS_REQUEST_APPROVED",
      title: `You're in ${result.className}`,
      body: `Your request to join ${result.className} was approved.`,
      link: `/learn/classes/${classId.data}`,
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_APPROVE] Notifying ${result.member.userId} of approval failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.member.userId, "", "LEARN_SYNC", { classId: classId.data });
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_APPROVE] Sending LEARN_SYNC to ${result.member.userId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { member: result.member } });
};

// ===========================================================================
// POST /learn/classes/:classId/requests/:requestId/decline
// ===========================================================================
export const declineClassRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const requestId = learnIdSchema.safeParse(req.params["requestId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!requestId.success) {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "We couldn't find that join request." } });
    return;
  }
  let result;
  try {
    result = await declineClassJoinRequest(authUser.userId, classId.data, requestId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_DECLINE] Declining request ${requestId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't decline that request. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "request_not_found") {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "We couldn't find that join request." } });
    return;
  }
  try {
    await notifyNotice({
      recipientId: result.requesterId,
      type: "LEARN_CLASS_REQUEST_DECLINED",
      title: `Join request declined`,
      body: `Your request to join ${result.className} wasn't approved.`,
      link: "/learn/classes",
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_DECLINE] Notifying ${result.requesterId} of decline failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.requesterId, "", "LEARN_SYNC", { classId: classId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_DECLINE] Sending LEARN_SYNC to ${result.requesterId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { declined: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/leave
// ===========================================================================
export const leaveClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let result;
  try {
    result = await leaveClass(authUser.userId, classId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_LEAVE] User ${authUser.userId} leaving class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't leave the class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "is_owner") {
    res.status(400).json({
      error: { code: "OWNER_CANNOT_LEAVE", message: "You own this class. Delete it if you want to close it." },
    });
    return;
  }
  try {
    await publishToUser(authUser.userId, result.chatRoomId, "ROOM_LEFT", { roomId: result.chatRoomId });
    await publishToRoom(result.chatRoomId, "USER_LEFT", { user: { id: authUser.userId } });
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: classId.data });
    await markOfflineInRoom(result.chatRoomId, authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_LEAVE] Broadcasting leave for ${authUser.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: result.ownerId,
      type: "LEARN_CLASS_MEMBER_LEFT",
      title: `Member left ${result.className}`,
      body: `@${result.memberUsername} left your class.`,
      link: `/learn/classes/${classId.data}?tab=members`,
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_LEAVE] Notifying owner ${result.ownerId} of leave failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { left: true } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/members/:userId
// ===========================================================================
export const removeClassMemberController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const targetUserId = learnIdSchema.safeParse(req.params["userId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!targetUserId.success) {
    res.status(404).json({ error: { code: "MEMBER_NOT_FOUND", message: "That person isn't in this class." } });
    return;
  }
  let result;
  try {
    result = await removeClassMember(authUser.userId, classId.data, targetUserId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REMOVE] Removing ${targetUserId.data} from class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove that member. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "cannot_remove_owner") {
    res.status(400).json({ error: { code: "CANNOT_REMOVE_OWNER", message: "You can't remove yourself from your own class." } });
    return;
  }
  if (result.outcome === "member_not_found") {
    res.status(404).json({ error: { code: "MEMBER_NOT_FOUND", message: "That person isn't in this class." } });
    return;
  }
  try {
    await publishToUser(targetUserId.data, result.chatRoomId, "USER_KICKED", {
      roomId: result.chatRoomId,
      reason: `Removed from class "${result.className}"`,
    });
    await publishToUser(targetUserId.data, "", "LEARN_SYNC", { classId: classId.data });
    await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    await publishToRoom(result.chatRoomId, "USER_LEFT", { user: { id: targetUserId.data } });
    await markOfflineInRoom(result.chatRoomId, targetUserId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REMOVE] Broadcasting removal of ${targetUserId.data} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await notifyNotice({
      recipientId: targetUserId.data,
      type: "LEARN_CLASS_MEMBER_KICKED",
      title: `Removed from ${result.className}`,
      body: "The class owner removed you from this class.",
      link: "/learn/classes",
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REMOVE] Notifying ${targetUserId.data} of removal failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { removed: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/bans/:userId
// ===========================================================================
export const banClassMemberController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const targetUserId = learnIdSchema.safeParse(req.params["userId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!targetUserId.success) {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }
  const parsed = banClassMemberSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the ban reason.", parsed.error);
    return;
  }

  let result;
  try {
    result = await banClassMember(authUser.userId, classId.data, targetUserId.data, parsed.data.reason);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_BAN] Banning ${targetUserId.data} from class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't ban that member. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "cannot_ban_owner") {
    res.status(400).json({ error: { code: "CANNOT_BAN_OWNER", message: "You can't ban yourself from your own class." } });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that member." } });
    return;
  }

  if (result.wasMember) {
    try {
      const banReason = parsed.data.reason.trim();
      await publishToUser(targetUserId.data, result.chatRoomId, "USER_BANNED", {
        roomId: result.chatRoomId,
        reason: banReason || `Banned from class "${result.className}"`,
      });
      await publishToRoom(result.chatRoomId, "USER_LEFT", { user: { id: targetUserId.data } });
      await markOfflineInRoom(result.chatRoomId, targetUserId.data);
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_BAN] Broadcasting ban removal of ${targetUserId.data} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  try {
    const reasonText = parsed.data.reason.trim();
    await notifyNotice({
      recipientId: targetUserId.data,
      type: "LEARN_CLASS_MEMBER_BANNED",
      title: `Banned from ${result.className}`,
      body: reasonText ? `You were banned from this class. Reason: ${reasonText}` : "You were banned from this class.",
      link: "/learn/classes",
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_BAN] Notifying ${targetUserId.data} of ban failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(targetUserId.data, "", "LEARN_SYNC", { classId: classId.data });
    if (result.chatRoomId !== "") {
      await publishToMembers(result.chatRoomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_BAN] Sending LEARN_SYNC to ${targetUserId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { ban: result.ban } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/bans/:userId
// ===========================================================================
export const unbanClassMemberController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const targetUserId = learnIdSchema.safeParse(req.params["userId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!targetUserId.success) {
    res.status(404).json({ error: { code: "BAN_NOT_FOUND", message: "That person isn't banned from this class." } });
    return;
  }

  let result;
  try {
    result = await unbanClassMember(authUser.userId, classId.data, targetUserId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UNBAN] Unbanning ${targetUserId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't unban that member. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "ban_not_found") {
    res.status(404).json({ error: { code: "BAN_NOT_FOUND", message: "That person isn't banned from this class." } });
    return;
  }
  try {
    await notifyNotice({
      recipientId: targetUserId.data,
      type: "LEARN_CLASS_MEMBER_UNBANNED",
      title: `Unbanned from ${result.className}`,
      body: "You can now be invited or rejoin this class.",
      link: "/learn/classes",
      postId: null,
      opportunityId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UNBAN] Notifying ${targetUserId.data} of unban failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(targetUserId.data, "", "LEARN_SYNC", { classId: classId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_UNBAN] Sending LEARN_SYNC to ${targetUserId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { unbanned: true } });
};

// ===========================================================================
// GET /learn/classes/:classId/history
// ===========================================================================
export const listClassHistoryController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsedQuery = classHistoryQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    validationFailed(res, "Please check the history page parameters.", parsedQuery.error);
    return;
  }

  let result;
  try {
    result = await listClassHistory(authUser.userId, classId.data, parsedQuery.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_HISTORY] Listing history of class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the class history. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  res.status(200).json({ data: { items: result.items, nextCursor: result.nextCursor } });
};

// ===========================================================================
// GET /learn/classes/:classId/documents?q=
// ===========================================================================
export const listClassDocumentsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = listClassDocumentsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  let query = "";
  if (parsed.data.q !== undefined) {
    query = parsed.data.q;
  }
  let result;
  try {
    result = await listClassDocuments(authUser.userId, classId.data, query);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOCS] Listing documents of class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the class documents. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  res.status(200).json({ data: { documents: result.documents } });
};

// ===========================================================================
// POST /learn/classes/:classId/documents
// ===========================================================================
export const uploadClassDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-upload:account:${authUser.userId}`,
      LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UPLOAD] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > LEARN_UPLOAD_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've uploaded a lot of files in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      classDocumentUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UPLOAD] Reading upload of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }
  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: "A file can be at most 25 MB." } });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "We couldn't read that upload. Please try again." } });
    return;
  }
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a file to upload." } });
    return;
  }
  const fields = uploadDocumentFieldsSchema.safeParse(req.body ?? {});
  if (!fields.success) {
    validationFailed(res, "Please check the title.", fields.error);
    return;
  }
  let title: string | null = null;
  if (fields.data.title !== undefined && fields.data.title !== "") {
    title = fields.data.title;
  }
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await uploadClassDocument(authUser.userId, classId.data, {
      buffer: file.buffer,
      originalName: originalName,
      title: title,
      coverStyle: fields.data.coverStyle,
      coverColor: fields.data.coverColor,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_UPLOAD] Uploading to class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "unsupported") {
    res.status(415).json({
      error: { code: "UNSUPPORTED_FILE", message: "You can add PDF, Word (.docx), text (.txt) and Markdown (.md) files." },
    });
    return;
  }
  if (result.outcome === "text_too_large") {
    res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: "Text and Markdown files can be at most 2 MB." } });
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  if (result.outcome === "storage_full") {
    res.status(409).json({ error: { code: "STORAGE_FULL", message: "Your library is out of space. Delete some files first." } });
    return;
  }
  if (result.outcome === "unreadable") {
    res.status(422).json({
      error: { code: "UNREADABLE_FILE", message: "We couldn't read that file. It may be damaged or locked with a password." },
    });
    return;
  }
  if (result.outcome === "too_many_pages") {
    res.status(422).json({ error: { code: "TOO_MANY_PAGES", message: "That PDF has too many pages (2,000 at most)." } });
    return;
  }
  if (result.outcome === "storage_unavailable") {
    res.status(503).json({ error: { code: "UPLOADS_DISABLED", message: "File uploads are unavailable right now." } });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({ error: { code: "UPLOAD_FAILED", message: "We couldn't store that file. Please try again." } });
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_UPLOAD] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// POST /learn/classes/:classId/notes
// ===========================================================================
export const createClassNoteController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createClassNote(authUser.userId, classId.data, {
      title: parsed.data.title,
      html: parsed.data.html,
      coverStyle: parsed.data.coverStyle,
      coverColor: parsed.data.coverColor,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_NOTE] Creating note in class ${classId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't create the note. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_NOTE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// POST /learn/classes/:classId/documents/copy
// ===========================================================================
export const copyDocumentToClassController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = copyDocumentToClassSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Pick a document from your library.", parsed.error);
    return;
  }
  let result;
  try {
    result = await copyDocumentToClass(authUser.userId, classId.data, parsed.data.documentId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_COPY] Copying document ${parsed.data.documentId} to class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't copy that document to the class. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_COPY] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// GET /learn/classes/:classId/documents/:documentId
// ===========================================================================
export const getClassDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!classId.success || !documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await getClassDocument(authUser.userId, classId.data, documentId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_GET] Reading document ${documentId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that document. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// PATCH /learn/classes/:classId/documents/:documentId
// ===========================================================================
export const updateClassDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const parsed = updateClassDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateClassDocument(authUser.userId, classId.data, documentId.data, {
      title: parsed.data.title,
      html: parsed.data.html,
      coverStyle: parsed.data.coverStyle,
      coverColor: parsed.data.coverColor,
      shelfOrder: parsed.data.shelfOrder,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_UPDATE] Updating document ${documentId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save your changes. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "not_editable") {
    res.status(409).json({
      error: { code: "NOT_EDITABLE", message: "Only notes can be edited." },
    });
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_UPDATE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// PUT /learn/classes/:classId/documents/:documentId/position
// ===========================================================================
export const reorderClassDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const parsed = reorderClassDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please pick a valid shelf slot.", parsed.error);
    return;
  }
  let result;
  try {
    result = await reorderClassDocument(authUser.userId, classId.data, documentId.data, parsed.data.shelfOrder);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_REORDER] Reordering document ${documentId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't move that book. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_REORDER] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/documents/:documentId
// ===========================================================================
export const deleteClassDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteClassDocument(authUser.userId, classId.data, documentId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_DELETE] Deleting document ${documentId.data} from class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't delete that document. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  try {
    const roomRes = await pool.query<{ id: string }>(
      `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
      [classId.data],
    );
    const roomId = roomRes.rows[0]?.id;
    if (roomId !== undefined) {
      await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data }, authUser.userId);
    }
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_DELETE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// GET /learn/classes/:classId/documents/:documentId/file
// ===========================================================================
export const classDocumentFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!classId.success || !documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await readClassDocumentFile(authUser.userId, classId.data, documentId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_FILE] Finding file of document ${documentId.data} in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(result.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + LEARN_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_FILE] Fetching ${result.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_FILE] Cloudinary answered ${upstream.status} for ${result.publicId} (requestId=${req.requestId})\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }

  let disposition = "inline";
  if (result.mimeType !== "application/pdf") {
    disposition = "attachment";
  }
  const asciiName = result.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", result.mimeType);
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const length = upstream.headers.get("content-length");
  if (length !== null) {
    res.setHeader("Content-Length", length);
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const body = Readable.fromWeb(upstream.body as WebReadableStream<Uint8Array>);
      body.on("error", reject);
      res.on("close", () => resolve());
      body.pipe(res);
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_FILE] Sending ${result.publicId} to ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.destroy();
  }
};
