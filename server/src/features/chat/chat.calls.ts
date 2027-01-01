// src/features/chat/chat.calls.ts
//
// Voice and video calls between two friends, in their direct message room. The server
// only rings, answers and passes the setup along; the sound and picture go straight
// from one browser to the other, or through Cloudflare's TURN relay when the networks
// in between don't allow a direct connection (the browser decides, relay last).
//
//   CALL_INVITE   caller   -> the caller's tab gets CALL_RINGING; every tab of the friend
//                             gets CALL_INCOMING. Unanswered after 45 s = missed.
//   CALL_ACCEPT   friend   -> both get CALL_ACCEPTED (the friend's other tabs stop ringing).
//   CALL_SIGNAL   either   -> passed to the other person (offer, answer, mic/camera state).
//   CALL_DECLINE  friend   -> CALL_ENDED (declined).
//   CALL_END      either   -> CALL_ENDED (hung up, or cancelled while ringing).
//   Closing the tab that is in the call ends it too.
//
// The call lives in Redis (shared by every server copy), with a "busy" key per person so
// nobody is in two calls. Each call becomes a call message in the conversation (its
// length, or missed / declined), shown in the Chats list; a missed one counts as unread.
import { inspect } from "node:util";
import { randomUUID } from "node:crypto";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import {
  CALL_LIMIT_PER_ACCOUNT,
  CALL_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  TURN_ENABLED,
  TURN_KEY_API_TOKEN,
  TURN_KEY_ID,
} from "../../config/env.ts";
import { publishToMembers, publishToRoom, publishToUser, readOnlineUsers, sendToConnection } from "./chat.events.ts";
import type { ChatConnection } from "./chat.events.ts";
import { readMessageViews } from "./chat.rooms.service.ts";
import type { UnreadActivityEvent } from "./chat.types.ts";
import { callIdPayloadSchema, callInvitePayloadSchema, callSignalPayloadSchema } from "./chat.schema.ts";

/** How long a call rings before it counts as missed. */
export const CALL_RING_SECONDS = 45;
/** The longest call: the relay passwords and the call's records last this long. */
export const CALL_MAX_SECONDS = 6 * 60 * 60;
/** Cloudflare's free STUN: finds each browser's public address. Unlimited, no key. */
const FREE_STUN_SERVERS = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443"] }];

type CallKind = "audio" | "video";

type CallState = {
  callId: string;
  roomId: string;
  kind: CallKind;
  status: "ringing" | "active";
  callerId: string;
  calleeId: string;
  /** The tab that started the call, and the tab that answered it. */
  callerConnectionId: string;
  calleeConnectionId: string | null;
  createdAtMs: number;
  answeredAtMs: number | null;
};

type EndReason = "hung_up" | "cancelled" | "declined" | "missed" | "unavailable" | "disconnected";

const callKey = (callId: string): string => `${REDIS_KEY_PREFIX}chat:call:${callId}`;
const busyKey = (userId: string): string => `${REDIS_KEY_PREFIX}chat:call:busy:${userId}`;
const acceptedKey = (callId: string): string => `${REDIS_KEY_PREFIX}chat:call:${callId}:accepted`;
const endedKey = (callId: string): string => `${REDIS_KEY_PREFIX}chat:call:${callId}:ended`;

const parseCall = (raw: string | null): CallState | null => {
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as CallState;
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] A stored call isn't JSON: ${inspect(err, { depth: null })}\n`);
    return null;
  }
};

const callError = (connection: ChatConnection, roomId: string, message: string): void => {
  sendToConnection(connection, roomId, "ERROR", { message: message });
};

const formatLength = (totalSeconds: number): string => {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

// ===========================================================================
// GET /chat/calls/ice-servers
// ===========================================================================
export type IceServer = { urls: string[]; username?: string; credential?: string };

export type IceServersResult =
  | { outcome: "ok"; iceServers: IceServer[]; relay: boolean }
  | { outcome: "rate_limited"; retryAfterSeconds: number }
  | { outcome: "service_unavailable" }
  | { outcome: "relay_unavailable" };

/**
 * Where the browser may route a call: STUN (direct connections) and, with a Cloudflare
 * key, the TURN relay with a password that lasts as long as the longest call.
 */
export const createIceServers = async (userId: string): Promise<IceServersResult> => {
  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-call:account:${userId}`,
      CALL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Rate limit check for ICE servers (user ${userId}) failed: ${inspect(err, { depth: null })}\n`);
    return { outcome: "service_unavailable" };
  }
  if (limit.count > CALL_LIMIT_PER_ACCOUNT * 2) {
    return { outcome: "rate_limited", retryAfterSeconds: limit.ttlSeconds };
  }
  if (!TURN_ENABLED) {
    return { outcome: "ok", iceServers: FREE_STUN_SERVERS, relay: false };
  }

  let response: Response;
  try {
    response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${TURN_KEY_API_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ ttl: CALL_MAX_SECONDS }),
        signal: AbortSignal.timeout(8000),
      },
    );
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Asking Cloudflare for relay passwords for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    return { outcome: "relay_unavailable" };
  }
  if (!response.ok) {
    let body = "";
    try {
      body = (await response.text()).slice(0, 500);
    } catch (err) {
      body = `(unreadable: ${inspect(err, { depth: null })})`;
    }
    process.stderr.write(`[CHAT_CALL] Cloudflare refused relay passwords for user ${userId}: ${response.status} ${body}\n`);
    return { outcome: "relay_unavailable" };
  }
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Cloudflare's relay answer isn't JSON: ${inspect(err, { depth: null })}\n`);
    return { outcome: "relay_unavailable" };
  }
  const iceServers: IceServer[] = [];
  const list: unknown = typeof parsed === "object" && parsed !== null && "iceServers" in parsed ? parsed.iceServers : null;
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (typeof entry !== "object" || entry === null || !("urls" in entry)) {
        continue;
      }
      const rawUrls: unknown = entry.urls;
      const urls: string[] = [];
      if (typeof rawUrls === "string") {
        urls.push(rawUrls);
      } else if (Array.isArray(rawUrls)) {
        for (const url of rawUrls) {
          // Browsers refuse port 53 (DNS) for calls and log errors; it's never needed.
          if (typeof url === "string" && !/:53(\?|$)/.test(url)) {
            urls.push(url);
          }
        }
      }
      if (urls.length === 0) {
        continue;
      }
      const server: IceServer = { urls: urls };
      if ("username" in entry && typeof entry.username === "string") {
        server.username = entry.username;
      }
      if ("credential" in entry && typeof entry.credential === "string") {
        server.credential = entry.credential;
      }
      iceServers.push(server);
    }
  }
  if (iceServers.length === 0) {
    process.stderr.write(`[CHAT_CALL] Cloudflare's relay answer had no servers for user ${userId}.\n`);
    return { outcome: "relay_unavailable" };
  }
  return { outcome: "ok", iceServers: iceServers, relay: true };
};

// ===========================================================================
// Ending a call (every way it ends)
// ===========================================================================
/**
 * Ends the call once (whoever takes it out of Redis first ends it), tells both people,
 * frees them, and writes the line in the conversation.
 */
const endCall = async (callId: string, reason: EndReason, endedByUserId: string | null): Promise<void> => {
  // Mark ended before removing the call record so a racing CALL_ACCEPT can never
  // resurrect a cancelled or timed-out call for CALL_MAX_SECONDS.
  try {
    await redis.setWithExpiry(endedKey(callId), "1", 60);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Marking call ${callId} ended failed: ${inspect(err, { depth: null })}\n`);
  }
  let call: CallState | null;
  try {
    call = parseCall(await redis.getAndDelete(callKey(callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Ending call ${callId} (${reason}) failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (call === null) {
    return;
  }
  try {
    await redis.del(acceptedKey(callId));
    // Only their own busy marks: a newer call may already have replaced one.
    for (const userId of [call.callerId, call.calleeId]) {
      if ((await redis.get(busyKey(userId))) === callId) {
        await redis.del(busyKey(userId));
      }
    }
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Freeing the people of call ${callId} failed: ${inspect(err, { depth: null })}\n`);
  }

  let finalReason: EndReason = reason;
  let lengthSeconds = 0;
  if (call.status === "active" && call.answeredAtMs !== null) {
    lengthSeconds = Math.max(0, Math.round((Date.now() - call.answeredAtMs) / 1000));
    finalReason = reason === "disconnected" ? "disconnected" : "hung_up";
  }
  const ended = {
    callId: callId,
    reason: finalReason,
    endedByUserId: endedByUserId,
    lengthSeconds: lengthSeconds,
  };
  try {
    await publishToUser(call.callerId, call.roomId, "CALL_ENDED", ended);
    await publishToUser(call.calleeId, call.roomId, "CALL_ENDED", ended);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Publishing CALL_ENDED for call ${callId} failed: ${inspect(err, { depth: null })}\n`);
  }

  // The call becomes a message in the conversation, from the caller: the Chats list
  // shows it, and a missed call counts as unread for the friend.
  const kindWord = call.kind === "video" ? "Video" : "Voice";
  let outcome: "completed" | "missed" | "declined" = "missed";
  let line = `Missed ${kindWord.toLowerCase()} call`;
  if (call.status === "active") {
    outcome = "completed";
    line = `${kindWord} call · ${formatLength(lengthSeconds)}`;
  } else if (finalReason === "declined") {
    outcome = "declined";
    line = `${kindWord} call declined`;
  }
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content, call_kind, call_outcome, call_length_seconds)
       VALUES ($1, $2, 'CALL', $3, $4, $5, $6)
       RETURNING id`,
      [call.roomId, call.callerId, line, call.kind, outcome, lengthSeconds],
    );
    const messageId = inserted.rows[0]?.id;
    if (messageId === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    const views = await readMessageViews([messageId]);
    const message = views.get(messageId);
    if (message === undefined) {
      throw new Error(`call message ${messageId} vanished right after it was written`);
    }
    await publishToRoom(call.roomId, "NEW_MESSAGE", message);
    let callerUsername = "";
    if (message.sender !== null) {
      callerUsername = message.sender.username;
    }
    const activity: UnreadActivityEvent = {
      roomId: call.roomId,
      isDirectMessage: true,
      messageId: messageId,
      senderId: call.callerId,
      senderUsername: callerUsername,
      preview: line,
      hasAttachments: false,
      isVoice: false,
      call: message.call,
      mentionedUserIds: [],
      mentionsEveryone: false,
      createdAt: message.createdAt,
    };
    await publishToMembers(call.roomId, "UNREAD_ACTIVITY", activity);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Writing the message for call ${callId} in room ${call.roomId} failed: ${inspect(err, { depth: null })}\n`);
  }
};

// ===========================================================================
// CALL_INVITE
// ===========================================================================
export const handleCallInvite = async (
  connection: ChatConnection,
  roomId: string,
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = callInvitePayloadSchema.safeParse(payload);
  if (!parsed.success) {
    callError(connection, roomId, "That call couldn't be started.");
    return;
  }
  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:chat-call:account:${connection.userId}`,
      CALL_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Rate limit check for user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`);
    callError(connection, roomId, "This is temporarily unavailable. Please try again in a minute.");
    return;
  }
  if (limit.count > CALL_LIMIT_PER_ACCOUNT * 2) {
    callError(connection, roomId, "You've started a lot of calls in a short time. Please try again later.");
    return;
  }

  // A direct message room of two friends, neither blocking the other.
  let peerResult;
  try {
    peerResult = await pool.query<{ id: string; username: string; avatar_url: string | null }>(
      `SELECT u.id, me_user.username, me_user.avatar_url
         FROM chat_rooms r
         JOIN chat_members me ON me.room_id = r.id AND me.user_id = $2
         JOIN chat_members other ON other.room_id = r.id AND other.user_id <> $2
         JOIN users u ON u.id = other.user_id
         JOIN users me_user ON me_user.id = $2
         JOIN friendships f
           ON f.status = 'ACCEPTED'
          AND LEAST(f.requester_id, f.addressee_id) = LEAST($2::uuid, other.user_id)
          AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($2::uuid, other.user_id)
        WHERE r.id = $1 AND r.is_direct_message
          AND NOT EXISTS (
            SELECT 1 FROM user_blocks b
             WHERE (b.blocker_id = $2 AND b.blocked_id = other.user_id)
                OR (b.blocker_id = other.user_id AND b.blocked_id = $2)
          )`,
      [roomId, connection.userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Checking the call from user ${connection.userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const peer = peerResult.rows[0];
  if (peer === undefined) {
    callError(connection, roomId, "You can only call your friends, from your conversation with them.");
    return;
  }

  let callId = "";
  try {
    callId = randomUUID();
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Generating call id for user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const call: CallState = {
    callId: callId,
    roomId: roomId,
    kind: parsed.data.kind,
    status: "ringing",
    callerId: connection.userId,
    calleeId: peer.id,
    callerConnectionId: connection.id,
    calleeConnectionId: null,
    createdAtMs: Date.now(),
    answeredAtMs: null,
  };
  // Nobody is in two calls: the caller first, then the friend.
  const ringTtl = CALL_RING_SECONDS + 15;
  let callerLocked = false;
  let calleeLocked = false;
  try {
    callerLocked = await redis.setIfNotExistsWithExpiry(busyKey(connection.userId), callId, ringTtl);
    if (!callerLocked) {
      callError(connection, roomId, "You're already in a call.");
      return;
    }
    calleeLocked = await redis.setIfNotExistsWithExpiry(busyKey(peer.id), callId, ringTtl);
    if (!calleeLocked) {
      await redis.del(busyKey(connection.userId));
      sendToConnection(connection, roomId, "CALL_ENDED", {
        callId: callId,
        reason: "busy",
        endedByUserId: null,
        lengthSeconds: 0,
      });
      return;
    }
    await redis.setWithExpiry(callKey(callId), JSON.stringify(call), ringTtl);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Starting call ${callId} in Redis failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const ringing = { callId: callId, roomId: roomId, kind: call.kind, peerId: peer.id };
  sendToConnection(connection, roomId, "CALL_RINGING", ringing);

  // Not on the site at all: nothing can ring, so it's missed at once.
  let online: Set<string>;
  try {
    online = await readOnlineUsers([peer.id]);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Checking presence of callee ${peer.id} for call ${callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (!online.has(peer.id)) {
    try {
      await endCall(callId, "unavailable", null);
    } catch (err) {
      process.stderr.write(`[CHAT_CALL] Ending unavailable call ${callId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    return;
  }
  try {
    await publishToUser(peer.id, roomId, "CALL_INCOMING", {
      callId: callId,
      roomId: roomId,
      kind: call.kind,
      caller: { id: connection.userId, username: peer.username, profileImage: peer.avatar_url },
    });
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Sending CALL_INCOMING for call ${callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  // Still ringing after 45 s: missed. (If this server copy stops meanwhile, the Redis
  // records run out by themselves a little later.)
  setTimeout(() => {
    void (async () => {
      try {
        const current = parseCall(await redis.get(callKey(callId)));
        if (current !== null && current.status === "ringing") {
          await endCall(callId, "missed", null);
        }
      } catch (err) {
        process.stderr.write(`[CHAT_CALL] The ring timeout of call ${callId} failed: ${inspect(err, { depth: null })}\n`);
      }
    })();
  }, CALL_RING_SECONDS * 1000).unref();
};

// ===========================================================================
// CALL_ACCEPT, CALL_DECLINE, CALL_END
// ===========================================================================
export const handleCallAccept = async (
  connection: ChatConnection,
  roomId: string,
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = callIdPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    callError(connection, roomId, "That call couldn't be answered.");
    return;
  }
  const callId = parsed.data.callId;
  let call: CallState | null;
  try {
    call = parseCall(await redis.get(callKey(callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Reading call ${callId} on accept failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (call === null || call.calleeId !== connection.userId) {
    sendToConnection(connection, roomId, "CALL_ENDED", { callId: callId, reason: "missed", endedByUserId: null, lengthSeconds: 0 });
    return;
  }
  // Answered in one tab only: the first one wins.
  let wonAccept = false;
  if (call.status === "ringing") {
    try {
      wonAccept = await redis.setIfNotExistsWithExpiry(acceptedKey(callId), connection.id, CALL_MAX_SECONDS);
    } catch (err) {
      process.stderr.write(`[CHAT_CALL] Claiming accept lock for call ${callId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }
  if (call.status !== "ringing" || !wonAccept) {
    sendToConnection(connection, call.roomId, "CALL_ENDED", {
      callId: callId,
      reason: "answered_elsewhere",
      endedByUserId: null,
      lengthSeconds: 0,
    });
    return;
  }

  // Re-verify the call wasn't cancelled or timed out while we claimed the accept lock.
  let stillRinging: CallState | null;
  let alreadyEnded: string | null;
  try {
    stillRinging = parseCall(await redis.get(callKey(callId)));
    alreadyEnded = await redis.get(endedKey(callId));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Re-checking call ${callId} on accept failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (stillRinging === null || stillRinging.status !== "ringing" || alreadyEnded !== null) {
    try {
      await redis.del(acceptedKey(callId));
    } catch (err) {
      process.stderr.write(`[CHAT_CALL] Cleaning accept lock for ended call ${callId} failed: ${inspect(err, { depth: null })}\n`);
    }
    sendToConnection(connection, call.roomId, "CALL_ENDED", { callId: callId, reason: "missed", endedByUserId: null, lengthSeconds: 0 });
    return;
  }

  const active: CallState = {
    ...stillRinging,
    status: "active",
    calleeConnectionId: connection.id,
    answeredAtMs: Date.now(),
  };
  try {
    await redis.setWithExpiry(callKey(callId), JSON.stringify(active), CALL_MAX_SECONDS);
    await redis.setWithExpiry(busyKey(call.callerId), callId, CALL_MAX_SECONDS);
    await redis.setWithExpiry(busyKey(call.calleeId), callId, CALL_MAX_SECONDS);
    // Final fence: if endCall started after our check and before setWithExpiry, undo the resurrection.
    if ((await redis.get(endedKey(callId))) !== null) {
      await redis.del(callKey(callId));
      await redis.del(acceptedKey(callId));
      for (const userId of [call.callerId, call.calleeId]) {
        if ((await redis.get(busyKey(userId))) === callId) {
          await redis.del(busyKey(userId));
        }
      }
      sendToConnection(connection, call.roomId, "CALL_ENDED", { callId: callId, reason: "missed", endedByUserId: null, lengthSeconds: 0 });
      return;
    }
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Activating call ${callId} in Redis failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const accepted = {
    callId: callId,
    roomId: call.roomId,
    kind: call.kind,
    answeredByTabId: parsed.data.tabId ?? null,
  };
  try {
    await publishToUser(call.callerId, call.roomId, "CALL_ACCEPTED", accepted);
    await publishToUser(call.calleeId, call.roomId, "CALL_ACCEPTED", accepted);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Publishing CALL_ACCEPTED for call ${callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

export const handleCallDecline = async (
  connection: ChatConnection,
  roomId: string,
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = callIdPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return;
  }
  let call: CallState | null;
  try {
    call = parseCall(await redis.get(callKey(parsed.data.callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Reading call ${parsed.data.callId} on decline failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (call === null || call.calleeId !== connection.userId || call.status !== "ringing") {
    return;
  }
  try {
    await endCall(call.callId, "declined", connection.userId);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Declining call ${call.callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  void roomId;
};

export const handleCallEnd = async (
  connection: ChatConnection,
  roomId: string,
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = callIdPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return;
  }
  let call: CallState | null;
  try {
    call = parseCall(await redis.get(callKey(parsed.data.callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Reading call ${parsed.data.callId} on end failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (call === null || (call.callerId !== connection.userId && call.calleeId !== connection.userId)) {
    return;
  }
  // The caller hanging up before an answer cancels it (a missed call for the friend).
  const reason: EndReason = call.status === "ringing" ? "cancelled" : "hung_up";
  try {
    await endCall(call.callId, reason, connection.userId);
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Ending call ${call.callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  void roomId;
};

// ===========================================================================
// CALL_SIGNAL
// ===========================================================================
export const handleCallSignal = async (
  connection: ChatConnection,
  roomId: string,
  payload: Record<string, unknown>,
): Promise<void> => {
  const parsed = callSignalPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    callError(connection, roomId, "The call couldn't be set up.");
    return;
  }
  let call: CallState | null;
  try {
    call = parseCall(await redis.get(callKey(parsed.data.callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Reading call ${parsed.data.callId} for signal failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  // Only between the two tabs in the call, once it was answered.
  if (call === null || call.status !== "active") {
    return;
  }
  let otherUserId: string;
  if (call.callerId === connection.userId && call.callerConnectionId === connection.id) {
    otherUserId = call.calleeId;
  } else if (call.calleeId === connection.userId && call.calleeConnectionId === connection.id) {
    otherUserId = call.callerId;
  } else {
    return;
  }
  try {
    await publishToUser(otherUserId, call.roomId, "CALL_SIGNAL", { callId: call.callId, signal: parsed.data.signal });
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Relaying CALL_SIGNAL for call ${call.callId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

// ===========================================================================
// A tab closed
// ===========================================================================
/** The tab in a call (or ringing out) closed: the call ends. */
export const endCallOfConnection = async (connection: ChatConnection): Promise<void> => {
  let callId: string | null;
  try {
    callId = await redis.get(busyKey(connection.userId));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Checking active call for closing connection ${connection.id} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (callId === null) {
    return;
  }
  let call: CallState | null;
  try {
    call = parseCall(await redis.get(callKey(callId)));
  } catch (err) {
    process.stderr.write(`[CHAT_CALL] Reading call ${callId} for closing connection ${connection.id} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (call === null) {
    return;
  }
  const isCallerTab = call.callerId === connection.userId && call.callerConnectionId === connection.id;
  const isCalleeTab = call.calleeId === connection.userId && call.calleeConnectionId === connection.id;
  if (isCallerTab || isCalleeTab) {
    try {
      await endCall(callId, call.status === "ringing" ? "cancelled" : "disconnected", connection.userId);
    } catch (err) {
      process.stderr.write(`[CHAT_CALL] Ending call ${callId} after tab close failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }
};
