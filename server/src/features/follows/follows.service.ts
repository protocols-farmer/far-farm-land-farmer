// src/features/follows/follows.service.ts
//
// Database work of the follows feature. Expected outcomes are RETURNED as
// { outcome: "..." }; only unexpected failures are THROWN.
//
// Banned accounts (ban still running) are hidden everywhere, like on their profile:
// you can't follow them, they don't appear in lists and they don't count.
import { notifyActivity, withdrawActivity } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { PG_FOREIGN_KEY_VIOLATION } from "./follows.types.ts";
import type {
  FollowListCursor,
  FollowListResult,
  FollowListUser,
  FollowResult,
  FollowStatus,
  UnfollowResult,
} from "./follows.types.ts";

type FollowListRow = {
  id: string;
  username: string;
  display_name: string;
  title: string | null;
  avatar_url: string | null;
  followed_at: string;
};

// ===========================================================================
// PUT /follows/:userId
// ===========================================================================
export const followUser = async (
  followerId: string,
  followeeId: string,
): Promise<FollowResult> => {
  if (followerId === followeeId) {
    return { outcome: "cannot_follow_self" };
  }

  let followeeResult;
  try {
    followeeResult = await pool.query<{ id: string }>(
      `SELECT id
         FROM users
        WHERE id = $1
          AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
          AND delete_after IS NULL`,
      [followeeId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOW] Reading user ${followeeId} (to be followed by ${followerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (followeeResult.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  // Following twice is not an error: the second time changes nothing.
  let inserted;
  try {
    inserted = await pool.query(
      `INSERT INTO follows (follower_id, followee_id)
       VALUES ($1, $2)
       ON CONFLICT (follower_id, followee_id) DO NOTHING`,
      [followerId, followeeId],
    );
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      // One of the two accounts was deleted a moment ago.
      process.stderr.write(
        `[FOLLOWS_FOLLOW] User ${followerId} or ${followeeId} disappeared while following: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "user_not_found" };
    }
    process.stderr.write(
      `[FOLLOWS_FOLLOW] Inserting the follow ${followerId} -> ${followeeId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: only a new follow notifies (following twice doesn't notify twice).
  if ((inserted.rowCount ?? 0) > 0) {
    try {
      await notifyActivity({
        recipientId: followeeId,
        actorId: followerId,
        type: "NEW_FOLLOWER",
        postId: null,
        commentId: null,
        groupCommentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[FOLLOWS_FOLLOW] Notifying ${followeeId} of the follow by ${followerId} failed (the follow stays): ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ followers_count: string }>(
      `SELECT count(*) AS followers_count
         FROM follows f
         JOIN users u ON u.id = f.follower_id AND u.delete_after IS NULL
        WHERE f.followee_id = $1
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
      [followeeId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOW] Counting the followers of ${followeeId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return {
    outcome: "following",
    followersCount: Number(countResult.rows[0]?.followers_count ?? 0),
  };
};

// ===========================================================================
// DELETE /follows/:userId
// ===========================================================================
export const unfollowUser = async (
  followerId: string,
  followeeId: string,
): Promise<UnfollowResult> => {
  // Unfollowing works for any existing account, even a banned one, so people can
  // clean up their list.
  let followeeResult;
  try {
    followeeResult = await pool.query<{ id: string }>(
      "SELECT id FROM users WHERE id = $1",
      [followeeId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] Reading user ${followeeId} (to be unfollowed by ${followerId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (followeeResult.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  // Unfollowing someone you don't follow is not an error.
  try {
    await pool.query(
      "DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2",
      [followerId, followeeId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] Deleting the follow ${followerId} -> ${followeeId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: they leave the unread "new followers" notification.
  try {
    await withdrawActivity({
      recipientId: followeeId,
      actorId: followerId,
      type: "NEW_FOLLOWER",
      postId: null,
      commentId: null,
    });
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] Withdrawing the follow notification for ${followeeId} failed (the unfollow stays): ${inspect(err, { depth: null })}\n`,
    );
  }

  let countResult;
  try {
    countResult = await pool.query<{ followers_count: string }>(
      `SELECT count(*) AS followers_count
         FROM follows f
         JOIN users u ON u.id = f.follower_id AND u.delete_after IS NULL
        WHERE f.followee_id = $1
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
      [followeeId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_UNFOLLOW] Counting the followers of ${followeeId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return {
    outcome: "not_following",
    followersCount: Number(countResult.rows[0]?.followers_count ?? 0),
  };
};

// ===========================================================================
// GET /follows/:userId/status
// ===========================================================================
export const getFollowStatus = async (
  viewerId: string,
  otherUserId: string,
): Promise<FollowStatus> => {
  let result;
  try {
    result = await pool.query<{ following: boolean; follows_you: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2) AS following,
         EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS follows_you`,
      [viewerId, otherUserId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_STATUS] Reading the follow status between ${viewerId} and ${otherUserId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  return {
    following: row?.following === true,
    followsYou: row?.follows_you === true,
  };
};

// ===========================================================================
// GET /follows/:userId/followers   (people who follow :userId, newest first)
// ===========================================================================
export const listFollowers = async (
  userId: string,
  cursor: FollowListCursor | null,
  limit: number,
): Promise<FollowListResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ id: string }>(
      `SELECT id
         FROM users
        WHERE id = $1
          AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
          AND delete_after IS NULL`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWERS] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (userResult.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  // One row more than asked, to know whether there is a next page.
  let result;
  try {
    result = await pool.query<FollowListRow>(
      `SELECT u.id,
              u.username,
              u.display_name,
              u.title,
              u.avatar_url,
              to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS followed_at
         FROM follows f
         JOIN users u ON u.id = f.follower_id AND u.delete_after IS NULL
        WHERE f.followee_id = $1
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND ($2::timestamptz IS NULL OR (f.created_at, f.follower_id) < ($2::timestamptz, $3::uuid))
        ORDER BY f.created_at DESC, f.follower_id DESC
        LIMIT $4`,
      [
        userId,
        cursor === null ? null : cursor.followedAt,
        cursor === null ? null : cursor.userId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWERS] Listing the followers of ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = result.rows.length > limit;
  const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

  const users: FollowListUser[] = [];
  for (const row of rows) {
    users.push({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      title: row.title,
      avatarUrl: row.avatar_url,
      followedAt: row.followed_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: FollowListCursor = { followedAt: lastRow.followed_at, userId: lastRow.id };
    nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
  }

  return { outcome: "page", page: { users: users, nextCursor: nextCursor } };
};

// ===========================================================================
// GET /follows/:userId/following   (people :userId follows, newest first)
// ===========================================================================
export const listFollowing = async (
  userId: string,
  cursor: FollowListCursor | null,
  limit: number,
): Promise<FollowListResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ id: string }>(
      `SELECT id
         FROM users
        WHERE id = $1
          AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
          AND delete_after IS NULL`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWING] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (userResult.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  let result;
  try {
    result = await pool.query<FollowListRow>(
      `SELECT u.id,
              u.username,
              u.display_name,
              u.title,
              u.avatar_url,
              to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS followed_at
         FROM follows f
         JOIN users u ON u.id = f.followee_id AND u.delete_after IS NULL
        WHERE f.follower_id = $1
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND ($2::timestamptz IS NULL OR (f.created_at, f.followee_id) < ($2::timestamptz, $3::uuid))
        ORDER BY f.created_at DESC, f.followee_id DESC
        LIMIT $4`,
      [
        userId,
        cursor === null ? null : cursor.followedAt,
        cursor === null ? null : cursor.userId,
        limit + 1,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[FOLLOWS_FOLLOWING] Listing who ${userId} follows failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = result.rows.length > limit;
  const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

  const users: FollowListUser[] = [];
  for (const row of rows) {
    users.push({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      title: row.title,
      avatarUrl: row.avatar_url,
      followedAt: row.followed_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const position: FollowListCursor = { followedAt: lastRow.followed_at, userId: lastRow.id };
    nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
  }

  return { outcome: "page", page: { users: users, nextCursor: nextCursor } };
};
