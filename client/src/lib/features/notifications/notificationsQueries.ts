// src/lib/features/notifications/notificationsQueries.ts
//
// TanStack Query hooks for the bell (real API: server/src/features/notifications).
// Kept live by the socket: useChatWebSocket invalidates the list and the count on
// NOTIFICATION / NOTIFICATIONS_READ. No polling.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

// Keep in step with server/src/features/notifications/notifications.types.ts.
export const ACTIVITY_NOTIFICATION_TYPES = [
  "NEW_FOLLOWER",
  "POST_LIKE",
  "POST_SAVE",
  "POST_COMMENT",
  "COMMENT_REPLY",
  "COMMENT_MENTION",
  "COMMENT_LIKE",
] as const;
export type ActivityNotificationType = (typeof ACTIVITY_NOTIFICATION_TYPES)[number];

export const LEARN_NOTIFICATION_TYPES = [
  "LEARN_CLASS_INVITE",
  "LEARN_CLASS_JOIN_REQUEST",
  "LEARN_CLASS_REQUEST_APPROVED",
  "LEARN_CLASS_REQUEST_DECLINED",
  "LEARN_CLASS_MEMBER_JOINED",
  "LEARN_CLASS_INVITE_DECLINED",
  "LEARN_CLASS_MEMBER_LEFT",
  "LEARN_CLASS_MEMBER_KICKED",
  "LEARN_CLASS_MEMBER_BANNED",
  "LEARN_CLASS_MEMBER_UNBANNED",
  "LEARN_HOMEWORK_PUBLISHED",
  "LEARN_HOMEWORK_GRADED",
  "LEARN_HOMEWORK_APPEALED",
  "LEARN_HOMEWORK_APPEAL_RESOLVED",
] as const;
export type LearnNotificationType = (typeof LEARN_NOTIFICATION_TYPES)[number];

export const PREFERENCE_NOTIFICATION_TYPES = [
  ...ACTIVITY_NOTIFICATION_TYPES,
  ...LEARN_NOTIFICATION_TYPES,
] as const;
export type PreferenceNotificationType = (typeof PREFERENCE_NOTIFICATION_TYPES)[number];

export type NotificationType =
  | ActivityNotificationType
  | LearnNotificationType
  | "CONTENT_REMOVED"
  | "CONTENT_RESTORED"
  | "OPPORTUNITY_APPROVED"
  | "OPPORTUNITY_REJECTED"
  | "ISSUE_REPORT_HANDLED";

export type NotificationActor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export interface Notification {
  id: string;
  type: NotificationType;
  read: boolean;
  createdAt: string;
  updatedAt: string;
  /** Newest first, at most 3. */
  actors: NotificationActor[];
  actorCount: number;
  post: { id: string; title: string } | null;
  comment: { id: string; excerpt: string } | null;
  opportunity: { id: string; title: string } | null;
  title: string | null;
  body: string | null;
  link: string | null;
}

export type NotificationPreferences = Record<PreferenceNotificationType, boolean>;

type NotificationsPage = { data: Notification[]; nextCursor: string | null };

export const notificationKeys = {
  all: ["notifications"] as const,
  list: ["notifications", "list"] as const,
  unreadCount: ["notifications", "unread-count"] as const,
  preferences: ["notifications", "preferences"] as const,
};

/** Something happened to the bell (new, read, deleted): refetch the list and the count. */
export const invalidateBell = (queryClient: QueryClient) => {
  queryClient.invalidateQueries({ queryKey: notificationKeys.list });
  queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount });
};

/** Newest activity first, 20 a page, loaded as the person scrolls. */
export const useNotifications = () =>
  useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam, signal }) => {
      const query = pageParam === null ? "" : `?cursor=${encodeURIComponent(pageParam)}`;
      return apiRequest<NotificationsPage>(`/notifications${query}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    refetchOnWindowFocus: false,
  });

export const useUnreadCount = (enabled = true) =>
  useQuery({
    queryKey: notificationKeys.unreadCount,
    queryFn: ({ signal }) =>
      apiRequest<{ data: { unreadCount: number } }>("/notifications/unread-count", { signal }),
    enabled,
    refetchOnWindowFocus: false,
  });

export const useMarkAsRead = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) =>
      apiRequest<{ data: { id: string; read: boolean } }>(
        `/notifications/${encodeURIComponent(notificationId)}/read`,
        { method: "PATCH" },
      ),
    onSettled: () => invalidateBell(queryClient),
  });
};

export const useMarkAllAsRead = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ data: { marked: number } }>("/notifications/read-all", { method: "PATCH" }),
    onSettled: () => invalidateBell(queryClient),
  });
};

export const useDeleteNotification = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) =>
      apiRequest<void>(`/notifications/${encodeURIComponent(notificationId)}`, { method: "DELETE" }),
    onSettled: () => invalidateBell(queryClient),
  });
};

export const useNotificationPreferences = (enabled = true) =>
  useQuery({
    queryKey: notificationKeys.preferences,
    queryFn: ({ signal }) =>
      apiRequest<{ data: NotificationPreferences }>("/notifications/preferences", { signal }),
    enabled,
  });

/** Flips the switch at once; puts it back if the save fails. */
export const useUpdateNotificationPreferences = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: Partial<NotificationPreferences>) =>
      apiRequest<{ data: NotificationPreferences }>("/notifications/preferences", {
        method: "PATCH",
        json: changes,
      }),
    onMutate: async (changes) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.preferences });
      const previous = queryClient.getQueryData<{ data: NotificationPreferences }>(
        notificationKeys.preferences,
      );
      if (previous) {
        queryClient.setQueryData<{ data: NotificationPreferences }>(notificationKeys.preferences, {
          data: { ...previous.data, ...changes },
        });
      }
      return { previous };
    },
    onError: (_error, _changes, context) => {
      if (context?.previous) {
        queryClient.setQueryData(notificationKeys.preferences, context.previous);
      }
    },
    onSuccess: (data) => {
      // The server's answer is the truth.
      queryClient.setQueryData(notificationKeys.preferences, data);
    },
  });
};
