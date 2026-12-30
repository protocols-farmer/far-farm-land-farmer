// src/lib/features/learn/learnClassesQueries.ts
//
// TanStack Query hooks for Learn Classes (/learn/classes) and class shelves.
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { learnKeys } from "./learnQueries";
import type {
  LearnBookCoverColor,
  LearnBookCoverStyle,
  LearnClass,
  LearnClassBan,
  LearnClassDetail,
  LearnClassHistoryItem,
  LearnClassInvite,
  LearnClassJoinPreview,
  LearnClassMember,
  LearnClassPendingItem,
  LearnDocumentSummary,
  LearnSearchHit,
  LearnShelfDecoration,
  LearnShelfWoodTone,
} from "./learnTypes";

const id = (value: string) => encodeURIComponent(value);

export const learnClassKeys = {
  all: ["learn", "classes"] as const,
  list: ["learn", "classes", "list"] as const,
  invites: ["learn", "classes", "invites"] as const,
  detail: (classId: string) => ["learn", "classes", "one", classId] as const,
  history: (classId: string) => ["learn", "classes", "one", classId, "history"] as const,
  joinPreview: (token: string) => ["learn", "classes", "join", token] as const,
  documentsAll: (classId: string) => ["learn", "classes", "docs", classId] as const,
  documents: (classId: string, q: string) => ["learn", "classes", "docs", classId, q] as const,
};

// ================================================================ classes

export const useClasses = () =>
  useQuery({
    queryKey: learnClassKeys.list,
    queryFn: ({ signal }) => apiRequest<{ data: { classes: LearnClass[] } }>("/learn/classes", { signal }),
  });

export const useClassDetail = (classId: string) =>
  useQuery({
    queryKey: learnClassKeys.detail(classId),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { class: LearnClassDetail } }>(`/learn/classes/${id(classId)}`, { signal }),
    retry: false,
  });

export const useClassHistory = (classId: string, enabled: boolean) =>
  useInfiniteQuery({
    queryKey: learnClassKeys.history(classId),
    queryFn: ({ pageParam, signal }) => {
      const qs = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : "";
      return apiRequest<{ data: { items: LearnClassHistoryItem[]; nextCursor: string | null } }>(
        `/learn/classes/${id(classId)}/history${qs}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.data.nextCursor,
    enabled,
  });

export const useCreateClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      description: string;
      joinLinkEnabled?: boolean;
      joinLinkRequiresApproval?: boolean;
    }) => apiRequest<{ data: { class: LearnClass } }>("/learn/classes", { method: "POST", json: input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
    },
  });
};

export const useUpdateClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      ...input
    }: {
      classId: string;
      name?: string;
      description?: string;
      joinLinkRequiresApproval?: boolean;
      shelfWoodTone?: LearnShelfWoodTone;
      shelfDecoration?: LearnShelfDecoration;
    }) =>
      apiRequest<{ data: { class: LearnClass } }>(`/learn/classes/${id(classId)}`, {
        method: "PATCH",
        json: input,
      }),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
    },
  });
};

export const useDeleteClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (classId: string) =>
      apiRequest<{ data: { deleted: true } }>(`/learn/classes/${id(classId)}`, { method: "DELETE" }),
    onSuccess: (_data, classId) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.removeQueries({ queryKey: learnClassKeys.detail(classId) });
      queryClient.removeQueries({ queryKey: learnClassKeys.documentsAll(classId) });
      queryClient.removeQueries({ queryKey: ["learn", "classes", "homeworks", classId] });
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
    },
  });
};

// ================================================================ join links & invites

export const useUpdateClassJoinLink = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      ...input
    }: {
      classId: string;
      enabled?: boolean;
      regenerate?: boolean;
      requiresApproval?: boolean;
    }) =>
      apiRequest<{ data: { joinToken: string | null; joinLinkRequiresApproval: boolean } }>(
        `/learn/classes/${id(classId)}/join-link`,
        { method: "POST", json: input },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
    },
  });
};

export const useClassJoinPreview = (token: string) =>
  useQuery({
    queryKey: learnClassKeys.joinPreview(token),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { preview: LearnClassJoinPreview } }>(`/learn/classes/join/${id(token)}`, { signal }),
    retry: false,
  });

export type JoinClassResponse =
  | { status: "joined" | "already_member"; class: LearnClass }
  | { status: "requested" | "already_requested"; requestId: string; classId: string };

export const useJoinClassByToken = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiRequest<{ data: JoinClassResponse }>(`/learn/classes/join/${id(token)}`, { method: "POST" }),
    onSuccess: (res, token) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.invites });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.joinPreview(token) });
      const joinedClassId = "class" in res.data ? res.data.class.id : res.data.classId;
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(joinedClassId) });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
    },
  });
};

export const useClassInvites = (enabled = true) =>
  useQuery({
    queryKey: learnClassKeys.invites,
    queryFn: ({ signal }) =>
      apiRequest<{ data: { invites: LearnClassPendingItem[]; requests: LearnClassPendingItem[] } }>(
        "/learn/classes/invites",
        { signal },
      ),
    enabled,
  });

export const useInviteToClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, username }: { classId: string; username: string }) =>
      apiRequest<{
        data:
          | { status: "invited"; invite: LearnClassInvite }
          | { status: "joined"; member: LearnClassMember };
      }>(`/learn/classes/${id(classId)}/invites`, { method: "POST", json: { username } }),
    onSuccess: (res, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      if (res.data.status === "joined") {
        queryClient.invalidateQueries({ queryKey: ["learn", "classes", "homeworks", args.classId] });
      }
    },
  });
};

export const useCancelClassInvite = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, inviteId }: { classId: string; inviteId: string }) =>
      apiRequest<{ data: { cancelled: true } }>(
        `/learn/classes/${id(classId)}/invites/${id(inviteId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
    },
  });
};

export const useAcceptClassInvite = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (inviteId: string) =>
      apiRequest<{ data: { class: LearnClass } }>(`/learn/classes/invites/${id(inviteId)}/accept`, {
        method: "POST",
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.invites });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(res.data.class.id) });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
    },
  });
};

export const useDeclineClassInvite = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (inviteId: string) =>
      apiRequest<{ data: { declined: true } }>(`/learn/classes/invites/${id(inviteId)}/decline`, {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.invites });
    },
  });
};

export const useApproveClassRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, requestId }: { classId: string; requestId: string }) =>
      apiRequest<{ data: { member: LearnClassMember } }>(
        `/learn/classes/${id(classId)}/requests/${id(requestId)}/approve`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "classes", "homeworks", args.classId] });
    },
  });
};

export const useDeclineClassRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, requestId }: { classId: string; requestId: string }) =>
      apiRequest<{ data: { declined: true } }>(
        `/learn/classes/${id(classId)}/requests/${id(requestId)}/decline`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
    },
  });
};

export const useLeaveClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (classId: string) =>
      apiRequest<{ data: { left: true } }>(`/learn/classes/${id(classId)}/leave`, { method: "POST" }),
    onSuccess: (_data, classId) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.removeQueries({ queryKey: learnClassKeys.detail(classId) });
      queryClient.removeQueries({ queryKey: learnClassKeys.documentsAll(classId) });
      queryClient.removeQueries({ queryKey: ["learn", "classes", "homeworks", classId] });
      queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
    },
  });
};

export const useRemoveClassMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, userId }: { classId: string; userId: string }) =>
      apiRequest<{ data: { removed: true } }>(
        `/learn/classes/${id(classId)}/members/${id(userId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "classes", "homeworks", args.classId] });
    },
  });
};

export const useBanClassMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, userId, reason }: { classId: string; userId: string; reason?: string }) =>
      apiRequest<{ data: { ban: LearnClassBan } }>(
        `/learn/classes/${id(classId)}/bans/${id(userId)}`,
        { method: "POST", json: { reason: reason ?? "" } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "classes", "homeworks", args.classId] });
    },
  });
};

export const useUnbanClassMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, userId }: { classId: string; userId: string }) =>
      apiRequest<{ data: { unbanned: true } }>(
        `/learn/classes/${id(classId)}/bans/${id(userId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
    },
  });
};

// ================================================================ class shelf documents

export const useClassDocuments = (classId: string, q: string) =>
  useQuery({
    queryKey: learnClassKeys.documents(classId, q),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      const query = params.toString();
      return apiRequest<{ data: { documents: LearnSearchHit[] } }>(
        `/learn/classes/${id(classId)}/documents${query ? `?${query}` : ""}`,
        { signal },
      );
    },
    placeholderData: keepPreviousData,
  });

export const useUploadClassDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      file,
      title,
      coverStyle,
      coverColor,
    }: {
      classId: string;
      file: File;
      title?: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
    }) => {
      const formData = new FormData();
      if (title) formData.append("title", title);
      if (coverStyle) formData.append("coverStyle", coverStyle);
      if (coverColor) formData.append("coverColor", coverColor);
      formData.append("file", file, file.name);
      return apiRequest<{ data: { document: LearnDocumentSummary } }>(
        `/learn/classes/${id(classId)}/documents`,
        { method: "POST", formData },
      );
    },
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
    },
  });
};

export const useCreateClassNote = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      title,
      html,
      coverStyle,
      coverColor,
    }: {
      classId: string;
      title: string;
      html: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/classes/${id(classId)}/notes`, {
        method: "POST",
        json: {
          title,
          html,
          ...(coverStyle ? { coverStyle } : {}),
          ...(coverColor ? { coverColor } : {}),
        },
      }),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
    },
  });
};

export const useCopyDocumentToClass = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, documentId }: { classId: string; documentId: string }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(
        `/learn/classes/${id(classId)}/documents/copy`,
        { method: "POST", json: { documentId } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
    },
  });
};

export const useUpdateClassDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      documentId,
      ...input
    }: {
      classId: string;
      documentId: string;
      title?: string;
      html?: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
      shelfOrder?: number;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(
        `/learn/classes/${id(classId)}/documents/${id(documentId)}`,
        { method: "PATCH", json: input },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnKeys.document(args.documentId) });
    },
  });
};

export const useReorderClassDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      documentId,
      shelfOrder,
    }: {
      classId: string;
      documentId: string;
      shelfOrder: number;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(
        `/learn/classes/${id(classId)}/documents/${id(documentId)}/position`,
        { method: "PUT", json: { shelfOrder } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
    },
  });
};

export const useDeleteClassDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, documentId }: { classId: string; documentId: string }) =>
      apiRequest<{ data: { deleted: true } }>(
        `/learn/classes/${id(classId)}/documents/${id(documentId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnClassKeys.documentsAll(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      queryClient.removeQueries({ queryKey: learnKeys.document(args.documentId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
    },
  });
};
