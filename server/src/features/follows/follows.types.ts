// src/features/follows/follows.types.ts

// Postgres error code: a row points at a row that doesn't exist (here: the user was
// deleted between our check and the insert).
export const PG_FOREIGN_KEY_VIOLATION = "23503";

// Lists of followers / following are read in pages, newest first.
export const FOLLOW_LIST_DEFAULT_PAGE_SIZE = 20;
export const FOLLOW_LIST_MAX_PAGE_SIZE = 50;

// One person in a followers / following list. Only public profile fields.
export type FollowListUser = {
  id: string;
  username: string;
  displayName: string;
  title: string | null;
  avatarUrl: string | null;
  followedAt: string;
};

export type FollowListPage = {
  users: FollowListUser[];
  // Pass back as ?cursor= to get the next page. null when there is no next page.
  nextCursor: string | null;
};

// What the cursor holds: the position of the last row of the page. followedAt is the
// exact Postgres timestamp as text (microseconds), so no row is skipped or repeated.
export type FollowListCursor = {
  followedAt: string;
  userId: string;
};

export type FollowResult =
  | { outcome: "following"; followersCount: number }
  | { outcome: "cannot_follow_self" }
  | { outcome: "user_not_found" };

export type UnfollowResult =
  | { outcome: "not_following"; followersCount: number }
  | { outcome: "user_not_found" };

export type FollowStatus = {
  // The logged-in user follows this user.
  following: boolean;
  // This user follows the logged-in user.
  followsYou: boolean;
};

export type FollowListResult =
  | { outcome: "page"; page: FollowListPage }
  | { outcome: "user_not_found" };
