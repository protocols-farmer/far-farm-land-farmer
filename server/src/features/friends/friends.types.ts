// src/features/friends/friends.types.ts

export const FRIENDS_DEFAULT_PAGE_SIZE = 15;
export const FRIENDS_MAX_PAGE_SIZE = 50;

export type FriendUser = {
  id: string;
  username: string;
  profileImage: string | null;
  presenceStatus: "ONLINE" | "OFFLINE";
};

export type FriendshipView = {
  id: string;
  status: "PENDING" | "ACCEPTED";
  requesterId: string;
  addresseeId: string;
  createdAt: string;
  updatedAt: string;
  requester: FriendUser;
  addressee: FriendUser;
};

export type FriendListItem = {
  friendshipId: string;
  friend: FriendUser;
  /** The two friends' direct message room. */
  dmRoomId: string | null;
  friendsSince: string;
};

export type BlockedUser = {
  id: string;
  username: string;
  profileImage: string | null;
};
