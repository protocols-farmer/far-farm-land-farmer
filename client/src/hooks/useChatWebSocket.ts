// src/hooks/useChatWebSocket.ts
//
// useChatWebSocket()      -> any component: send a live action, and whether the tab is
//                            connected. Every component shares the tab's one connection
//                            (lib/features/chat/chatSocket.ts).
// useChatSocketEvents()   -> WebSocketProvider only: starts the connection while logged
//                            in and turns live events into store updates, once per tab.
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { invalidateBell } from "@/lib/features/notifications/notificationsQueries";
import { learnClassKeys } from "@/lib/features/learn/learnClassesQueries";
import { learnHomeworkKeys } from "@/lib/features/learn/learnHomeworkQueries";
import { chatKeys, friendKeys, markRoomRead } from "@/lib/features/chat/chatQueries";
import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { chatSocket } from "@/lib/features/chat/chatSocket";
import {
  WsClientAction,
  WsServerAction,
  type ChatConversation,
  type ChatMessage,
  type ChatUnread,
  type GetRoomMessagesResponse,
  type WsServerMessage,
  type UnreadActivityEvent,
} from "@/lib/features/chat/chatTypes";

type UnreadData = { data: ChatUnread[] };
type ConversationsData = { data: ChatConversation[] };
type MessagesData = InfiniteData<GetRoomMessagesResponse, string | null>;

/** Changes the messages that pass `test` in a room's cached history (every page). */
const updateMessages = (
  messages: MessagesData | undefined,
  test: (message: ChatMessage) => boolean,
  change: (message: ChatMessage) => ChatMessage,
): MessagesData | undefined => {
  if (!messages) return messages;
  return {
    ...messages,
    pages: messages.pages.map((page) => ({
      ...page,
      data: page.data.map((message) => (test(message) ? change(message) : message)),
    })),
  };
};

// How long "X is typing" stays after their last typing signal (they send one every few
// seconds while typing).
const TYPING_SHOWN_MS = 5000;

/**
 * The tab's live connection. The argument is kept for the existing callers; the
 * connection itself is opened by WebSocketProvider while someone is logged in.
 */
export const useChatWebSocket = (_isAuthenticated?: boolean) => {
  const isConnected = useSyncExternalStore(chatSocket.onStatus, chatSocket.isConnected, () => false);
  const sendWebSocketMessage = useCallback(
    (action: WsClientAction, roomId: string, payload: unknown) => chatSocket.send(action, roomId, payload),
    [],
  );
  return { sendWebSocketMessage, isConnected };
};

/** Is this room the page being looked at? (public rooms and direct messages) */
const isOnRoomPage = (roomId: string) =>
  typeof window !== "undefined" && window.location.pathname.endsWith(`/${roomId}`);

/** Open and on screen: new messages there are read as they arrive. */
const isReadingRoom = (roomId: string) =>
  isOnRoomPage(roomId) && typeof document !== "undefined" && document.visibilityState === "visible";

const UNREAD_CAP = 100;

export const useChatSocketEvents = (isAuthenticated: boolean) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data: currentUser } = useMe();
  const currentUserIdRef = useRef<string | undefined>(currentUser?.id);
  useEffect(() => {
    currentUserIdRef.current = currentUser?.id;
  }, [currentUser?.id]);

  // Open while logged in, closed on logout.
  useEffect(() => {
    if (isAuthenticated) chatSocket.start();
    else chatSocket.stop();
  }, [isAuthenticated]);

  // Back after a drop: what was missed meanwhile is fetched again.
  useEffect(() => {
    let wasConnected = chatSocket.isConnected();
    let hasConnectedBefore = wasConnected;
    return chatSocket.onStatus(() => {
      const connected = chatSocket.isConnected();
      if (connected && !wasConnected && hasConnectedBefore) {
        queryClient.invalidateQueries({ queryKey: chatKeys.allMessages });
        queryClient.invalidateQueries({ queryKey: chatKeys.polls });
        queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
        queryClient.invalidateQueries({ queryKey: chatKeys.unread });
        queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
        queryClient.invalidateQueries({ queryKey: friendKeys.friends });
        queryClient.invalidateQueries({ queryKey: friendKeys.requests });
        queryClient.invalidateQueries({ queryKey: learnClassKeys.all });
        queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
        invalidateBell(queryClient);
      }
      if (connected) hasConnectedBefore = true;
      wasConnected = connected;
    });
  }, [queryClient]);

  // Messages arriving in the room being read: marked read once they stop for a moment.
  const readTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const readTimers = readTimersRef.current;
    const scheduleRead = (roomId: string) => {
      const existing = readTimers.get(roomId);
      if (existing) clearTimeout(existing);
      readTimers.set(
        roomId,
        setTimeout(() => {
          readTimers.delete(roomId);
          void markRoomRead(roomId).catch(() => {});
        }, 800),
      );
    };

    const handle = ({ action, roomId, data }: WsServerMessage) => {
      if (!data) return;
      const myId = currentUserIdRef.current;
      const chat = useChatStore.getState();

      switch (action) {
        case WsServerAction.INITIAL_ROSTER:
          chat.setRoomRoster(data);
          break;

        case WsServerAction.USER_JOINED:
          if (data.user) chat.addUserToRoster(data.user);
          queryClient.invalidateQueries({ queryKey: chatKeys.room(roomId) });
          break;

        case WsServerAction.PRESENCE_UPDATE:
          if (data.user?.id) chat.setViewerPresence(data.user.id, data.status);
          break;

        case WsServerAction.USER_LEFT:
          if (data.user?.id) chat.removeViewer(data.user.id);
          queryClient.invalidateQueries({ queryKey: chatKeys.room(roomId) });
          break;

        case WsServerAction.TYPING:
          if (data.userId && data.userId !== myId) {
            chat.setUserTyping(roomId, data.userId, data.username ?? "Someone", Date.now() + TYPING_SHOWN_MS);
          }
          break;

        case WsServerAction.ROOM_UPDATED:
          // Every room query: the lobby and sidebars show the new name too.
          queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
          queryClient.invalidateQueries({ queryKey: chatKeys.activity(roomId) });
          break;

        case WsServerAction.UNREAD_ACTIVITY: {
          const event = data as UnreadActivityEvent;
          const isMine = event.senderId === myId;
          const reading = isReadingRoom(event.roomId);
          // Calls count only when missed (an answered or declined call isn't unread).
          const isQuietCall = !!event.call && event.call.outcome !== "missed";
          const countsForMe = !isMine && !reading && !isQuietCall;
          const isForMe =
            !isMine && (event.mentionsEveryone || (!!myId && event.mentionedUserIds.includes(myId)));

          const unread = queryClient.getQueryData<UnreadData>(chatKeys.unread);
          const knownRoom = !!unread?.data?.some((r) => r.roomId === event.roomId);
          if (!knownRoom) {
            queryClient.invalidateQueries({ queryKey: chatKeys.unread });
          } else if (countsForMe) {
            queryClient.setQueryData<UnreadData>(chatKeys.unread, (old) =>
              old
                ? {
                    ...old,
                    data: old.data.map((row) =>
                      row.roomId === event.roomId
                        ? {
                            ...row,
                            unreadCount: Math.min(UNREAD_CAP, row.unreadCount + 1),
                            mentionCount: isForMe
                              ? Math.min(UNREAD_CAP, row.mentionCount + 1)
                              : row.mentionCount,
                          }
                        : row,
                    ),
                  }
                : old,
            );
          }

          if (event.isDirectMessage) {
            const conversations = queryClient.getQueryData<ConversationsData>(chatKeys.conversations);
            const knownConversation = !!conversations?.data?.some((c) => c.roomId === event.roomId);
            if (!knownConversation) {
              queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
            } else {
              // The conversation moves to the top with its new preview.
              queryClient.setQueryData<ConversationsData>(chatKeys.conversations, (old) => {
                if (!old) return old;
                const conversation = old.data.find((c) => c.roomId === event.roomId);
                if (!conversation) return old;
                const updated: ChatConversation = {
                  ...conversation,
                  lastMessage: {
                    id: event.messageId,
                    senderId: event.senderId,
                    preview: event.preview,
                    hasAttachments: event.hasAttachments,
                    isVoice: event.isVoice,
                    call: event.call ?? null,
                    isDeleted: false,
                    createdAt: event.createdAt,
                  },
                  activityAt: event.createdAt,
                  unreadCount: countsForMe
                    ? Math.min(UNREAD_CAP, conversation.unreadCount + 1)
                    : conversation.unreadCount,
                };
                return { ...old, data: [updated, ...old.data.filter((c) => c.roomId !== event.roomId)] };
              });
            }
          }
          if (!isMine && reading) scheduleRead(event.roomId);
          break;
        }

        // Read or muted here or in another tab.
        case WsServerAction.ROOM_READ:
          queryClient.setQueryData<UnreadData>(chatKeys.unread, (old) =>
            old
              ? {
                  ...old,
                  data: old.data.map((row) =>
                    row.roomId === data.roomId
                      ? { ...row, unreadCount: 0, mentionCount: 0, lastReadAt: data.lastReadAt }
                      : row,
                  ),
                }
              : old,
          );
          queryClient.setQueryData<ConversationsData>(chatKeys.conversations, (old) =>
            old
              ? {
                  ...old,
                  data: old.data.map((c) => (c.roomId === data.roomId ? { ...c, unreadCount: 0 } : c)),
                }
              : old,
          );
          break;

        case WsServerAction.ROOM_MUTED:
          queryClient.setQueryData<UnreadData>(chatKeys.unread, (old) =>
            old
              ? {
                  ...old,
                  data: old.data.map((row) =>
                    row.roomId === data.roomId ? { ...row, mutedUntil: data.mutedUntil } : row,
                  ),
                }
              : old,
          );
          queryClient.setQueryData<ConversationsData>(chatKeys.conversations, (old) =>
            old
              ? {
                  ...old,
                  data: old.data.map((c) =>
                    c.roomId === data.roomId ? { ...c, mutedUntil: data.mutedUntil } : c,
                  ),
                }
              : old,
          );
          break;

        case WsServerAction.ROOM_JOINED:
          queryClient.invalidateQueries({ queryKey: chatKeys.roomLists });
          queryClient.invalidateQueries({ queryKey: chatKeys.unread });
          if (data.isDirectMessage) queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
          break;

        case WsServerAction.NOTIFICATION:
        case WsServerAction.NOTIFICATIONS_READ:
          // The bell: refetch the count and, if it's open, the list.
          invalidateBell(queryClient);
          break;

        case WsServerAction.LEARN_SYNC: {
          // Hybrid sync nudge: HTTP stays source of truth, refetch only mounted Learn queries for this class.
          const syncClassId = typeof data?.classId === "string" && data.classId ? data.classId : null;
          if (syncClassId) {
            queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(syncClassId) });
            queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(syncClassId) });
            queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(syncClassId) });
            queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
            queryClient.invalidateQueries({ queryKey: learnClassKeys.invites });
            queryClient.invalidateQueries({ queryKey: ["learn", "classes", "join"] });
            queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
          } else {
            queryClient.invalidateQueries({ queryKey: learnClassKeys.all });
            queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
          }
          break;
        }

        case WsServerAction.ROOM_DELETED:
          queryClient.invalidateQueries({ queryKey: chatKeys.roomLists });
          queryClient.invalidateQueries({ queryKey: chatKeys.unread });
          queryClient.invalidateQueries({ queryKey: learnClassKeys.all });
          queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
          toast(`The room "${data.name ?? ""}" was deleted by its owner.`, { id: `deleted-${roomId}` });
          if (isOnRoomPage(roomId)) router.replace("/chat");
          break;

        case WsServerAction.NEW_MESSAGE:
        case WsServerAction.SYSTEM_ALERT:
          // Their message arrived: they're not typing any more.
          if (data.senderId) chat.clearUserTyping(data.senderId);
          queryClient.setQueryData<MessagesData>(chatKeys.messages(roomId), (old) => {
            const firstPage = old?.pages[0];
            if (!old || !firstPage || !data?.id) return old;
            const exists = old.pages.some((page) => page.data.some((m) => m.id === data.id));
            if (exists) return old;
            return {
              ...old,
              pages: [{ ...firstPage, data: [data, ...firstPage.data] }, ...old.pages.slice(1)],
            };
          });
          if (action === WsServerAction.SYSTEM_ALERT) {
            queryClient.invalidateQueries({ queryKey: chatKeys.sanctions(roomId) });
            queryClient.invalidateQueries({ queryKey: chatKeys.activity(roomId) });
          }
          break;

        case WsServerAction.REACTION_UPDATED:
          if (!data?.messageId) break;
          queryClient.setQueryData<MessagesData>(chatKeys.messages(roomId), (old) =>
            updateMessages(
              old,
              (m) => m.id === data.messageId,
              (m) => ({ ...m, reactions: data.reactions }),
            ),
          );
          break;

        case WsServerAction.ERROR:
          toast.error(data.message || "Something went wrong.", {
            id: "ws-error",
            duration: 4000,
            style: {
              background: "#333",
              color: "#fff",
              fontWeight: "bold",
              fontSize: "12px",
            },
          });
          break;

        case WsServerAction.USER_MUTED:
          if (data.userId) chat.updateUserTimeout(data.userId, data.isMutedUntil || null);
          break;

        case WsServerAction.MESSAGE_EDITED:
          if (!data?.messageId) break;
          queryClient.setQueryData<MessagesData>(chatKeys.messages(roomId), (old) =>
            updateMessages(
              old,
              (m) => m.id === data.messageId,
              (m) => ({ ...m, content: data.content, updatedAt: data.updatedAt }),
            ),
          );
          break;

        case WsServerAction.MESSAGE_DELETED:
          queryClient.invalidateQueries({ queryKey: chatKeys.activity(roomId) });
          if (!data?.messageId) break;
          // The server wiped it: text, files and reactions are gone.
          queryClient.setQueryData<MessagesData>(chatKeys.messages(roomId), (old) =>
            updateMessages(
              old,
              (m) => m.id === data.messageId,
              (m) => ({ ...m, isDeleted: true, content: "", reactions: [], attachments: [] }),
            ),
          );
          break;

        case WsServerAction.POLL_UPDATED:
          if (data.pollId) queryClient.invalidateQueries({ queryKey: chatKeys.poll(data.pollId) });
          break;

        case WsServerAction.NEW_REPORT:
          queryClient.invalidateQueries({ queryKey: chatKeys.reports(roomId) });
          break;

        case WsServerAction.ROSTER_UPDATED:
          if (roomId) {
            queryClient.invalidateQueries({ queryKey: chatKeys.members(roomId) });
            queryClient.invalidateQueries({ queryKey: chatKeys.activity(roomId) });
          }
          queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
          if (data?.userId && data?.role) chat.updateMemberRole(data.userId, data.role, data.permissions);
          break;

        // Out of a room: kicked, banned (by a moderator) or left (in another tab).
        case WsServerAction.USER_KICKED:
        case WsServerAction.USER_BANNED:
        case WsServerAction.ROOM_LEFT: {
          queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
          queryClient.invalidateQueries({ queryKey: chatKeys.unread });
          queryClient.invalidateQueries({ queryKey: learnClassKeys.all });
          queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
          const reason = typeof data.reason === "string" && data.reason ? ` Reason: "${data.reason}"` : "";
          if (action === WsServerAction.USER_KICKED) {
            toast.error(`You were removed from the room.${reason}`, { id: `kicked-${roomId}`, duration: 6000 });
          } else if (action === WsServerAction.USER_BANNED) {
            toast.error(`You were banned from the room.${reason}`, { id: `banned-${roomId}`, duration: 6000 });
          }
          if (isOnRoomPage(roomId)) router.replace("/chat");
          break;
        }

        case WsServerAction.FRIEND_REQUEST_REJECTED:
          if (data?.requestId) queryClient.invalidateQueries({ queryKey: friendKeys.requests });
          break;

        case WsServerAction.NEW_FRIEND_REQUEST:
          if (data.addresseeId === myId) toast("New friend request received!", { icon: "👋" });
          queryClient.invalidateQueries({ queryKey: friendKeys.requests });
          break;

        case WsServerAction.FRIEND_REQUEST_ACCEPTED:
          queryClient.invalidateQueries({ queryKey: friendKeys.friends });
          queryClient.invalidateQueries({ queryKey: friendKeys.requests });
          queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
          toast.success("Friend request accepted!");
          break;

        case WsServerAction.FRIEND_REMOVED:
          queryClient.invalidateQueries({ queryKey: friendKeys.friends });
          queryClient.invalidateQueries({ queryKey: friendKeys.requests });
          queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
          break;
      }
    };
    const unsubscribe = chatSocket.onMessage(handle);
    return () => {
      unsubscribe();
      for (const timer of readTimers.values()) clearTimeout(timer);
      readTimers.clear();
    };
  }, [queryClient, router]);
};
