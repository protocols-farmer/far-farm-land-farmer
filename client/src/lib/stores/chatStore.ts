// src/lib/stores/chatStore.ts
//
// The open chat room's live, client-only state (Zustand): who is in it and online,
// who is typing, the message being replied to or edited, the command help dialog and
// a "jump to this message" request. Server data (rooms, messages, friends, unread)
// lives in TanStack Query (lib/features/chat/chatQueries.ts), never here.
import { create } from "zustand";
import type { RoomPermission } from "@/lib/features/chat/chatPermissions";
import type { ChatMessage, ChatRole, RoomRosterMember } from "@/lib/features/chat/chatTypes";

type ChatState = {
  activeRoomId: string | null;
  /** userId -> presence ("ONLINE", "AWAY", "BUSY"). Offline people are not kept. */
  activeViewers: Record<string, string>;
  roomRoster: RoomRosterMember[];
  replyingToMessage: ChatMessage | null;
  editingMessage: ChatMessage | null;
  isCommandHelpOpen: boolean;
  /** A search result was clicked: the feed scrolls to this message (loading older pages). */
  jumpToMessageId: string | null;
  /** Who is typing in the open room, and until when (ms) to show it. */
  typingUsers: Record<string, { username: string; until: number }>;

  setActiveRoom: (roomId: string | null) => void;
  setViewerPresence: (userId: string, status: string) => void;
  addUserToRoster: (member: RoomRosterMember) => void;
  removeViewer: (userId: string) => void;
  setRoomRoster: (roster: RoomRosterMember[]) => void;
  updateUserTimeout: (userId: string, isMutedUntil: string | null) => void;
  updateMemberRole: (userId: string, role: ChatRole, permissions?: RoomPermission[]) => void;
  setCommandHelpOpen: (open: boolean) => void;
  setUserTyping: (roomId: string, userId: string, username: string, until: number) => void;
  clearUserTyping: (userId: string) => void;
  setJumpToMessage: (messageId: string | null) => void;
  setReplyingToMessage: (message: ChatMessage | null) => void;
  setEditingMessage: (message: ChatMessage | null) => void;
  /** Leaving a direct message: nothing of it stays behind. */
  clearChatState: () => void;
};

export const useChatStore = create<ChatState>()((set) => ({
  activeRoomId: null,
  activeViewers: {},
  roomRoster: [],
  replyingToMessage: null,
  editingMessage: null,
  isCommandHelpOpen: false,
  jumpToMessageId: null,
  typingUsers: {},

  // Another room: what belonged to the previous one is dropped.
  setActiveRoom: (roomId) =>
    set((state) => {
      if (roomId === state.activeRoomId) return { activeRoomId: roomId };
      return {
        activeRoomId: roomId,
        activeViewers: {},
        roomRoster: [],
        replyingToMessage: null,
        editingMessage: null,
        jumpToMessageId: null,
        typingUsers: {},
      };
    }),

  setViewerPresence: (userId, status) =>
    set((state) => {
      const activeViewers = { ...state.activeViewers };
      // Gone offline: dropped, so the online count (the keys) stays right.
      if (status === "OFFLINE") delete activeViewers[userId];
      else activeViewers[userId] = status;
      return { activeViewers };
    }),

  addUserToRoster: (member) =>
    set((state) => {
      const exists = state.roomRoster.some((m) => m.id === member.id);
      return {
        roomRoster: exists ? state.roomRoster : [member, ...state.roomRoster],
        activeViewers: { ...state.activeViewers, [member.id]: "ONLINE" },
      };
    }),

  removeViewer: (userId) =>
    set((state) => {
      const activeViewers = { ...state.activeViewers };
      delete activeViewers[userId];
      return { activeViewers, roomRoster: state.roomRoster.filter((m) => m.id !== userId) };
    }),

  // A fresh roster (a room opened, or the connection came back): who's online is
  // exactly what it says.
  setRoomRoster: (roster) => {
    const activeViewers: Record<string, string> = {};
    for (const member of roster) {
      if (member.isOnline) activeViewers[member.id] = "ONLINE";
    }
    set({ roomRoster: roster, activeViewers });
  },

  updateUserTimeout: (userId, isMutedUntil) =>
    set((state) => ({
      roomRoster: state.roomRoster.map((m) => (m.id === userId ? { ...m, isMutedUntil } : m)),
    })),

  updateMemberRole: (userId, role, permissions) =>
    set((state) => ({
      roomRoster: state.roomRoster.map((m) =>
        m.id === userId ? { ...m, role, ...(permissions ? { permissions } : {}) } : m,
      ),
    })),

  setCommandHelpOpen: (open) => set({ isCommandHelpOpen: open }),

  // Only the open room's typing is kept.
  setUserTyping: (roomId, userId, username, until) =>
    set((state) => {
      if (roomId !== state.activeRoomId) return {};
      return { typingUsers: { ...state.typingUsers, [userId]: { username, until } } };
    }),

  // They sent their message (or the time ran out).
  clearUserTyping: (userId) =>
    set((state) => {
      if (!(userId in state.typingUsers)) return {};
      const typingUsers = { ...state.typingUsers };
      delete typingUsers[userId];
      return { typingUsers };
    }),

  setJumpToMessage: (messageId) => set({ jumpToMessageId: messageId }),

  setReplyingToMessage: (message) =>
    set(message ? { replyingToMessage: message, editingMessage: null } : { replyingToMessage: null }),

  setEditingMessage: (message) =>
    set(message ? { editingMessage: message, replyingToMessage: null } : { editingMessage: null }),

  clearChatState: () =>
    set({
      activeRoomId: null,
      activeViewers: {},
      roomRoster: [],
      replyingToMessage: null,
      editingMessage: null,
      isCommandHelpOpen: false,
      jumpToMessageId: null,
      typingUsers: {},
    }),
}));
