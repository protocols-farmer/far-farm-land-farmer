// src/features/chat/chat.socket.ts
//
// The live chat connection: one WebSocket per browser tab, at CHAT_SOCKET_PATH.
//
// Opening it (the HTTP upgrade):
//   - the Origin must be one of ALLOWED_ORIGINS (a cookie alone would let any site
//     open a connection as the visitor: cross-site WebSocket hijacking);
//   - the access token cookie is checked exactly like requireAuth (signature, claims,
//     revocation), and the email must be verified;
//   - an expired token is accepted then closed with 4401, so the website refreshes
//     its token and reconnects; a revoked session or unverified email closes with 4403.
//
// While open:
//   - a ping every CHAT_SOCKET_HEARTBEAT_MS; a connection that didn't answer the last
//     one is dropped. Presence is refreshed at the same time;
//   - every CHAT_SOCKET_SESSION_CHECK_MS the session is checked again: revoked -> 4403,
//     token past its end -> 4401 (the website refreshes and reconnects);
//   - more than CHAT_SOCKET_MAX_FRAMES_PER_10S frames in 10 seconds -> 4429;
//   - frames are { action, roomId, payload }; answers and events are
//     { action, roomId, data, timestamp }. Problems go back as ERROR to this connection.
//
// Messages, edits, deletes, reactions, commands and moderation all come through here;
// the REST API (chat.controller.ts) does reads, uploads and room management.
import type http from "node:http";
import type { Duplex } from "node:stream";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { jwtVerify, errors as joseErrors } from "jose";
import { WebSocketServer } from "ws";
import type { WebSocket, RawData } from "ws";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import {
  ACCESS_TOKEN_SECRET,
  ALLOWED_ORIGINS,
  CHAT_MESSAGE_LIMIT_PER_ACCOUNT,
  CHAT_MESSAGE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { ACCESS_TOKEN_COOKIE, JWT_AUDIENCE, JWT_ISSUER } from "../auth/auth.types.ts";
import { ADMIN_ROLES } from "../admin/admin.types.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  connectionsByRoom,
  connectionsByUser,
  markOfflineEverywhere,
  markOfflineInRoom,
  markOnline,
  publishToMembers,
  publishToRoom,
  publishToUser,
  refreshPresence,
  sendToConnection,
} from "./chat.events.ts";
import type { ChatConnection } from "./chat.events.ts";
import {
  editMessagePayloadSchema,
  messageIdPayloadSchema,
  modActionPayloadSchema,
  reactionPayloadSchema,
  sendMessagePayloadSchema,
  slashCommandPayloadSchema,
  socketFrameSchema,
} from "./chat.schema.ts";
import { readMembership, readRoom, readRoster, setSlowMode } from "./chat.rooms.service.ts";
import {
  endCallOfConnection,
  handleCallAccept,
  handleCallDecline,
  handleCallEnd,
  handleCallInvite,
  handleCallSignal,
} from "./chat.calls.ts";
import {
  createPoll,
  deleteMessage,
  editMessage,
  moderate,
  rollDiceInRoom,
  sendMessage,
  toggleReaction,
} from "./chat.messages.service.ts";
import type { ModerationType } from "./chat.messages.service.ts";
import {
  CHAT_CLOSE_FLOOD,
  CHAT_CLOSE_SESSION_ENDED,
  CHAT_CLOSE_TOKEN_EXPIRED,
  CHAT_SOCKET_HEARTBEAT_MS,
  CHAT_SOCKET_MAX_FRAMES_PER_10S,
  CHAT_SOCKET_MAX_PAYLOAD_BYTES,
  CHAT_SOCKET_MAX_ROOMS,
  CHAT_SOCKET_PATH,
  CHAT_SOCKET_SESSION_CHECK_MS,
  CHAT_TYPING_MIN_INTERVAL_MS,
  MESSAGE_MAX_LENGTH,
  MESSAGE_PREVIEW_LENGTH,
  parseSlowMode,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_TEXT_MAX_LENGTH,
  REACTION_EMOJI_MAX_LENGTH,
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  TIMEOUT_DEFAULT_MINUTES,
  TIMEOUT_MAX_MINUTES,
  VOICE_MESSAGE_PREVIEW,
} from "./chat.types.ts";
import type { UnreadActivityEvent } from "./chat.types.ts";

const accessTokenKey = new TextEncoder().encode(ACCESS_TOKEN_SECRET);

// One emoji (with skin tones, joiners, flags, keycaps), nothing else.
const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\u20e3]+$/u;
const HAS_PICTOGRAPH = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u;

// Actions that change something, refused during maintenance (admins excepted).
const WRITE_ACTIONS = [
  "SEND_MESSAGE",
  "EDIT_MESSAGE",
  "DELETE_MESSAGE",
  "ADD_REACTION",
  "SLASH_COMMAND",
  "MOD_ACTION",
  "UNBAN_USER",
  "UNTIMEOUT_USER",
  "CALL_INVITE",
];

let socketServer: WebSocketServer | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let sessionCheckTimer: NodeJS.Timeout | null = null;

// --- Opening a connection -------------------------------------------------------------

type UpgradeVerdict =
  | { outcome: "accepted"; userId: string; username: string; sessionId: string; expiresAtMs: number; issuedAtMs: number }
  | { outcome: "token_expired" }
  | { outcome: "session_ended"; reason: string }
  | { outcome: "unavailable" };

const readCookie = (header: string | undefined, name: string): string | null => {
  if (header === undefined) {
    return null;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = part.slice(0, separator).trim();
    if (key !== name) {
      continue;
    }
    const rawValue = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch (err) {
      process.stderr.write(`[CHAT_SOCKET] A cookie couldn't be decoded: ${inspect(err, { depth: null })}\n`);
      return null;
    }
  }
  return null;
};

const checkUpgrade = async (req: http.IncomingMessage): Promise<UpgradeVerdict> => {
  const token = readCookie(req.headers.cookie, ACCESS_TOKEN_COOKIE);
  if (token === null || token === "") {
    return { outcome: "session_ended", reason: "UNAUTHENTICATED" };
  }

  let payload;
  try {
    const verified = await jwtVerify(token, accessTokenKey, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    payload = verified.payload;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) {
      return { outcome: "token_expired" };
    }
    process.stderr.write(`[CHAT_SOCKET] Rejected an invalid access token: ${inspect(err, { depth: null })}\n`);
    return { outcome: "session_ended", reason: "UNAUTHENTICATED" };
  }

  const userId = payload.sub;
  const sessionId = payload["sid"];
  const issuedAt = payload.iat;
  const expiresAt = payload.exp;
  if (
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    typeof issuedAt !== "number" ||
    typeof expiresAt !== "number"
  ) {
    process.stderr.write(`[CHAT_SOCKET] Access token with unexpected claims (sub=${String(userId)}).\n`);
    return { outcome: "session_ended", reason: "UNAUTHENTICATED" };
  }
  let issuedAtMs = issuedAt * 1000;
  const issuedAtMsClaim = payload["iat_ms"];
  if (typeof issuedAtMsClaim === "number" && Number.isFinite(issuedAtMsClaim)) {
    issuedAtMs = issuedAtMsClaim;
  }

  const revoked = await isSessionRevoked(userId, sessionId, issuedAtMs);
  if (revoked === null) {
    return { outcome: "unavailable" };
  }
  if (revoked) {
    return { outcome: "session_ended", reason: "SESSION_REVOKED" };
  }

  let userResult;
  try {
    userResult = await pool.query<{ username: string; email_verified_at: Date | null }>(
      `SELECT username, email_verified_at FROM users WHERE id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    return { outcome: "unavailable" };
  }
  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "session_ended", reason: "UNAUTHENTICATED" };
  }
  if (user.email_verified_at === null) {
    return { outcome: "session_ended", reason: "EMAIL_NOT_VERIFIED" };
  }
  return {
    outcome: "accepted",
    userId: userId,
    username: user.username,
    sessionId: sessionId,
    expiresAtMs: expiresAt * 1000,
    issuedAtMs: issuedAtMs,
  };
};

/** true = revoked, false = fine, null = Redis can't say. Same keys as requireAuth. */
const isSessionRevoked = async (userId: string, sessionId: string, issuedAtMs: number): Promise<boolean | null> => {
  let values: (string | null)[];
  try {
    values = await redis.getMany([
      `${REDIS_KEY_PREFIX}revoked:sid:${sessionId}`,
      `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
    ]);
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] Revocation check unavailable for user ${userId}, session ${sessionId}: ${inspect(err, { depth: null })}\n`,
    );
    return null;
  }
  const sessionRevoked = values[0];
  if (sessionRevoked !== null && sessionRevoked !== undefined) {
    return true;
  }
  const userRevokedBefore = values[1];
  if (userRevokedBefore !== null && userRevokedBefore !== undefined) {
    let revokedBeforeMs = parseInt(userRevokedBefore, 10);
    if (!Number.isNaN(revokedBeforeMs) && revokedBeforeMs < 1000000000000) {
      revokedBeforeMs = revokedBeforeMs * 1000;
    }
    if (!Number.isNaN(revokedBeforeMs) && issuedAtMs < revokedBeforeMs) {
      return true;
    }
  }
  return false;
};

const refuseUpgrade = (socket: Duplex, status: number, text: string): void => {
  try {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] Answering a refused upgrade failed: ${inspect(err, { depth: null })}\n`);
  }
  socket.destroy();
};

const handleUpgrade = async (req: http.IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
  const server = socketServer;
  if (server === null) {
    refuseUpgrade(socket, 503, "Service Unavailable");
    return;
  }
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] Unreadable upgrade URL: ${inspect(err, { depth: null })}\n`);
  }
  if (pathname !== CHAT_SOCKET_PATH) {
    refuseUpgrade(socket, 404, "Not Found");
    return;
  }
  const origin = req.headers.origin;
  if (origin === undefined || !ALLOWED_ORIGINS.includes(origin)) {
    process.stderr.write(`[CHAT_SOCKET] Refused a connection from origin ${String(origin)}.\n`);
    refuseUpgrade(socket, 403, "Forbidden");
    return;
  }

  let verdict: UpgradeVerdict;
  try {
    verdict = await checkUpgrade(req);
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] Checking a new connection failed: ${inspect(err, { depth: null })}\n`);
    verdict = { outcome: "unavailable" };
  }

  // Accept the upgrade in every case, so the browser sees WHY it is closed (a refused
  // upgrade only shows as 1006): it refreshes on 4401 and gives up on 4403.
  server.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    if (verdict.outcome === "token_expired") {
      ws.close(CHAT_CLOSE_TOKEN_EXPIRED, "ACCESS_TOKEN_EXPIRED");
      return;
    }
    if (verdict.outcome === "session_ended") {
      ws.close(CHAT_CLOSE_SESSION_ENDED, verdict.reason);
      return;
    }
    if (verdict.outcome === "unavailable") {
      // 1013 = try again later.
      ws.close(1013, "SERVICE_UNAVAILABLE");
      return;
    }
    openConnection(ws, verdict);
  });
};

// --- Connection lifecycle -------------------------------------------------------------

/** Which rooms this person is in: they get those rooms' unread updates. */
const loadMemberRooms = async (connection: ChatConnection, isInitial = false): Promise<void> => {
  let result;
  try {
    result = await pool.query<{ room_id: string }>(`SELECT room_id FROM chat_members WHERE user_id = $1`, [
      connection.userId,
    ]);
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] Loading the rooms of user ${connection.userId} for connection ${connection.id} failed: ${inspect(err, { depth: null })}\n`,
    );
    return;
  }
  const rooms = new Set<string>();
  for (const row of result.rows) {
    rooms.add(row.room_id);
  }
  if (isInitial) {
    // Preserve any ROOM_JOINED added while the initial query was in flight.
    for (const joinedRoomId of connection.memberRooms) {
      rooms.add(joinedRoomId);
    }
  } else {
    // Evict any subscribed room the member is no longer in (safety net if a ROOM_LEFT pub/sub event was missed).
    for (const subscribedRoomId of [...connection.rooms]) {
      if (!rooms.has(subscribedRoomId)) {
        connection.rooms.delete(subscribedRoomId);
        const roomConnections = connectionsByRoom.get(subscribedRoomId);
        if (roomConnections !== undefined) {
          roomConnections.delete(connection);
          if (roomConnections.size === 0) {
            connectionsByRoom.delete(subscribedRoomId);
          }
        }
      }
    }
  }
  connection.memberRooms = rooms;
};

const openConnection = (
  ws: WebSocket,
  verdict: { userId: string; username: string; sessionId: string; expiresAtMs: number; issuedAtMs: number },
): void => {
  let connectionId = "";
  try {
    connectionId = randomUUID();
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] Generating connection id for user ${verdict.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    ws.close(1011, "Internal error");
    return;
  }
  const connection: ChatConnection = {
    id: connectionId,
    userId: verdict.userId,
    username: verdict.username,
    sessionId: verdict.sessionId,
    tokenExpiresAtMs: verdict.expiresAtMs,
    tokenIssuedAtMs: verdict.issuedAtMs,
    socket: ws,
    rooms: new Set<string>(),
    memberRooms: new Set<string>(),
    isAlive: true,
    framesInWindow: 0,
    windowStartedAtMs: Date.now(),
    lastTypingAtMs: new Map<string, number>(),
    frameQueue: Promise.resolve(),
  };
  let userConnections = connectionsByUser.get(connection.userId);
  if (userConnections === undefined) {
    userConnections = new Set<ChatConnection>();
    connectionsByUser.set(connection.userId, userConnections);
  }
  userConnections.add(connection);
  void markOnline(null, connection.userId);
  void loadMemberRooms(connection, true);

  ws.on("pong", () => {
    connection.isAlive = true;
  });
  // One frame at a time per connection, in arrival order.
  ws.on("message", (raw: RawData, isBinary: boolean) => {
    connection.frameQueue = connection.frameQueue.then(async () => {
      try {
        await handleFrame(connection, raw, isBinary);
      } catch (err) {
        process.stderr.write(
          `[CHAT_SOCKET] A frame from connection ${connection.id} of user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`,
        );
      }
    });
  });
  ws.on("close", () => {
    void closeConnection(connection).catch((err: unknown) => {
      process.stderr.write(
        `[CHAT_SOCKET] Closing connection ${connection.id} of user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  });
  ws.on("error", (err: unknown) => {
    process.stderr.write(
      `[CHAT_SOCKET] Connection ${connection.id} of user ${connection.userId} errored: ${inspect(err, { depth: null })}\n`,
    );
  });
};

/** Does this person still have the room open in another tab on this server copy? */
const hasOtherConnectionInRoom = (connection: ChatConnection, roomId: string): boolean => {
  const userConnections = connectionsByUser.get(connection.userId);
  if (userConnections === undefined) {
    return false;
  }
  for (const other of userConnections) {
    if (other !== connection && other.rooms.has(roomId)) {
      return true;
    }
  }
  return false;
};

const leaveRoomOnConnection = async (connection: ChatConnection, roomId: string): Promise<void> => {
  connection.rooms.delete(roomId);
  const roomConnections = connectionsByRoom.get(roomId);
  if (roomConnections !== undefined) {
    roomConnections.delete(connection);
    if (roomConnections.size === 0) {
      connectionsByRoom.delete(roomId);
    }
  }
  if (!hasOtherConnectionInRoom(connection, roomId)) {
    await markOfflineInRoom(roomId, connection.userId);
    await publishToRoom(roomId, "PRESENCE_UPDATE", { user: { id: connection.userId }, status: "OFFLINE" }, connection.userId);
  }
};

const closeConnection = async (connection: ChatConnection): Promise<void> => {
  // The tab in a call closed: the call ends for both.
  try {
    await endCallOfConnection(connection);
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] Ending the call of connection ${connection.id} of user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  const rooms = [...connection.rooms];
  for (const roomId of rooms) {
    try {
      await leaveRoomOnConnection(connection, roomId);
    } catch (err) {
      process.stderr.write(
        `[CHAT_SOCKET] Cleaning up room ${roomId} for connection ${connection.id} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  const userConnections = connectionsByUser.get(connection.userId);
  if (userConnections !== undefined) {
    userConnections.delete(connection);
    if (userConnections.size === 0) {
      connectionsByUser.delete(connection.userId);
      await markOfflineEverywhere(connection.userId);
    }
  }
};

const sendError = (connection: ChatConnection, roomId: string, message: string): void => {
  sendToConnection(connection, roomId, "ERROR", { message: message });
};

// --- Frames ---------------------------------------------------------------------------

const handleFrame = async (connection: ChatConnection, raw: RawData, isBinary: boolean): Promise<void> => {
  // Already closing (flood, expired token): frames still in flight are dropped.
  if (connection.socket.readyState !== 1) {
    return;
  }
  // Flood guard: a fixed 10-second window per connection.
  const now = Date.now();
  if (now - connection.windowStartedAtMs >= 10_000) {
    connection.windowStartedAtMs = now;
    connection.framesInWindow = 0;
  }
  connection.framesInWindow = connection.framesInWindow + 1;
  if (connection.framesInWindow > CHAT_SOCKET_MAX_FRAMES_PER_10S) {
    process.stderr.write(`[CHAT_SOCKET] Closing connection ${connection.id} of user ${connection.userId}: too many frames.\n`);
    connection.socket.close(CHAT_CLOSE_FLOOD, "TOO_MANY_MESSAGES");
    return;
  }
  // The token ran out: no more actions until the website reconnects with a fresh one.
  if (now >= connection.tokenExpiresAtMs) {
    connection.socket.close(CHAT_CLOSE_TOKEN_EXPIRED, "ACCESS_TOKEN_EXPIRED");
    return;
  }
  if (isBinary) {
    sendError(connection, "", "That message couldn't be read.");
    return;
  }

  let json: unknown;
  try {
    json = JSON.parse(raw.toString());
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] A frame from user ${connection.userId} isn't JSON: ${inspect(err, { depth: null })}\n`);
    sendError(connection, "", "That message couldn't be read.");
    return;
  }
  const frame = socketFrameSchema.safeParse(json);
  if (!frame.success) {
    sendError(connection, "", "That message couldn't be read.");
    return;
  }
  const action = frame.data.action;
  const roomId = frame.data.roomId;
  const payload = frame.data.payload ?? {};

  if (WRITE_ACTIONS.includes(action)) {
    const blocked = await isBlockedByMaintenance(connection.userId);
    if (blocked === null) {
      sendError(connection, roomId, "This is temporarily unavailable. Please try again in a minute.");
      return;
    }
    if (blocked) {
      sendError(connection, roomId, "Far Farm Land is under maintenance: changes are paused for now.");
      return;
    }
  }

  try {
    if (action === "SUBSCRIBE_ROOM") {
      await subscribeRoom(connection, roomId);
      return;
    }
    if (action === "UNSUBSCRIBE_ROOM") {
      if (connection.rooms.has(roomId)) {
        await leaveRoomOnConnection(connection, roomId);
      }
      return;
    }
    if (action === "PRESENCE_UPDATE") {
      return;
    }
    if (action === "TYPING") {
      await relayTyping(connection, roomId);
      return;
    }
    if (action === "SEND_MESSAGE") {
      await handleSendMessage(connection, roomId, payload);
      return;
    }
    if (action === "EDIT_MESSAGE") {
      await handleEditMessage(connection, roomId, payload);
      return;
    }
    if (action === "DELETE_MESSAGE") {
      await handleDeleteMessage(connection, roomId, payload);
      return;
    }
    if (action === "ADD_REACTION") {
      await handleReaction(connection, roomId, payload);
      return;
    }
    if (action === "SLASH_COMMAND") {
      await handleSlashCommand(connection, roomId, payload);
      return;
    }
    if (action === "CALL_INVITE") {
      await handleCallInvite(connection, roomId, payload);
      return;
    }
    if (action === "CALL_ACCEPT") {
      await handleCallAccept(connection, roomId, payload);
      return;
    }
    if (action === "CALL_DECLINE") {
      await handleCallDecline(connection, roomId, payload);
      return;
    }
    if (action === "CALL_END") {
      await handleCallEnd(connection, roomId, payload);
      return;
    }
    if (action === "CALL_SIGNAL") {
      await handleCallSignal(connection, roomId, payload);
      return;
    }
    if (action === "MOD_ACTION" || action === "UNBAN_USER" || action === "UNTIMEOUT_USER") {
      await handleModAction(connection, roomId, action, payload);
      return;
    }
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] ${action} in room ${roomId} by user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    sendError(connection, roomId, "Something went wrong on our side. Please try again.");
  }
};

/** true = refused, false = fine, null = can't tell (refused too). */
const isBlockedByMaintenance = async (userId: string): Promise<boolean | null> => {
  let result;
  try {
    result = await pool.query<{ maintenance_enabled: boolean; role: UserRole }>(
      `SELECT s.maintenance_enabled, u.role
         FROM site_settings s, users u
        WHERE s.singleton AND u.id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_SOCKET] Reading the maintenance switch failed: ${inspect(err, { depth: null })}\n`);
    return null;
  }
  const row = result.rows[0];
  if (row === undefined || !row.maintenance_enabled) {
    return false;
  }
  return !ADMIN_ROLES.includes(row.role);
};

const subscribeRoom = async (connection: ChatConnection, roomId: string): Promise<void> => {
  const room = await readRoom(roomId);
  const membership = await readMembership(roomId, connection.userId);
  if (room === null || membership === null) {
    sendError(connection, roomId, "Join the room first.");
    return;
  }
  if (!connection.rooms.has(roomId)) {
    if (connection.rooms.size >= CHAT_SOCKET_MAX_ROOMS) {
      sendError(connection, roomId, "Too many rooms open at once. Close one and try again.");
      return;
    }
    connection.rooms.add(roomId);
    connection.memberRooms.add(roomId);
    let roomConnections = connectionsByRoom.get(roomId);
    if (roomConnections === undefined) {
      roomConnections = new Set<ChatConnection>();
      connectionsByRoom.set(roomId, roomConnections);
    }
    roomConnections.add(connection);
  }
  const isNew = await markOnline(roomId, connection.userId);
  const roster = await readRoster(roomId);
  sendToConnection(connection, roomId, "INITIAL_ROSTER", roster);
  if (isNew) {
    await publishToRoom(roomId, "PRESENCE_UPDATE", { user: { id: connection.userId }, status: "ONLINE" }, connection.userId);
  }
};

const relayTyping = async (connection: ChatConnection, roomId: string): Promise<void> => {
  if (!connection.rooms.has(roomId)) {
    return;
  }
  const now = Date.now();
  const last = connection.lastTypingAtMs.get(roomId) ?? 0;
  if (now - last < CHAT_TYPING_MIN_INTERVAL_MS) {
    return;
  }
  connection.lastTypingAtMs.set(roomId, now);
  await publishToRoom(roomId, "TYPING", { userId: connection.userId, username: connection.username }, connection.userId);
};

/** The per-account message limit (messages, edits, reactions, commands). false = over it (already answered). */
const withinMessageLimit = async (connection: ChatConnection, roomId: string): Promise<boolean> => {
  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-message:account:${connection.userId}`,
      CHAT_MESSAGE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_SOCKET] Message rate limit unavailable for user ${connection.userId}: ${inspect(err, { depth: null })}\n`,
    );
    sendError(connection, roomId, "This is temporarily unavailable. Please try again in a minute.");
    return false;
  }
  if (limit.count > CHAT_MESSAGE_LIMIT_PER_ACCOUNT) {
    sendError(connection, roomId, `You're sending messages too fast. Try again in ${limit.ttlSeconds}s.`);
    return false;
  }
  return true;
};

const handleSendMessage = async (connection: ChatConnection, roomId: string, payload: Record<string, unknown>): Promise<void> => {
  const parsed = sendMessagePayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That message couldn't be sent.");
    return;
  }
  const content = parsed.data.content.trim();
  const attachmentIds: string[] = [];
  for (const attachment of parsed.data.attachments) {
    if (!attachmentIds.includes(attachment.id)) {
      attachmentIds.push(attachment.id);
    }
  }
  if (content === "" && attachmentIds.length === 0) {
    return;
  }
  if (content.length > MESSAGE_MAX_LENGTH) {
    sendError(connection, roomId, `Messages can be at most ${MESSAGE_MAX_LENGTH} characters.`);
    return;
  }
  if (!(await withinMessageLimit(connection, roomId))) {
    return;
  }
  const result = await sendMessage(connection.userId, roomId, {
    content: content,
    replyToId: parsed.data.replyToId ?? null,
    attachmentIds: attachmentIds,
  });
  if (result.outcome === "not_member") {
    sendError(connection, roomId, "Join the room first.");
    return;
  }
  if (result.outcome === "timed_out") {
    sendError(connection, roomId, "You're timed out for a bit.");
    return;
  }
  if (result.outcome === "slow_mode") {
    sendError(connection, roomId, `Slow mode is on: wait ${result.waitSeconds}s before sending again.`);
    return;
  }
  if (result.outcome === "not_friends") {
    sendError(connection, roomId, "You can only send direct messages to friends.");
    return;
  }
  if (result.outcome === "reply_not_found") {
    sendError(connection, roomId, "The message you replied to doesn't exist any more.");
    return;
  }
  if (result.outcome === "attachments_unavailable") {
    sendError(connection, roomId, "Some files couldn't be attached. Upload them again.");
    return;
  }
  if (result.outcome === "voice_not_alone") {
    sendError(connection, roomId, "A voice message is sent on its own, without text or other files.");
    return;
  }
  await publishToRoom(roomId, "NEW_MESSAGE", result.message);

  // Every member (other tabs and other rooms included): unread counts and the DM list.
  let isVoice = false;
  for (const attachment of result.message.attachments) {
    if (attachment.voiceDurationMs !== null) {
      isVoice = true;
    }
  }
  let preview = result.message.content.replace(/\s+/g, " ").trim();
  if (isVoice) {
    preview = VOICE_MESSAGE_PREVIEW;
  }
  if (preview.length > MESSAGE_PREVIEW_LENGTH) {
    preview = `${preview.slice(0, MESSAGE_PREVIEW_LENGTH - 1)}…`;
  }
  const activity: UnreadActivityEvent = {
    roomId: roomId,
    isDirectMessage: result.isDirectMessage,
    messageId: result.message.id,
    senderId: connection.userId,
    senderUsername: connection.username,
    preview: preview,
    hasAttachments: result.message.attachments.length > 0,
    isVoice: isVoice,
    call: null,
    mentionedUserIds: result.message.mentionedUserIds,
    mentionsEveryone: result.message.mentionsEveryone,
    createdAt: result.message.createdAt,
  };
  await publishToMembers(roomId, "UNREAD_ACTIVITY", activity);
};

const handleEditMessage = async (connection: ChatConnection, roomId: string, payload: Record<string, unknown>): Promise<void> => {
  const parsed = editMessagePayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That edit couldn't be saved.");
    return;
  }
  const content = parsed.data.newContent.trim();
  if (content === "") {
    sendError(connection, roomId, "A message can't be empty. Delete it instead.");
    return;
  }
  if (content.length > MESSAGE_MAX_LENGTH) {
    sendError(connection, roomId, `Messages can be at most ${MESSAGE_MAX_LENGTH} characters.`);
    return;
  }
  if (!(await withinMessageLimit(connection, roomId))) {
    return;
  }
  const result = await editMessage(connection.userId, roomId, parsed.data.messageId, content);
  if (result.outcome === "timed_out") {
    sendError(connection, roomId, "You're timed out for a bit.");
    return;
  }
  if (result.outcome === "not_editable") {
    sendError(connection, roomId, "You can only edit your own messages.");
    return;
  }
  await publishToRoom(roomId, "MESSAGE_EDITED", {
    messageId: result.messageId,
    content: result.content,
    updatedAt: result.updatedAt,
  });
};

const handleDeleteMessage = async (connection: ChatConnection, roomId: string, payload: Record<string, unknown>): Promise<void> => {
  const parsed = messageIdPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That message couldn't be deleted.");
    return;
  }
  const result = await deleteMessage(connection.userId, roomId, parsed.data.messageId);
  if (result.outcome === "message_not_found") {
    return;
  }
  if (result.outcome === "timed_out") {
    sendError(connection, roomId, "You're timed out for a bit.");
    return;
  }
  if (result.outcome === "not_allowed") {
    sendError(connection, roomId, "You can't delete that message.");
    return;
  }
  await publishToRoom(roomId, "MESSAGE_DELETED", { messageId: result.messageId });
};

const handleReaction = async (connection: ChatConnection, roomId: string, payload: Record<string, unknown>): Promise<void> => {
  const parsed = reactionPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That reaction couldn't be saved.");
    return;
  }
  const emoji = parsed.data.emoji;
  if (emoji.length > REACTION_EMOJI_MAX_LENGTH || !EMOJI_ONLY.test(emoji) || !HAS_PICTOGRAPH.test(emoji)) {
    sendError(connection, roomId, "React with an emoji.");
    return;
  }
  if (!(await withinMessageLimit(connection, roomId))) {
    return;
  }
  const result = await toggleReaction(connection.userId, roomId, parsed.data.messageId, emoji);
  if (result.outcome === "message_not_found") {
    return;
  }
  if (result.outcome === "timed_out") {
    sendError(connection, roomId, "You're timed out for a bit.");
    return;
  }
  if (result.outcome === "too_many_reactions") {
    sendError(connection, roomId, "This message has too many different reactions already.");
    return;
  }
  await publishToRoom(roomId, "REACTION_UPDATED", { messageId: result.messageId, reactions: result.reactions });
};

/** /kick jonas "spamming links": the text inside the quotes, or what's wrong. */
const parseQuotedReason = (text: string, example: string): { reason: string | null; error: string | null } => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return { reason: null, error: `Add a reason in double quotes: ${example}` };
  }
  if (!trimmed.startsWith('"')) {
    return { reason: null, error: `Put the reason in double quotes: ${example}` };
  }
  const closing = trimmed.indexOf('"', 1);
  if (closing === -1) {
    return { reason: null, error: 'Close the reason with a second ".' };
  }
  if (trimmed.slice(closing + 1).trim() !== "") {
    return { reason: null, error: "Nothing can come after the reason's closing quote." };
  }
  const reason = trimmed.slice(1, closing).trim();
  if (reason.length < REASON_MIN_LENGTH) {
    return { reason: null, error: `The reason needs at least ${REASON_MIN_LENGTH} characters.` };
  }
  if (reason.length > REASON_MAX_LENGTH) {
    return { reason: null, error: `The reason can be at most ${REASON_MAX_LENGTH} characters.` };
  }
  return { reason: reason, error: null };
};

const handleSlashCommand = async (connection: ChatConnection, roomId: string, payload: Record<string, unknown>): Promise<void> => {
  const parsed = slashCommandPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That command couldn't be read.");
    return;
  }
  const command = parsed.data.command.toLowerCase();
  const args = parsed.data.args;

  if (command === "dice") {
    if (!(await withinMessageLimit(connection, roomId))) {
      return;
    }
    const result = await rollDiceInRoom(connection.userId, connection.username, roomId);
    if (result.outcome === "not_member") {
      sendError(connection, roomId, "Join the room first.");
      return;
    }
    if (result.outcome === "timed_out") {
      sendError(connection, roomId, "You're timed out for a bit.");
      return;
    }
    if (result.outcome === "slow_mode") {
      sendError(connection, roomId, `Slow mode is on: wait ${result.waitSeconds}s before sending again.`);
      return;
    }
    if (result.outcome === "not_friends") {
      sendError(connection, roomId, "You can only send direct messages to friends.");
      return;
    }
    await publishToRoom(roomId, "SYSTEM_ALERT", result.message);
    return;
  }

  if (command === "poll") {
    const parts: string[] = [];
    for (const part of args.split("|")) {
      const trimmed = part.trim();
      if (trimmed !== "") {
        parts.push(trimmed);
      }
    }
    const question = parts[0];
    const options = parts.slice(1);
    if (question === undefined || options.length < POLL_MIN_OPTIONS) {
      sendError(connection, roomId, "Use /poll Question | Option 1 | Option 2");
      return;
    }
    if (options.length > POLL_MAX_OPTIONS) {
      sendError(connection, roomId, `A poll can have at most ${POLL_MAX_OPTIONS} options.`);
      return;
    }
    for (const text of parts) {
      if (text.length > POLL_TEXT_MAX_LENGTH) {
        sendError(connection, roomId, `Each part of a poll can be at most ${POLL_TEXT_MAX_LENGTH} characters.`);
        return;
      }
    }
    if (!(await withinMessageLimit(connection, roomId))) {
      return;
    }
    const result = await createPoll(connection.userId, roomId, question, options);
    if (result.outcome === "not_member") {
      sendError(connection, roomId, "Join the room first.");
      return;
    }
    if (result.outcome === "timed_out") {
      sendError(connection, roomId, "You're timed out for a bit.");
      return;
    }
    if (result.outcome === "slow_mode") {
      sendError(connection, roomId, `Slow mode is on: wait ${result.waitSeconds}s before sending again.`);
      return;
    }
    if (result.outcome === "not_friends") {
      sendError(connection, roomId, "You can only send direct messages to friends.");
      return;
    }
    await publishToRoom(roomId, "NEW_MESSAGE", result.message);
    let pollPreview = `Poll: ${question}`;
    if (pollPreview.length > MESSAGE_PREVIEW_LENGTH) {
      pollPreview = `${pollPreview.slice(0, MESSAGE_PREVIEW_LENGTH - 1)}…`;
    }
    const pollActivity: UnreadActivityEvent = {
      roomId: roomId,
      isDirectMessage: result.isDirectMessage,
      messageId: result.message.id,
      senderId: connection.userId,
      senderUsername: connection.username,
      preview: pollPreview,
      hasAttachments: false,
      isVoice: false,
      call: null,
      mentionedUserIds: [],
      mentionsEveryone: false,
      createdAt: result.message.createdAt,
    };
    await publishToMembers(roomId, "UNREAD_ACTIVITY", pollActivity);
    return;
  }

  if (command === "slowmode") {
    const seconds = parseSlowMode(args);
    if (seconds === null) {
      sendError(connection, roomId, "Use /slowmode off, 5s, 10s, 30s, 1m or 5m.");
      return;
    }
    const result = await setSlowMode(connection.userId, roomId, seconds);
    if (result.outcome === "room_not_found") {
      sendError(connection, roomId, "We couldn't find that room.");
      return;
    }
    if (result.outcome === "not_owner") {
      sendError(connection, roomId, "Only the room's owner can change slow mode.");
      return;
    }
    if (result.outcome === "changed") {
      if (result.announcement !== null) {
        await publishToRoom(roomId, "SYSTEM_ALERT", result.announcement);
      }
      await publishToRoom(roomId, "ROOM_UPDATED", { slowModeDelay: result.seconds });
    }
    return;
  }

  if (command === "timeout" || command === "untimeout" || command === "kick" || command === "ban" || command === "unban") {
    const words = args.trim().split(/\s+/);
    const rawName = words.shift() ?? "";
    const name = rawName.replace(/^@/, "");
    if (name === "") {
      sendError(connection, roomId, `Use /${command} username`);
      return;
    }
    let minutes = TIMEOUT_DEFAULT_MINUTES;
    if (command === "timeout" && /^\d+$/.test(words[0] ?? "")) {
      minutes = Number(words.shift());
    }
    let reason = "";
    if (command === "timeout" || command === "kick" || command === "ban") {
      const reasonResult = parseQuotedReason(words.join(" "), `/${command} ${name} "reason"`);
      if (reasonResult.error !== null) {
        sendError(connection, roomId, reasonResult.error);
        return;
      }
      reason = reasonResult.reason ?? "";
    }
    let type: ModerationType = "TIMEOUT";
    if (command === "untimeout") {
      type = "UNTIMEOUT";
    } else if (command === "kick") {
      type = "KICK";
    } else if (command === "ban") {
      type = "BAN";
    } else if (command === "unban") {
      type = "UNBAN";
    }
    await runModeration(connection, roomId, { targetId: null, targetUsername: name, type: type, reason: reason, minutes: minutes });
    return;
  }

  sendError(connection, roomId, `Command "/${command}" not found.`);
};

const handleModAction = async (
  connection: ChatConnection,
  roomId: string,
  action: "MOD_ACTION" | "UNBAN_USER" | "UNTIMEOUT_USER",
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = modActionPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    sendError(connection, roomId, "That action couldn't be read.");
    return;
  }
  let type: ModerationType;
  if (parsed.data.actionType !== undefined) {
    type = parsed.data.actionType;
  } else if (action === "UNBAN_USER") {
    type = "UNBAN";
  } else if (action === "UNTIMEOUT_USER") {
    type = "UNTIMEOUT";
  } else {
    sendError(connection, roomId, "Pick what to do.");
    return;
  }
  const reason = parsed.data.reason.trim();
  if (type === "TIMEOUT" || type === "KICK" || type === "BAN") {
    if (reason.length < REASON_MIN_LENGTH) {
      sendError(connection, roomId, `The reason needs at least ${REASON_MIN_LENGTH} characters.`);
      return;
    }
  }
  if (reason.length > REASON_MAX_LENGTH) {
    sendError(connection, roomId, `The reason can be at most ${REASON_MAX_LENGTH} characters.`);
    return;
  }
  const minutes = parsed.data.durationMinutes ?? parsed.data.duration ?? TIMEOUT_DEFAULT_MINUTES;
  await runModeration(connection, roomId, {
    targetId: parsed.data.targetUserId,
    targetUsername: null,
    type: type,
    reason: reason,
    minutes: minutes,
  });
};

const runModeration = async (
  connection: ChatConnection,
  roomId: string,
  input: { targetId: string | null; targetUsername: string | null; type: ModerationType; reason: string; minutes: number },
): Promise<void> => {
  if (input.type === "TIMEOUT" && (input.minutes < 1 || input.minutes > TIMEOUT_MAX_MINUTES)) {
    sendError(connection, roomId, `A timeout lasts 1 to ${TIMEOUT_MAX_MINUTES} minutes (30 days).`);
    return;
  }
  const result = await moderate({
    actorId: connection.userId,
    roomId: roomId,
    targetId: input.targetId,
    targetUsername: input.targetUsername,
    type: input.type,
    reason: input.reason,
    minutes: input.minutes,
  });
  if (result.outcome === "room_not_found") {
    sendError(connection, roomId, "Moderation isn't available here.");
    return;
  }
  if (result.outcome === "is_class_room") {
    sendError(connection, roomId, "Remove members from the class page instead.");
    return;
  }
  if (result.outcome === "not_allowed") {
    sendError(connection, roomId, "Your role in this room can't do that.");
    return;
  }
  if (result.outcome === "cannot_moderate_self") {
    sendError(connection, roomId, "You can't moderate yourself.");
    return;
  }
  if (result.outcome === "user_not_found") {
    sendError(connection, roomId, `No user called ${input.targetUsername ?? "that"} here.`);
    return;
  }
  if (result.outcome === "not_member") {
    sendError(connection, roomId, "That person isn't in this room.");
    return;
  }
  if (result.outcome === "cannot_act_on_member") {
    if (result.isOwner) {
      sendError(connection, roomId, `${result.targetUsername} owns this room.`);
      return;
    }
    sendError(connection, roomId, `You can't moderate ${result.targetUsername}.`);
    return;
  }
  if (result.outcome === "not_timed_out") {
    sendError(connection, roomId, `${result.targetUsername} isn't timed out.`);
    return;
  }
  if (result.outcome === "not_banned") {
    sendError(connection, roomId, `${result.targetUsername} isn't banned.`);
    return;
  }
  if (result.outcome === "already_banned") {
    sendError(connection, roomId, `${result.targetUsername} is already banned.`);
    return;
  }

  if (result.type === "TIMEOUT" || result.type === "UNTIMEOUT") {
    let mutedUntil: string | null = null;
    if (result.mutedUntil !== null) {
      mutedUntil = result.mutedUntil.toISOString();
    }
    await publishToRoom(roomId, "USER_MUTED", { userId: result.targetId, isMutedUntil: mutedUntil });
  }
  if (result.type === "KICK" || result.type === "BAN") {
    // Their tabs leave the room (and show why); the others see them go.
    let event: "USER_KICKED" | "USER_BANNED" = "USER_KICKED";
    if (result.type === "BAN") {
      event = "USER_BANNED";
    }
    await publishToUser(result.targetId, roomId, event, { roomId: roomId, reason: input.reason });
    await publishToRoom(roomId, "USER_LEFT", { user: { id: result.targetId } });
    await markOfflineInRoom(roomId, result.targetId);
  }
  if (result.type === "UNBAN") {
    await publishToRoom(roomId, "ROSTER_UPDATED", { userId: result.targetId });
  }
  await publishToRoom(roomId, "SYSTEM_ALERT", result.announcement);
};

// --- Timers ---------------------------------------------------------------------------

const runHeartbeat = async (): Promise<void> => {
  for (const userConnections of connectionsByUser.values()) {
    for (const connection of userConnections) {
      if (!connection.isAlive) {
        connection.socket.terminate();
        continue;
      }
      connection.isAlive = false;
      try {
        connection.socket.ping();
      } catch (err) {
        process.stderr.write(`[CHAT_SOCKET] Pinging connection ${connection.id} failed: ${inspect(err, { depth: null })}\n`);
      }
    }
  }
  await refreshPresence();
};

const runSessionCheck = async (): Promise<void> => {
  const now = Date.now();
  for (const userConnections of connectionsByUser.values()) {
    for (const connection of userConnections) {
      if (now >= connection.tokenExpiresAtMs) {
        connection.socket.close(CHAT_CLOSE_TOKEN_EXPIRED, "ACCESS_TOKEN_EXPIRED");
        continue;
      }
      const revoked = await isSessionRevoked(connection.userId, connection.sessionId, connection.tokenIssuedAtMs);
      if (revoked === true) {
        connection.socket.close(CHAT_CLOSE_SESSION_ENDED, "SESSION_REVOKED");
        continue;
      }
      // Catches anything a missed event left out of date.
      await loadMemberRooms(connection);
    }
  }
};

// --- Start and stop -------------------------------------------------------------------

export const attachChatSocket = (server: http.Server): void => {
  socketServer = new WebSocketServer({
    noServer: true,
    maxPayload: CHAT_SOCKET_MAX_PAYLOAD_BYTES,
    // Compression costs memory per connection and enables CRIME-style tricks; chat
    // frames are tiny anyway.
    perMessageDeflate: false,
  });
  server.on("upgrade", (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", (err: unknown) => {
      process.stderr.write(`[CHAT_SOCKET] Upgrade socket errored: ${inspect(err, { depth: null })}\n`);
    });
    void handleUpgrade(req, socket, head).catch((err: unknown) => {
      process.stderr.write(`[CHAT_SOCKET] Upgrade failed: ${inspect(err, { depth: null })}\n`);
      if (!socket.destroyed) {
        socket.destroy();
      }
    });
  });

  heartbeatTimer = setInterval(() => {
    void runHeartbeat().catch((err: unknown) => {
      process.stderr.write(`[CHAT_SOCKET] Heartbeat failed: ${inspect(err, { depth: null })}\n`);
    });
  }, CHAT_SOCKET_HEARTBEAT_MS);
  heartbeatTimer.unref();

  sessionCheckTimer = setInterval(() => {
    void runSessionCheck().catch((err: unknown) => {
      process.stderr.write(`[CHAT_SOCKET] Session check failed: ${inspect(err, { depth: null })}\n`);
    });
  }, CHAT_SOCKET_SESSION_CHECK_MS);
  sessionCheckTimer.unref();
};

/** On shutdown: tell every browser to reconnect (1012 = service restart). */
export const closeChatSocket = async (): Promise<void> => {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
  }
  if (sessionCheckTimer !== null) {
    clearInterval(sessionCheckTimer);
  }
  for (const userConnections of connectionsByUser.values()) {
    for (const connection of userConnections) {
      connection.socket.close(1012, "SERVER_RESTARTING");
    }
  }
  const server = socketServer;
  if (server === null) {
    return;
  }
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
};
