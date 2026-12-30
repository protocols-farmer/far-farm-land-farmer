//src/lib/features/chat/chatTypes.ts
import type { ChatRoomCategory } from "./chatCategories";
import type { RoomPermission } from "./chatPermissions";
import type { ChatAttachment } from "./chatAttachments";

export type { ChatAttachment } from "./chatAttachments";

export type { ChatRoomCategory } from "./chatCategories";
export enum ChatRole {
  USER = "USER",
  YELLOW_MOD = "YELLOW_MOD",
  RED_MOD = "RED_MOD",
}

export enum ChatMessageType {
  TEXT = "TEXT",
  MEDIA = "MEDIA",
  SYSTEM = "SYSTEM",
  POLL = "POLL",
  /** "mei_writes joined": a quiet line in the feed; joins in a row are grouped. */
  JOIN = "JOIN",
  /** A call between the two friends (sent by the caller): see `call`. */
  CALL = "CALL",
}

/** A call message: what kind of call, how it ended, how long it lasted. */
export interface ChatCallInfo {
  kind: "audio" | "video";
  outcome: "completed" | "missed" | "declined";
  lengthSeconds: number;
}

/** How a call reads for one side: "Missed voice call" for the friend, "No answer" for the caller. */
export const describeCall = (call: ChatCallInfo, iCalled: boolean) => {
  const kind = call.kind === "video" ? "Video" : "Voice";
  if (call.outcome === "completed") {
    const seconds = Math.max(0, call.lengthSeconds);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = String(seconds % 60).padStart(2, "0");
    const length = hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
    return { title: `${kind} call`, detail: length, missed: false };
  }
  if (call.outcome === "declined") {
    return { title: `${kind} call`, detail: iCalled ? "Declined" : "You declined", missed: false };
  }
  return iCalled
    ? { title: `${kind} call`, detail: "No answer", missed: false }
    : { title: `Missed ${kind.toLowerCase()} call`, detail: "", missed: true };
};

export enum ChatReportStatus {
  PENDING = "PENDING",
  REVIEWED = "REVIEWED",
  DISMISSED = "DISMISSED",
}

export enum WsClientAction {
  SEND_MESSAGE = "SEND_MESSAGE",
  ADD_REACTION = "ADD_REACTION",
  SLASH_COMMAND = "SLASH_COMMAND",
  MOD_ACTION = "MOD_ACTION",
  PRESENCE_UPDATE = "PRESENCE_UPDATE",
  SUBSCRIBE_ROOM = "SUBSCRIBE_ROOM",
  UNSUBSCRIBE_ROOM = "UNSUBSCRIBE_ROOM",
  UNBAN_USER = "UNBAN_USER",
  UNTIMEOUT_USER = "UNTIMEOUT_USER",
  EDIT_MESSAGE = "EDIT_MESSAGE",
  DELETE_MESSAGE = "DELETE_MESSAGE",
  /** "I'm typing": sent at most every few seconds while someone types. */
  TYPING = "TYPING",
  // Calls (direct messages only): see lib/features/chat/callEngine.ts.
  CALL_INVITE = "CALL_INVITE",
  CALL_ACCEPT = "CALL_ACCEPT",
  CALL_DECLINE = "CALL_DECLINE",
  CALL_END = "CALL_END",
  CALL_SIGNAL = "CALL_SIGNAL",
}

export interface ChatSanction {
  id: string;
  type: "BAN" | "TIMEOUT" | "KICK";
  reason: string;
  expiresAt: string | null;
  status: "ACTIVE" | "EXPIRED";
  createdAt: string;
  targetUser: ChatUserSnippet;
  moderator: { id: string; username: string };
}

export interface GetRoomSanctionsRequest {
  roomId: string;
  page?: number;
  limit?: number;
}

export interface GetRoomSanctionsResponse {
  status: string;
  data: ChatSanction[];
  meta: PaginationMeta;
}
export enum WsServerAction {
  NEW_MESSAGE = "NEW_MESSAGE",
  REACTION_UPDATED = "REACTION_UPDATED",
  SYSTEM_ALERT = "SYSTEM_ALERT",
  USER_JOINED = "USER_JOINED",
  USER_LEFT = "USER_LEFT",
  ERROR = "ERROR",
  PRESENCE_UPDATE = "PRESENCE_UPDATE",
  INITIAL_ROSTER = "INITIAL_ROSTER",
  USER_MUTED = "USER_MUTED",
  MESSAGE_EDITED = "MESSAGE_EDITED",
  MESSAGE_DELETED = "MESSAGE_DELETED",
  /** Someone else is typing: { userId, username }. Shown for a few seconds. */
  TYPING = "TYPING",
  /** The room's details changed (e.g. slow mode): refetch it. */
  ROOM_UPDATED = "ROOM_UPDATED",
  NEW_REPORT = "NEW_REPORT",
  ROSTER_UPDATED = "ROSTER_UPDATED",
  NEW_FRIEND_REQUEST = "NEW_FRIEND_REQUEST",
  FRIEND_REQUEST_ACCEPTED = "FRIEND_REQUEST_ACCEPTED",
  FRIEND_REMOVED = "FRIEND_REMOVED",
  FRIEND_REQUEST_REJECTED = "FRIEND_REQUEST_REJECTED",
  USER_KICKED = "USER_KICKED",
  USER_BANNED = "USER_BANNED",
  ROOM_LEFT = "ROOM_LEFT",
  POLL_UPDATED = "POLL_UPDATED",
  /** A new message in one of your rooms (even ones not open): unread counts, the DM list. */
  UNREAD_ACTIVITY = "UNREAD_ACTIVITY",
  /** You read / muted a room in another tab. */
  ROOM_READ = "ROOM_READ",
  ROOM_MUTED = "ROOM_MUTED",
  /** You're now in a room (joined, or a DM opened). */
  ROOM_JOINED = "ROOM_JOINED",
  /** The owner deleted a room you're in. */
  ROOM_DELETED = "ROOM_DELETED",
  // The bell (not chat): a notification was added, changed or read.
  NOTIFICATION = "NOTIFICATION",
  NOTIFICATIONS_READ = "NOTIFICATIONS_READ",
  /** Learn hybrid sync nudge: something changed in a class/homework, refetch mounted HTTP queries. */
  LEARN_SYNC = "LEARN_SYNC",
  CALL_RINGING = "CALL_RINGING",
  CALL_INCOMING = "CALL_INCOMING",
  CALL_ACCEPTED = "CALL_ACCEPTED",
  CALL_SIGNAL = "CALL_SIGNAL",
  CALL_ENDED = "CALL_ENDED",
}
export interface RoomRosterMember {
  id: string;
  username: string;
  profileImage: string | null;
  role: ChatRole;
  /** What a red moderator gave them (chatPermissions.ts); the role follows from it. */
  permissions: RoomPermission[];
  isOnline: boolean;
  isMutedUntil?: string | null;
  systemRole?: string;
  textColor?: string; // <-- ADD THIS LINE
}
export interface ChatUserSnippet {
  id: string;
  username: string;
  profileImage: string | null;
}

export interface ChatRoom {
  id: string;
  name: string;
  description: string | null;
  category: ChatRoomCategory;
  /** Slow mode: seconds between a member's messages (0 = off). Moderators are exempt. */
  slowModeDelay: number;
  isPublic: boolean;
  isPrivate?: boolean;
  isDirectMessage: boolean;
  learnClassId?: string | null;
  createdAt: string;
  updatedAt: string;
  ownerId: string | null;
}

export interface ChatMember {
  roomId: string;
  userId: string;
  role: ChatRole;
  permissions: RoomPermission[];
  textColor: string;
  messageCount: number;
  isMutedUntil: string | null;
  joinedAt: string;
  user: ChatUserSnippet;
}

export interface MessageReaction {
  messageId: string;
  userId: string;
  emoji: string;
}

export interface ChatMessage {
  id: string;
  content: string;
  type: ChatMessageType;
  /** Set on call messages only. */
  call?: ChatCallInfo | null;
  isModDiscussion: boolean;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  roomId: string;
  senderId: string;
  sender: ChatUserSnippet;
  recipientId?: string | null;
  /** Files sent with the message (the text can be empty when there are files). */
  attachments?: ChatAttachment[];
  reactions: MessageReaction[];
  replyToId?: string | null;
  replyTo?: {
    id: string;
    content: string;
    isDeleted: boolean;
    /** The message replied to is a voice message. */
    isVoice?: boolean;
    sender: { username: string };
  } | null;
  /** People the message is for: @username mentions and the author replied to. */
  mentionedUserIds?: string[];
  /** @everyone by the room owner or a moderator. */
  mentionsEveryone?: boolean;
}
export interface ChatReport {
  id: string;
  reason: string;
  status: ChatReportStatus;
  adminNotes?: string | null;
  createdAt: string;
  reporter: ChatUserSnippet;
  offender: ChatUserSnippet;
  reviewer?: { id: string; username: string } | null;
  message: {
    id: string;
    content: string;
    createdAt: string;
    /** Deleted since it was reported (by a moderator or its author). */
    isDeleted?: boolean;
  };
}

export interface PaginationMeta {
  totalFound: number;
  currentPage: number;
  totalPages: number;
}

// A room as the lobby lists it.
export interface ChatRoomSummary extends ChatRoom {
  membersCount: number;
  isMember: boolean;
}

// "all" = every public room, "joined" = only the ones the viewer is in.
export type ChatRoomScope = "all" | "joined";

export interface GetPublicRoomsRequest {
  scope: ChatRoomScope;
  q: string;
  category: ChatRoomCategory | null;
}

// One page of rooms (keyset paging, like posts).
export interface GetPublicRoomsResponse {
  status: string;
  data: ChatRoomSummary[];
  nextCursor: string | null;
}

export interface CreateRoomRequest {
  name: string;
  description?: string;
  category: ChatRoomCategory;
  slowModeDelay?: number;
  isPublic?: boolean;
}

export interface CreateRoomResponse {
  status: string;
  data: ChatRoom;
}

// One page of a room's history, newest first. nextCursor points at older messages.
export interface GetRoomMessagesResponse {
  status: string;
  data: ChatMessage[];
  nextCursor: string | null;
}

export interface SearchMessagesRequest {
  roomId: string;
  q: string;
  limit?: number;
}

export interface SearchMessagesResponse {
  status: string;
  data: ChatMessage[];
  meta: PaginationMeta;
}

export interface JoinRoomRequest {
  roomId: string;
  textColor: string;
}

export interface JoinRoomResponse {
  status: string;
  data: ChatMember;
}

export interface PromoteMemberRequest {
  roomId: string;
  targetUserId: string;
  role: ChatRole;
}

export interface SetMemberPermissionsRequest {
  roomId: string;
  targetUserId: string;
  permissions: RoomPermission[];
}

export interface PromoteMemberResponse {
  status: string;
  data: ChatMember;
}

export interface SubmitReportRequest {
  roomId: string;
  offenderId: string;
  messageId: string;
  reason: string;
}

export interface SubmitReportResponse {
  status: string;
  data: ChatReport;
}

export interface GetRoomReportsRequest {
  roomId: string;
  page?: number;
  limit?: number;
}

export interface GetRoomReportsResponse {
  status: string;
  data: ChatReport[];
  meta: PaginationMeta;
}

export interface UpdateReportStatusRequest {
  roomId: string;
  reportId: string;
  status: ChatReportStatus;
  adminNotes?: string;
}

export interface UpdateReportStatusResponse {
  status: string;
  data: ChatReport;
}

export interface WsClientMessage<T = any> {
  action: WsClientAction;
  roomId: string;
  payload: T;
  meta?: {
    reqId?: string;
  };
}

export interface WsServerMessage<T = any> {
  action: WsServerAction;
  roomId: string;
  data: T;
  timestamp: number;
}
// --- NEW FRIEND SYSTEM INTERFACES ---

export type FriendshipStatus = "PENDING" | "ACCEPTED" | "REJECTED";

export interface FriendUserSnippet extends ChatUserSnippet {
  presenceStatus?: "ONLINE" | "AWAY" | "BUSY" | "OFFLINE";
}

export interface FriendshipDto {
  id: string;
  status: FriendshipStatus;
  requesterId: string;
  addresseeId: string;
  createdAt: string;
  updatedAt: string;
  requester?: FriendUserSnippet;
  addressee?: FriendUserSnippet;
}

export interface FriendListItemDto {
  friendshipId: string;
  friend: FriendUserSnippet;
  dmRoomId: string | null;
  friendsSince: string;
}

export interface PendingRequestsDto {
  incoming: FriendshipDto[];
  outgoing: FriendshipDto[];
}

// --- Unread counts, mute, the DM list ---------------------------------------------
/** "forever" = until they unmute; an ISO time; or null (not muted). */
export type MutedUntil = string | null;
export type MuteDuration = "8h" | "1w" | "forever";

/** One room's unread state. Private: nobody else sees it. */
export interface ChatUnread {
  roomId: string;
  isDirectMessage: boolean;
  /** Messages from others since you last read (the server stops at 100: "99+"). */
  unreadCount: number;
  /** @you, @everyone and replies to you since you last read. */
  mentionCount: number;
  lastReadAt: string;
  mutedUntil: MutedUntil;
}

export interface ChatConversation {
  roomId: string;
  friend: ChatUserSnippet;
  lastMessage: {
    id: string;
    senderId: string | null;
    preview: string;
    hasAttachments: boolean;
    isVoice: boolean;
    call?: ChatCallInfo | null;
    isDeleted: boolean;
    createdAt: string;
  } | null;
  unreadCount: number;
  mutedUntil: MutedUntil;
  activityAt: string;
}

export interface UnreadActivityEvent {
  roomId: string;
  isDirectMessage: boolean;
  messageId: string;
  senderId: string;
  senderUsername: string;
  preview: string;
  hasAttachments: boolean;
  isVoice: boolean;
  call?: ChatCallInfo | null;
  mentionedUserIds: string[];
  mentionsEveryone: boolean;
  createdAt: string;
}

export interface EditRoomRequest {
  roomId: string;
  name: string;
  description: string | null;
  category: ChatRoomCategory;
}
