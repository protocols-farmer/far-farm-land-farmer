// src/lib/features/chat/chatUnread.ts
//
// Unread counts, like phone chat apps:
//   direct messages -> a number per conversation, and a total on the Friends tab
//   rooms           -> a number only for what's for you (@you, @everyone, replies to you),
//                      and a quiet dot for "new messages, nothing for you"
// Muted chats show no numbers, only the dot. Counts come from GET /chat/unread and are
// kept live by useChatSocketEvents.
import type { ChatUnread, MutedUntil } from "./chatTypes";

/** The server stops counting at 100. */
export const formatUnreadCount = (count: number) => (count > 99 ? "99+" : String(count));

export const isMuted = (mutedUntil: MutedUntil | undefined) => {
  if (!mutedUntil) return false;
  if (mutedUntil === "forever") return true;
  return Date.parse(mutedUntil) > Date.now();
};

export const muteLabel = (mutedUntil: MutedUntil | undefined) => {
  if (!mutedUntil) return "";
  if (mutedUntil === "forever") return "Muted until you unmute";
  const until = new Date(mutedUntil);
  return `Muted until ${until.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
};

export interface UnreadTotals {
  /** Unread direct messages (muted conversations left out). */
  directMessages: number;
  /** Mentions, @everyone and replies in rooms (muted rooms left out). */
  roomMentions: number;
  /** Shown on the "Chat" link. */
  total: number;
  byRoom: Map<string, ChatUnread>;
}

export const unreadTotals = (rows: ChatUnread[] | undefined): UnreadTotals => {
  const byRoom = new Map<string, ChatUnread>();
  let directMessages = 0;
  let roomMentions = 0;
  for (const row of rows ?? []) {
    byRoom.set(row.roomId, row);
    if (isMuted(row.mutedUntil)) continue;
    if (row.isDirectMessage) directMessages += row.unreadCount;
    else roomMentions += row.mentionCount;
  }
  return { directMessages, roomMentions, total: directMessages + roomMentions, byRoom };
};
