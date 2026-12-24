// src/features/chat/chat.unread.service.ts
//
// Unread counts, the direct message list, "read" and mute. All private to the person:
// nobody else sees where someone stopped reading (no read receipts).
//
//   Direct messages: every message from the friend since last read is counted.
//   Rooms:           the count only drives a quiet dot; the badge is the mention count
//                    (@username, @everyone, replies to you).
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { DELETED_USER, MESSAGE_PREVIEW_LENGTH, UNREAD_COUNT_CAP, VOICE_MESSAGE_PREVIEW } from "./chat.types.ts";
import type { ChatConversationView, ChatUnreadView, MuteDuration } from "./chat.types.ts";

// ===========================================================================
// GET /chat/unread
// ===========================================================================
export const listUnread = async (userId: string): Promise<ChatUnreadView[]> => {
  let result;
  try {
    result = await pool.query<{
      room_id: string;
      is_direct_message: boolean;
      last_read_at: Date;
      muted_forever: boolean;
      muted_until: Date | null;
      unread_count: string;
      named_count: string;
      everyone_count: string;
    }>(
      `SELECT cm.room_id, r.is_direct_message, cm.last_read_at,
              COALESCE(cm.alerts_muted_until = 'infinity', false) AS muted_forever,
              CASE WHEN cm.alerts_muted_until > now() AND cm.alerts_muted_until <> 'infinity'
                   THEN cm.alerts_muted_until END AS muted_until,
              (SELECT count(*) FROM (
                 SELECT 1 FROM chat_messages m
                  WHERE m.room_id = cm.room_id AND m.created_at > cm.last_read_at
                    AND (m.type IN ('TEXT', 'POLL') OR (m.type = 'CALL' AND m.call_outcome = 'missed')) AND NOT m.is_deleted
                    AND (m.sender_id IS NULL OR m.sender_id <> $1)
                  LIMIT $2) counted) AS unread_count,
              (SELECT count(*) FROM (
                 SELECT 1 FROM chat_mentions mn
                   JOIN chat_messages m ON m.id = mn.message_id
                  WHERE mn.user_id = $1 AND mn.room_id = cm.room_id AND mn.created_at > cm.last_read_at
                    AND NOT m.is_deleted AND NOT m.mentions_everyone
                  LIMIT $2) counted) AS named_count,
              (SELECT count(*) FROM (
                 SELECT 1 FROM chat_messages m
                  WHERE m.room_id = cm.room_id AND m.mentions_everyone AND m.created_at > cm.last_read_at
                    AND NOT m.is_deleted AND (m.sender_id IS NULL OR m.sender_id <> $1)
                  LIMIT $2) counted) AS everyone_count
         FROM chat_members cm
         JOIN chat_rooms r ON r.id = cm.room_id
        WHERE cm.user_id = $1
          AND (
            NOT r.is_direct_message
            OR EXISTS (
              SELECT 1
                FROM chat_members other
                JOIN friendships f
                  ON f.status = 'ACCEPTED'
                 AND LEAST(f.requester_id, f.addressee_id) = LEAST($1::uuid, other.user_id)
                 AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($1::uuid, other.user_id)
               WHERE other.room_id = r.id AND other.user_id <> $1
            )
          )`,
      [userId, UNREAD_COUNT_CAP],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_UNREAD] Counting unread messages for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const views: ChatUnreadView[] = [];
  for (const row of result.rows) {
    let mutedUntil: string | null = null;
    if (row.muted_forever) {
      mutedUntil = "forever";
    } else if (row.muted_until !== null) {
      mutedUntil = row.muted_until.toISOString();
    }
    views.push({
      roomId: row.room_id,
      isDirectMessage: row.is_direct_message,
      unreadCount: Number(row.unread_count),
      mentionCount: Math.min(Number(row.named_count) + Number(row.everyone_count), UNREAD_COUNT_CAP),
      lastReadAt: row.last_read_at.toISOString(),
      mutedUntil: mutedUntil,
    });
  }
  return views;
};

// ===========================================================================
// GET /chat/conversations
// ===========================================================================
/** Direct messages with current friends, latest activity first (like a phone's chat list). */
export const listConversations = async (userId: string): Promise<ChatConversationView[]> => {
  let result;
  try {
    result = await pool.query<{
      room_id: string;
      room_created_at: Date;
      friend_id: string;
      friend_username: string;
      friend_avatar_url: string | null;
      muted_forever: boolean;
      muted_until: Date | null;
      last_id: string | null;
      last_sender_id: string | null;
      last_content: string | null;
      last_type: string | null;
      last_is_deleted: boolean | null;
      last_created_at: Date | null;
      last_has_attachments: boolean | null;
      last_is_voice: boolean | null;
      last_call_kind: "audio" | "video" | null;
      last_call_outcome: "completed" | "missed" | "declined" | null;
      last_call_length_seconds: number | null;
      unread_count: string;
    }>(
      `SELECT r.id AS room_id, r.created_at AS room_created_at,
              u.id AS friend_id, u.username AS friend_username, u.avatar_url AS friend_avatar_url,
              COALESCE(me.alerts_muted_until = 'infinity', false) AS muted_forever,
              CASE WHEN me.alerts_muted_until > now() AND me.alerts_muted_until <> 'infinity'
                   THEN me.alerts_muted_until END AS muted_until,
              lm.id AS last_id, lm.sender_id AS last_sender_id, lm.content AS last_content,
              lm.type AS last_type, lm.is_deleted AS last_is_deleted, lm.created_at AS last_created_at,
              lm.has_attachments AS last_has_attachments, lm.is_voice AS last_is_voice,
              lm.call_kind AS last_call_kind, lm.call_outcome AS last_call_outcome,
              lm.call_length_seconds AS last_call_length_seconds,
              (SELECT count(*) FROM (
                 SELECT 1 FROM chat_messages m
                  WHERE m.room_id = r.id AND m.created_at > me.last_read_at
                    AND (m.type IN ('TEXT', 'POLL') OR (m.type = 'CALL' AND m.call_outcome = 'missed')) AND NOT m.is_deleted
                    AND (m.sender_id IS NULL OR m.sender_id <> $1)
                  LIMIT $2) counted) AS unread_count
         FROM chat_members me
         JOIN chat_rooms r ON r.id = me.room_id AND r.is_direct_message
         JOIN chat_members other ON other.room_id = r.id AND other.user_id <> me.user_id
         JOIN users u ON u.id = other.user_id
         JOIN friendships f
           ON f.status = 'ACCEPTED'
          AND LEAST(f.requester_id, f.addressee_id) = LEAST(me.user_id, other.user_id)
          AND GREATEST(f.requester_id, f.addressee_id) = GREATEST(me.user_id, other.user_id)
         LEFT JOIN LATERAL (
           SELECT m.id, m.sender_id, m.content, m.type, m.is_deleted, m.created_at,
                  m.call_kind, m.call_outcome, m.call_length_seconds,
                  EXISTS (SELECT 1 FROM chat_attachments a WHERE a.message_id = m.id) AS has_attachments,
                  EXISTS (SELECT 1 FROM chat_attachments a
                           WHERE a.message_id = m.id AND a.voice_duration_ms IS NOT NULL) AS is_voice
             FROM chat_messages m
            WHERE m.room_id = r.id AND m.type IN ('TEXT', 'POLL', 'CALL')
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT 1
         ) lm ON true
        WHERE me.user_id = $1
        ORDER BY COALESCE(lm.created_at, r.created_at) DESC, r.id DESC`,
      [userId, UNREAD_COUNT_CAP],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_CONVERSATIONS] Listing conversations for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const views: ChatConversationView[] = [];
  for (const row of result.rows) {
    let mutedUntil: string | null = null;
    if (row.muted_forever) {
      mutedUntil = "forever";
    } else if (row.muted_until !== null) {
      mutedUntil = row.muted_until.toISOString();
    }
    let lastMessage: ChatConversationView["lastMessage"] = null;
    if (row.last_id !== null && row.last_created_at !== null) {
      let preview = "";
      if (row.last_is_deleted !== true) {
        preview = (row.last_content ?? "").replace(/\s+/g, " ").trim();
        if (row.last_type === "POLL") {
          preview = "Poll";
        }
        if (row.last_is_voice === true) {
          preview = VOICE_MESSAGE_PREVIEW;
        }
      }
      if (preview.length > MESSAGE_PREVIEW_LENGTH) {
        preview = `${preview.slice(0, MESSAGE_PREVIEW_LENGTH - 1)}…`;
      }
      lastMessage = {
        id: row.last_id,
        senderId: row.last_sender_id,
        preview: preview,
        hasAttachments: row.last_has_attachments === true && row.last_is_deleted !== true,
        isVoice: row.last_is_voice === true && row.last_is_deleted !== true,
        call:
          row.last_type === "CALL" && row.last_call_kind !== null && row.last_call_outcome !== null
            ? { kind: row.last_call_kind, outcome: row.last_call_outcome, lengthSeconds: row.last_call_length_seconds ?? 0 }
            : null,
        isDeleted: row.last_is_deleted === true,
        createdAt: row.last_created_at.toISOString(),
      };
    }
    let activityAt = row.room_created_at.toISOString();
    if (row.last_created_at !== null) {
      activityAt = row.last_created_at.toISOString();
    }
    views.push({
      roomId: row.room_id,
      friend: {
        id: row.friend_id,
        username: row.friend_username ?? DELETED_USER.username,
        profileImage: row.friend_avatar_url,
      },
      lastMessage: lastMessage,
      unreadCount: Number(row.unread_count),
      mutedUntil: mutedUntil,
      activityAt: activityAt,
    });
  }
  return views;
};

// ===========================================================================
// POST /chat/rooms/:roomId/read
// ===========================================================================
export type MarkReadResult = { outcome: "read"; lastReadAt: string } | { outcome: "not_member" };

export const markRoomRead = async (userId: string, roomId: string): Promise<MarkReadResult> => {
  let result;
  try {
    // Never moves back (two tabs racing).
    result = await pool.query<{ last_read_at: Date }>(
      `UPDATE chat_members SET last_read_at = GREATEST(last_read_at, now())
        WHERE room_id = $1 AND user_id = $2
        RETURNING last_read_at`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_READ] User ${userId} marking room ${roomId} read failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_member" };
  }
  return { outcome: "read", lastReadAt: row.last_read_at.toISOString() };
};

// ===========================================================================
// PUT /chat/rooms/:roomId/mute
// ===========================================================================
export type MuteRoomResult = { outcome: "saved"; mutedUntil: string | null } | { outcome: "not_member" };

/** duration null = unmute. "forever" = until they unmute. */
export const setRoomMute = async (userId: string, roomId: string, duration: MuteDuration | null): Promise<MuteRoomResult> => {
  let untilSql = "NULL";
  if (duration === "8h") {
    untilSql = "now() + interval '8 hours'";
  } else if (duration === "1w") {
    untilSql = "now() + interval '7 days'";
  } else if (duration === "forever") {
    untilSql = "'infinity'::timestamptz";
  }
  let result;
  try {
    // untilSql is one of the fixed strings above, never user input.
    result = await pool.query<{ muted_until: Date | null; muted_forever: boolean }>(
      `UPDATE chat_members SET alerts_muted_until = ${untilSql}
        WHERE room_id = $1 AND user_id = $2
        RETURNING CASE WHEN alerts_muted_until <> 'infinity' THEN alerts_muted_until END AS muted_until,
                  COALESCE(alerts_muted_until = 'infinity', false) AS muted_forever`,
      [roomId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[CHAT_MUTE] User ${userId} setting mute ${String(duration)} on room ${roomId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_member" };
  }
  if (row.muted_forever) {
    return { outcome: "saved", mutedUntil: "forever" };
  }
  if (row.muted_until !== null) {
    return { outcome: "saved", mutedUntil: row.muted_until.toISOString() };
  }
  return { outcome: "saved", mutedUntil: null };
};
