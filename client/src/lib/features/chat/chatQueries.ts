// src/lib/features/chat/chatQueries.ts
//
// TanStack Query hooks for chat (/chat) and friends (/friends). The socket
// (hooks/useChatWebSocket.ts) keeps them live: it writes new messages, reactions,
// edits and unread counts straight into these caches, and invalidates the rest.
//
// Lists whose search or page changes keep showing the previous results while the new
// ones load (keepPreviousData), so the screen doesn't jump to a skeleton on every key.
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import type { GetRoomActivityRequest, GetRoomActivityResponse } from "./chatActivity";
import type {
  GetPublicRoomsRequest,
  GetPublicRoomsResponse,
  GetRoomMessagesResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  SetMemberPermissionsRequest,
  PromoteMemberResponse,
  CreateRoomRequest,
  CreateRoomResponse,
  SearchMessagesRequest,
  SearchMessagesResponse,
  GetRoomReportsRequest,
  GetRoomReportsResponse,
  UpdateReportStatusRequest,
  UpdateReportStatusResponse,
  SubmitReportRequest,
  SubmitReportResponse,
  GetRoomSanctionsResponse,
  GetRoomSanctionsRequest,
  FriendListItemDto,
  ChatUserSnippet,
  ChatAttachment,
  PendingRequestsDto,
  FriendshipDto,
  ChatRoom,
  ChatRoomSummary,
  ChatUnread,
  ChatConversation,
  MuteDuration,
  MutedUntil,
  EditRoomRequest,
} from "./chatTypes";

export const MESSAGES_PAGE_SIZE = 50;

export const chatKeys = {
  all: ["chat"] as const,
  /** Every room query: the lobby lists and each room. */
  rooms: ["chat", "rooms"] as const,
  roomLists: ["chat", "rooms", "list"] as const,
  roomList: (args: GetPublicRoomsRequest) =>
    ["chat", "rooms", "list", args.scope, args.q ?? "", args.category ?? null] as const,
  room: (roomId: string) => ["chat", "rooms", "detail", roomId] as const,
  unread: ["chat", "unread"] as const,
  conversations: ["chat", "conversations"] as const,
  allMessages: ["chat", "messages"] as const,
  messages: (roomId: string) => ["chat", "messages", roomId] as const,
  search: (args: SearchMessagesRequest) =>
    ["chat", "search", args.roomId, args.q, args.limit ?? 20] as const,
  members: (roomId: string) => ["chat", "members", roomId] as const,
  memberSearch: (roomId: string, q: string) => ["chat", "members", roomId, q] as const,
  reports: (roomId: string) => ["chat", "reports", roomId] as const,
  reportsPage: (roomId: string, page: number, limit: number) =>
    ["chat", "reports", roomId, page, limit] as const,
  sanctions: (roomId: string) => ["chat", "sanctions", roomId] as const,
  sanctionsPage: (roomId: string, page: number, limit: number) =>
    ["chat", "sanctions", roomId, page, limit] as const,
  activity: (roomId: string) => ["chat", "activity", roomId] as const,
  activityList: (args: GetRoomActivityRequest) =>
    ["chat", "activity", args.roomId, args.q ?? "", args.group ?? null] as const,
  polls: ["chat", "polls"] as const,
  poll: (pollId: string) => ["chat", "polls", pollId] as const,
};

export const friendKeys = {
  all: ["friends"] as const,
  /** Everything about who your friends are. */
  friends: ["friends", "friends"] as const,
  friendsAll: ["friends", "friends", "all"] as const,
  friendList: (q: string) => ["friends", "friends", "list", q] as const,
  /** Everything about friend requests. */
  requests: ["friends", "requests"] as const,
  received: (q: string) => ["friends", "requests", "received", q] as const,
  sent: (q: string) => ["friends", "requests", "sent", q] as const,
  pending: ["friends", "requests", "pending"] as const,
  /** Everything about blocked people. */
  blocked: ["friends", "blocked"] as const,
  blockedList: (q: string) => ["friends", "blocked", "list", q] as const,
};

/** path + ?query, leaving out empty values. */
const withQuery = (path: string, params: Record<string, string | number | null | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
};

const id = (value: string) => encodeURIComponent(value);

// ================================================================ rooms

/** The lobby: 12 rooms per page, loaded as the person scrolls. */
export const usePublicRooms = (args: GetPublicRoomsRequest) =>
  useInfiniteQuery({
    queryKey: chatKeys.roomList(args),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<GetPublicRoomsResponse>(
        withQuery("/chat/rooms", {
          scope: args.scope,
          q: args.q,
          category: args.category,
          cursor: pageParam,
        }),
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useRoom = (roomId: string, enabled = true) =>
  useQuery({
    queryKey: chatKeys.room(roomId),
    queryFn: ({ signal }) =>
      apiRequest<{ status: string; data: ChatRoomSummary }>(`/chat/rooms/${id(roomId)}`, { signal }),
    enabled: enabled && roomId !== "",
  });

/** Unread counts for every room you're in. Kept live by the socket. */
export const useUnread = (enabled = true) =>
  useQuery({
    queryKey: chatKeys.unread,
    queryFn: ({ signal }) => apiRequest<{ data: ChatUnread[] }>("/chat/unread", { signal }),
    enabled,
    refetchOnWindowFocus: false,
  });

/** Your direct messages with friends, latest first, with a preview and unread count. */
export const useConversations = () =>
  useQuery({
    queryKey: chatKeys.conversations,
    queryFn: ({ signal }) =>
      apiRequest<{ data: ChatConversation[] }>("/chat/conversations", { signal }),
    refetchOnWindowFocus: false,
  });

/** Marks a room read. The server tells every open tab (ROOM_READ on the socket). */
export const markRoomRead = (roomId: string) =>
  apiRequest<{ data: { roomId: string; lastReadAt: string } }>(`/chat/rooms/${id(roomId)}/read`, {
    method: "POST",
  });

export const useMarkRoomRead = () =>
  useMutation({
    mutationFn: markRoomRead,
    // Not worth a toast: the next visit marks it again.
    onError: (error, roomId) => console.error(`[chat] marking room ${roomId} read failed`, error),
  });

export const useMuteRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, duration }: { roomId: string; duration: MuteDuration | null }) =>
      apiRequest<{ data: { roomId: string; mutedUntil: MutedUntil } }>(
        `/chat/rooms/${id(roomId)}/mute`,
        { method: "PUT", json: { duration } },
      ),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: chatKeys.unread });
      queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
    },
  });
};

export const useEditRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, ...body }: EditRoomRequest) =>
      apiRequest<{ data: ChatRoomSummary }>(`/chat/rooms/${id(roomId)}`, { method: "PATCH", json: body }),
    onSettled: (_data, _error, args) => {
      // Every room query: the lobby and sidebars show the new name too.
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

export const useDeleteRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (roomId: string) =>
      apiRequest<void>(`/chat/rooms/${id(roomId)}`, { method: "DELETE" }),
    onSettled: () => {
      // Only the lists: refetching the deleted room itself would only 404.
      queryClient.invalidateQueries({ queryKey: chatKeys.roomLists });
      queryClient.invalidateQueries({ queryKey: chatKeys.unread });
    },
  });
};

export const useTransferRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, userId }: { roomId: string; userId: string }) =>
      apiRequest<{ data: { roomId: string; ownerId: string } }>(`/chat/rooms/${id(roomId)}/transfer`, {
        method: "POST",
        json: { userId },
      }),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.room(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.members(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

export const useCreateRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRoomRequest) =>
      apiRequest<CreateRoomResponse>("/chat/rooms", { method: "POST", json: body }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
    },
  });
};

export const useJoinRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, textColor }: JoinRoomRequest) =>
      apiRequest<JoinRoomResponse>(`/chat/rooms/${id(roomId)}/join`, {
        method: "POST",
        json: { textColor },
      }),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
      queryClient.invalidateQueries({ queryKey: chatKeys.unread });
      queryClient.invalidateQueries({ queryKey: chatKeys.messages(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.members(args.roomId) });
    },
  });
};

export const useLeaveRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId }: { roomId: string }) =>
      apiRequest<{ status: string; data: null }>(`/chat/rooms/${id(roomId)}/leave`, { method: "POST" }),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
      queryClient.invalidateQueries({ queryKey: chatKeys.unread });
      queryClient.invalidateQueries({ queryKey: chatKeys.members(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

/** Owner only. The room, its messages (the announcement) and the log all change. */
export const useSetSlowMode = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, seconds }: { roomId: string; seconds: number }) =>
      apiRequest<{ status: string; data: { slowModeDelay: number } }>(
        `/chat/rooms/${id(roomId)}/slow-mode`,
        { method: "PATCH", json: { seconds } },
      ),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.room(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.messages(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

// ================================================================ messages

/**
 * A room's history. pages[0] holds the newest 50 messages (newest first); each next
 * page is older, fetched when the person scrolls to the top. Live messages from the
 * socket are put at the front of pages[0] (useChatWebSocket).
 */
export const useRoomMessages = (roomId: string, enabled = true) =>
  useInfiniteQuery({
    queryKey: chatKeys.messages(roomId),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<GetRoomMessagesResponse>(
        withQuery(`/chat/rooms/${id(roomId)}/messages`, {
          limit: MESSAGES_PAGE_SIZE,
          before: pageParam,
        }),
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && roomId !== "",
    // Kept live by the socket; a reconnect refetches it.
    refetchOnWindowFocus: false,
    gcTime: 300_000,
  });

/** Message search, 20 results per page, loaded as the person scrolls the results. */
export const useSearchMessages = (args: SearchMessagesRequest, enabled = true) =>
  useInfiniteQuery({
    queryKey: chatKeys.search(args),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<SearchMessagesResponse>(
        withQuery(`/chat/rooms/${id(args.roomId)}/messages`, {
          q: args.q,
          page: pageParam,
          limit: args.limit ?? 20,
        }),
        { signal },
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPageParam < lastPage.meta.totalPages ? lastPageParam + 1 : undefined,
    enabled,
    // Only while searching: a switched-off search shows nothing, not old results.
    placeholderData: enabled ? keepPreviousData : undefined,
  });

/** One file per request, so each file in the input shows its own progress and error. */
export const useUploadChatAttachment = () =>
  useMutation({
    mutationFn: ({ roomId, file }: { roomId: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file);
      return apiRequest<{ status: string; data: ChatAttachment }>(
        `/chat/rooms/${id(roomId)}/attachments`,
        { method: "POST", formData },
      );
    },
  });

/** A recorded voice message: uploaded first, then sent like a message with files. */
export const useUploadVoiceMessage = () =>
  useMutation({
    mutationFn: ({ roomId, recording, durationMs }: { roomId: string; recording: Blob; durationMs: number }) => {
      const formData = new FormData();
      // The field goes first: the server reads the form in order.
      formData.append("durationMs", String(Math.max(1, Math.round(durationMs))));
      const extension = recording.type.includes("mp4") ? "m4a" : recording.type.includes("ogg") ? "ogg" : "webm";
      formData.append("file", recording, `voice-message.${extension}`);
      return apiRequest<{ status: string; data: ChatAttachment }>(
        `/chat/rooms/${id(roomId)}/voice-messages`,
        { method: "POST", formData },
      );
    },
  });

// ================================================================ polls

export const usePoll = (pollId: string) =>
  useQuery({
    queryKey: chatKeys.poll(pollId),
    queryFn: ({ signal }) => apiRequest<any>(`/chat/polls/${id(pollId)}`, { signal }),
    enabled: pollId !== "",
  });

export const useVotePoll = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ pollId, optionIndex }: { pollId: string; optionIndex: number }) =>
      apiRequest<any>(`/chat/polls/${id(pollId)}/vote`, { method: "POST", json: { optionIndex } }),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.poll(args.pollId) });
    },
  });
};

// ================================================================ members

/** Members for @mentions and command targets, 8 per page, loaded as the list scrolls. */
export const useSearchRoomMembers = (args: { roomId: string; q: string }, enabled = true) =>
  useInfiniteQuery({
    queryKey: chatKeys.memberSearch(args.roomId, args.q),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<{
        status: string;
        data: { id: string; username: string; profileImage: string | null }[];
        nextCursor: string | null;
      }>(withQuery(`/chat/rooms/${id(args.roomId)}/members/search`, { q: args.q, cursor: pageParam }), {
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && args.roomId !== "",
    // Only while searching: a switched-off search shows nothing, not old results.
    placeholderData: enabled ? keepPreviousData : undefined,
  });

export const useSetMemberPermissions = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, targetUserId, permissions }: SetMemberPermissionsRequest) =>
      apiRequest<PromoteMemberResponse>(
        `/chat/rooms/${id(roomId)}/members/${id(targetUserId)}/permissions`,
        { method: "PATCH", json: { permissions } },
      ),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.members(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

// ================================================================ moderation

/** The room's activity log, newest first, 15 per page; moderators only. */
export const useRoomActivity = (args: GetRoomActivityRequest) =>
  useInfiniteQuery({
    queryKey: chatKeys.activityList(args),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<GetRoomActivityResponse>(
        withQuery(`/chat/rooms/${id(args.roomId)}/activity`, {
          q: args.q,
          group: args.group,
          cursor: pageParam,
        }),
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useSubmitReport = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, offenderId, messageId, reason }: SubmitReportRequest) =>
      apiRequest<SubmitReportResponse>(`/chat/rooms/${id(roomId)}/reports`, {
        method: "POST",
        json: { offenderId, messageId, reason },
      }),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.reports(args.roomId) });
    },
  });
};

export const useRoomReports = ({ roomId, page = 1, limit = 20 }: GetRoomReportsRequest) =>
  useQuery({
    queryKey: chatKeys.reportsPage(roomId, page, limit),
    queryFn: ({ signal }) =>
      apiRequest<GetRoomReportsResponse>(withQuery(`/chat/rooms/${id(roomId)}/reports`, { page, limit }), {
        signal,
      }),
    placeholderData: keepPreviousData,
  });

export const useUpdateReportStatus = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, reportId, status, adminNotes }: UpdateReportStatusRequest) =>
      apiRequest<UpdateReportStatusResponse>(
        `/chat/rooms/${id(roomId)}/reports/${id(reportId)}/status`,
        { method: "PATCH", json: { status, adminNotes } },
      ),
    onSettled: (_data, _error, args) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.reports(args.roomId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.activity(args.roomId) });
    },
  });
};

export const useRoomSanctions = ({ roomId, page = 1, limit = 20 }: GetRoomSanctionsRequest) =>
  useQuery({
    queryKey: chatKeys.sanctionsPage(roomId, page, limit),
    queryFn: ({ signal }) =>
      apiRequest<GetRoomSanctionsResponse>(
        withQuery(`/chat/rooms/${id(roomId)}/sanctions`, { page, limit }),
        { signal },
      ),
    placeholderData: keepPreviousData,
  });

// ================================================================ friends

type FriendsPage<T> = { status: string; data: T[]; nextCursor: string | null };

/** Every friend, for the member menus ("friends already?"). */
export const useFriends = () =>
  useQuery({
    queryKey: friendKeys.friendsAll,
    queryFn: ({ signal }) =>
      apiRequest<{ status: string; data: FriendListItemDto[] }>("/friends", { signal }),
  });

/** Requests both ways, for the member menus and the Friends tab badge. */
export const usePendingRequests = () =>
  useQuery({
    queryKey: friendKeys.pending,
    queryFn: ({ signal }) =>
      apiRequest<{ status: string; data: PendingRequestsDto }>("/friends/pending", { signal }),
  });

// The Friends tab: four searchable lists, A-Z, loaded as the person scrolls.

export const useFriendList = (q: string) =>
  useInfiniteQuery({
    queryKey: friendKeys.friendList(q),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<FriendsPage<FriendListItemDto>>(withQuery("/friends/list", { q, cursor: pageParam }), {
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useReceivedFriendRequests = (q: string) =>
  useInfiniteQuery({
    queryKey: friendKeys.received(q),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<FriendsPage<FriendshipDto>>(
        withQuery("/friends/requests/received", { q, cursor: pageParam }),
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useSentFriendRequests = (q: string) =>
  useInfiniteQuery({
    queryKey: friendKeys.sent(q),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<FriendsPage<FriendshipDto>>(withQuery("/friends/requests/sent", { q, cursor: pageParam }), {
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useBlockedUserList = (q: string) =>
  useInfiniteQuery({
    queryKey: friendKeys.blockedList(q),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<FriendsPage<ChatUserSnippet>>(withQuery("/friends/blocked", { q, cursor: pageParam }), {
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useSendFriendRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { targetUserId: string }) =>
      apiRequest<{ status: string; data: FriendshipDto }>("/friends/request", { method: "POST", json: body }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.requests });
    },
  });
};

export const useCancelFriendRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) =>
      apiRequest<{ status: string }>(`/friends/requests/${id(requestId)}`, { method: "DELETE" }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.requests });
    },
  });
};

export const useRespondToFriendRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, status }: { requestId: string; status: "ACCEPTED" | "REJECTED" }) =>
      apiRequest<{ status: string; data: FriendshipDto }>(
        `/friends/${status === "ACCEPTED" ? "accept" : "reject"}/${id(requestId)}`,
        { method: "POST" },
      ),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.requests });
      queryClient.invalidateQueries({ queryKey: friendKeys.friends });
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
    },
  });
};

export const useRemoveFriend = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetUserId: string) =>
      apiRequest<{ status: string }>(`/friends/${id(targetUserId)}`, { method: "DELETE" }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.friends });
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
    },
  });
};

export const useGetOrCreateDmRoom = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetUserId: string) =>
      apiRequest<{ status: string; data: ChatRoom }>("/chat/rooms/dm", {
        method: "POST",
        json: { targetUserId },
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: chatKeys.rooms });
    },
  });
};

export const useBlockUser = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { targetUserId: string }) =>
      apiRequest<{ status: string }>("/friends/block", { method: "POST", json: body }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.friends });
      queryClient.invalidateQueries({ queryKey: friendKeys.requests });
      queryClient.invalidateQueries({ queryKey: friendKeys.blocked });
    },
  });
};

export const useUnblockUser = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetUserId: string) =>
      apiRequest<{ status: string }>(`/friends/block/${id(targetUserId)}`, { method: "DELETE" }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: friendKeys.blocked });
      queryClient.invalidateQueries({ queryKey: friendKeys.friends });
      queryClient.invalidateQueries({ queryKey: friendKeys.requests });
    },
  });
};
