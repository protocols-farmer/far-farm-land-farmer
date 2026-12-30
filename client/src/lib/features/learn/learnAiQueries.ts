// src/lib/features/learn/learnAiQueries.ts
//
// TanStack Query hooks for Learn's AI tutor, and useAiAsk: sends a question and reads
// the answer as it streams in (server-sent events over fetch: the question can carry a
// picture, so it is a multipart POST, which EventSource can't send).
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { API_URL, ApiError, apiRequest, endSession, refreshSession } from "@/lib/api/client";
import type {
  LearnAiChat,
  LearnAiChatSummary,
  LearnAiMessage,
  LearnAiProvider,
  LearnAiSettings,
  LearnAudioEngine,
  LearnViewMode,
} from "./learnTypes";

const id = (value: string) => encodeURIComponent(value);

export const aiKeys = {
  settings: ["learn", "ai", "settings"] as const,
  chatLists: ["learn", "ai", "chats", "list"] as const,
  chatList: (filter: AiChatFilter) => ["learn", "ai", "chats", "list", filter] as const,
  chat: (chatId: string) => ["learn", "ai", "chats", "one", chatId] as const,
};

/** One document's chats, or the general chats. */
export type AiChatFilter = { documentId: string } | { scope: "general" };

type ChatResponse = { data: { chat: LearnAiChat } };

// ================================================================ settings

export const useAiSettings = () =>
  useQuery({
    queryKey: aiKeys.settings,
    queryFn: ({ signal }) => apiRequest<{ data: { settings: LearnAiSettings } }>("/learn/ai/settings", { signal }),
  });

export const useUpdateAiSettings = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      provider?: LearnAiProvider;
      geminiModel?: string;
      claudeModel?: string;
      openaiModel?: string;
      ttsEngine?: LearnAudioEngine;
      ttsModel?: string;
      ttsVoice?: string;
      openaiTtsModel?: string;
      openaiTtsVoice?: string;
      sttEngine?: LearnAudioEngine;
      sttModel?: string;
      openaiSttModel?: string;
      libraryViewMode?: LearnViewMode;
    }) => apiRequest<{ data: { settings: LearnAiSettings } }>("/learn/ai/settings", { method: "PATCH", json: input }),
    onSuccess: (result) => queryClient.setQueryData(aiKeys.settings, result),
  });
};

/** Saves the member's own key; the server checks it with the AI and syncs live models first. */
export const useSaveAiKey = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, key }: { provider: LearnAiProvider; key: string }) =>
      apiRequest<{ data: { settings: LearnAiSettings } }>(`/learn/ai/keys/${provider}`, { method: "PUT", json: { key } }),
    onSuccess: (result) => queryClient.setQueryData(aiKeys.settings, result),
  });
};

/** Re-queries the provider's live Models API with the member's saved key. */
export const useRefreshAiKeyModels = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: LearnAiProvider) =>
      apiRequest<{ data: { settings: LearnAiSettings } }>(`/learn/ai/keys/${provider}/refresh`, { method: "POST" }),
    onSuccess: (result) => queryClient.setQueryData(aiKeys.settings, result),
  });
};

export const useRemoveAiKey = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: LearnAiProvider) =>
      apiRequest<{ data: { settings: LearnAiSettings } }>(`/learn/ai/keys/${provider}`, { method: "DELETE" }),
    onSuccess: (result) => queryClient.setQueryData(aiKeys.settings, result),
  });
};

// ================================================================ chats

export const useAiChats = (filter: AiChatFilter) =>
  useQuery({
    queryKey: aiKeys.chatList(filter),
    queryFn: ({ signal }) => {
      const query = "documentId" in filter ? `documentId=${id(filter.documentId)}` : "scope=general";
      return apiRequest<{ data: { chats: LearnAiChatSummary[] } }>(`/learn/ai/chats?${query}`, { signal });
    },
  });

export const useAiChat = (chatId: string | null) =>
  useQuery({
    queryKey: aiKeys.chat(chatId ?? ""),
    queryFn: ({ signal }) => apiRequest<ChatResponse>(`/learn/ai/chats/${id(chatId!)}`, { signal }),
    enabled: chatId !== null,
  });

export const useCreateAiChat = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      documentId?: string;
      title?: string;
      provider?: LearnAiProvider;
      model?: string;
      appContext?: boolean;
    }) => apiRequest<ChatResponse>("/learn/ai/chats", { method: "POST", json: input }),
    onSuccess: (result) => {
      queryClient.setQueryData(aiKeys.chat(result.data.chat.id), result);
      queryClient.invalidateQueries({ queryKey: aiKeys.chatLists });
    },
  });
};

export const useUpdateAiChat = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      chatId,
      ...input
    }: {
      chatId: string;
      title?: string;
      contextDocumentIds?: string[];
      provider?: LearnAiProvider;
      model?: string;
      appContext?: boolean;
    }) =>
      apiRequest<ChatResponse>(`/learn/ai/chats/${id(chatId)}`, { method: "PATCH", json: input }),
    onSuccess: (result) => {
      queryClient.setQueryData(aiKeys.chat(result.data.chat.id), result);
      queryClient.invalidateQueries({ queryKey: aiKeys.chatLists });
    },
  });
};

export const useDeleteAiChat = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => apiRequest<{ data: { deleted: true } }>(`/learn/ai/chats/${id(chatId)}`, { method: "DELETE" }),
    onSuccess: (_result, chatId) => {
      queryClient.invalidateQueries({ queryKey: aiKeys.chatLists });
      queryClient.removeQueries({ queryKey: aiKeys.chat(chatId) });
    },
  });
};

// ================================================================ asking

export interface AiQuestion {
  text: string;
  pageNumber?: number;
  pageFrom?: number;
  pageTo?: number;
  selection?: string;
  image?: Blob;
}

/** The question being answered right now, and the answer so far. */
export interface AiPendingAnswer {
  question: LearnAiMessage;
  answer: string;
}

const appendMessages = (queryClient: QueryClient, chatId: string, messages: LearnAiMessage[]) => {
  queryClient.setQueryData<ChatResponse>(aiKeys.chat(chatId), (old) => {
    if (!old) return old;
    const known = new Set(old.data.chat.messages.map((message) => message.id));
    const added = messages.filter((message) => !known.has(message.id));
    return {
      data: {
        chat: {
          ...old.data.chat,
          messages: [...old.data.chat.messages, ...added],
          messageCount: old.data.chat.messageCount + added.length,
        },
      },
    };
  });
};

const readError = async (response: Response): Promise<ApiError> => {
  let body: Record<string, unknown> = {};
  try {
    const data = await response.json();
    body = data?.error ?? {};
  } catch {
    body = {};
  }
  return new ApiError(response.status, body);
};

export const useAiAsk = (chatId: string | null) => {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<AiPendingAnswer | null>(null);
  const stopperRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    stopperRef.current?.abort();
  }, []);

  // Abort any in-flight SSE stream if the user switches chats or leaves the page.
  useEffect(() => {
    return () => {
      stopperRef.current?.abort();
      stopperRef.current = null;
    };
  }, [chatId]);

  /** Resolves when the answer is complete; rejects with an ApiError (or the AI's error). */
  const send = useCallback(
    async (question: AiQuestion) => {
      if (chatId === null || stopperRef.current !== null) return;
      const stopper = new AbortController();
      stopperRef.current = stopper;
      setPending({
        question: {
          id: "pending",
          role: "user",
          content: question.text,
          pageNumber: question.pageFrom ?? question.pageNumber ?? null,
          pageTo: question.pageTo !== undefined && question.pageTo !== question.pageFrom ? question.pageTo : null,
          selection: question.selection ?? null,
          hadImage: question.image !== undefined,
          sources: [],
          provider: null,
          model: null,
          status: "complete",
          errorMessage: null,
          createdAt: new Date().toISOString(),
        },
        answer: "",
      });

      const post = () => {
        const form = new FormData();
        form.append("text", question.text);
        if (question.pageFrom !== undefined && question.pageTo !== undefined) {
          form.append("pageFrom", String(question.pageFrom));
          form.append("pageTo", String(question.pageTo));
        } else if (question.pageNumber !== undefined) {
          form.append("pageNumber", String(question.pageNumber));
        }
        if (question.selection) form.append("selection", question.selection);
        if (question.image) form.append("image", question.image, "screen.png");
        return fetch(`${API_URL}/learn/ai/chats/${id(chatId)}/messages`, {
          method: "POST",
          body: form,
          credentials: "include",
          cache: "no-store",
          signal: stopper.signal,
        });
      };

      let savedQuestion: LearnAiMessage | null = null;
      let streamCompleted = false;
      try {
        let response = await post();
        if (response.status === 401) {
          const refreshErr = await refreshSession();
          if (refreshErr === null) {
            response = await post();
          } else {
            endSession("expired");
            throw refreshErr;
          }
        }
        if (!(response.headers.get("content-type") ?? "").startsWith("text/event-stream")) {
          throw await readError(response);
        }
        if (!response.body) throw new ApiError(0, { message: "The answer couldn't be read." });

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          buffer += decoder.decode(part.value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            const event = /^event: (.*)$/m.exec(block)?.[1];
            const raw = /^data: (.*)$/m.exec(block)?.[1];
            if (!event || raw === undefined) continue;
            const data = JSON.parse(raw);
            if (event === "start") {
              savedQuestion = data.userMessage as LearnAiMessage;
              setPending((current) => (current ? { ...current, question: savedQuestion! } : current));
            } else if (event === "delta") {
              setPending((current) => (current ? { ...current, answer: current.answer + data.text } : current));
            } else if (event === "done") {
              streamCompleted = true;
              const msgs: LearnAiMessage[] = [];
              if (savedQuestion) msgs.push(savedQuestion);
              if (data.message) msgs.push(data.message as LearnAiMessage);
              if (msgs.length > 0) appendMessages(queryClient, chatId, msgs);
            } else if (event === "error") {
              streamCompleted = true;
              const messages: LearnAiMessage[] = [];
              if (savedQuestion) messages.push(savedQuestion);
              if (data.answer) {
                messages.push(data.answer as LearnAiMessage);
              } else {
                messages.push({
                  id: `failed-${Date.now()}`,
                  role: "assistant",
                  content: "",
                  pageNumber: null,
                  pageTo: null,
                  selection: null,
                  hadImage: false,
                  sources: [],
                  provider: null,
                  model: null,
                  status: "failed",
                  errorMessage: typeof data.message === "string" && data.message ? data.message : "The AI couldn't answer this question.",
                  createdAt: new Date().toISOString(),
                });
              }
              appendMessages(queryClient, chatId, messages);
              return;
            }
          }
        }
        if (!streamCompleted && !stopper.signal.aborted) {
          throw new ApiError(0, {
            code: "STREAM_INTERRUPTED",
            message: "The connection ended before the AI finished answering. Please try again.",
          });
        }
      } catch (error) {
        if (stopper.signal.aborted) {
          await queryClient.invalidateQueries({ queryKey: aiKeys.chat(chatId) });
          return;
        }
        if (savedQuestion !== null) {
          await queryClient.invalidateQueries({ queryKey: aiKeys.chat(chatId) });
        }
        throw error;
      } finally {
        stopperRef.current = null;
        setPending(null);
        queryClient.invalidateQueries({ queryKey: aiKeys.chatLists });
        // The first question names the chat.
        queryClient.invalidateQueries({ queryKey: aiKeys.chat(chatId) });
      }
    },
    [chatId, queryClient],
  );

  return { send, stop, pending, isAsking: pending !== null };
};
