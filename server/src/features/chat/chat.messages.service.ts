// src/features/chat/chat.messages.service.ts
//
// Database work for what people do over the live connection: send, edit and delete
// messages, react, roll dice, start polls, and moderate (time out, kick, ban and their
// undos). Expected outcomes are RETURNED; only unexpected failures are THROWN. The
// socket (chat.socket.ts) checks the input's shape and sends the live events.
import { inspect } from "node:util";
import { randomInt } from "node:crypto";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { canActOn, canDo, isModeratorRole, roleFromPermissions } from "./chat.permissions.ts";
import { readMembership, readMessageViews, readRoom } from "./chat.rooms.service.ts";
import {
  MENTION_EVERYONE,
  MENTION_PATTERN,
  MENTIONS_PER_MESSAGE_MAX,
  REACTIONS_MAX_DISTINCT_PER_MESSAGE,
} from "./chat.types.ts";
import type { ChatMessageView, ChatReactionView, RoomModAction } from "./chat.types.ts";

// ===========================================================================
// SEND_MESSAGE
// ===========================================================================
export type SendMessageResult =
  | { outcome: "sent"; message: ChatMessageView; isDirectMessage: boolean }
  | { outcome: "not_member" }
  | { outcome: "timed_out"; until: Date }
  | { outcome: "slow_mode"; waitSeconds: number }
  | { outcome: "not_friends" }
  | { outcome: "reply_not_found" }
  | { outcome: "attachments_unavailable" }
  | { outcome: "voice_not_alone" };

export const sendMessage = async (
  userId: string,
  roomId: string,
  input: { content: string; replyToId: string | null; attachmentIds: string[] },
): Promise<SendMessageResult> => {
  const room = await readRoom(roomId);
  if (room === null) {
    return { outcome: "not_member" };
  }
  const membership = await readMembership(roomId, userId);
  if (membership === null) {
    return { outcome: "not_member" };
  }
  const now = Date.now();
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > now) {
    return { outcome: "timed_out", until: membership.mutedUntil };
  }

  // Slow mode: one message every N seconds; moderators are exempt.
  const isModerator = isModeratorRole(roleFromPermissions(membership.permissions));
  if (room.slow_mode_seconds > 0 && !isModerator && membership.lastMessageAt !== null) {
    const waitMs = membership.lastMessageAt.getTime() + room.slow_mode_seconds * 1000 - now;
    if (waitMs > 0) {
      return { outcome: "slow_mode", waitSeconds: Math.ceil(waitMs / 1000) };
    }
  }

  // A direct message needs the two people to still be friends (and no block).
  if (room.is_direct_message) {
    let friendResult;
    try {
      friendResult = await pool.query(
        `SELECT 1
           FROM chat_members other
           JOIN friendships f
             ON f.status = 'ACCEPTED'
            AND LEAST(f.requester_id, f.addressee_id) = LEAST($2::uuid, other.user_id)
            AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($2::uuid, other.user_id)
          WHERE other.room_id = $1 AND other.user_id <> $2
            AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id = $2 AND b.blocked_id = other.user_id)
                  OR (b.blocker_id = other.user_id AND b.blocked_id = $2)
            )`,
        [roomId, userId],
      );
    } catch (err) {
      process.stderr.write(
        `[CHAT_SEND] Checking the friendship behind direct message room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (friendResult.rows.length === 0) {
      return { outcome: "not_friends" };
    }
  }

  // Who the message is for: the author of the message replied to...
  const mentionedUserIds = new Set<string>();
  if (input.replyToId !== null) {
    let replyResult;
    try {
      replyResult = await pool.query<{ sender_id: string | null }>(
        `SELECT sender_id FROM chat_messages WHERE id = $1 AND room_id = $2`,
        [input.replyToId, roomId],
      );
    } catch (err) {
      process.stderr.write(`[CHAT_SEND] Checking reply target ${input.replyToId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const replyRow = replyResult.rows[0];
    if (replyRow === undefined) {
      return { outcome: "reply_not_found" };
    }
    if (replyRow.sender_id !== null && replyRow.sender_id !== userId) {
      mentionedUserIds.add(replyRow.sender_id);
    }
  }

  // ...and everyone named with @username who is in the room (at most 20 names).
  const mentionedNames = new Set<string>();
  for (const match of input.content.matchAll(MENTION_PATTERN)) {
    const name = match[2];
    if (name === undefined || name.toLowerCase() === "everyone") {
      continue;
    }
    mentionedNames.add(name.toLowerCase());
    if (mentionedNames.size >= MENTIONS_PER_MESSAGE_MAX) {
      break;
    }
  }
  if (mentionedNames.size > 0) {
    let namedResult;
    try {
      namedResult = await pool.query<{ id: string }>(
        `SELECT u.id
           FROM chat_members cm
           JOIN users u ON u.id = cm.user_id
          WHERE cm.room_id = $1 AND lower(u.username) = ANY($2::text[]) AND u.id <> $3`,
        [roomId, [...mentionedNames], userId],
      );
    } catch (err) {
      process.stderr.write(`[CHAT_SEND] Finding the people mentioned in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const row of namedResult.rows) {
      mentionedUserIds.add(row.id);
    }
  }

  // @everyone: room owner and moderators only, never in direct messages. From anyone
  // else it stays plain text.
  const everyonePattern = new RegExp(`(^|[^a-zA-Z0-9_@])${MENTION_EVERYONE}(?![a-zA-Z0-9_-])`, "i");
  const canMentionEveryone = !room.is_direct_message && (room.owner_id === userId || isModerator);
  const mentionsEveryone = canMentionEveryone && everyonePattern.test(input.content);

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_SEND] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let messageId: string;
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content, reply_to_id, mentions_everyone)
       VALUES ($1, $2, 'TEXT', $3, $4, $5)
       RETURNING id`,
      [roomId, userId, input.content, input.replyToId, mentionsEveryone],
    );
    const insertedId = inserted.rows[0]?.id;
    if (insertedId === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    messageId = insertedId;
    if (input.attachmentIds.length > 0) {
      // Only the sender's own files, uploaded to this room, and not sent yet.
      const attached = await client.query<{ id: string; voice_duration_ms: number | null }>(
        `UPDATE chat_attachments SET message_id = $1
          WHERE id = ANY($2::uuid[]) AND uploader_id = $3 AND room_id = $4 AND message_id IS NULL
          RETURNING id, voice_duration_ms`,
        [messageId, input.attachmentIds, userId, roomId],
      );
      if (attached.rows.length !== input.attachmentIds.length) {
        await client.query("ROLLBACK");
        return { outcome: "attachments_unavailable" };
      }
      // A voice message goes on its own: no text and no other files with it.
      let hasVoice = false;
      for (const row of attached.rows) {
        if (row.voice_duration_ms !== null) {
          hasVoice = true;
        }
      }
      if (hasVoice && (attached.rows.length > 1 || input.content !== "")) {
        await client.query("ROLLBACK");
        return { outcome: "voice_not_alone" };
      }
    }
    if (mentionedUserIds.size > 0) {
      await client.query(
        `INSERT INTO chat_mentions (message_id, user_id, room_id)
         SELECT $1, unnest($2::uuid[]), $3
         ON CONFLICT DO NOTHING`,
        [messageId, [...mentionedUserIds], roomId],
      );
    }
    // Writing in a room means you've read it up to here.
    await client.query(
      `UPDATE chat_members SET message_count = message_count + 1, last_message_at = now(), last_read_at = now()
        WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_SEND] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_SEND] User ${userId} sending in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }

  const views = await readMessageViews([messageId]);
  const message = views.get(messageId);
  if (message === undefined) {
    throw new Error(`message ${messageId} vanished right after it was sent`);
  }
  return { outcome: "sent", message: message, isDirectMessage: room.is_direct_message };
};

// ===========================================================================
// EDIT_MESSAGE
// ===========================================================================
export type EditMessageResult =
  | { outcome: "edited"; messageId: string; content: string; updatedAt: string }
  | { outcome: "timed_out" }
  | { outcome: "not_editable" };

export const editMessage = async (
  userId: string,
  roomId: string,
  messageId: string,
  content: string,
): Promise<EditMessageResult> => {
  let membership;
  try {
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_EDIT] Reading membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (membership === null) {
    return { outcome: "not_editable" };
  }
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > Date.now()) {
    return { outcome: "timed_out" };
  }
  let result;
  try {
    // Your own text message, not deleted, in a room you're still in. Voice messages
    // have no text to edit.
    result = await pool.query<{ edited_at: Date }>(
      `UPDATE chat_messages m SET content = $4, edited_at = now()
        WHERE m.id = $1 AND m.room_id = $2 AND m.sender_id = $3 AND m.type = 'TEXT' AND NOT m.is_deleted
          AND EXISTS (SELECT 1 FROM chat_members cm WHERE cm.room_id = $2 AND cm.user_id = $3)
          AND NOT EXISTS (SELECT 1 FROM chat_attachments a WHERE a.message_id = m.id AND a.voice_duration_ms IS NOT NULL)
        RETURNING m.edited_at`,
      [messageId, roomId, userId, content],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_EDIT] User ${userId} editing message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_editable" };
  }
  return { outcome: "edited", messageId: messageId, content: content, updatedAt: row.edited_at.toISOString() };
};

// ===========================================================================
// DELETE_MESSAGE
// ===========================================================================
export type DeleteMessageResult =
  | { outcome: "deleted"; messageId: string; byModerator: boolean }
  | { outcome: "message_not_found" }
  | { outcome: "timed_out" }
  | { outcome: "not_allowed" };

export const deleteMessage = async (userId: string, roomId: string, messageId: string): Promise<DeleteMessageResult> => {
  let membership;
  try {
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_DELETE] Reading membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (membership === null) {
    return { outcome: "not_allowed" };
  }
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > Date.now()) {
    return { outcome: "timed_out" };
  }
  let messageResult;
  try {
    messageResult = await pool.query<{ sender_id: string | null; content: string; type: string; is_deleted: boolean }>(
      `SELECT sender_id, content, type, is_deleted FROM chat_messages WHERE id = $1 AND room_id = $2`,
      [messageId, roomId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_DELETE] Reading message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const message = messageResult.rows[0];
  if (message === undefined || message.is_deleted || message.type === "JOIN") {
    return { outcome: "message_not_found" };
  }
  const isOwn = message.sender_id === userId;
  if (!isOwn && !canDo(membership.permissions, "DELETE_MESSAGE")) {
    return { outcome: "not_allowed" };
  }

  let filesResult;
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_DELETE] Getting a database connection for message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    // The text is wiped. When a moderator removes someone else's message, the log
    // keeps the text (90 days) so other moderators can check the deletion.
    await client.query(`UPDATE chat_messages SET is_deleted = true, content = '' WHERE id = $1`, [messageId]);
    await client.query(`DELETE FROM chat_reactions WHERE message_id = $1`, [messageId]);
    filesResult = await client.query<{ public_id: string; resource_type: "image" | "video" | "raw" }>(
      `DELETE FROM chat_attachments WHERE message_id = $1 RETURNING public_id, resource_type`,
      [messageId],
    );
    if (!isOwn) {
      let loggedText = message.content;
      if (loggedText === "" && filesResult.rows.length > 0) {
        loggedText = "(files)";
      }
      await client.query(
        `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, message_text)
         VALUES ($1, 'MESSAGE_DELETED', $2, $3, $4)`,
        [roomId, userId, message.sender_id, loggedText === "" ? null : loggedText],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_DELETE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_DELETE] User ${userId} deleting message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }

  // The files go too. A failure here only leaves a file nobody links to any more.
  for (const file of filesResult.rows) {
    try {
      // Built first: the SDK's types don't list `agent`, which it does pass on.
      const destroyOptions = { resource_type: file.resource_type, invalidate: true, agent: cloudinaryAgent };
      await cloudinary.uploader.destroy(file.public_id, destroyOptions);
    } catch (err) {
      process.stderr.write(
        `[CHAT_DELETE] Removing file ${file.public_id} of deleted message ${messageId} from Cloudinary failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  return { outcome: "deleted", messageId: messageId, byModerator: !isOwn };
};

// ===========================================================================
// ADD_REACTION (adds it, or takes it back)
// ===========================================================================
export type ReactionResult =
  | { outcome: "updated"; messageId: string; reactions: ChatReactionView[] }
  | { outcome: "timed_out" }
  | { outcome: "message_not_found" }
  | { outcome: "too_many_reactions" };

export const toggleReaction = async (
  userId: string,
  roomId: string,
  messageId: string,
  emoji: string,
): Promise<ReactionResult> => {
  let membership;
  try {
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_REACTION] Reading membership of user ${userId} in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (membership === null) {
    return { outcome: "message_not_found" };
  }
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > Date.now()) {
    return { outcome: "timed_out" };
  }
  let messageResult;
  try {
    messageResult = await pool.query(
      `SELECT 1 FROM chat_messages m
        WHERE m.id = $1 AND m.room_id = $2 AND NOT m.is_deleted AND m.type IN ('TEXT', 'POLL')
          AND EXISTS (SELECT 1 FROM chat_members cm WHERE cm.room_id = $2 AND cm.user_id = $3)`,
      [messageId, roomId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REACTION] Reading message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (messageResult.rows.length === 0) {
    return { outcome: "message_not_found" };
  }

  try {
    const removed = await pool.query(
      `DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3 RETURNING emoji`,
      [messageId, userId, emoji],
    );
    if (removed.rows.length === 0) {
      // A new emoji on this message counts towards the limit; one already there doesn't.
      const distinct = await pool.query<{ already_there: boolean; distinct_count: string }>(
        `SELECT bool_or(emoji = $2) AS already_there, count(DISTINCT emoji) AS distinct_count
           FROM chat_reactions WHERE message_id = $1`,
        [messageId, emoji],
      );
      const row = distinct.rows[0];
      if (row !== undefined && row.already_there !== true && Number(row.distinct_count) >= REACTIONS_MAX_DISTINCT_PER_MESSAGE) {
        return { outcome: "too_many_reactions" };
      }
      await pool.query(
        `INSERT INTO chat_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [messageId, userId, emoji],
      );
    }
  } catch (err) {
    process.stderr.write(
      `[CHAT_REACTION] User ${userId} toggling ${JSON.stringify(emoji)} on message ${messageId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let reactionsResult;
  try {
    reactionsResult = await pool.query<{ user_id: string; emoji: string }>(
      `SELECT user_id, emoji FROM chat_reactions WHERE message_id = $1 ORDER BY created_at ASC`,
      [messageId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_REACTION] Reading reactions of message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const reactions: ChatReactionView[] = [];
  for (const row of reactionsResult.rows) {
    reactions.push({ messageId: messageId, userId: row.user_id, emoji: row.emoji });
  }
  return { outcome: "updated", messageId: messageId, reactions: reactions };
};

// ===========================================================================
// A room event line (dice, moderation): a SYSTEM message
// ===========================================================================
export const postSystemMessage = async (roomId: string, actorId: string, text: string): Promise<ChatMessageView> => {
  let inserted;
  try {
    inserted = await pool.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'SYSTEM', $3) RETURNING id`,
      [roomId, actorId, text.slice(0, 2000)],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_SYSTEM] Posting a system line in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const id = inserted.rows[0]?.id;
  if (id === undefined) {
    throw new Error("INSERT ... RETURNING gave no row");
  }
  const views = await readMessageViews([id]);
  const view = views.get(id);
  if (view === undefined) {
    throw new Error(`system message ${id} vanished right after it was posted`);
  }
  return view;
};

/** /dice: a number from 1 to 6, decided here (never by the browser). */
export const rollDice = (): number => {
  try {
    return randomInt(1, 7);
  } catch (err) {
    process.stderr.write(`[CHAT_DICE] Generating a dice roll failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

export type RollDiceResult =
  | { outcome: "rolled"; message: ChatMessageView }
  | { outcome: "not_member" }
  | { outcome: "timed_out" }
  | { outcome: "slow_mode"; waitSeconds: number }
  | { outcome: "not_friends" };

export const rollDiceInRoom = async (
  userId: string,
  username: string,
  roomId: string,
): Promise<RollDiceResult> => {
  let room;
  let membership;
  try {
    room = await readRoom(roomId);
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_DICE] Reading room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (room === null || membership === null) {
    return { outcome: "not_member" };
  }
  const now = Date.now();
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > now) {
    return { outcome: "timed_out" };
  }
  const isModerator = isModeratorRole(roleFromPermissions(membership.permissions));
  if (room.slow_mode_seconds > 0 && !isModerator && membership.lastMessageAt !== null) {
    const waitMs = membership.lastMessageAt.getTime() + room.slow_mode_seconds * 1000 - now;
    if (waitMs > 0) {
      return { outcome: "slow_mode", waitSeconds: Math.ceil(waitMs / 1000) };
    }
  }
  if (room.is_direct_message) {
    let friendResult;
    try {
      friendResult = await pool.query(
        `SELECT 1
           FROM chat_members other
           JOIN friendships f
             ON f.status = 'ACCEPTED'
            AND LEAST(f.requester_id, f.addressee_id) = LEAST($2::uuid, other.user_id)
            AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($2::uuid, other.user_id)
          WHERE other.room_id = $1 AND other.user_id <> $2
            AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id = $2 AND b.blocked_id = other.user_id)
                  OR (b.blocker_id = other.user_id AND b.blocked_id = $2)
            )`,
        [roomId, userId],
      );
    } catch (err) {
      process.stderr.write(`[CHAT_DICE] Checking friendship behind DM room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (friendResult.rows.length === 0) {
      return { outcome: "not_friends" };
    }
  }
  let rolled = 1;
  try {
    rolled = randomInt(1, 7);
  } catch (err) {
    process.stderr.write(`[CHAT_DICE] Generating a dice roll in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_DICE] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let messageId: string;
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'SYSTEM', $3) RETURNING id`,
      [roomId, userId, `${username} rolled a ${rolled} 🎲`],
    );
    const insertedId = inserted.rows[0]?.id;
    if (insertedId === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    messageId = insertedId;
    await client.query(
      `UPDATE chat_members SET last_message_at = now(), last_read_at = GREATEST(last_read_at, now()) WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_DICE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_DICE] User ${userId} rolling dice in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
  let views;
  try {
    views = await readMessageViews([messageId]);
  } catch (err) {
    process.stderr.write(`[CHAT_DICE] Reading back dice message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const view = views.get(messageId);
  if (view === undefined) {
    throw new Error(`dice message ${messageId} vanished right after it was posted`);
  }
  return { outcome: "rolled", message: view };
};

// ===========================================================================
// /poll
// ===========================================================================
export type CreatePollResult =
  | { outcome: "created"; message: ChatMessageView; isDirectMessage: boolean }
  | { outcome: "not_member" }
  | { outcome: "timed_out" }
  | { outcome: "slow_mode"; waitSeconds: number }
  | { outcome: "not_friends" };

export const createPoll = async (
  userId: string,
  roomId: string,
  question: string,
  options: string[],
): Promise<CreatePollResult> => {
  let room;
  let membership;
  try {
    room = await readRoom(roomId);
    membership = await readMembership(roomId, userId);
  } catch (err) {
    process.stderr.write(`[CHAT_POLL_CREATE] Reading room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (room === null || membership === null) {
    return { outcome: "not_member" };
  }
  const now = Date.now();
  if (membership.mutedUntil !== null && membership.mutedUntil.getTime() > now) {
    return { outcome: "timed_out" };
  }
  const isModerator = isModeratorRole(roleFromPermissions(membership.permissions));
  if (room.slow_mode_seconds > 0 && !isModerator && membership.lastMessageAt !== null) {
    const waitMs = membership.lastMessageAt.getTime() + room.slow_mode_seconds * 1000 - now;
    if (waitMs > 0) {
      return { outcome: "slow_mode", waitSeconds: Math.ceil(waitMs / 1000) };
    }
  }
  if (room.is_direct_message) {
    let friendResult;
    try {
      friendResult = await pool.query(
        `SELECT 1
           FROM chat_members other
           JOIN friendships f
             ON f.status = 'ACCEPTED'
            AND LEAST(f.requester_id, f.addressee_id) = LEAST($2::uuid, other.user_id)
            AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($2::uuid, other.user_id)
          WHERE other.room_id = $1 AND other.user_id <> $2
            AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id = $2 AND b.blocked_id = other.user_id)
                  OR (b.blocker_id = other.user_id AND b.blocked_id = $2)
            )`,
        [roomId, userId],
      );
    } catch (err) {
      process.stderr.write(`[CHAT_POLL_CREATE] Checking friendship behind DM room ${roomId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (friendResult.rows.length === 0) {
      return { outcome: "not_friends" };
    }
  }
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_POLL_CREATE] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let messageId: string;
  try {
    await client.query("BEGIN");
    const poll = await client.query<{ id: string }>(
      `INSERT INTO chat_polls (room_id, creator_id, question, options) VALUES ($1, $2, $3, $4) RETURNING id`,
      [roomId, userId, question, options],
    );
    const pollId = poll.rows[0]?.id;
    if (pollId === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    const message = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content, poll_id) VALUES ($1, $2, 'POLL', '', $3) RETURNING id`,
      [roomId, userId, pollId],
    );
    const insertedId = message.rows[0]?.id;
    if (insertedId === undefined) {
      throw new Error("INSERT ... RETURNING gave no row");
    }
    messageId = insertedId;
    await client.query(
      `UPDATE chat_members SET message_count = message_count + 1, last_message_at = now(), last_read_at = GREATEST(last_read_at, now()) WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_POLL_CREATE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_POLL_CREATE] User ${userId} starting a poll in room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
  let views;
  try {
    views = await readMessageViews([messageId]);
  } catch (err) {
    process.stderr.write(`[CHAT_POLL_CREATE] Reading back poll message ${messageId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const view = views.get(messageId);
  if (view === undefined) {
    throw new Error(`poll message ${messageId} vanished right after it was posted`);
  }
  return { outcome: "created", message: view, isDirectMessage: room.is_direct_message };
};

// ===========================================================================
// Moderation: TIMEOUT, UNTIMEOUT, KICK, BAN, UNBAN
// ===========================================================================
export type ModerationType = "TIMEOUT" | "UNTIMEOUT" | "KICK" | "BAN" | "UNBAN";

export type ModerateResult =
  | {
      outcome: "done";
      type: ModerationType;
      targetId: string;
      targetUsername: string;
      /** TIMEOUT: until when. */
      mutedUntil: Date | null;
      announcement: ChatMessageView;
    }
  | { outcome: "room_not_found" }
  | { outcome: "is_class_room" }
  | { outcome: "not_allowed" }
  | { outcome: "cannot_moderate_self" }
  | { outcome: "user_not_found" }
  | { outcome: "not_member" }
  | { outcome: "cannot_act_on_member"; targetUsername: string; isOwner: boolean }
  | { outcome: "not_timed_out"; targetUsername: string }
  | { outcome: "not_banned"; targetUsername: string }
  | { outcome: "already_banned"; targetUsername: string };

const PERMISSION_NEEDED: Record<ModerationType, RoomModAction> = {
  TIMEOUT: "TIMEOUT",
  UNTIMEOUT: "UNTIMEOUT",
  KICK: "KICK",
  BAN: "BAN",
  UNBAN: "UNBAN",
};

export const moderate = async (input: {
  actorId: string;
  roomId: string;
  /** Either the id (member menu, panel) or the username (slash commands). */
  targetId: string | null;
  targetUsername: string | null;
  type: ModerationType;
  /** Already checked: required for TIMEOUT, KICK and BAN. */
  reason: string;
  minutes: number;
}): Promise<ModerateResult> => {
  const room = await readRoom(input.roomId);
  if (room === null || room.is_direct_message) {
    return { outcome: "room_not_found" };
  }
  const actor = await readMembership(input.roomId, input.actorId);
  if (actor === null) {
    if (room.is_private) {
      return { outcome: "room_not_found" };
    }
    return { outcome: "not_allowed" };
  }
  if (
    room.learn_class_id !== null &&
    (input.type === "KICK" || input.type === "BAN" || input.type === "UNBAN")
  ) {
    return { outcome: "is_class_room" };
  }
  if (!canDo(actor.permissions, PERMISSION_NEEDED[input.type])) {
    return { outcome: "not_allowed" };
  }

  let targetResult;
  try {
    targetResult = await pool.query<{ id: string; username: string }>(
      `SELECT id, username FROM users WHERE ($1::uuid IS NOT NULL AND id = $1) OR ($1::uuid IS NULL AND username = $2)`,
      [input.targetId, (input.targetUsername ?? "").toLowerCase()],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_MODERATE] Reading the target of ${input.type} in room ${input.roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const target = targetResult.rows[0];
  if (target === undefined) {
    return { outcome: "user_not_found" };
  }
  if (target.id === input.actorId) {
    return { outcome: "cannot_moderate_self" };
  }
  const targetMembership = await readMembership(input.roomId, target.id);
  // UNBAN and BAN may target someone who already left; the rest need a member.
  if (targetMembership === null && input.type !== "UNBAN" && input.type !== "BAN") {
    return { outcome: "not_member" };
  }
  if (input.type !== "UNBAN") {
    let targetRole = roleFromPermissions([]);
    if (targetMembership !== null) {
      targetRole = roleFromPermissions(targetMembership.permissions);
    }
    const allowed = canActOn({
      actorId: input.actorId,
      actorRole: roleFromPermissions(actor.permissions),
      targetId: target.id,
      targetRole: targetRole,
      ownerId: room.owner_id,
    });
    if (!allowed) {
      return { outcome: "cannot_act_on_member", targetUsername: target.username, isOwner: target.id === room.owner_id };
    }
  }

  // The moderator's reason, quoted, so it reads as their words.
  let why = "";
  if (input.reason !== "") {
    why = ` Reason: "${input.reason}"`;
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_MOD] Getting a database connection for room ${input.roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let announcementText = "";
  let mutedUntil: Date | null = null;
  try {
    await client.query("BEGIN");

    if (input.type === "TIMEOUT") {
      mutedUntil = new Date(Date.now() + input.minutes * 60_000);
      await client.query(`UPDATE chat_members SET muted_until = $3 WHERE room_id = $1 AND user_id = $2`, [
        input.roomId,
        target.id,
        mutedUntil,
      ]);
      // A new timeout replaces a running one.
      await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
        [input.roomId, target.id],
      );
      await client.query(
        `INSERT INTO chat_sanctions (room_id, target_id, moderator_id, type, reason, expires_at)
         VALUES ($1, $2, $3, 'TIMEOUT', $4, $5)`,
        [input.roomId, target.id, input.actorId, input.reason, mutedUntil],
      );
      let detail = `${input.minutes} minutes`;
      if (input.reason !== "") {
        detail = `${input.minutes} minutes, "${input.reason}"`;
      }
      await client.query(
        `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail) VALUES ($1, 'TIMEOUT', $2, $3, $4)`,
        [input.roomId, input.actorId, target.id, detail],
      );
      announcementText = `${target.username} was timed out for ${input.minutes} minutes.${why}`;
    }

    if (input.type === "UNTIMEOUT") {
      const mutedUntilBefore = targetMembership?.mutedUntil ?? null;
      if (mutedUntilBefore === null || mutedUntilBefore.getTime() <= Date.now()) {
        await client.query("ROLLBACK");
        return { outcome: "not_timed_out", targetUsername: target.username };
      }
      await client.query(`UPDATE chat_members SET muted_until = NULL WHERE room_id = $1 AND user_id = $2`, [input.roomId, target.id]);
      await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
        [input.roomId, target.id],
      );
      await client.query(`INSERT INTO chat_activity (room_id, kind, actor_id, target_id) VALUES ($1, 'UNTIMEOUT', $2, $3)`, [
        input.roomId,
        input.actorId,
        target.id,
      ]);
      announcementText = `${target.username}'s timeout was removed.`;
    }

    if (input.type === "KICK" || input.type === "BAN") {
      if (input.type === "BAN") {
        const existing = await client.query(
          `SELECT 1 FROM chat_sanctions WHERE room_id = $1 AND target_id = $2 AND type = 'BAN' AND ended_at IS NULL`,
          [input.roomId, target.id],
        );
        if (existing.rows.length > 0) {
          await client.query("ROLLBACK");
          return { outcome: "already_banned", targetUsername: target.username };
        }
      }
      await client.query(`DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2`, [input.roomId, target.id]);
      // Their running timeout ends with the membership.
      await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
        [input.roomId, target.id],
      );
      // A kick is over at once (they can join again); a ban stays until removed.
      await client.query(
        `INSERT INTO chat_sanctions (room_id, target_id, moderator_id, type, reason, ended_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 = 'KICK' THEN now() ELSE NULL END)`,
        [input.roomId, target.id, input.actorId, input.type, input.reason],
      );
      let detail: string | null = null;
      if (input.reason !== "") {
        detail = `"${input.reason}"`;
      }
      await client.query(
        `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail) VALUES ($1, $2, $3, $4, $5)`,
        [input.roomId, input.type, input.actorId, target.id, detail],
      );
      if (input.type === "BAN") {
        announcementText = `${target.username} was banned.${why}`;
      } else {
        announcementText = `${target.username} was kicked.${why}`;
      }
    }

    if (input.type === "UNBAN") {
      const ended = await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'BAN' AND ended_at IS NULL
          RETURNING id`,
        [input.roomId, target.id],
      );
      if (ended.rows.length === 0) {
        await client.query("ROLLBACK");
        return { outcome: "not_banned", targetUsername: target.username };
      }
      await client.query(`INSERT INTO chat_activity (room_id, kind, actor_id, target_id) VALUES ($1, 'UNBAN', $2, $3)`, [
        input.roomId,
        input.actorId,
        target.id,
      ]);
      announcementText = `${target.username}'s ban was removed. They can join again.`;
    }

    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_MODERATE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[CHAT_MODERATE] ${input.type} of ${target.id} by ${input.actorId} in room ${input.roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  } finally {
    client.release();
  }

  const announcement = await postSystemMessage(input.roomId, input.actorId, announcementText);
  return {
    outcome: "done",
    type: input.type,
    targetId: target.id,
    targetUsername: target.username,
    mutedUntil: mutedUntil,
    announcement: announcement,
  };
};

/** The room's moderators (for "a new report" notices). */
export const readRoomModeratorIds = async (roomId: string): Promise<string[]> => {
  let result;
  try {
    result = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM chat_members WHERE room_id = $1 AND cardinality(permissions) > 0`,
      [roomId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_MODERATORS] Reading the moderators of room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const ids: string[] = [];
  for (const row of result.rows) {
    ids.push(row.user_id);
  }
  return ids;
};
