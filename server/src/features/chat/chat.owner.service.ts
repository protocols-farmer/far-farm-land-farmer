// src/features/chat/chat.owner.service.ts
//
// What only a room's owner can do: edit the room, delete it, and hand it to another
// member (which also lets the owner leave). Expected outcomes are RETURNED; only
// unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { getRoomForUser, readMembership, readMessageViews, readRoom } from "./chat.rooms.service.ts";
import { ROOM_PERMISSIONS } from "./chat.types.ts";
import type { ChatMessageView, ChatRoomCategory, ChatRoomView } from "./chat.types.ts";

// ===========================================================================
// PATCH /chat/rooms/:roomId
// ===========================================================================
export type EditRoomResult =
  | { outcome: "edited"; room: ChatRoomView }
  | { outcome: "unchanged"; room: ChatRoomView }
  | { outcome: "room_not_found" }
  | { outcome: "is_class_room" }
  | { outcome: "not_owner" }
  | { outcome: "name_taken" };

export const editRoom = async (
  userId: string,
  roomId: string,
  input: { name: string; description: string | null; category: ChatRoomCategory },
): Promise<EditRoomResult> => {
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
  if (room.learn_class_id !== null) {
    return { outcome: "is_class_room" };
  }

  // What changed, for the activity log.
  const changes: string[] = [];
  if (room.name !== input.name) {
    changes.push(`name: ${room.name} → ${input.name}`);
  }
  if ((room.description ?? "") !== (input.description ?? "")) {
    changes.push("description");
  }
  if (room.category !== input.category) {
    changes.push(`category: ${room.category} → ${input.category}`);
  }
  if (changes.length === 0) {
    const unchanged = await getRoomForUser(roomId, userId);
    if (unchanged.outcome !== "found") {
      return { outcome: "room_not_found" };
    }
    return { outcome: "unchanged", room: unchanged.room };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_ROOM_EDIT] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    try {
      await client.query(`UPDATE chat_rooms SET name = $2, description = $3, category = $4 WHERE id = $1`, [
        roomId,
        input.name,
        input.description,
        input.category,
      ]);
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (code === "23505") {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackErr) {
          process.stderr.write(`[CHAT_ROOM_EDIT] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
        }
        return { outcome: "name_taken" };
      }
      throw err;
    }
    await client.query(`INSERT INTO chat_activity (room_id, kind, actor_id, detail) VALUES ($1, 'ROOM_EDITED', $2, $3)`, [
      roomId,
      userId,
      changes.join("; "),
    ]);
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_ROOM_EDIT] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_ROOM_EDIT] User ${userId} editing room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }

  const edited = await getRoomForUser(roomId, userId);
  if (edited.outcome !== "found") {
    return { outcome: "room_not_found" };
  }
  return { outcome: "edited", room: edited.room };
};

// ===========================================================================
// DELETE /chat/rooms/:roomId
// ===========================================================================
export type DeleteRoomResult =
  | { outcome: "deleted"; name: string; memberIds: string[] }
  | { outcome: "room_not_found" }
  | { outcome: "is_class_room" }
  | { outcome: "not_owner" };

/** Deletes the room with its messages, files, polls, reports and log. Can't be undone. */
export const deleteRoom = async (userId: string, roomId: string): Promise<DeleteRoomResult> => {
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
  if (room.learn_class_id !== null) {
    return { outcome: "is_class_room" };
  }

  let files: { public_id: string; resource_type: "image" | "video" | "raw" }[] = [];
  let memberIds: string[] = [];
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_ROOM_DELETE] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    // Lock the room so nobody joins or uploads while it's being deleted.
    const locked = await client.query(`SELECT 1 FROM chat_rooms WHERE id = $1 AND owner_id = $2 FOR UPDATE`, [roomId, userId]);
    if (locked.rows.length === 0) {
      await client.query("ROLLBACK");
      return { outcome: "not_owner" };
    }
    const filesResult = await client.query<{ public_id: string; resource_type: "image" | "video" | "raw" }>(
      `SELECT public_id, resource_type FROM chat_attachments WHERE room_id = $1`,
      [roomId],
    );
    files = filesResult.rows;
    const membersResult = await client.query<{ user_id: string }>(`SELECT user_id FROM chat_members WHERE room_id = $1`, [
      roomId,
    ]);
    memberIds = membersResult.rows.map((row) => row.user_id);
    // Everything else goes with it (ON DELETE CASCADE).
    await client.query(`DELETE FROM chat_rooms WHERE id = $1`, [roomId]);
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_ROOM_DELETE] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_ROOM_DELETE] User ${userId} deleting room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }

  // The files on Cloudinary. A failure is logged and doesn't undo the deletion (the
  // room is already gone); the file is unreachable without its row.
  for (const file of files) {
    const destroyOptions = { resource_type: file.resource_type, invalidate: true, agent: cloudinaryAgent };
    try {
      await cloudinary.uploader.destroy(file.public_id, destroyOptions);
    } catch (err) {
      process.stderr.write(
        `[CHAT_ROOM_DELETE] Removing file ${file.public_id} of deleted room ${roomId} from Cloudinary failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  return { outcome: "deleted", name: room.name, memberIds: memberIds };
};

// ===========================================================================
// POST /chat/rooms/:roomId/transfer
// ===========================================================================
export type TransferRoomResult =
  | { outcome: "transferred"; newOwnerId: string; newOwnerUsername: string; announcement: ChatMessageView | null }
  | { outcome: "room_not_found" }
  | { outcome: "is_class_room" }
  | { outcome: "not_owner" }
  | { outcome: "target_not_member" }
  | { outcome: "target_is_owner" };

/** The new owner becomes a red moderator (all permissions); the old owner stays one. */
export const transferRoom = async (userId: string, roomId: string, newOwnerId: string): Promise<TransferRoomResult> => {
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
  if (room.learn_class_id !== null) {
    return { outcome: "is_class_room" };
  }
  if (newOwnerId === userId) {
    return { outcome: "target_is_owner" };
  }

  let newOwnerUsername = "";
  let announcementId: string | null = null;
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_ROOM_TRANSFER] Getting a database connection for room ${roomId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    const target = await client.query<{ username: string }>(
      `SELECT u.username
         FROM chat_members cm
         JOIN users u ON u.id = cm.user_id
        WHERE cm.room_id = $1 AND cm.user_id = $2
        FOR UPDATE OF cm`,
      [roomId, newOwnerId],
    );
    const targetRow = target.rows[0];
    if (targetRow === undefined) {
      await client.query("ROLLBACK");
      return { outcome: "target_not_member" };
    }
    newOwnerUsername = targetRow.username;
    const moved = await client.query(`UPDATE chat_rooms SET owner_id = $3 WHERE id = $1 AND owner_id = $2 RETURNING id`, [
      roomId,
      userId,
      newOwnerId,
    ]);
    if (moved.rows.length === 0) {
      await client.query("ROLLBACK");
      return { outcome: "not_owner" };
    }
    // A timeout on the new owner ends: an owner can't be timed out.
    await client.query(`UPDATE chat_members SET permissions = $3, muted_until = NULL WHERE room_id = $1 AND user_id = $2`, [
      roomId,
      newOwnerId,
      [...ROOM_PERMISSIONS],
    ]);
    await client.query(
      `INSERT INTO chat_activity (room_id, kind, actor_id, target_id) VALUES ($1, 'OWNERSHIP_TRANSFERRED', $2, $3)`,
      [roomId, userId, newOwnerId],
    );
    const messageResult = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'SYSTEM', $3) RETURNING id`,
      [roomId, userId, `${newOwnerUsername} is now the owner of this room.`],
    );
    announcementId = messageResult.rows[0]?.id ?? null;
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_ROOM_TRANSFER] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(
      `[CHAT_ROOM_TRANSFER] User ${userId} giving room ${roomId} to ${newOwnerId} failed: ${inspect(err, { depth: null })}\n`,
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
  return { outcome: "transferred", newOwnerId: newOwnerId, newOwnerUsername: newOwnerUsername, announcement: announcement };
};
