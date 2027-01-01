// src/features/friends/friends.service.ts
//
// Database work for friends: requests, the friends list, blocking, and the direct
// message room two friends share (made when a request is accepted). Expected outcomes
// are RETURNED as { outcome: "..." }; only unexpected failures are THROWN.
//
// One friendships row per pair of people. A refused or cancelled request is deleted,
// so the person can ask again later. Blocking removes any friendship or request
// between the two, and stops new ones in both directions.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { readOnlineUsers } from "../chat/chat.events.ts";
import type { BlockedUser, FriendListItem, FriendshipView, FriendUser } from "./friends.types.ts";

type FriendshipRow = {
  id: string;
  status: "PENDING" | "ACCEPTED";
  requester_id: string;
  addressee_id: string;
  created_at: Date;
  accepted_at: Date | null;
  requester_username: string;
  requester_avatar_url: string | null;
  addressee_username: string;
  addressee_avatar_url: string | null;
};

const FRIENDSHIP_SELECT = `
  SELECT f.id, f.status, f.requester_id, f.addressee_id, f.created_at, f.accepted_at,
         rq.username AS requester_username, rq.avatar_url AS requester_avatar_url,
         ad.username AS addressee_username, ad.avatar_url AS addressee_avatar_url
    FROM friendships f
    JOIN users rq ON rq.id = f.requester_id
    JOIN users ad ON ad.id = f.addressee_id`;

const friendshipView = (row: FriendshipRow, online: Set<string>): FriendshipView => {
  let updatedAt = row.created_at.toISOString();
  if (row.accepted_at !== null) {
    updatedAt = row.accepted_at.toISOString();
  }
  return {
    id: row.id,
    status: row.status,
    requesterId: row.requester_id,
    addresseeId: row.addressee_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: updatedAt,
    requester: {
      id: row.requester_id,
      username: row.requester_username,
      profileImage: row.requester_avatar_url,
      presenceStatus: online.has(row.requester_id) ? "ONLINE" : "OFFLINE",
    },
    addressee: {
      id: row.addressee_id,
      username: row.addressee_username,
      profileImage: row.addressee_avatar_url,
      presenceStatus: online.has(row.addressee_id) ? "ONLINE" : "OFFLINE",
    },
  };
};

const readFriendship = async (friendshipId: string): Promise<FriendshipRow | null> => {
  let result;
  try {
    result = await pool.query<FriendshipRow>(`${FRIENDSHIP_SELECT} WHERE f.id = $1`, [friendshipId]);
  } catch (err) {
    process.stderr.write(`[FRIENDS] Reading friendship ${friendshipId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return result.rows[0] ?? null;
};

/** The two friends' direct message room, made if it doesn't exist yet. Returns its id. */
export const openDirectMessageRoom = async (client: PoolClient, userA: string, userB: string): Promise<string> => {
  let dmKey = `${userA}:${userB}`;
  if (userB < userA) {
    dmKey = `${userB}:${userA}`;
  }
  try {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO chat_rooms (name, is_direct_message, dm_key) VALUES ('dm', true, $1)
       ON CONFLICT (dm_key) WHERE dm_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [dmKey],
    );
    let roomId = inserted.rows[0]?.id;
    if (roomId === undefined) {
      const existing = await client.query<{ id: string }>(`SELECT id FROM chat_rooms WHERE dm_key = $1`, [dmKey]);
      roomId = existing.rows[0]?.id;
    }
    if (roomId === undefined) {
      throw new Error(`direct message room ${dmKey} neither inserted nor found`);
    }
    await client.query(
      `INSERT INTO chat_members (room_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT (room_id, user_id) DO NOTHING`,
      [roomId, userA, userB],
    );
    return roomId;
  } catch (err) {
    process.stderr.write(
      `[FRIENDS_DM] Opening direct message room for ${userA}/${userB} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ===========================================================================
// Lists
// ===========================================================================

/** All friends (for the direct message pages). */
export const listAllFriends = async (userId: string): Promise<FriendListItem[]> => {
  let result;
  try {
    result = await pool.query<{
      friendship_id: string;
      friend_id: string;
      username: string;
      avatar_url: string | null;
      accepted_at: Date;
      dm_room_id: string | null;
    }>(
      `SELECT f.id AS friendship_id, u.id AS friend_id, u.username, u.avatar_url, f.accepted_at,
              (SELECT r.id FROM chat_rooms r
                WHERE r.dm_key = LEAST(f.requester_id, f.addressee_id)::text || ':' || GREATEST(f.requester_id, f.addressee_id)::text) AS dm_room_id
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
        WHERE f.status = 'ACCEPTED' AND (f.requester_id = $1 OR f.addressee_id = $1)
        ORDER BY u.username ASC`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_ALL] Listing the friends of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const ids: string[] = [];
  for (const row of result.rows) {
    ids.push(row.friend_id);
  }
  const online = await readOnlineUsers(ids);
  const friends: FriendListItem[] = [];
  for (const row of result.rows) {
    friends.push({
      friendshipId: row.friendship_id,
      friend: {
        id: row.friend_id,
        username: row.username,
        profileImage: row.avatar_url,
        presenceStatus: online.has(row.friend_id) ? "ONLINE" : "OFFLINE",
      },
      dmRoomId: row.dm_room_id,
      friendsSince: row.accepted_at.toISOString(),
    });
  }
  return friends;
};

/** The Friends tab's list: A-Z, searchable, paged by username. */
export const listFriendsPage = async (
  userId: string,
  likeQuery: string,
  cursor: string | null,
  limit: number,
): Promise<{ items: FriendListItem[]; nextCursor: string | null }> => {
  let result;
  try {
    result = await pool.query<{
      friendship_id: string;
      friend_id: string;
      username: string;
      avatar_url: string | null;
      accepted_at: Date;
      dm_room_id: string | null;
    }>(
      `SELECT f.id AS friendship_id, u.id AS friend_id, u.username, u.avatar_url, f.accepted_at,
              (SELECT r.id FROM chat_rooms r
                WHERE r.dm_key = LEAST(f.requester_id, f.addressee_id)::text || ':' || GREATEST(f.requester_id, f.addressee_id)::text) AS dm_room_id
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
        WHERE f.status = 'ACCEPTED' AND (f.requester_id = $1 OR f.addressee_id = $1)
          AND u.username LIKE '%' || $2 || '%'
          AND ($3::text IS NULL OR u.username > $3)
        ORDER BY u.username ASC
        LIMIT $4`,
      [userId, likeQuery, cursor, limit + 1],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_LIST] Listing friends of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const rows = result.rows.slice(0, limit);
  const ids: string[] = [];
  for (const row of rows) {
    ids.push(row.friend_id);
  }
  const online = await readOnlineUsers(ids);
  const items: FriendListItem[] = [];
  for (const row of rows) {
    items.push({
      friendshipId: row.friendship_id,
      friend: {
        id: row.friend_id,
        username: row.username,
        profileImage: row.avatar_url,
        presenceStatus: online.has(row.friend_id) ? "ONLINE" : "OFFLINE",
      },
      dmRoomId: row.dm_room_id,
      friendsSince: row.accepted_at.toISOString(),
    });
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > limit && last !== undefined) {
    nextCursor = last.username;
  }
  return { items: items, nextCursor: nextCursor };
};

/** Requests waiting: "received" (to me) or "sent" (by me), A-Z by the other person. */
export const listRequestsPage = async (
  userId: string,
  direction: "received" | "sent",
  likeQuery: string,
  cursor: string | null,
  limit: number,
): Promise<{ items: FriendshipView[]; nextCursor: string | null }> => {
  let result;
  try {
    if (direction === "received") {
      result = await pool.query<FriendshipRow>(
        `${FRIENDSHIP_SELECT}
          WHERE f.status = 'PENDING' AND f.addressee_id = $1
            AND rq.username LIKE '%' || $2 || '%'
            AND ($3::text IS NULL OR rq.username > $3)
          ORDER BY rq.username ASC
          LIMIT $4`,
        [userId, likeQuery, cursor, limit + 1],
      );
    } else {
      result = await pool.query<FriendshipRow>(
        `${FRIENDSHIP_SELECT}
          WHERE f.status = 'PENDING' AND f.requester_id = $1
            AND ad.username LIKE '%' || $2 || '%'
            AND ($3::text IS NULL OR ad.username > $3)
          ORDER BY ad.username ASC
          LIMIT $4`,
        [userId, likeQuery, cursor, limit + 1],
      );
    }
  } catch (err) {
    process.stderr.write(`[FRIENDS_REQUESTS] Listing ${direction} requests of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const rows = result.rows.slice(0, limit);
  const ids: string[] = [];
  for (const row of rows) {
    ids.push(direction === "received" ? row.requester_id : row.addressee_id);
  }
  const online = await readOnlineUsers(ids);
  const items: FriendshipView[] = [];
  for (const row of rows) {
    items.push(friendshipView(row, online));
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > limit && last !== undefined) {
    nextCursor = direction === "received" ? last.requester_username : last.addressee_username;
  }
  return { items: items, nextCursor: nextCursor };
};

/** Both directions at once (the badge and the old lists). */
export const listPendingRequests = async (userId: string): Promise<{ incoming: FriendshipView[]; outgoing: FriendshipView[] }> => {
  let result;
  try {
    result = await pool.query<FriendshipRow>(
      `${FRIENDSHIP_SELECT}
        WHERE f.status = 'PENDING' AND (f.addressee_id = $1 OR f.requester_id = $1)
        ORDER BY f.created_at DESC`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_PENDING] Listing pending requests of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const ids: string[] = [];
  for (const row of result.rows) {
    ids.push(row.requester_id === userId ? row.addressee_id : row.requester_id);
  }
  const online = await readOnlineUsers(ids);
  const incoming: FriendshipView[] = [];
  const outgoing: FriendshipView[] = [];
  for (const row of result.rows) {
    if (row.addressee_id === userId) {
      incoming.push(friendshipView(row, online));
    } else {
      outgoing.push(friendshipView(row, online));
    }
  }
  return { incoming: incoming, outgoing: outgoing };
};

export const listBlockedPage = async (
  userId: string,
  likeQuery: string,
  cursor: string | null,
  limit: number,
): Promise<{ items: BlockedUser[]; nextCursor: string | null }> => {
  let result;
  try {
    result = await pool.query<{ id: string; username: string; avatar_url: string | null }>(
      `SELECT u.id, u.username, u.avatar_url
         FROM user_blocks b
         JOIN users u ON u.id = b.blocked_id
        WHERE b.blocker_id = $1
          AND u.username LIKE '%' || $2 || '%'
          AND ($3::text IS NULL OR u.username > $3)
        ORDER BY u.username ASC
        LIMIT $4`,
      [userId, likeQuery, cursor, limit + 1],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_BLOCKED] Listing people blocked by user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const rows = result.rows.slice(0, limit);
  const items: BlockedUser[] = [];
  for (const row of rows) {
    items.push({ id: row.id, username: row.username, profileImage: row.avatar_url });
  }
  let nextCursor: string | null = null;
  const last = rows[rows.length - 1];
  if (result.rows.length > limit && last !== undefined) {
    nextCursor = last.username;
  }
  return { items: items, nextCursor: nextCursor };
};

// ===========================================================================
// POST /friends/request
// ===========================================================================
export type SendRequestResult =
  | { outcome: "sent"; friendship: FriendshipView }
  | { outcome: "cannot_add_self" }
  | { outcome: "user_not_found" }
  | { outcome: "blocked" }
  | { outcome: "already_friends" }
  | { outcome: "already_pending" };

export const sendFriendRequest = async (userId: string, targetId: string): Promise<SendRequestResult> => {
  if (userId === targetId) {
    return { outcome: "cannot_add_self" };
  }
  let targetResult;
  try {
    targetResult = await pool.query(
      `SELECT 1 FROM users
        WHERE id = $1
          AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
          AND delete_after IS NULL`,
      [targetId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_REQUEST] Reading user ${targetId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (targetResult.rows.length === 0) {
    return { outcome: "user_not_found" };
  }
  let blockResult;
  try {
    blockResult = await pool.query(
      `SELECT 1 FROM user_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [userId, targetId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_REQUEST] Checking blocks between ${userId} and ${targetId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (blockResult.rows.length > 0) {
    return { outcome: "blocked" };
  }
  let inserted;
  try {
    inserted = await pool.query<{ id: string }>(
      `INSERT INTO friendships (requester_id, addressee_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [userId, targetId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_REQUEST] User ${userId} asking ${targetId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const id = inserted.rows[0]?.id;
  if (id === undefined) {
    let existing;
    try {
      existing = await pool.query<{ status: string }>(
        `SELECT status FROM friendships
          WHERE LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
            AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)`,
        [userId, targetId],
      );
    } catch (err) {
      process.stderr.write(`[FRIENDS_REQUEST] Reading the friendship of ${userId} and ${targetId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (existing.rows[0]?.status === "ACCEPTED") {
      return { outcome: "already_friends" };
    }
    return { outcome: "already_pending" };
  }
  const row = await readFriendship(id);
  if (row === null) {
    throw new Error(`friendship ${id} vanished right after it was saved`);
  }
  const online = await readOnlineUsers([userId, targetId]);
  return { outcome: "sent", friendship: friendshipView(row, online) };
};

// ===========================================================================
// POST /friends/accept/:requestId
// ===========================================================================
export type AcceptResult =
  | {
      outcome: "accepted";
      friendship: FriendshipView;
      dmRoomId: string;
      /** What each of the two sees in their friends list. */
      requesterItem: FriendListItem;
      addresseeItem: FriendListItem;
    }
  | { outcome: "request_not_found" };

export const acceptFriendRequest = async (userId: string, requestId: string): Promise<AcceptResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[FRIENDS_ACCEPT] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let dmRoomId: string;
  try {
    await client.query("BEGIN");
    const updated = await client.query<{ requester_id: string; addressee_id: string }>(
      `UPDATE friendships SET status = 'ACCEPTED', accepted_at = now()
        WHERE id = $1 AND addressee_id = $2 AND status = 'PENDING'
        RETURNING requester_id, addressee_id`,
      [requestId, userId],
    );
    const row = updated.rows[0];
    if (row === undefined) {
      await client.query("ROLLBACK");
      return { outcome: "request_not_found" };
    }
    // Friends can message each other from now on.
    dmRoomId = await openDirectMessageRoom(client, row.requester_id, row.addressee_id);
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[FRIENDS_ACCEPT] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[FRIENDS_ACCEPT] User ${userId} accepting request ${requestId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
  const row = await readFriendship(requestId);
  if (row === null) {
    return { outcome: "request_not_found" };
  }
  const online = await readOnlineUsers([row.requester_id, row.addressee_id]);
  const friendship = friendshipView(row, online);
  const friendsSince = friendship.updatedAt;
  const requesterView: FriendUser = friendship.requester;
  const addresseeView: FriendUser = friendship.addressee;
  return {
    outcome: "accepted",
    friendship: friendship,
    dmRoomId: dmRoomId,
    requesterItem: { friendshipId: row.id, friend: addresseeView, dmRoomId: dmRoomId, friendsSince: friendsSince },
    addresseeItem: { friendshipId: row.id, friend: requesterView, dmRoomId: dmRoomId, friendsSince: friendsSince },
  };
};

// ===========================================================================
// POST /friends/reject/:requestId  and  DELETE /friends/requests/:requestId
// ===========================================================================
export type DropRequestResult =
  | { outcome: "dropped"; requesterId: string; addresseeId: string }
  | { outcome: "request_not_found" };

/** Refuse (the person asked) or cancel (the person who asked). */
export const dropFriendRequest = async (
  userId: string,
  requestId: string,
  as: "addressee" | "requester",
): Promise<DropRequestResult> => {
  let deleted;
  try {
    if (as === "addressee") {
      deleted = await pool.query<{ requester_id: string; addressee_id: string }>(
        `DELETE FROM friendships WHERE id = $1 AND addressee_id = $2 AND status = 'PENDING' RETURNING requester_id, addressee_id`,
        [requestId, userId],
      );
    } else {
      deleted = await pool.query<{ requester_id: string; addressee_id: string }>(
        `DELETE FROM friendships WHERE id = $1 AND requester_id = $2 AND status = 'PENDING' RETURNING requester_id, addressee_id`,
        [requestId, userId],
      );
    }
  } catch (err) {
    process.stderr.write(`[FRIENDS_DROP] User ${userId} dropping request ${requestId} (${as}) failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = deleted.rows[0];
  if (row === undefined) {
    return { outcome: "request_not_found" };
  }
  return { outcome: "dropped", requesterId: row.requester_id, addresseeId: row.addressee_id };
};

// ===========================================================================
// DELETE /friends/:userId
// ===========================================================================
export type RemoveFriendResult = { outcome: "removed"; friendshipId: string } | { outcome: "not_friends" };

export const removeFriend = async (userId: string, friendId: string): Promise<RemoveFriendResult> => {
  let deleted;
  try {
    deleted = await pool.query<{ id: string }>(
      `DELETE FROM friendships
        WHERE status = 'ACCEPTED'
          AND LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
          AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)
        RETURNING id`,
      [userId, friendId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_REMOVE] User ${userId} removing friend ${friendId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = deleted.rows[0];
  if (row === undefined) {
    return { outcome: "not_friends" };
  }
  // The direct message room stays (the history is kept), but nobody can write in it
  // until they're friends again.
  return { outcome: "removed", friendshipId: row.id };
};

// ===========================================================================
// Blocking
// ===========================================================================
export type BlockResult =
  | { outcome: "blocked"; removedFriendshipId: string | null; wasAccepted: boolean }
  | { outcome: "cannot_block_self" }
  | { outcome: "user_not_found" };

export const blockUser = async (userId: string, targetId: string): Promise<BlockResult> => {
  if (userId === targetId) {
    return { outcome: "cannot_block_self" };
  }
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[FRIENDS_BLOCK] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    const target = await client.query(`SELECT 1 FROM users WHERE id = $1`, [targetId]);
    if (target.rows.length === 0) {
      await client.query("ROLLBACK");
      return { outcome: "user_not_found" };
    }
    await client.query(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
      userId,
      targetId,
    ]);
    const removed = await client.query<{ id: string; status: string }>(
      `DELETE FROM friendships
        WHERE LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
          AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)
        RETURNING id, status`,
      [userId, targetId],
    );
    await client.query("COMMIT");
    const row = removed.rows[0];
    return {
      outcome: "blocked",
      removedFriendshipId: row === undefined ? null : row.id,
      wasAccepted: row !== undefined && row.status === "ACCEPTED",
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[FRIENDS_BLOCK] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[FRIENDS_BLOCK] User ${userId} blocking ${targetId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
};

export const unblockUser = async (userId: string, targetId: string): Promise<void> => {
  try {
    await pool.query(`DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2`, [userId, targetId]);
  } catch (err) {
    process.stderr.write(`[FRIENDS_UNBLOCK] User ${userId} unblocking ${targetId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

export const listAllBlocked = async (userId: string): Promise<BlockedUser[]> => {
  let result;
  try {
    result = await pool.query<{ id: string; username: string; avatar_url: string | null }>(
      `SELECT u.id, u.username, u.avatar_url
         FROM user_blocks b
         JOIN users u ON u.id = b.blocked_id
        WHERE b.blocker_id = $1
        ORDER BY u.username ASC`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[FRIENDS_BLOCKED_ALL] Listing people blocked by ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const blocked: BlockedUser[] = [];
  for (const row of result.rows) {
    blocked.push({ id: row.id, username: row.username, profileImage: row.avatar_url });
  }
  return blocked;
};

// ===========================================================================
// POST /chat/rooms/dm  (the friend's direct message room)
// ===========================================================================
export type DirectRoomResult = { outcome: "found"; roomId: string } | { outcome: "not_friends" } | { outcome: "user_not_found" };

export const getDirectMessageRoom = async (userId: string, friendId: string): Promise<DirectRoomResult> => {
  if (userId === friendId) {
    return { outcome: "not_friends" };
  }
  let friendResult;
  try {
    friendResult = await pool.query(
      `SELECT 1 FROM friendships
        WHERE status = 'ACCEPTED'
          AND LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
          AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)`,
      [userId, friendId],
    );
  } catch (err) {
    process.stderr.write(`[CHAT_DM] Checking friendship of ${userId} and ${friendId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (friendResult.rows.length === 0) {
    return { outcome: "not_friends" };
  }
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[CHAT_DM] Getting a database connection for ${userId}/${friendId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    const roomId = await openDirectMessageRoom(client, userId, friendId);
    await client.query("COMMIT");
    return { outcome: "found", roomId: roomId };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[CHAT_DM] Rollback failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    process.stderr.write(`[CHAT_DM] Opening the room of ${userId} and ${friendId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    client.release();
  }
};
