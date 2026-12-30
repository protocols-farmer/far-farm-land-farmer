// src/lib/features/learn/learnQueries.ts
//
// TanStack Query hooks for Learn's library (/learn). Lists keep showing their previous
// results while a new search loads (keepPreviousData), like chat's lists.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_URL, ApiError, apiRequest, endSession, refreshSession } from "@/lib/api/client";
import type {
  LearnBookCoverColor,
  LearnBookCoverStyle,
  LearnDocument,
  LearnDocumentSummary,
  LearnLibraryUsage,
  LearnSearchHit,
  LearnShared,
  LearnShelf,
  LearnShelfDecoration,
  LearnShelfWoodTone,
} from "./learnTypes";

const id = (value: string) => encodeURIComponent(value);

export const learnKeys = {
  all: ["learn"] as const,
  shelves: ["learn", "shelves"] as const,
  documentLists: ["learn", "documents", "list"] as const,
  documentList: (shelfId: string | null, q: string) => ["learn", "documents", "list", shelfId, q] as const,
  document: (documentId: string) => ["learn", "documents", "one", documentId] as const,
  file: (path: string) => ["learn", "file", path] as const,
  shared: (token: string) => ["learn", "shared", token] as const,
  sharedDocument: (token: string, documentId: string) => ["learn", "shared", token, documentId] as const,
};

// ================================================================ shelves

export const useShelves = () =>
  useQuery({
    queryKey: learnKeys.shelves,
    queryFn: ({ signal }) =>
      apiRequest<{ data: { shelves: LearnShelf[]; usage: LearnLibraryUsage } }>("/learn/shelves", { signal }),
  });

export const useCreateShelf = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      description: string;
      woodTone?: LearnShelfWoodTone;
      decoration?: LearnShelfDecoration;
    }) => apiRequest<{ data: { shelf: LearnShelf } }>("/learn/shelves", { method: "POST", json: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: learnKeys.shelves }),
  });
};

export const useUpdateShelf = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      shelfId,
      ...input
    }: {
      shelfId: string;
      name?: string;
      description?: string;
      woodTone?: LearnShelfWoodTone;
      decoration?: LearnShelfDecoration;
    }) =>
      apiRequest<{ data: { shelf: LearnShelf } }>(`/learn/shelves/${id(shelfId)}`, { method: "PATCH", json: input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      // The reader shows the shelf's name.
      queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
    },
  });
};

export const useDeleteShelf = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (shelfId: string) =>
      apiRequest<{ data: { deleted: true; documentCount: number } }>(`/learn/shelves/${id(shelfId)}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      queryClient.invalidateQueries({ queryKey: learnKeys.documentLists });
      queryClient.invalidateQueries({ queryKey: ["learn", "documents", "one"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
    },
  });
};

export const useShareShelf = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ shelfId, enabled }: { shelfId: string; enabled: boolean }) =>
      apiRequest<{ data: { shelf: LearnShelf } }>(`/learn/shelves/${id(shelfId)}/share`, {
        method: "POST",
        json: { enabled },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      queryClient.invalidateQueries({ queryKey: ["learn", "shared"] });
    },
  });
};

export const useRecordShelfShare = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { shelfId: string; shareToken?: string }) => {
      const shelfId = typeof arg === "string" ? arg : arg.shelfId;
      const shareToken = typeof arg === "string" ? undefined : arg.shareToken;
      return apiRequest<{ data: { sharesCount: number } }>(`/learn/shelves/${id(shelfId)}/shares`, {
        method: "POST",
        ...(shareToken ? { json: { shareToken } } : {}),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
      queryClient.invalidateQueries({ queryKey: ["learn", "shared"] });
    },
  });
};

// ================================================================ documents

export const useDocuments = (shelfId: string | null, q: string) =>
  useQuery({
    queryKey: learnKeys.documentList(shelfId, q),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (shelfId) params.set("shelfId", shelfId);
      if (q) params.set("q", q);
      const query = params.toString();
      return apiRequest<{ data: { documents: LearnSearchHit[] } }>(
        `/learn/documents${query ? `?${query}` : ""}`,
        { signal },
      );
    },
    placeholderData: keepPreviousData,
  });

/** Every change to a document refreshes the lists and the shelf counts. */
const refreshLibrary = (queryClient: ReturnType<typeof useQueryClient>) => {
  queryClient.invalidateQueries({ queryKey: learnKeys.shelves });
  queryClient.invalidateQueries({ queryKey: learnKeys.documentLists });
};

export const useUploadDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      shelfId,
      file,
      title,
      coverStyle,
      coverColor,
    }: {
      shelfId: string;
      file: File;
      title?: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
    }) => {
      const formData = new FormData();
      // Text fields go first: the server reads the form in order.
      if (title) formData.append("title", title);
      if (coverStyle) formData.append("coverStyle", coverStyle);
      if (coverColor) formData.append("coverColor", coverColor);
      formData.append("file", file, file.name);
      return apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/shelves/${id(shelfId)}/documents`, {
        method: "POST",
        formData,
      });
    },
    onSuccess: () => refreshLibrary(queryClient),
  });
};

export const useCreateNote = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      shelfId,
      title,
      html,
      coverStyle,
      coverColor,
    }: {
      shelfId: string;
      title: string;
      html: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/shelves/${id(shelfId)}/notes`, {
        method: "POST",
        json: {
          title,
          html,
          ...(coverStyle ? { coverStyle } : {}),
          ...(coverColor ? { coverColor } : {}),
        },
      }),
    onSuccess: () => refreshLibrary(queryClient),
  });
};

export const useDocument = (documentId: string) =>
  useQuery({
    queryKey: learnKeys.document(documentId),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { document: LearnDocument } }>(`/learn/documents/${id(documentId)}`, { signal }),
    // Opening marks it read; it isn't refetched on every focus.
    refetchOnWindowFocus: false,
  });

export const useUpdateDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      documentId,
      ...input
    }: {
      documentId: string;
      title?: string;
      shelfId?: string;
      html?: string;
      coverStyle?: LearnBookCoverStyle;
      coverColor?: LearnBookCoverColor;
      shelfOrder?: number;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/documents/${id(documentId)}`, {
        method: "PATCH",
        json: input,
      }),
    onSuccess: (_data, args) => {
      refreshLibrary(queryClient);
      queryClient.invalidateQueries({ queryKey: learnKeys.document(args.documentId) });
      // Also refresh class shelves and AI chat titles when editing/renaming a document.
      queryClient.invalidateQueries({ queryKey: ["learn", "classes", "docs"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "classes", "list"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
    },
  });
};

export const useReorderDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      documentId,
      shelfId,
      shelfOrder,
    }: {
      documentId: string;
      shelfId?: string;
      shelfOrder: number;
    }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/documents/${id(documentId)}/position`, {
        method: "PUT",
        json: shelfId !== undefined ? { shelfId, shelfOrder } : { shelfOrder },
      }),
    onSuccess: () => refreshLibrary(queryClient),
  });
};

export const useDeleteDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiRequest<{ data: { deleted: true } }>(`/learn/documents/${id(documentId)}`, { method: "DELETE" }),
    onSuccess: (_data, documentId) => {
      refreshLibrary(queryClient);
      queryClient.removeQueries({ queryKey: learnKeys.document(documentId) });
      // Its AI chats go with it, other chats stop reading it, and class shelves refresh if it belonged to a class.
      queryClient.invalidateQueries({ queryKey: ["learn", "ai"] });
      queryClient.invalidateQueries({ queryKey: ["learn", "classes"] });
    },
  });
};

export const useShareDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ documentId, enabled }: { documentId: string; enabled: boolean }) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/documents/${id(documentId)}/share`, {
        method: "POST",
        json: { enabled },
      }),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnKeys.documentLists });
      queryClient.invalidateQueries({ queryKey: learnKeys.document(args.documentId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "shared"] });
    },
  });
};

export const useRecordDocumentShare = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { documentId: string; shareToken?: string }) => {
      const documentId = typeof arg === "string" ? arg : arg.documentId;
      const shareToken = typeof arg === "string" ? undefined : arg.shareToken;
      return apiRequest<{ data: { sharesCount: number } }>(`/learn/documents/${id(documentId)}/shares`, {
        method: "POST",
        ...(shareToken ? { json: { shareToken } } : {}),
      });
    },
    onSuccess: (_data, arg) => {
      const documentId = typeof arg === "string" ? arg : arg.documentId;
      queryClient.invalidateQueries({ queryKey: learnKeys.documentLists });
      queryClient.invalidateQueries({ queryKey: learnKeys.document(documentId) });
      queryClient.invalidateQueries({ queryKey: ["learn", "shared"] });
    },
  });
};

export const useEditableCopy = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiRequest<{ data: { document: LearnDocumentSummary } }>(`/learn/documents/${id(documentId)}/editable-copy`, {
        method: "POST",
      }),
    onSuccess: () => {
      refreshLibrary(queryClient);
      queryClient.invalidateQueries({ queryKey: ["learn", "classes"] });
    },
  });
};

// ================================================================ original files

/**
 * The bytes of a document's original file (a PDF for the reader). It comes through the
 * API with the login cookie; an expired session is refreshed once (by a cheap API call,
 * which renews it) and the file asked for again.
 */
const fetchLearnFile = async (path: string, signal: AbortSignal): Promise<ArrayBuffer> => {
  const get = () => fetch(`${API_URL}${path}`, { credentials: "include", cache: "no-store", signal });
  let response: Response;
  try {
    response = await get();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "We couldn't reach Far Farm Land. Check your connection and try again." });
  }
  if (response.status === 401) {
    const refreshErr = await refreshSession();
    if (refreshErr === null) {
      response = await get();
    } else {
      endSession("expired");
      throw refreshErr;
    }
  }
  if (!response.ok) {
    let body: { code?: string; message?: string } = {};
    try {
      const data = await response.json();
      body = data?.error ?? {};
    } catch {
      body = {};
    }
    throw new ApiError(response.status, body);
  }
  return response.arrayBuffer();
};

export const useLearnFile = (path: string | null) =>
  useQuery({
    queryKey: learnKeys.file(path ?? ""),
    queryFn: ({ signal }) => fetchLearnFile(path!, signal),
    enabled: path !== null,
    // Uploaded PDFs are immutable: never re-fetch identical bytes and cause react-pdf reloads.
    staleTime: Infinity,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });

/** A link that downloads the original file (Word files, or a PDF to keep). */
export const learnFileUrl = (path: string) => `${API_URL}${path}`;

// ================================================================ shared links

export const useShared = (token: string) =>
  useQuery({
    queryKey: learnKeys.shared(token),
    queryFn: ({ signal }) => apiRequest<{ data: { shared: LearnShared } }>(`/learn/shared/${id(token)}`, { signal }),
    retry: false,
  });

export const useSharedDocument = (token: string, documentId: string) =>
  useQuery({
    queryKey: learnKeys.sharedDocument(token, documentId),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { document: LearnDocument } }>(`/learn/shared/${id(token)}/documents/${id(documentId)}`, {
        signal,
      }),
    retry: false,
  });
