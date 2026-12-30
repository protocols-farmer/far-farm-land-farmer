// src/features/chat/chat.types.ts
//
// Constants and shapes of the chat feature. The website has the same lists
// (client/src/lib/features/chat/*): keep both in step.

// --- Rooms ------------------------------------------------------------------------
export const CHAT_ROOM_CATEGORIES = [
  "general",
  "help",
  "web",
  "mobile",
  "backend",
  "ai_data",
  "games",
  "design",
  "open_source",
  "careers",
  "show_and_tell",
  "off_topic",
] as const;
export type ChatRoomCategory = (typeof CHAT_ROOM_CATEGORIES)[number];

export const ROOM_NAME_MIN_LENGTH = 3;
export const ROOM_NAME_MAX_LENGTH = 50;
export const ROOM_DESCRIPTION_MAX_LENGTH = 200;
export const ROOMS_PAGE_SIZE = 12;

/** Slow mode choices, in seconds (0 = off). */
export const SLOW_MODE_OPTIONS = [0, 5, 10, 30, 60, 300] as const;

export const formatSlowMode = (seconds: number): string => {
  if (seconds <= 0) {
    return "Off";
  }
  if (seconds < 60) {
    return `${seconds}s`;
  }
  return `${seconds / 60}m`;
};

/** "30s", "1m", "5m", "off" -> seconds; null when it isn't one of the choices. */
export const parseSlowMode = (text: string): number | null => {
  const value = text.trim().toLowerCase();
  if (value === "off" || value === "0") {
    return 0;
  }
  const match = /^(\d+)\s*(s|m)?$/.exec(value);
  if (match === null) {
    return null;
  }
  let seconds = Number(match[1]);
  if (match[2] === "m") {
    seconds = seconds * 60;
  }
  for (const option of SLOW_MODE_OPTIONS) {
    if (option === seconds) {
      return seconds;
    }
  }
  return null;
};

// --- Permissions and roles -----------------------------------------------------------
// A red moderator gives each moderator any of Time out, Kick and Ban. All three = red
// moderator (red moderators also give and take permissions), one or two = yellow
// moderator, none = member. Every moderator can delete other people's messages.
export const ROOM_PERMISSIONS = ["TIMEOUT", "KICK", "BAN"] as const;
export type RoomPermission = (typeof ROOM_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<RoomPermission, string> = {
  TIMEOUT: "Time out",
  KICK: "Kick",
  BAN: "Ban",
};

export type ChatRole = "USER" | "YELLOW_MOD" | "RED_MOD";

export type RoomModAction =
  | "DELETE_MESSAGE"
  | "TIMEOUT"
  | "UNTIMEOUT"
  | "KICK"
  | "BAN"
  | "UNBAN"
  | "CHANGE_PERMISSIONS";

// --- Messages -----------------------------------------------------------------------
export const MESSAGE_MAX_LENGTH = 2000;
export const MESSAGES_DEFAULT_PAGE_SIZE = 50;
export const MESSAGES_MAX_PAGE_SIZE = 100;
export const SEARCH_DEFAULT_PAGE_SIZE = 20;
export const SEARCH_MAX_PAGE_SIZE = 50;
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;

/** Different emoji one message can have (each person can add each of them once). */
export const REACTIONS_MAX_DISTINCT_PER_MESSAGE = 20;
export const REACTION_EMOJI_MAX_LENGTH = 32;

// --- Files --------------------------------------------------------------------------
// 10 MB: Cloudinary's limit per file on the free plan.
export const ATTACHMENT_MAX_FILES = 10;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_FIELD = "file";
export const ATTACHMENT_NAME_MAX_LENGTH = 200;
export const CHAT_FILES_SUBFOLDER = "chat";
/** Voice messages: at most 5 minutes, and recordings are small (Opus, about 32 kbit/s). */
export const VOICE_MESSAGE_MAX_SECONDS = 300;
export const VOICE_DURATION_FIELD = "durationMs";
/** Shown where a message's text would be (chat list, alerts, emails). */
export const VOICE_MESSAGE_PREVIEW = "Voice message";
/** Uploaded but never sent: removed by the hourly cleanup after this long. */
export const UNSENT_ATTACHMENT_MAX_AGE_HOURS = 24;

// --- Polls --------------------------------------------------------------------------
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 10;
export const POLL_TEXT_MAX_LENGTH = 200;

// --- Moderation ---------------------------------------------------------------------
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;
export const TIMEOUT_DEFAULT_MINUTES = 10;
export const TIMEOUT_MAX_MINUTES = 30 * 24 * 60;
export const REPORT_REASON_MIN_LENGTH = 10;
export const REPORT_REASON_MAX_LENGTH = 500;
export const REPORT_NOTES_MAX_LENGTH = 500;
export const PANEL_DEFAULT_PAGE_SIZE = 20;
export const PANEL_MAX_PAGE_SIZE = 50;

// --- Activity log -------------------------------------------------------------------
export const ACTIVITY_KINDS = [
  "JOIN",
  "LEAVE",
  "KICK",
  "BAN",
  "UNBAN",
  "TIMEOUT",
  "UNTIMEOUT",
  "PERMISSIONS",
  "MESSAGE_DELETED",
  "REPORT_HANDLED",
  "REPORT_DISMISSED",
  "SLOW_MODE",
  "ROOM_EDITED",
  "OWNERSHIP_TRANSFERRED",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_GROUPS = {
  PEOPLE: ["JOIN", "LEAVE"],
  MODERATION: ["KICK", "BAN", "UNBAN", "TIMEOUT", "UNTIMEOUT", "PERMISSIONS"],
  MESSAGES: ["MESSAGE_DELETED", "REPORT_HANDLED", "REPORT_DISMISSED"],
  SETTINGS: ["SLOW_MODE", "ROOM_EDITED", "OWNERSHIP_TRANSFERRED"],
} as const;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS;
export const ACTIVITY_GROUP_NAMES = ["PEOPLE", "MODERATION", "MESSAGES", "SETTINGS"] as const;

/** Joins and leaves are many and stop mattering quickly; the rest matters longer. */
export const ACTIVITY_RETENTION_DAYS_PEOPLE = 30;
export const ACTIVITY_RETENTION_DAYS_OTHER = 90;
export const ACTIVITY_DEFAULT_PAGE_SIZE = 15;
export const ACTIVITY_MAX_PAGE_SIZE = 50;

// --- Members ------------------------------------------------------------------------
export const MEMBER_SEARCH_DEFAULT_PAGE_SIZE = 8;
export const MEMBER_SEARCH_MAX_PAGE_SIZE = 30;
export const DEFAULT_TEXT_COLOR = "#10b981";

// --- Friends ------------------------------------------------------------------------
export const FRIENDS_PAGE_SIZE = 15;
export const FRIENDS_MAX_PAGE_SIZE = 50;

// --- Shapes sent to the website ----------------------------------------------------
export type ChatUserSnippet = {
  id: string;
  username: string;
  profileImage: string | null;
};

/** Shown for messages whose author deleted their account. */
export const DELETED_USER: ChatUserSnippet = {
  id: "deleted",
  username: "Deleted user",
  profileImage: null,
};

export type ChatAttachmentView = {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  url: string;
  /** Set only for voice messages: how long the recording is. */
  voiceDurationMs: number | null;
};

export type ChatReactionView = {
  messageId: string;
  userId: string;
  emoji: string;
};

/** A call message: what kind of call, how it ended, how long it lasted. */
export type ChatCallInfo = {
  kind: "audio" | "video";
  outcome: "completed" | "missed" | "declined";
  lengthSeconds: number;
};

export type ChatMessageView = {
  id: string;
  content: string;
  type: "TEXT" | "SYSTEM" | "POLL" | "JOIN" | "CALL";
  /** Set on call messages only. */
  call: ChatCallInfo | null;
  isModDiscussion: boolean;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  roomId: string;
  senderId: string | null;
  sender: ChatUserSnippet;
  attachments: ChatAttachmentView[];
  reactions: ChatReactionView[];
  replyToId: string | null;
  replyTo: {
    id: string;
    content: string;
    isDeleted: boolean;
    /** The message replied to is a voice message. */
    isVoice: boolean;
    sender: { username: string };
  } | null;
  /** People this message is for: @username mentions and the author replied to. */
  mentionedUserIds: string[];
  /** @everyone, by the room owner or a moderator. */
  mentionsEveryone: boolean;
};

export type ChatRoomView = {
  id: string;
  name: string;
  description: string | null;
  category: ChatRoomCategory;
  slowModeDelay: number;
  isPublic: boolean;
  isPrivate: boolean;
  isDirectMessage: boolean;
  learnClassId: string | null;
  createdAt: string;
  updatedAt: string;
  ownerId: string | null;
  membersCount: number;
  isMember: boolean;
};

export type ChatMemberView = {
  roomId: string;
  userId: string;
  role: ChatRole;
  permissions: RoomPermission[];
  textColor: string;
  messageCount: number;
  isMutedUntil: string | null;
  joinedAt: string;
  user: ChatUserSnippet;
};

export type RosterMember = {
  id: string;
  username: string;
  profileImage: string | null;
  role: ChatRole;
  permissions: RoomPermission[];
  isOnline: boolean;
  isMutedUntil: string | null;
  systemRole: string;
  textColor: string;
};

export type PaginationMeta = {
  totalFound: number;
  currentPage: number;
  totalPages: number;
};

// --- Live connection (WebSocket) ----------------------------------------------------
export const CHAT_SOCKET_PATH = "/api/v1/chat/ws";
/** A frame bigger than this closes the connection. */
export const CHAT_SOCKET_MAX_PAYLOAD_BYTES = 64 * 1024;
/** Pings every 30 s; a connection that missed one is dropped. */
export const CHAT_SOCKET_HEARTBEAT_MS = 30_000;
/** How often open connections are checked for logouts, bans and expired tokens. */
export const CHAT_SOCKET_SESSION_CHECK_MS = 60_000;
/** Anything a connection sends, per 10 seconds, before it's closed as a flood. */
export const CHAT_SOCKET_MAX_FRAMES_PER_10S = 60;
/** "Typing" is relayed at most this often per person and room. */
export const CHAT_TYPING_MIN_INTERVAL_MS = 2000;
/** Rooms one connection can follow at the same time. */
export const CHAT_SOCKET_MAX_ROOMS = 20;
/** Presence entries live this long unless refreshed (every heartbeat). */
export const CHAT_PRESENCE_TTL_MS = 90_000;

/** Close codes the website reacts to. */
export const CHAT_CLOSE_TOKEN_EXPIRED = 4401;
export const CHAT_CLOSE_SESSION_ENDED = 4403;
export const CHAT_CLOSE_FLOOD = 4429;

export const WS_CLIENT_ACTIONS = [
  "SEND_MESSAGE",
  "ADD_REACTION",
  "SLASH_COMMAND",
  "MOD_ACTION",
  "PRESENCE_UPDATE",
  "SUBSCRIBE_ROOM",
  "UNSUBSCRIBE_ROOM",
  "UNBAN_USER",
  "UNTIMEOUT_USER",
  "EDIT_MESSAGE",
  "DELETE_MESSAGE",
  "TYPING",
  // Calls (direct messages only): ring, answer, refuse, hang up, and the connection
  // setup the two browsers exchange (offer/answer, microphone and camera state).
  "CALL_INVITE",
  "CALL_ACCEPT",
  "CALL_DECLINE",
  "CALL_END",
  "CALL_SIGNAL",
] as const;
export type WsClientAction = (typeof WS_CLIENT_ACTIONS)[number];

export type WsServerAction =
  | "CALL_RINGING"
  | "CALL_INCOMING"
  | "CALL_ACCEPTED"
  | "CALL_SIGNAL"
  | "CALL_ENDED"
  | "NEW_MESSAGE"
  | "REACTION_UPDATED"
  | "SYSTEM_ALERT"
  | "USER_JOINED"
  | "USER_LEFT"
  | "ERROR"
  | "PRESENCE_UPDATE"
  | "INITIAL_ROSTER"
  | "USER_MUTED"
  | "MESSAGE_EDITED"
  | "MESSAGE_DELETED"
  | "TYPING"
  | "ROOM_UPDATED"
  | "NEW_REPORT"
  | "ROSTER_UPDATED"
  | "NEW_FRIEND_REQUEST"
  | "FRIEND_REQUEST_ACCEPTED"
  | "FRIEND_REMOVED"
  | "FRIEND_REQUEST_REJECTED"
  | "USER_KICKED"
  | "USER_BANNED"
  | "ROOM_LEFT"
  | "POLL_UPDATED"
  // To the room's members: a new message somewhere (unread counts, the DM list).
  | "UNREAD_ACTIVITY"
  // To the person's other tabs: they read the room / muted it.
  | "ROOM_READ"
  | "ROOM_MUTED"
  // To the person: they're now a member (joined, or a DM room opened).
  | "ROOM_JOINED"
  // To the room's members: the owner deleted it.
  | "ROOM_DELETED"
  // The bell (not chat): a notification was added or changed / they read some.
  | "NOTIFICATION"
  | "NOTIFICATIONS_READ"
  // Learn hybrid sync nudge: refetch mounted class/homework HTTP queries.
  | "LEARN_SYNC";

// --- Unread counts and mute -----------------------------------------------------------
/** Counts stop here: the website shows "99+". */
export const UNREAD_COUNT_CAP = 100;
export const MUTE_DURATIONS = ["8h", "1w", "forever"] as const;
export type MuteDuration = (typeof MUTE_DURATIONS)[number];
export const MENTION_EVERYONE = "@everyone";
/** @username as typed in a message (usernames are 3-20 of a-z 0-9 _ . without leading/trailing dots). */
export const MENTION_PATTERN = /(^|[^a-zA-Z0-9._@])@([a-zA-Z0-9_][a-zA-Z0-9._]{1,18}[a-zA-Z0-9_])(?![a-zA-Z0-9_])/g;
/** At most this many people notified by name in one message. */
export const MENTIONS_PER_MESSAGE_MAX = 20;
export const MESSAGE_PREVIEW_LENGTH = 120;

/** One room's unread state for one person. Private: nobody else sees it. */
export type ChatUnreadView = {
  roomId: string;
  isDirectMessage: boolean;
  /** Messages from others since last read (capped at UNREAD_COUNT_CAP). */
  unreadCount: number;
  /** Mentions, @everyone and replies to them since last read (capped). */
  mentionCount: number;
  lastReadAt: string;
  /** ISO time, "forever", or null when not muted. */
  mutedUntil: string | null;
};

/** One line of the DM list: the friend, the last message, the unread count. */
export type ChatConversationView = {
  roomId: string;
  friend: ChatUserSnippet;
  lastMessage: {
    id: string;
    senderId: string | null;
    preview: string;
    hasAttachments: boolean;
    isVoice: boolean;
    /** The last message is a call (the website words it for each side). */
    call: ChatCallInfo | null;
    isDeleted: boolean;
    createdAt: string;
  } | null;
  unreadCount: number;
  mutedUntil: string | null;
  /** Latest activity (last message, or when the DM room was opened): sort key. */
  activityAt: string;
};

/** Sent to the room's members for every new message (UNREAD_ACTIVITY). */
export type UnreadActivityEvent = {
  roomId: string;
  isDirectMessage: boolean;
  messageId: string;
  senderId: string;
  senderUsername: string;
  preview: string;
  hasAttachments: boolean;
  isVoice: boolean;
  call: ChatCallInfo | null;
  mentionedUserIds: string[];
  mentionsEveryone: boolean;
  createdAt: string;
};
