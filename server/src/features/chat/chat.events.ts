// src/features/chat/chat.events.ts
//
// Getting live chat events to the right people, whichever server copy they are
// connected to.
//
//   publishToRoom / publishToUser  -> PUBLISH one JSON event on one Redis channel.
//   every server copy SUBSCRIBEs   -> delivers the event to ITS OWN open connections:
//                                     the ones following the room, or the user's.
//
// If Redis can't take the event, it is still delivered to this copy's connections
// (logged), so a single server keeps working while Redis is down.
//
// Who is online also lives in Redis, as sorted sets whose scores are expiry times:
//   chat:online:room:<roomId>  people with the room open right now
//   chat:online:users          people with the chat open anywhere (friends lists)
// Each copy refreshes its own people every heartbeat; an entry nobody refreshes
// (a server that crashed) falls out after CHAT_PRESENCE_TTL_MS.
//
// This needs a real Redis connection (publish/subscribe can't go over Upstash's REST
// API): CHAT_REDIS_URL is the local Redis in development/test and Upstash's rediss://
// address in production (config/env.ts).
import { inspect } from "node:util";
import { Redis as IORedis } from "ioredis";
import type { WebSocket } from "ws";
import { CHAT_REDIS_URL, REDIS_KEY_PREFIX } from "../../config/env.ts";
import { CHAT_PRESENCE_TTL_MS } from "./chat.types.ts";
import type { WsServerAction } from "./chat.types.ts";

/** One open live connection on this server copy. */
export type ChatConnection = {
  id: string;
  userId: string;
  username: string;
  sessionId: string;
  /** Unix ms: the access token's end. The connection is closed then (4401). */
  tokenExpiresAtMs: number;
  /** Unix ms the token was issued, for the logout-everywhere check. */
  tokenIssuedAtMs: number;
  socket: WebSocket;
  /** Rooms this connection has open (SUBSCRIBE). */
  rooms: Set<string>;
  /** Rooms this person is a member of: who gets the unread updates. Loaded when the
   *  connection opens, kept up to date by ROOM_JOINED / leaving events, and reloaded
   *  with the session check every minute. */
  memberRooms: Set<string>;
  isAlive: boolean;
  /** Frames received in the current 10-second window (flood guard). */
  framesInWindow: number;
  windowStartedAtMs: number;
  /** roomId -> unix ms of the last "typing" relayed. */
  lastTypingAtMs: Map<string, number>;
  /** The frames still being handled, in order: one tab's actions never overtake each
   *  other (three quick messages are saved, and shown, in the order they were sent). */
  frameQueue: Promise<void>;
};

type ChatEvent = {
  /** room: connections with the room open. user: every connection of one person.
   *  members: every connection of the room's members (unread counts, room deleted). */
  target: "room" | "user" | "members";
  /** The room id, or the user id. */
  targetId: string;
  roomId: string;
  action: WsServerAction;
  data: unknown;
  /** Room events: not sent to this person (their own "typing"). */
  exceptUserId: string | null;
};

const CHANNEL = `${REDIS_KEY_PREFIX}chat:events`;
const ONLINE_USERS_KEY = `${REDIS_KEY_PREFIX}chat:online:users`;
const onlineRoomKey = (roomId: string): string => `${REDIS_KEY_PREFIX}chat:online:room:${roomId}`;

// Events that take the person out of a room on every copy (kicked, banned, left).
const LEAVES_ROOM: WsServerAction[] = ["USER_KICKED", "USER_BANNED", "ROOM_LEFT"];

const forgetRoomOnConnection = (connection: ChatConnection, roomId: string): void => {
  connection.memberRooms.delete(roomId);
  connection.rooms.delete(roomId);
  const roomConnections = connectionsByRoom.get(roomId);
  if (roomConnections !== undefined) {
    roomConnections.delete(connection);
    if (roomConnections.size === 0) {
      connectionsByRoom.delete(roomId);
    }
  }
};

// --- This copy's connections --------------------------------------------------------
export const connectionsByUser = new Map<string, Set<ChatConnection>>();
export const connectionsByRoom = new Map<string, Set<ChatConnection>>();

// --- Redis clients --------------------------------------------------------------------
// Commands (publish, presence) and the subscription need separate connections: a
// subscribed connection can't run other commands.
let commandClient: IORedis | null = null;
let subscriberClient: IORedis | null = null;

const sendFrame = (connection: ChatConnection, roomId: string, action: WsServerAction, data: unknown): void => {
  // readyState 1 = OPEN. Anything else: the connection is closing, nothing to send.
  if (connection.socket.readyState !== 1) {
    return;
  }
  try {
    connection.socket.send(JSON.stringify({ action: action, roomId: roomId, data: data, timestamp: Date.now() }));
  } catch (err) {
    process.stderr.write(
      `[CHAT_EVENTS] Sending ${action} to connection ${connection.id} of user ${connection.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
};

/** Sends to one connection only (errors, the first roster). Never goes through Redis. */
export const sendToConnection = (
  connection: ChatConnection,
  roomId: string,
  action: WsServerAction,
  data: unknown,
): void => {
  sendFrame(connection, roomId, action, data);
};

const deliverLocally = (event: ChatEvent): void => {
  if (event.target === "room") {
    const connections = connectionsByRoom.get(event.targetId);
    if (connections === undefined) {
      return;
    }
    for (const connection of connections) {
      if (event.exceptUserId !== null && connection.userId === event.exceptUserId) {
        continue;
      }
      sendFrame(connection, event.roomId, event.action, event.data);
    }
    return;
  }

  if (event.target === "members") {
    for (const userConnections of connectionsByUser.values()) {
      for (const connection of userConnections) {
        if (!connection.memberRooms.has(event.targetId)) {
          continue;
        }
        if (event.exceptUserId !== null && connection.userId === event.exceptUserId) {
          continue;
        }
        sendFrame(connection, event.roomId, event.action, event.data);
        if (event.action === "ROOM_DELETED") {
          forgetRoomOnConnection(connection, event.roomId);
        }
      }
    }
    return;
  }

  const connections = connectionsByUser.get(event.targetId);
  if (connections === undefined) {
    return;
  }
  for (const connection of connections) {
    sendFrame(connection, event.roomId, event.action, event.data);
    if (event.action === "ROOM_JOINED") {
      connection.memberRooms.add(event.roomId);
    }
    if (LEAVES_ROOM.includes(event.action)) {
      forgetRoomOnConnection(connection, event.roomId);
    }
  }
};

const publish = async (event: ChatEvent): Promise<void> => {
  const client = commandClient;
  if (client === null) {
    deliverLocally(event);
    return;
  }
  try {
    await client.publish(CHANNEL, JSON.stringify(event));
  } catch (err) {
    process.stderr.write(
      `[CHAT_EVENTS] Publishing ${event.action} for ${event.target} ${event.targetId} failed, delivering on this server only: ${inspect(err, { depth: null })}\n`,
    );
    deliverLocally(event);
  }
};

/** Everyone with the room open (on any server copy), except `exceptUserId`. */
export const publishToRoom = async (
  roomId: string,
  action: WsServerAction,
  data: unknown,
  exceptUserId: string | null = null,
): Promise<void> => {
  await publish({
    target: "room",
    targetId: roomId,
    roomId: roomId,
    action: action,
    data: data,
    exceptUserId: exceptUserId,
  });
};

/** Every open connection of every member of the room (unread counts, room deleted). */
export const publishToMembers = async (
  roomId: string,
  action: WsServerAction,
  data: unknown,
  exceptUserId: string | null = null,
): Promise<void> => {
  await publish({
    target: "members",
    targetId: roomId,
    roomId: roomId,
    action: action,
    data: data,
    exceptUserId: exceptUserId,
  });
};

/** Every open connection of this person. roomId tells the website which room it's about ("" if none). */
export const publishToUser = async (
  userId: string,
  roomId: string,
  action: WsServerAction,
  data: unknown,
): Promise<void> => {
  await publish({
    target: "user",
    targetId: userId,
    roomId: roomId,
    action: action,
    data: data,
    exceptUserId: null,
  });
};

const parseEvent = (raw: string): ChatEvent | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`[CHAT_EVENTS] An event on ${CHANNEL} isn't JSON: ${inspect(err, { depth: null })}\n`);
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const event = parsed as Partial<ChatEvent>;
  if (
    (event.target !== "room" && event.target !== "user" && event.target !== "members") ||
    typeof event.targetId !== "string" ||
    typeof event.roomId !== "string" ||
    typeof event.action !== "string"
  ) {
    process.stderr.write(`[CHAT_EVENTS] Ignoring an event with an unexpected shape on ${CHANNEL}.\n`);
    return null;
  }
  return {
    target: event.target,
    targetId: event.targetId,
    roomId: event.roomId,
    action: event.action,
    data: event.data ?? null,
    exceptUserId: typeof event.exceptUserId === "string" ? event.exceptUserId : null,
  };
};

/** Called once at boot, after the main Redis connected. Fails the boot if Redis can't be reached. */
export const connectChatEvents = async (): Promise<void> => {
  try {
    commandClient = new IORedis(CHAT_REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      commandTimeout: 3000,
    });
    // The subscriber must never give up: while it's reconnecting, events from other
    // copies are missed, and the website catches up when it reconnects.
    subscriberClient = new IORedis(CHAT_REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectTimeout: 5000,
    });
  } catch (err) {
    // The URL is never logged: it can contain a password.
    process.stderr.write(`[CHAT_EVENTS] Creating the chat Redis clients failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  commandClient.on("error", (err: unknown) => {
    process.stderr.write(`[CHAT_EVENTS_REDIS_ERROR] Chat command client: ${inspect(err, { depth: null })}\n`);
  });
  subscriberClient.on("error", (err: unknown) => {
    process.stderr.write(`[CHAT_EVENTS_REDIS_ERROR] Chat subscriber: ${inspect(err, { depth: null })}\n`);
  });

  subscriberClient.on("message", (channel: string, raw: string) => {
    if (channel !== CHANNEL) {
      return;
    }
    const event = parseEvent(raw);
    if (event === null) {
      return;
    }
    try {
      deliverLocally(event);
    } catch (err) {
      process.stderr.write(
        `[CHAT_EVENTS] Delivering ${event.action} for ${event.target} ${event.targetId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  });

  try {
    await commandClient.connect();
    await subscriberClient.connect();
    await subscriberClient.subscribe(CHANNEL);
  } catch (err) {
    process.stderr.write(`[CHAT_EVENTS] Connecting or subscribing failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

export const closeChatEvents = async (): Promise<void> => {
  if (subscriberClient !== null) {
    try {
      await subscriberClient.quit();
    } catch (err) {
      process.stderr.write(`[CHAT_EVENTS] Closing the subscriber failed: ${inspect(err, { depth: null })}\n`);
    }
  }
  if (commandClient !== null) {
    try {
      await commandClient.quit();
    } catch (err) {
      process.stderr.write(`[CHAT_EVENTS] Closing the command client failed: ${inspect(err, { depth: null })}\n`);
    }
  }
};

// --- Presence -------------------------------------------------------------------------

/** Marks the person online in the room and on the chat. Returns true if they weren't before (in Redis). */
export const markOnline = async (roomId: string | null, userId: string): Promise<boolean> => {
  const client = commandClient;
  if (client === null) {
    return false;
  }
  const expiresAt = Date.now() + CHAT_PRESENCE_TTL_MS;
  try {
    const pipeline = client.pipeline();
    pipeline.zadd(ONLINE_USERS_KEY, expiresAt, userId);
    if (roomId !== null) {
      pipeline.zscore(onlineRoomKey(roomId), userId);
      pipeline.zadd(onlineRoomKey(roomId), expiresAt, userId);
    }
    const results = await pipeline.exec();
    if (roomId === null || results === null) {
      return false;
    }
    const previousScore = results[1]?.[1];
    return previousScore === null || previousScore === undefined || Number(previousScore) < Date.now();
  } catch (err) {
    process.stderr.write(
      `[CHAT_PRESENCE] Marking user ${userId} online (room ${roomId ?? "none"}) failed: ${inspect(err, { depth: null })}\n`,
    );
    return false;
  }
};

export const markOfflineInRoom = async (roomId: string, userId: string): Promise<void> => {
  const client = commandClient;
  if (client === null) {
    return;
  }
  try {
    await client.zrem(onlineRoomKey(roomId), userId);
  } catch (err) {
    process.stderr.write(
      `[CHAT_PRESENCE] Marking user ${userId} offline in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
};

export const markOfflineEverywhere = async (userId: string): Promise<void> => {
  const client = commandClient;
  if (client === null) {
    return;
  }
  try {
    await client.zrem(ONLINE_USERS_KEY, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_PRESENCE] Marking user ${userId} offline failed: ${inspect(err, { depth: null })}\n`);
  }
};

/** Every heartbeat: keep this copy's people online, and drop entries nobody refreshed. */
export const refreshPresence = async (): Promise<void> => {
  const client = commandClient;
  if (client === null) {
    return;
  }
  const now = Date.now();
  const expiresAt = now + CHAT_PRESENCE_TTL_MS;
  try {
    const pipeline = client.pipeline();
    for (const userId of connectionsByUser.keys()) {
      pipeline.zadd(ONLINE_USERS_KEY, expiresAt, userId);
    }
    pipeline.zremrangebyscore(ONLINE_USERS_KEY, "-inf", now);
    for (const [roomId, connections] of connectionsByRoom) {
      for (const connection of connections) {
        pipeline.zadd(onlineRoomKey(roomId), expiresAt, connection.userId);
      }
      pipeline.zremrangebyscore(onlineRoomKey(roomId), "-inf", now);
    }
    await pipeline.exec();
  } catch (err) {
    process.stderr.write(`[CHAT_PRESENCE] Refreshing presence failed: ${inspect(err, { depth: null })}\n`);
  }
};

/** The ids of the people with the room open right now (empty if Redis can't say). */
export const readOnlineInRoom = async (roomId: string): Promise<Set<string>> => {
  const online = new Set<string>();
  const client = commandClient;
  if (client === null) {
    return online;
  }
  try {
    const userIds = await client.zrangebyscore(onlineRoomKey(roomId), Date.now(), "+inf");
    for (const userId of userIds) {
      online.add(userId);
    }
  } catch (err) {
    process.stderr.write(`[CHAT_PRESENCE] Reading who is online in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
  }
  return online;
};

/** Which of these people have the chat open anywhere (empty if Redis can't say). */
export const readOnlineUsers = async (userIds: string[]): Promise<Set<string>> => {
  const online = new Set<string>();
  const client = commandClient;
  if (client === null || userIds.length === 0) {
    return online;
  }
  try {
    const scores = await client.zmscore(ONLINE_USERS_KEY, ...userIds);
    const now = Date.now();
    for (let index = 0; index < userIds.length; index++) {
      const score = scores[index];
      const userId = userIds[index];
      if (userId !== undefined && score !== null && score !== undefined && Number(score) > now) {
        online.add(userId);
      }
    }
  } catch (err) {
    process.stderr.write(`[CHAT_PRESENCE] Reading who is online failed: ${inspect(err, { depth: null })}\n`);
  }
  return online;
};
