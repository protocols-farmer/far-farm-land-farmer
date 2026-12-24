// src/lib/features/updates/updateQueries.ts
//
// TanStack Query hooks for /updates (server/src/features/updates): news about Far Farm
// Land itself. Content creators and both admin roles post them; everyone reads them.
// Shapes below are the API's own (server/src/features/updates/updates.types.ts).

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

// ---------------------------------------------------------------- shapes

export const UPDATE_CATEGORIES = ["APP_UPDATE", "MARKETING", "COMMUNITY"] as const;
export type UpdateCategory = (typeof UPDATE_CATEGORIES)[number];

/** null on an update means the author deleted their account ("Far Farm Land"). */
export type UpdateAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type AppUpdate = {
  id: string;
  title: string;
  /** Markdown, as written. */
  content: string;
  category: UpdateCategory;
  /** e.g. "v1.2.0"; null = not about a version. */
  version: string | null;
  publishedAt: string;
  editedAt: string | null;
  author: UpdateAuthor | null;
  /** What the logged-in viewer may do. null when logged out. */
  viewer: { canEdit: boolean; canDelete: boolean } | null;
};

export type UpdateListPage = { updates: AppUpdate[]; nextCursor: string | null };

export type LatestVersion = { version: string | null; updateId: string | null };

/** Roles that post updates. */
export const ROLES_THAT_POST_UPDATES = [
  "content_creator",
  "developer_admin",
  "developer_super_admin",
];

// The API's limits (updates.types.ts).
export const UPDATE_LIMITS = {
  titleMin: 5,
  titleMax: 150,
  contentMin: 20,
  contentMax: 5000,
  versionMax: 20,
} as const;

export const UPDATE_PAGE_SIZE = 12;

// ---------------------------------------------------------------- keys

export const updateKeys = {
  all: ["updates"] as const,
  lists: ["updates", "list"] as const,
  list: (category: UpdateCategory | null) => ["updates", "list", category] as const,
  latestVersion: ["updates", "latest-version"] as const,
  detail: (updateId: string) => ["updates", "detail", updateId] as const,
  email: (updateId: string) => ["updates", "email", updateId] as const,
};

const updatePath = (updateId: string) => `/updates/${encodeURIComponent(updateId)}`;

// ---------------------------------------------------------------- reads

export const useUpdateList = (category: UpdateCategory | null) =>
  useInfiniteQuery({
    queryKey: updateKeys.list(category),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (category) params.set("category", category);
      params.set("limit", String(UPDATE_PAGE_SIZE));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<UpdateListPage>(`/updates?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

/** The newest version any update names (header and footer). */
export const useLatestVersion = () =>
  useQuery({
    queryKey: updateKeys.latestVersion,
    queryFn: ({ signal }) => apiRequest<LatestVersion>("/updates/latest-version", { signal }),
    staleTime: 5 * 60_000,
  });

export const useAppUpdate = (updateId: string) =>
  useQuery({
    queryKey: updateKeys.detail(updateId),
    queryFn: ({ signal }) =>
      apiRequest<{ update: AppUpdate }>(updatePath(updateId), { signal }).then((data) => data.update),
    enabled: updateId !== "",
  });

// ---------------------------------------------------------------- writes

export type UpdateFields = {
  title: string;
  content: string;
  category: UpdateCategory;
  /** "" = no version. */
  version: string;
};

export const useCreateUpdate = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fields: UpdateFields) =>
      apiRequest<{ update: AppUpdate }>("/updates", {
        method: "POST",
        json: {
          title: fields.title,
          content: fields.content,
          category: fields.category,
          version: fields.version.trim() === "" ? null : fields.version.trim(),
        },
      }).then((data) => data.update),
    onSuccess: (update) => {
      queryClient.setQueryData(updateKeys.detail(update.id), update);
      queryClient.invalidateQueries({ queryKey: updateKeys.lists });
      queryClient.invalidateQueries({ queryKey: updateKeys.latestVersion });
    },
  });
};

/** Only the fields that changed are sent (the API marks it edited on a real change). */
export const useEditUpdate = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ updateId, changes }: { updateId: string; changes: Partial<UpdateFields> }) => {
      const body: Record<string, string | null> = {};
      if (changes.title !== undefined) body.title = changes.title;
      if (changes.content !== undefined) body.content = changes.content;
      if (changes.category !== undefined) body.category = changes.category;
      if (changes.version !== undefined)
        body.version = changes.version.trim() === "" ? null : changes.version.trim();
      return apiRequest<{ update: AppUpdate }>(updatePath(updateId), {
        method: "PATCH",
        json: body,
      }).then((data) => data.update);
    },
    onSuccess: (update) => {
      queryClient.setQueryData(updateKeys.detail(update.id), update);
      queryClient.invalidateQueries({ queryKey: updateKeys.lists });
      queryClient.invalidateQueries({ queryKey: updateKeys.latestVersion });
    },
  });
};

export const useDeleteUpdate = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updateId: string) => apiRequest<null>(updatePath(updateId), { method: "DELETE" }),
    onSuccess: (_data, updateId) => {
      queryClient.removeQueries({ queryKey: updateKeys.detail(updateId) });
      queryClient.invalidateQueries({ queryKey: updateKeys.lists });
      queryClient.invalidateQueries({ queryKey: updateKeys.latestVersion });
    },
  });
};

// ---------------------------------------------------------------- emailing an update
//
// The author (or an admin) can email an update once to everyone subscribed to its
// topic: APP_UPDATE -> "Platform updates", MARKETING / COMMUNITY -> "News and offers".
// Sending happens in the background (the server's email outbox).

export type UpdateEmailTopic = "platform_updates" | "news_and_offers";

export type UpdateEmailStatus = {
  topic: UpdateEmailTopic;
  /** How many people would get it now. */
  subscribers: number;
  emailed: { at: string; count: number; byUserId: string | null } | null;
  /** How far the sending got; null when nothing was queued (or it was cleaned up). */
  delivery: { pending: number; sent: number; skipped: number; failed: number } | null;
};

export const useUpdateEmailStatus = (updateId: string, enabled: boolean) =>
  useQuery({
    queryKey: updateKeys.email(updateId),
    queryFn: async ({ signal }) => {
      const data = await apiRequest<{ email: UpdateEmailStatus }>(`${updatePath(updateId)}/email`, { signal });
      return data.email;
    },
    enabled,
    // While emails are still going out, keep the numbers moving.
    refetchInterval: (query) => ((query.state.data?.delivery?.pending ?? 0) > 0 ? 5000 : false),
  });

export const useEmailUpdate = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updateId: string) =>
      apiRequest<{ queued: { topic: UpdateEmailTopic; count: number } }>(`${updatePath(updateId)}/email`, {
        method: "POST",
      }),
    onSettled: (_data, _error, updateId) => {
      queryClient.invalidateQueries({ queryKey: updateKeys.email(updateId) });
    },
  });
};

/** Sends the form's current draft only to your own address, to check how it looks. */
export const useSendUpdateTestEmail = () =>
  useMutation({
    mutationFn: (draft: UpdateFields) =>
      apiRequest<{ sentTo: string }>("/updates/email-test", { method: "POST", json: draft }),
  });
