// src/features/friends/friends.controller.ts
//
// HTTP layer of friends (all requireAuth; changes also requireVerifiedEmail):
//   GET    /friends                        every friend (direct message pages)
//   GET    /friends/pending                requests waiting, both directions
//   GET    /friends/list                   friends, A-Z, searchable, paged
//   GET    /friends/requests/received      requests to me, paged
//   GET    /friends/requests/sent          requests by me, paged
//   GET    /friends/blocked                people I blocked, paged
//   GET    /friends/block                  people I blocked, all
//   POST   /friends/request                ask someone   (FRIEND_REQUEST rate limit)
//   POST   /friends/accept/:requestId      accept (opens the direct message room)
//   POST   /friends/reject/:requestId      refuse
//   DELETE /friends/requests/:requestId    cancel a request I sent
//   DELETE /friends/:userId                stop being friends
//   POST   /friends/block                  block someone
//   DELETE /friends/block/:userId          unblock
//
// Both people's open chat tabs hear about every change over the live connection.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  FRIEND_REQUEST_LIMIT_PER_ACCOUNT,
  FRIEND_REQUEST_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { publishToUser } from "../chat/chat.events.ts";
import { friendsIdSchema, friendsListQuerySchema, targetUserBodySchema } from "./friends.schema.ts";
import {
  acceptFriendRequest,
  blockUser,
  dropFriendRequest,
  listAllBlocked,
  listAllFriends,
  listBlockedPage,
  listFriendsPage,
  listPendingRequests,
  listRequestsPage,
  removeFriend,
  sendFriendRequest,
  unblockUser,
} from "./friends.service.ts";

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

// ===========================================================================
// GET /friends
// ===========================================================================
export const listAllFriendsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const friends = await listAllFriends(authUser.userId);
    res.status(200).json({ data: friends });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_ALL] Listing friends of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your friends. Please try again.");
  }
};

// ===========================================================================
// GET /friends/pending
// ===========================================================================
export const listPendingController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const pending = await listPendingRequests(authUser.userId);
    res.status(200).json({ data: pending });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_PENDING] Listing requests of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your friend requests. Please try again.");
  }
};

// ===========================================================================
// GET /friends/list, /friends/requests/received, /friends/requests/sent, /friends/blocked
// ===========================================================================
export const listFriendsPageController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = friendsListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "That search isn't valid.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  const likeQuery = (parsed.data.q ?? "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const page = await listFriendsPage(authUser.userId, likeQuery, parsed.data.cursor ?? null, parsed.data.limit);
    res.status(200).json({ data: page.items, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_LIST] Listing friends of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your friends. Please try again.");
  }
};

export const listReceivedRequestsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = friendsListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "That search isn't valid.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  const likeQuery = (parsed.data.q ?? "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const page = await listRequestsPage(authUser.userId, "received", likeQuery, parsed.data.cursor ?? null, parsed.data.limit);
    res.status(200).json({ data: page.items, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_RECEIVED] Listing requests to ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your friend requests. Please try again.");
  }
};

export const listSentRequestsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = friendsListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "That search isn't valid.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  const likeQuery = (parsed.data.q ?? "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const page = await listRequestsPage(authUser.userId, "sent", likeQuery, parsed.data.cursor ?? null, parsed.data.limit);
    res.status(200).json({ data: page.items, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_SENT] Listing requests by ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load your friend requests. Please try again.");
  }
};

export const listBlockedPageController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = friendsListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "That search isn't valid.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  const likeQuery = (parsed.data.q ?? "").toLowerCase().replace(/[\\%_]/g, "\\$&");
  try {
    const page = await listBlockedPage(authUser.userId, likeQuery, parsed.data.cursor ?? null, parsed.data.limit);
    res.status(200).json({ data: page.items, nextCursor: page.nextCursor });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_BLOCKED] Listing people blocked by ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the people you blocked. Please try again.");
  }
};

// ===========================================================================
// GET /friends/block
// ===========================================================================
export const listAllBlockedController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  try {
    const blocked = await listAllBlocked(authUser.userId);
    res.status(200).json({ data: blocked });
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_BLOCKED_ALL] Listing people blocked by ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the people you blocked. Please try again.");
  }
};

// ===========================================================================
// POST /friends/request
// ===========================================================================
export const sendFriendRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = targetUserBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "Pick someone to add.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:friend-request:account:${authUser.userId}`,
      FRIEND_REQUEST_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_REQUEST] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > FRIEND_REQUEST_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've sent a lot of friend requests in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await sendFriendRequest(authUser.userId, parsed.data.targetUserId);
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_REQUEST] ${authUser.userId} asking ${parsed.data.targetUserId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't send the friend request. Please try again.");
    return;
  }

  if (result.outcome === "cannot_add_self") {
    res.status(400).json({ error: { code: "CANNOT_ADD_SELF", message: "You can't add yourself." } });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." } });
    return;
  }
  if (result.outcome === "blocked") {
    // Same answer whoever blocked whom: a block is never revealed.
    res.status(403).json({ error: { code: "CANNOT_ADD", message: "You can't send a friend request to this person." } });
    return;
  }
  if (result.outcome === "already_friends") {
    res.status(409).json({ error: { code: "ALREADY_FRIENDS", message: "You're already friends." } });
    return;
  }
  if (result.outcome === "already_pending") {
    res.status(409).json({ error: { code: "REQUEST_PENDING", message: "A request is already waiting." } });
    return;
  }

  await publishToUser(result.friendship.addresseeId, "", "NEW_FRIEND_REQUEST", result.friendship);
  await publishToUser(result.friendship.requesterId, "", "NEW_FRIEND_REQUEST", result.friendship);
  res.status(201).json({ data: result.friendship });
};

// ===========================================================================
// POST /friends/accept/:requestId
// ===========================================================================
export const acceptFriendRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = friendsIdSchema.safeParse(req.params["requestId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  let result;
  try {
    result = await acceptFriendRequest(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_ACCEPT] ${authUser.userId} accepting ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't accept the request. Please try again.");
    return;
  }
  if (result.outcome === "request_not_found") {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  // Each of the two gets the other as their new friend.
  await publishToUser(result.friendship.requesterId, "", "FRIEND_REQUEST_ACCEPTED", result.requesterItem);
  await publishToUser(result.friendship.addresseeId, "", "FRIEND_REQUEST_ACCEPTED", result.addresseeItem);
  // Their tabs start getting the new conversation's unread updates.
  await publishToUser(result.friendship.requesterId, result.dmRoomId, "ROOM_JOINED", {
    roomId: result.dmRoomId,
    isDirectMessage: true,
  });
  await publishToUser(result.friendship.addresseeId, result.dmRoomId, "ROOM_JOINED", {
    roomId: result.dmRoomId,
    isDirectMessage: true,
  });
  res.status(200).json({ data: result.friendship });
};

// ===========================================================================
// POST /friends/reject/:requestId   and   DELETE /friends/requests/:requestId
// ===========================================================================
export const rejectFriendRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = friendsIdSchema.safeParse(req.params["requestId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  let result;
  try {
    result = await dropFriendRequest(authUser.userId, parsedId.data, "addressee");
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_REJECT] ${authUser.userId} refusing ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't refuse the request. Please try again.");
    return;
  }
  if (result.outcome === "request_not_found") {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  await publishToUser(result.requesterId, "", "FRIEND_REQUEST_REJECTED", { requestId: parsedId.data });
  await publishToUser(result.addresseeId, "", "FRIEND_REQUEST_REJECTED", { requestId: parsedId.data });
  res.status(200).json({ data: null });
};

export const cancelFriendRequestController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = friendsIdSchema.safeParse(req.params["requestId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  let result;
  try {
    result = await dropFriendRequest(authUser.userId, parsedId.data, "requester");
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_CANCEL] ${authUser.userId} cancelling ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't cancel the request. Please try again.");
    return;
  }
  if (result.outcome === "request_not_found") {
    res.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "That friend request doesn't exist any more." } });
    return;
  }
  await publishToUser(result.requesterId, "", "FRIEND_REQUEST_REJECTED", { requestId: parsedId.data });
  await publishToUser(result.addresseeId, "", "FRIEND_REQUEST_REJECTED", { requestId: parsedId.data });
  res.status(200).json({ data: null });
};

// ===========================================================================
// DELETE /friends/:userId
// ===========================================================================
export const removeFriendController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = friendsIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(404).json({ error: { code: "NOT_FRIENDS", message: "You're not friends with this person." } });
    return;
  }
  let result;
  try {
    result = await removeFriend(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_REMOVE] ${authUser.userId} removing ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove this friend. Please try again.");
    return;
  }
  if (result.outcome === "not_friends") {
    res.status(404).json({ error: { code: "NOT_FRIENDS", message: "You're not friends with this person." } });
    return;
  }
  // Each side removes the other from their list.
  await publishToUser(authUser.userId, "", "FRIEND_REMOVED", { removedByUserId: parsedId.data, friendshipId: result.friendshipId });
  await publishToUser(parsedId.data, "", "FRIEND_REMOVED", { removedByUserId: authUser.userId, friendshipId: result.friendshipId });
  res.status(200).json({ data: null });
};

// ===========================================================================
// POST /friends/block   and   DELETE /friends/block/:userId
// ===========================================================================
export const blockUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = targetUserBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_FAILED", message: "Pick someone to block.", fields: z.flattenError(parsed.error).fieldErrors },
    });
    return;
  }
  const targetId = parsed.data.targetUserId;
  let result;
  try {
    result = await blockUser(authUser.userId, targetId);
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_BLOCK] ${authUser.userId} blocking ${targetId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't block this person. Please try again.");
    return;
  }
  if (result.outcome === "cannot_block_self") {
    res.status(400).json({ error: { code: "CANNOT_BLOCK_SELF", message: "You can't block yourself." } });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(404).json({ error: { code: "USER_NOT_FOUND", message: "We couldn't find that person." } });
    return;
  }
  if (result.removedFriendshipId !== null) {
    if (result.wasAccepted) {
      await publishToUser(authUser.userId, "", "FRIEND_REMOVED", { removedByUserId: targetId, friendshipId: result.removedFriendshipId });
      await publishToUser(targetId, "", "FRIEND_REMOVED", { removedByUserId: authUser.userId, friendshipId: result.removedFriendshipId });
    } else {
      await publishToUser(authUser.userId, "", "FRIEND_REQUEST_REJECTED", { requestId: result.removedFriendshipId });
      await publishToUser(targetId, "", "FRIEND_REQUEST_REJECTED", { requestId: result.removedFriendshipId });
    }
  }
  res.status(200).json({ data: null });
};

export const unblockUserController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsedId = friendsIdSchema.safeParse(req.params["userId"]);
  if (!parsedId.success) {
    res.status(200).json({ data: null });
    return;
  }
  try {
    await unblockUser(authUser.userId, parsedId.data);
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_UNBLOCK] ${authUser.userId} unblocking ${parsedId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't unblock this person. Please try again.");
    return;
  }
  res.status(200).json({ data: null });
};
