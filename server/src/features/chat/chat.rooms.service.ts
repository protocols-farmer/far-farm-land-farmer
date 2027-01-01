// src/features/chat/chat.rooms.service.ts
//
// Database work for rooms, membership, history, search, files and polls. Expected
// outcomes are RETURNED as { outcome: "..." }; only unexpected failures are THROWN.
// Sending live events is the caller's job (controllers and the socket).
import { inspect } from "node:util";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../config/env.ts";
import { canActOn, cleanPermissions, roleFromPermissions } from "./chat.permissions.ts";
import { readOnlineInRoom } from "./chat.events.ts";
import {
  CHAT_FILES_SUBFOLDER,
  DEFAULT_TEXT_COLOR,
  DELETED_USER,
  PERMISSION_LABELS,
  ROOM_PERMISSIONS,
  VOICE_MESSAGE_MAX_SECONDS,
  formatSlowMode,
} from "./chat.types.ts";
import type {
  ChatAttachmentView,
  ChatMemberView,
  ChatMessageView,
  ChatRoomCategory,
  ChatRoomView,
  ChatUserSnippet,
  PaginationMeta,
  RosterMember,
} from "./chat.types.ts";

// ===========================================================================
// Shared reads
// ===========================================================================

export type Membership = {
  permissions: string[];
  mutedUntil: Date | null;
  lastMessageAt: Date | null;
  textColor: string;
};

/** The person's membership of the room, or null. */
export const readMembership = async (roomId: string, userId: string): Promise<Membership | null> => {
  let result;
  try {
    result = await pool.query<{
      permissions: string[];
      muted_until: Date | null;
      last_message_at: Date | null;
      text_color: string;
    }>(
      `SELECT permissions, muted_until, last_message_at, text_color
         FROM chat_members
        WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_MEMBERSHIP] Reading the membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    permissions: row.permissions,
    mutedUntil: row.muted_until,
    lastMessageAt: row.last_message_at,
    textColor: row.text_color,
  };
};

export type RoomRow = {
  id: string;
  name: string;
  description: string | null;
  category: ChatRoomCategory;
  slow_mode_seconds: number;
  is_direct_message: boolean;
  is_private: boolean;
  learn_class_id: string | null;
  owner_id: string | null;
  created_at: Date;
  updated_at: Date;
};

export const readRoom = async (roomId: string): Promise<RoomRow | null> => {
  let result;
  try {
    result = await pool.query<RoomRow>(
      `SELECT id, name, description, category, slow_mode_seconds, is_direct_message, is_private,
              learn_class_id, owner_id, created_at, updated_at
         FROM chat_rooms
        WHERE id = $1`,
      [roomId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_ROOM] Reading room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return result.rows[0] ?? null;
};

const roomView = (row: RoomRow, membersCount: number, isMember: boolean): ChatRoomView => {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    slowModeDelay: row.slow_mode_seconds,
    isPublic: !row.is_direct_message && !row.is_private,
    isPrivate: row.is_private,
    isDirectMessage: row.is_direct_message,
    learnClassId: row.learn_class_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ownerId: row.owner_id,
    membersCount: membersCount,
    isMember: isMember,
  };
};

type MessageRow = {
  id: string;
  room_id: string;
  sender_id: string | null;
  type: "TEXT" | "SYSTEM" | "POLL" | "JOIN" | "CALL";
  call_kind: "audio" | "video" | null;
  call_outcome: "completed" | "missed" | "declined" | null;
  call_length_seconds: number | null;
  content: string;
  is_deleted: boolean;
  edited_at: Date | null;
  created_at: Date;
  reply_to_id: string | null;
  poll_id: string | null;
  sender_username: string | null;
  sender_avatar_url: string | null;
  reply_id: string | null;
  reply_content: string | null;
  reply_is_deleted: boolean | null;
  reply_is_voice: boolean;
  reply_sender_username: string | null;
  reactions: { messageId: string; userId: string; emoji: string }[];
  attachments: ChatAttachmentView[];
  mentions_everyone: boolean;
  mentioned_user_ids: string[];
};

/** Full messages as the website shows them, by id. Missing ids are left out. */
export const readMessageViews = async (messageIds: string[]): Promise<Map<string, ChatMessageView>> => {
  const views = new Map<string, ChatMessageView>();
  if (messageIds.length === 0) {
    return views;
  }
  let result;
  try {
    result = await pool.query<MessageRow>(
      `SELECT m.id, m.room_id, m.sender_id, m.type, m.content, m.is_deleted, m.edited_at,
              m.created_at, m.reply_to_id, m.poll_id, m.mentions_everyone,
              m.call_kind, m.call_outcome, m.call_length_seconds,
              COALESCE((SELECT array_agg(cmn.user_id) FROM chat_mentions cmn WHERE cmn.message_id = m.id),
                       '{}'::uuid[]) AS mentioned_user_ids,
              u.username AS sender_username, u.avatar_url AS sender_avatar_url,
              r.id AS reply_id, r.content AS reply_content, r.is_deleted AS reply_is_deleted,
              EXISTS (SELECT 1 FROM chat_attachments ra
                       WHERE ra.message_id = r.id AND ra.voice_duration_ms IS NOT NULL) AS reply_is_voice,
              ru.username AS reply_sender_username,
              COALESCE((SELECT json_agg(json_build_object('messageId', x.message_id, 'userId', x.user_id, 'emoji', x.emoji)
                                        ORDER BY x.created_at)
                          FROM chat_reactions x
                         WHERE x.message_id = m.id), '[]'::json) AS reactions,
              COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'size', a.size_bytes,
                                                          'mimeType', a.mime_type, 'url', a.url,
                                                          'voiceDurationMs', a.voice_duration_ms)
                                        ORDER BY a.created_at)
                          FROM chat_attachments a
                         WHERE a.message_id = m.id), '[]'::json) AS attachments
         FROM chat_messages m
         LEFT JOIN users u ON u.id = m.sender_id
         LEFT JOIN chat_messages r ON r.id = m.reply_to_id
         LEFT JOIN users ru ON ru.id = r.sender_id
        WHERE m.id = ANY($1::uuid[])`,
      [messageIds],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_MESSAGES] Reading ${messageIds.length} message(s) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  for (const row of result.rows) {
    let sender: ChatUserSnippet = DELETED_USER;
    if (row.sender_id !== null && row.sender_username !== null) {
      sender = { id: row.sender_id, username: row.sender_username, profileImage: row.sender_avatar_url };
    }

    let replyTo: ChatMessageView["replyTo"] = null;
    if (row.reply_id !== null) {
      replyTo = {
        id: row.reply_id,
        content: row.reply_is_deleted === true ? "" : (row.reply_content ?? ""),
        isDeleted: row.reply_is_deleted === true,
        isVoice: row.reply_is_voice === true && row.reply_is_deleted !== true,
        sender: { username: row.reply_sender_username ?? DELETED_USER.username },
      };
    }

    // A poll message carries the poll's id as its content (the website loads the poll).
    let content = row.content;
    if (row.type === "POLL" && row.poll_id !== null) {
      content = row.poll_id;
    }
    if (row.is_deleted) {
      content = "";
    }

    let updatedAt = row.created_at.toISOString();
    if (row.edited_at !== null) {
      updatedAt = row.edited_at.toISOString();
    }

    let call: ChatMessageView["call"] = null;
    if (row.type === "CALL" && row.call_kind !== null && row.call_outcome !== null) {
      call = { kind: row.call_kind, outcome: row.call_outcome, lengthSeconds: row.call_length_seconds ?? 0 };
    }

    views.set(row.id, {
      id: row.id,
      content: content,
      type: row.type,
      call: call,
      isModDiscussion: false,
      isDeleted: row.is_deleted,
      createdAt: row.created_at.toISOString(),
      updatedAt: updatedAt,
      roomId: row.room_id,
      senderId: row.sender_id,
      sender: sender,
      attachments: row.is_deleted ? [] : row.attachments,
      reactions: row.is_deleted ? [] : row.reactions,
      replyToId: row.reply_to_id,
      replyTo: replyTo,
      mentionedUserIds: row.is_deleted ? [] : row.mentioned_user_ids,
      mentionsEveryone: row.is_deleted ? false : row.mentions_everyone,
    });
  }
  return views;
};

/** Everyone in the room, with who has it open right now. */
export const readRoster = async (roomId: string): Promise<RosterMember[]> => {
  let result;
  try {
    result = await pool.query<{
      user_id: string;
      username: string;
      avatar_url: string | null;
      role: string;
      permissions: string[];
      muted_until: Date | null;
      text_color: string;
    }>(
      `SELECT m.user_id, u.username, u.avatar_url, u.role, m.permissions, m.muted_until, m.text_color
         FROM chat_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.room_id = $1
        ORDER BY m.joined_at ASC`,
      [roomId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_ROSTER] Reading the members of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const online = await readOnlineInRoom(roomId);
  const roster: RosterMember[] = [];
  const now = Date.now();
  for (const row of result.rows) {
    let mutedUntil: string | null = null;
    if (row.muted_until !== null && row.muted_until.getTime() > now) {
      mutedUntil = row.muted_until.toISOString();
    }
    const permissions = cleanPermissions(row.permissions);
    roster.push({
      id: row.user_id,
      username: row.username,
      profileImage: row.avatar_url,
      role: roleFromPermissions(permissions),
      permissions: permissions,
      isOnline: online.has(row.user_id),
      isMutedUntil: mutedUntil,
      systemRole: row.role,
      textColor: row.text_color,
    });
  }
  return roster;
};

/** One roster entry (after someone joins or changes). null if they aren't a member. */
export const readRosterEntry = async (roomId: string, userId: string): Promise<RosterMember | null> => {
  let result;
  try {
    result = await pool.query<{
      username: string;
      avatar_url: string | null;
      role: string;
      permissions: string[];
      muted_until: Date | null;
      text_color: string;
    }>(
      `SELECT u.username, u.avatar_url, u.role, m.permissions, m.muted_until, m.text_color
         FROM chat_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.room_id = $1 AND m.user_id = $2`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROSTER] Reading member ${userId} of room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  let mutedUntil: string | null = null;
  if (row.muted_until !== null && row.muted_until.getTime() > Date.now()) {
    mutedUntil = row.muted_until.toISOString();
  }
  const permissions = cleanPermissions(row.permissions);
  return {
    id: userId,
    username: row.username,
    profileImage: row.avatar_url,
    role: roleFromPermissions(permissions),
    permissions: permissions,
    isOnline: true,
    isMutedUntil: mutedUntil,
    systemRole: row.role,
    textColor: row.text_color,
  };
};

// ===========================================================================
// GET /chat/rooms
// ===========================================================================
export type RoomListInput = {
  userId: string;
  scope: "all" | "joined";
  /** Already escaped for LIKE (the controller escapes % _ \). Empty = no search. */
  likeQuery: string;
  category: ChatRoomCategory | null;
  /** The id of the last room of the previous page. */
  cursor: string | null;
  limit: number;
};

export const listRooms = async (
  input: RoomListInput,
): Promise<{ rooms: ChatRoomView[]; nextCursor: string | null }> => {
  // One more than the page, to know whether there's a next page.
  let result;
  try {
    result = await pool.query<RoomRow & { members_count: string; is_member: boolean }>(
      `SELECT r.id, r.name, r.description, r.category, r.slow_mode_seconds, r.is_direct_message,
              r.is_private, r.learn_class_id, r.owner_id, r.created_at, r.updated_at,
              (SELECT count(*) FROM chat_members cm WHERE cm.room_id = r.id) AS members_count,
              EXISTS (SELECT 1 FROM chat_members me WHERE me.room_id = r.id AND me.user_id = $1) AS is_member
         FROM chat_rooms r
        WHERE NOT r.is_direct_message
          AND (($2 = 'all' AND NOT r.is_private)
               OR ($2 = 'joined' AND EXISTS (SELECT 1 FROM chat_members me WHERE me.room_id = r.id AND me.user_id = $1)))
          AND ($3::text IS NULL OR r.category = $3)
          AND ($4 = '' OR r.name ILIKE '%' || $4 || '%' OR r.description ILIKE '%' || $4 || '%')
          AND ($5::uuid IS NULL OR (r.created_at, r.id) < (SELECT c.created_at, c.id FROM chat_rooms c WHERE c.id = $5))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $6`,
      [input.userId, input.scope, input.category, input.likeQuery, input.cursor, input.limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOMS_LIST] Listing rooms for user ${input.userId} (scope=${input.scope}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const rows = result.rows.slice(0, input.limit);
  const rooms: ChatRoomView[] = [];
  for (const row of rows) {
    rooms.push(roomView(row, Number(row.members_count), row.is_member));
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > input.limit && last !== undefined) {
    nextCursor = last.id;
  }
  return { rooms: rooms, nextCursor: nextCursor };
};

// ===========================================================================
// GET /chat/rooms/:id
// ===========================================================================
export type GetRoomResult = { outcome: "found"; room: ChatRoomView } | { outcome: "room_not_found" };

export const getRoomForUser = async (roomId: string, userId: string): Promise<GetRoomResult> => {
  let result;
  try {
    result = await pool.query<RoomRow & { members_count: string; is_member: boolean }>(
      `SELECT r.id, r.name, r.description, r.category, r.slow_mode_seconds, r.is_direct_message,
              r.is_private, r.learn_class_id, r.owner_id, r.created_at, r.updated_at,
              (SELECT count(*) FROM chat_members cm WHERE cm.room_id = r.id) AS members_count,
              EXISTS (SELECT 1 FROM chat_members me WHERE me.room_id = r.id AND me.user_id = $2) AS is_member
         FROM chat_rooms r
        WHERE r.id = $1`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_ROOM_GET] Reading room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = result.rows[0];
  // Direct message and private rooms exist only for their members.
  if (row === undefined || ((row.is_direct_message || row.is_private) && !row.is_member)) {
    return { outcome: "room_not_found" };
  }
  return { outcome: "found", room: roomView(row, Number(row.members_count), row.is_member) };
};

// ===========================================================================
// POST /chat/rooms
// ===========================================================================
export type CreateRoomResult = { outcome: "created"; room: ChatRoomView } | { outcome: "name_taken" };

export const createRoom = async (
  ownerId: string,
  input: { name: string; description: string | null; category: ChatRoomCategory; slowModeSeconds: number },
): Promise<CreateRoomResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[CHAT_ROOM_CREATE] Getting a database connection for user ${ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  try {
    await client.query("BEGIN");
    let roomResult;
    try {
      roomResult = await client.query<RoomRow>(
        `INSERT INTO chat_rooms (name, description, category, slow_mode_seconds, owner_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, description, category, slow_mode_seconds, is_direct_message, is_private,
                   learn_class_id, owner_id, created_at, updated_at`,
        [input.name, input.description, input.category, input.slowModeSeconds, ownerId],
      );
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (code === "23505") {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackErr) {
          process.stderr.write(`[CHAT_ROOM_CREATE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
        }
        return { outcome: "name_taken" };
      }
      throw err;
    }
    const room = roomResult.rows[0];
    if (room === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    // The creator is a red moderator: all three permissions.
    await client.query(
      `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
       VALUES ($1, $2, $3, $4)`,
      [room.id, ownerId, [...ROOM_PERMISSIONS], DEFAULT_TEXT_COLOR],
    );
    await client.query("COMMIT");
    return { outcome: "created", room: roomView(room, 1, true) };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_ROOM_CREATE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[CHAT_ROOM_CREATE] Creating room ${JSON.stringify(input.name)} for user ${ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }
};

// ===========================================================================
// POST /chat/rooms/:id/join
// ===========================================================================
export type JoinRoomResult =
  | {
      outcome: "joined";
      member: ChatMemberView;
      /** First time in: the quiet "joined" line to show, and their roster entry. */
      joinMessage: ChatMessageView | null;
      rosterEntry: RosterMember | null;
    }
  | { outcome: "room_not_found" }
  | { outcome: "banned" };

export const joinRoom = async (userId: string, roomId: string, textColor: string | null): Promise<JoinRoomResult> => {
  const room = await readRoom(roomId);
  // Direct message and private rooms can't be joined from the Chat lobby.
  if (room === null || room.is_direct_message || room.is_private) {
    return { outcome: "room_not_found" };
  }

  let banResult;
  try {
    banResult = await pool.query(
      `SELECT 1 FROM chat_sanctions
        WHERE room_id = $1 AND target_id = $2 AND type = 'BAN' AND ended_at IS NULL
        LIMIT 1`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_JOIN] Checking bans of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (banResult.rows.length > 0) {
    return { outcome: "banned" };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_JOIN] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let joinMessageId: string | null = null;
  let isNewMember = false;
  try {
    await client.query("BEGIN");
    // The owner always comes back as a red moderator.
    let permissions: string[] = [];
    if (room.owner_id === userId) {
      permissions = [...ROOM_PERMISSIONS];
    }
    const inserted = await client.query(
      `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (room_id, user_id) DO NOTHING
       RETURNING user_id`,
      [roomId, userId, permissions, textColor ?? DEFAULT_TEXT_COLOR],
    );
    if (inserted.rows.length > 0) {
      isNewMember = true;
      const messageResult = await client.query<{ id: string }>(
        `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'JOIN', '') RETURNING id`,
        [roomId, userId],
      );
      joinMessageId = messageResult.rows[0]?.id ?? null;
      await client.query(`INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'JOIN', $2)`, [roomId, userId]);
    } else if (textColor !== null) {
      // Already in: picking a colour again changes it.
      await client.query(`UPDATE chat_members SET text_color = $3 WHERE room_id = $1 AND user_id = $2`, [
        roomId,
        userId,
        textColor,
      ]);
    }
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_JOIN] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_JOIN] User ${userId} joining room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }

  let memberResult;
  try {
    memberResult = await pool.query<{
      permissions: string[];
      text_color: string;
      message_count: number;
      muted_until: Date | null;
      joined_at: Date;
      username: string;
      avatar_url: string | null;
    }>(
      `SELECT m.permissions, m.text_color, m.message_count, m.muted_until, m.joined_at, u.username, u.avatar_url
         FROM chat_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.room_id = $1 AND m.user_id = $2`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_JOIN] Reading the new member ${userId} of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = memberResult.rows[0];
  if (memberRow === undefined) {
    // Removed again in the same instant (kicked): treat like a missing room.
    return { outcome: "room_not_found" };
  }
  const permissions = cleanPermissions(memberRow.permissions);
  const member: ChatMemberView = {
    roomId: roomId,
    userId: userId,
    role: roleFromPermissions(permissions),
    permissions: permissions,
    textColor: memberRow.text_color,
    messageCount: memberRow.message_count,
    isMutedUntil: memberRow.muted_until === null ? null : memberRow.muted_until.toISOString(),
    joinedAt: memberRow.joined_at.toISOString(),
    user: { id: userId, username: memberRow.username, profileImage: memberRow.avatar_url },
  };

  let joinMessage: ChatMessageView | null = null;
  let rosterEntry: RosterMember | null = null;
  if (isNewMember) {
    if (joinMessageId !== null) {
      const views = await readMessageViews([joinMessageId]);
      joinMessage = views.get(joinMessageId) ?? null;
    }
    rosterEntry = await readRosterEntry(roomId, userId);
  }
  return { outcome: "joined", member: member, joinMessage: joinMessage, rosterEntry: rosterEntry };
};

// ===========================================================================
// POST /chat/rooms/:id/leave
// ===========================================================================
export type LeaveRoomResult =
  | { outcome: "left" }
  | { outcome: "room_not_found" }
  | { outcome: "is_direct_message" }
  | { outcome: "is_class_room" }
  | { outcome: "is_owner" }
  | { outcome: "not_member" };

export const leaveRoom = async (userId: string, roomId: string): Promise<LeaveRoomResult> => {
  const room = await readRoom(roomId);
  if (room === null) {
    return { outcome: "room_not_found" };
  }
  if (room.is_direct_message) {
    return { outcome: "is_direct_message" };
  }
  if (room.is_private) {
    const membership = await readMembership(roomId, userId);
    if (membership === null) {
      return { outcome: "room_not_found" };
    }
  }
  if (room.learn_class_id !== null) {
    return { outcome: "is_class_room" };
  }
  if (room.owner_id === userId) {
    return { outcome: "is_owner" };
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_LEAVE] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    const deleted = await client.query(`DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2 RETURNING user_id`, [
      roomId,
      userId,
    ]);
    if (deleted.rows.length === 0) {
      await client.query("ROLLBACK");
      return { outcome: "not_member" };
    }
    // Leaving is quiet: no line in the room, only the moderators' log.
    await client.query(`INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'LEAVE', $2)`, [roomId, userId]);
    await client.query("COMMIT");
    return { outcome: "left" };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_LEAVE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_LEAVE] User ${userId} leaving room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
};

// ===========================================================================
// PATCH /chat/rooms/:id/slow-mode   (and /slowmode)
// ===========================================================================
export type SlowModeResult =
  | { outcome: "unchanged"; seconds: number }
  | { outcome: "changed"; seconds: number; announcement: ChatMessageView | null }
  | { outcome: "room_not_found" }
  | { outcome: "not_owner" };

export const setSlowMode = async (userId: string, roomId: string, seconds: number): Promise<SlowModeResult> => {
  const room = await readRoom(roomId);
  if (room === null || room.is_direct_message) {
    return { outcome: "room_not_found" };
  }
  if (room.is_private) {
    const membership = await readMembership(roomId, userId);
    if (membership === null) {
      return { outcome: "room_not_found" };
    }
  }
  if (room.owner_id !== userId) {
    return { outcome: "not_owner" };
  }
  if (room.slow_mode_seconds === seconds) {
    return { outcome: "unchanged", seconds: seconds };
  }
  let announcementText = `Slow mode is on: one message every ${formatSlowMode(seconds)} (moderators aren't limited).`;
  if (seconds === 0) {
    announcementText = "Slow mode is off.";
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_SLOW_MODE] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let announcementId: string | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE chat_rooms SET slow_mode_seconds = $2 WHERE id = $1`, [roomId, seconds]);
    await client.query(`INSERT INTO chat_activity (room_id, kind, actor_id, detail) VALUES ($1, 'SLOW_MODE', $2, $3)`, [
      roomId,
      userId,
      formatSlowMode(seconds),
    ]);
    const messageResult = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'SYSTEM', $3) RETURNING id`,
      [roomId, userId, announcementText],
    );
    announcementId = messageResult.rows[0]?.id ?? null;
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_SLOW_MODE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[CHAT_SLOW_MODE] User ${userId} setting slow mode ${seconds}s in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }
  let announcement: ChatMessageView | null = null;
  if (announcementId !== null) {
    const views = await readMessageViews([announcementId]);
    announcement = views.get(announcementId) ?? null;
  }
  return { outcome: "changed", seconds: seconds, announcement: announcement };
};

// ===========================================================================
// GET /chat/rooms/:id/messages   (history, or search with ?q=)
// ===========================================================================
export type MessagePageResult =
  | { outcome: "page"; messages: ChatMessageView[]; nextCursor: string | null }
  | { outcome: "not_member" };

export const listMessages = async (
  userId: string,
  roomId: string,
  before: string | null,
  limit: number,
): Promise<MessagePageResult> => {
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return { outcome: "not_member" };
  }
  let result;
  try {
    result = await pool.query<{ id: string }>(
      `SELECT m.id
         FROM chat_messages m
        WHERE m.room_id = $1
          AND ($2::uuid IS NULL OR (m.created_at, m.id) < (SELECT c.created_at, c.id FROM chat_messages c WHERE c.id = $2 AND c.room_id = $1))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $3`,
      [roomId, before, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_MESSAGES_LIST] Reading the history of room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const ids: string[] = [];
  for (const row of result.rows.slice(0, limit)) {
    ids.push(row.id);
  }
  const views = await readMessageViews(ids);
  const messages: ChatMessageView[] = [];
  for (const id of ids) {
    const view = views.get(id);
    if (view !== undefined) {
      messages.push(view);
    }
  }
  let nextCursor: string | null = null;
  const lastId = ids[ids.length - 1];
  if (result.rows.length > limit && lastId !== undefined) {
    nextCursor = lastId;
  }
  return { outcome: "page", messages: messages, nextCursor: nextCursor };
};

export type MessageSearchResult =
  | { outcome: "page"; messages: ChatMessageView[]; meta: PaginationMeta }
  | { outcome: "not_member" };

export const searchMessages = async (
  userId: string,
  roomId: string,
  likeQuery: string,
  page: number,
  limit: number,
): Promise<MessageSearchResult> => {
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return { outcome: "not_member" };
  }
  let result;
  try {
    result = await pool.query<{ id: string; total: string }>(
      `SELECT m.id, count(*) OVER () AS total
         FROM chat_messages m
        WHERE m.room_id = $1 AND m.type = 'TEXT' AND NOT m.is_deleted
          AND m.content ILIKE '%' || $2 || '%'
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $3 OFFSET $4`,
      [roomId, likeQuery, limit, (page - 1) * limit],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_MESSAGES_SEARCH] Searching room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let total = 0;
  const ids: string[] = [];
  for (const row of result.rows) {
    total = Number(row.total);
    ids.push(row.id);
  }
  if (result.rows.length === 0 && page > 1) {
    // Past the end: count anyway so the page numbers stay right.
    try {
      const countResult = await pool.query<{ total: string }>(
        `SELECT count(*) AS total FROM chat_messages
          WHERE room_id = $1 AND type = 'TEXT' AND NOT is_deleted AND content ILIKE '%' || $2 || '%'`,
        [roomId, likeQuery],
      );
      total = Number(countResult.rows[0]?.total ?? 0);
    } catch (err) {
      process.stderr.write(`[CHAT_MESSAGES_SEARCH] Counting results in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }
  const views = await readMessageViews(ids);
  const messages: ChatMessageView[] = [];
  for (const id of ids) {
    const view = views.get(id);
    if (view !== undefined) {
      messages.push(view);
    }
  }
  return {
    outcome: "page",
    messages: messages,
    meta: { totalFound: total, currentPage: page, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
};

// ===========================================================================
// GET /chat/rooms/:id/members/search
// ===========================================================================
export type MemberSearchResult =
  | { outcome: "page"; members: ChatUserSnippet[]; nextCursor: string | null }
  | { outcome: "not_member" };

export const searchMembers = async (
  userId: string,
  roomId: string,
  likeQuery: string,
  cursor: string | null,
  limit: number,
): Promise<MemberSearchResult> => {
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return { outcome: "not_member" };
  }
  let result;
  try {
    result = await pool.query<{ user_id: string; username: string; avatar_url: string | null }>(
      `SELECT m.user_id, u.username, u.avatar_url
         FROM chat_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.room_id = $1
          AND u.username LIKE '%' || $2 || '%'
          AND ($3::text IS NULL OR u.username > $3)
        ORDER BY u.username ASC
        LIMIT $4`,
      [roomId, likeQuery.toLowerCase(), cursor, limit + 1],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_MEMBERS_SEARCH] Searching members of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const rows = result.rows.slice(0, limit);
  const members: ChatUserSnippet[] = [];
  for (const row of rows) {
    members.push({ id: row.user_id, username: row.username, profileImage: row.avatar_url });
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > limit && last !== undefined) {
    nextCursor = last.username;
  }
  return { outcome: "page", members: members, nextCursor: nextCursor };
};

// ===========================================================================
// PATCH /chat/rooms/:id/members/:userId/permissions
// ===========================================================================
export type SetPermissionsResult =
  | { outcome: "updated"; member: ChatMemberView }
  | { outcome: "room_not_found" }
  | { outcome: "not_allowed" }
  | { outcome: "member_not_found" }
  | { outcome: "cannot_act_on_member" };

export const setMemberPermissions = async (
  actorId: string,
  roomId: string,
  targetId: string,
  asked: string[],
): Promise<SetPermissionsResult> => {
  const room = await readRoom(roomId);
  if (room === null || room.is_direct_message) {
    return { outcome: "room_not_found" };
  }
  const actor = await readMembership(roomId, actorId);
  if (actor === null) {
    if (room.is_private) {
      return { outcome: "room_not_found" };
    }
    return { outcome: "not_allowed" };
  }
  if (roleFromPermissions(actor.permissions) !== "RED_MOD") {
    return { outcome: "not_allowed" };
  }
  const target = await readMembership(roomId, targetId);
  if (target === null) {
    return { outcome: "member_not_found" };
  }
  const allowed = canActOn({
    actorId: actorId,
    actorRole: roleFromPermissions(actor.permissions),
    targetId: targetId,
    targetRole: roleFromPermissions(target.permissions),
    ownerId: room.owner_id,
  });
  if (!allowed) {
    return { outcome: "cannot_act_on_member" };
  }
  const permissions = cleanPermissions(asked);
  let detail = "None";
  if (permissions.length > 0) {
    const labels: string[] = [];
    for (const permission of permissions) {
      labels.push(PERMISSION_LABELS[permission]);
    }
    detail = labels.join(", ");
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_PERMISSIONS] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE chat_members SET permissions = $3 WHERE room_id = $1 AND user_id = $2`, [
      roomId,
      targetId,
      permissions,
    ]);
    await client.query(
      `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail) VALUES ($1, 'PERMISSIONS', $2, $3, $4)`,
      [roomId, actorId, targetId, detail],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_PERMISSIONS] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[CHAT_PERMISSIONS] User ${actorId} setting permissions of ${targetId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }

  let memberResult;
  try {
    memberResult = await pool.query<{
      text_color: string;
      message_count: number;
      muted_until: Date | null;
      joined_at: Date;
      username: string;
      avatar_url: string | null;
    }>(
      `SELECT m.text_color, m.message_count, m.muted_until, m.joined_at, u.username, u.avatar_url
         FROM chat_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.room_id = $1 AND m.user_id = $2`,
      [roomId, targetId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_PERMISSIONS] Reading member ${targetId} of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = memberResult.rows[0];
  if (row === undefined) {
    return { outcome: "member_not_found" };
  }
  return {
    outcome: "updated",
    member: {
      roomId: roomId,
      userId: targetId,
      role: roleFromPermissions(permissions),
      permissions: permissions,
      textColor: row.text_color,
      messageCount: row.message_count,
      isMutedUntil: row.muted_until === null ? null : row.muted_until.toISOString(),
      joinedAt: row.joined_at.toISOString(),
      user: { id: targetId, username: row.username, profileImage: row.avatar_url },
    },
  };
};

// ===========================================================================
// POST /chat/rooms/:id/attachments
// ===========================================================================
export type UploadAttachmentResult =
  | { outcome: "uploaded"; attachment: ChatAttachmentView }
  | { outcome: "not_member" }
  | { outcome: "timed_out" }
  | { outcome: "upload_failed" };

export const uploadAttachment = async (
  userId: string,
  roomId: string,
  file: { buffer: Buffer; originalName: string; mimeType: string },
): Promise<UploadAttachmentResult> => {
  let membership;
  try {
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_UPLOAD] Reading membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (membership === null) {
    return { outcome: "not_member" };
  }
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > Date.now()) {
    return { outcome: "timed_out" };
  }

  // The name people see: control characters removed, at most 200 characters.
  let displayName = file.originalName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (displayName === "") {
    displayName = "file";
  }
  displayName = displayName.slice(0, 200);
  // The name Cloudinary uses in the address: plain characters only. For raw files
  // the extension stays at the end, so a download keeps its type.
  const addressName = displayName.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);

  let declaredType = file.mimeType.trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(declaredType)) {
    declaredType = "application/octet-stream";
  }

  let uploaded: UploadApiResponse;
  try {
    uploaded = await cloudinary.uploader.upload(`data:${declaredType};base64,${file.buffer.toString("base64")}`, {
      agent: cloudinaryAgent,
      folder: `${CLOUDINARY_FOLDER}/${CHAT_FILES_SUBFOLDER}`,
      // Pictures become images, videos videos, everything else a raw file. Cloudinary
      // reads the bytes, so a file can't pretend to be a picture.
      resource_type: "auto",
      use_filename: true,
      unique_filename: true,
      filename_override: addressName,
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_UPLOAD] Cloudinary upload of ${JSON.stringify(displayName)} (${file.buffer.length} bytes) by user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "upload_failed" };
  }

  // The type shown to people follows what Cloudinary found, not what the browser said.
  let resourceType: "image" | "video" | "raw" = "raw";
  let mimeType = declaredType;
  if (uploaded.resource_type === "image") {
    resourceType = "image";
    let format = String(uploaded.format ?? "").toLowerCase();
    if (format === "jpg") {
      format = "jpeg";
    }
    if (format === "svg") {
      format = "svg+xml";
    }
    mimeType = `image/${format || "png"}`;
  } else if (uploaded.resource_type === "video") {
    resourceType = "video";
    if (!mimeType.startsWith("video/") && !mimeType.startsWith("audio/")) {
      mimeType = `video/${String(uploaded.format ?? "mp4").toLowerCase()}`;
    }
  } else if (mimeType.startsWith("image/") || mimeType.startsWith("video/")) {
    // Claimed to be a picture or a video but isn't one.
    mimeType = "application/octet-stream";
  }

  let result;
  try {
    result = await pool.query<{ id: string }>(
      `INSERT INTO chat_attachments (room_id, uploader_id, public_id, resource_type, url, name, size_bytes, mime_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [roomId, userId, uploaded.public_id, resourceType, uploaded.secure_url, displayName, file.buffer.length, mimeType],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_UPLOAD] Saving attachment ${uploaded.public_id} of user ${userId} failed, removing it from Cloudinary: ${inspect(err, { depth: null })}\n`,
    );
    try {
      // Built first: the SDK's types don't list `agent`, which it does pass on.
      const destroyOptions = { resource_type: resourceType, invalidate: true, agent: cloudinaryAgent };
      await cloudinary.uploader.destroy(uploaded.public_id, destroyOptions);
    } catch (destroyErr) {
      process.stderr.write(
        `[CHAT_UPLOAD] Removing ${uploaded.public_id} from Cloudinary failed: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    throw err;
  }
  const id = result.rows[0]?.id;
  if (id === undefined) {
    throw new Error("INSERT ... RETURNING gave no row");
  }
  return {
    outcome: "uploaded",
    attachment: {
      id: id,
      name: displayName,
      size: file.buffer.length,
      mimeType: mimeType,
      url: uploaded.secure_url,
      voiceDurationMs: null,
    },
  };
};

// ===========================================================================
// POST /chat/rooms/:id/voice-messages
// ===========================================================================
export type UploadVoiceMessageResult =
  | { outcome: "uploaded"; attachment: ChatAttachmentView }
  | { outcome: "not_member" }
  | { outcome: "timed_out" }
  | { outcome: "not_audio" }
  | { outcome: "too_long" }
  | { outcome: "upload_failed" };

export const uploadVoiceMessage = async (
  userId: string,
  roomId: string,
  file: { buffer: Buffer; mimeType: string; recordedDurationMs: number },
): Promise<UploadVoiceMessageResult> => {
  let membership;
  try {
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_VOICE] Reading membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (membership === null) {
    return { outcome: "not_member" };
  }
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > Date.now()) {
    return { outcome: "timed_out" };
  }

  // "audio/webm;codecs=opus" from the browser: only the type itself is kept.
  let declaredType = (file.mimeType.split(";")[0] ?? "").trim().toLowerCase();
  if (!/^audio\/[a-z0-9.+-]+$/.test(declaredType)) {
    // Safari records into an MP4 container and may call it video/mp4.
    if (declaredType === "video/mp4" || declaredType === "video/webm") {
      declaredType = declaredType.replace("video/", "audio/");
    } else {
      return { outcome: "not_audio" };
    }
  }

  let uploaded: UploadApiResponse;
  try {
    uploaded = await cloudinary.uploader.upload(`data:${declaredType};base64,${file.buffer.toString("base64")}`, {
      agent: cloudinaryAgent,
      folder: `${CLOUDINARY_FOLDER}/${CHAT_FILES_SUBFOLDER}`,
      // Cloudinary keeps sound under "video". An MP3 copy is made right away: every
      // browser plays it (Safari can't play what Chrome records), and its length is
      // known to the player.
      resource_type: "video",
      eager: [{ format: "mp3" }],
      use_filename: true,
      unique_filename: true,
      filename_override: "voice-message",
    });
  } catch (err) {
    process.stderr.write(
      `[CHAT_VOICE] Cloudinary upload of a voice message (${file.buffer.length} bytes) by user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "upload_failed" };
  }

  // What Cloudinary measured wins; browsers' recordings sometimes carry no length, and
  // then the length the browser timed is used.
  let durationMs = file.recordedDurationMs;
  if (typeof uploaded["duration"] === "number" && Number.isFinite(uploaded["duration"]) && uploaded["duration"] > 0) {
    durationMs = Math.round(uploaded["duration"] * 1000);
  }
  // Not sound at all (a picture, or a video with pictures), or too long: removed again.
  const hasPictures = uploaded["width"] !== undefined && uploaded["width"] !== null && uploaded["width"] !== 0;
  const isAudio = uploaded.resource_type === "video" && !hasPictures;
  const isTooLong = durationMs > VOICE_MESSAGE_MAX_SECONDS * 1000 + 1000;
  if (!isAudio || isTooLong) {
    try {
      // Built first: the SDK's types don't list `agent`, which it does pass on.
      const destroyOptions = { resource_type: "video", invalidate: true, agent: cloudinaryAgent };
      await cloudinary.uploader.destroy(uploaded.public_id, destroyOptions);
    } catch (destroyErr) {
      process.stderr.write(
        `[CHAT_VOICE] Removing the refused upload ${uploaded.public_id} from Cloudinary failed: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    if (!isAudio) {
      return { outcome: "not_audio" };
    }
    return { outcome: "too_long" };
  }
  if (durationMs < 1) {
    durationMs = 1;
  }

  // The MP3 copy's address; built by hand if Cloudinary didn't list it.
  let url = uploaded.secure_url.replace(/\.[A-Za-z0-9]+$/, ".mp3");
  const eagerCopies: unknown = uploaded["eager"];
  if (Array.isArray(eagerCopies)) {
    const first: unknown = eagerCopies[0];
    if (typeof first === "object" && first !== null && "secure_url" in first && typeof first.secure_url === "string") {
      url = first.secure_url;
    }
  }

  let result;
  try {
    result = await pool.query<{ id: string }>(
      `INSERT INTO chat_attachments (room_id, uploader_id, public_id, resource_type, url, name, size_bytes, mime_type, voice_duration_ms)
       VALUES ($1, $2, $3, 'video', $4, $5, $6, 'audio/mpeg', $7)
       RETURNING id`,
      [roomId, userId, uploaded.public_id, url, "Voice message.mp3", file.buffer.length, durationMs],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_VOICE] Saving voice message ${uploaded.public_id} of user ${userId} failed, removing it from Cloudinary: ${inspect(err, { depth: null })}\n`,
    );
    try {
      const destroyOptions = { resource_type: "video", invalidate: true, agent: cloudinaryAgent };
      await cloudinary.uploader.destroy(uploaded.public_id, destroyOptions);
    } catch (destroyErr) {
      process.stderr.write(
        `[CHAT_VOICE] Removing ${uploaded.public_id} from Cloudinary failed: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    throw err;
  }
  const id = result.rows[0]?.id;
  if (id === undefined) {
    throw new Error("INSERT ... RETURNING gave no row");
  }
  return {
    outcome: "uploaded",
    attachment: {
      id: id,
      name: "Voice message.mp3",
      size: file.buffer.length,
      mimeType: "audio/mpeg",
      url: url,
      voiceDurationMs: durationMs,
    },
  };
};

// ===========================================================================
// GET /chat/polls/:id   and   POST /chat/polls/:id/vote
// ===========================================================================
export type PollView = {
  id: string;
  question: string;
  options: { id: string; text: string; votes: number }[];
  totalVotes: number;
  hasVoted: boolean;
  userVoteIndex: number | null;
};

export type PollResult = { outcome: "found"; poll: PollView } | { outcome: "poll_not_found" };

export const getPoll = async (userId: string, pollId: string): Promise<PollResult> => {
  let pollResult;
  try {
    pollResult = await pool.query<{ id: string; room_id: string; question: string; options: string[] }>(
      `SELECT p.id, p.room_id, p.question, p.options
         FROM chat_polls p
        WHERE p.id = $1
          AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = p.room_id AND m.user_id = $2)`,
      [pollId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_POLL] Reading poll ${pollId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const poll = pollResult.rows[0];
  if (poll === undefined) {
    return { outcome: "poll_not_found" };
  }
  let votesResult;
  try {
    votesResult = await pool.query<{ user_id: string; option_index: number }>(
      `SELECT user_id, option_index FROM chat_poll_votes WHERE poll_id = $1`,
      [pollId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_POLL] Reading the votes of poll ${pollId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const counts: number[] = [];
  for (let index = 0; index < poll.options.length; index++) {
    counts.push(0);
  }
  let mine: number | null = null;
  for (const vote of votesResult.rows) {
    if (vote.option_index < counts.length) {
      counts[vote.option_index] = (counts[vote.option_index] ?? 0) + 1;
    }
    if (vote.user_id === userId) {
      mine = vote.option_index;
    }
  }
  const options: PollView["options"] = [];
  for (let index = 0; index < poll.options.length; index++) {
    options.push({ id: String(index), text: poll.options[index] ?? "", votes: counts[index] ?? 0 });
  }
  return {
    outcome: "found",
    poll: {
      id: poll.id,
      question: poll.question,
      options: options,
      totalVotes: votesResult.rows.length,
      hasVoted: mine !== null,
      userVoteIndex: mine,
    },
  };
};

export type VoteResult =
  | { outcome: "voted"; poll: PollView; roomId: string }
  | { outcome: "poll_not_found" }
  | { outcome: "invalid_option" }
  | { outcome: "already_voted" };

export const votePoll = async (userId: string, pollId: string, optionIndex: number): Promise<VoteResult> => {
  let pollResult;
  try {
    pollResult = await pool.query<{ room_id: string; options: string[] }>(
      `SELECT p.room_id, p.options
         FROM chat_polls p
        WHERE p.id = $1
          AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = p.room_id AND m.user_id = $2)`,
      [pollId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_POLL_VOTE] Reading poll ${pollId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const poll = pollResult.rows[0];
  if (poll === undefined) {
    return { outcome: "poll_not_found" };
  }
  if (optionIndex < 0 || optionIndex >= poll.options.length) {
    return { outcome: "invalid_option" };
  }
  let inserted;
  try {
    inserted = await pool.query(
      `INSERT INTO chat_poll_votes (poll_id, user_id, option_index) VALUES ($1, $2, $3)
       ON CONFLICT (poll_id, user_id) DO NOTHING
       RETURNING user_id`,
      [pollId, userId, optionIndex],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_POLL_VOTE] User ${userId} voting in poll ${pollId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (inserted.rows.length === 0) {
    return { outcome: "already_voted" };
  }
  const read = await getPoll(userId, pollId);
  if (read.outcome !== "found") {
    return { outcome: "poll_not_found" };
  }
  return { outcome: "voted", poll: read.poll, roomId: poll.room_id };
};
