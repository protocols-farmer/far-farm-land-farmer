// src/lib/features/learn/learnAudioApi.ts
//
// Phase 6 audio helpers:
//   - fetchDocumentPageText: reads clean extracted page text from /learn/documents/:id/pages/:page
//   - requestLearnTts: calls POST /learn/audio/tts (with automatic 401 token refresh) -> audio/wav Blob
//   - requestLearnStt: calls POST /learn/audio/stt -> transcribed text
//   - Browser speechSynthesis & Web Speech SpeechRecognition utilities
import { API_URL, ApiError, apiRequest } from "@/lib/api/client";

const id = (value: string) => encodeURIComponent(value);

export interface DocumentPageText {
  pageNumber: number;
  pageCount: number;
  content: string;
}

export const fetchDocumentPageText = (documentId: string, pageNumber: number, signal?: AbortSignal) =>
  apiRequest<{ data: DocumentPageText }>(`/learn/documents/${id(documentId)}/pages/${pageNumber}`, { signal });

export const requestLearnTts = async (input: {
  text: string;
  engine?: "gemini" | "openai";
  model?: string;
  voice?: string;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; provider: string; model: string; voice: string }> => {
  const send = () =>
    fetch(`${API_URL}/learn/audio/tts`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: input.text,
        ...(input.engine ? { engine: input.engine } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.voice ? { voice: input.voice } : {}),
      }),
      signal: input.signal,
    });

  let response = await send();
  if (response.status === 401) {
    const refreshed = await fetch(`${API_URL}/auth/refresh`, { method: "POST", credentials: "include" });
    if (refreshed.ok) {
      response = await send();
    }
  }

  if (!response.ok) {
    let code = "AUDIO_FAILED";
    let message = "We couldn't generate audio right now. Please try again.";
    try {
      const json = (await response.json()) as { error?: { code?: string; message?: string } };
      if (json.error?.code) code = json.error.code;
      if (json.error?.message) message = json.error.message;
    } catch {
      // keep default
    }
    throw new ApiError(response.status, { code, message });
  }

  const blob = await response.blob();
  return {
    blob,
    provider: response.headers.get("X-Learn-Audio-Provider") ?? input.engine ?? "",
    model: response.headers.get("X-Learn-Audio-Model") ?? input.model ?? "",
    voice: response.headers.get("X-Learn-Audio-Voice") ?? input.voice ?? "",
  };
};

export interface LearnSttResult {
  text: string;
  provider?: string;
  model: string;
  mimeType: string;
  sizeBytes: number;
}

export const requestLearnStt = (input: {
  file: Blob;
  fileName: string;
  engine?: "gemini" | "openai";
  model?: string;
  language?: string;
  signal?: AbortSignal;
}) => {
  const formData = new FormData();
  formData.append("audio", input.file, input.fileName);
  if (input.engine) formData.append("engine", input.engine);
  if (input.model) formData.append("model", input.model);
  if (input.language && input.language.trim()) formData.append("language", input.language.trim());
  return apiRequest<{ data: LearnSttResult }>("/learn/audio/stt", {
    method: "POST",
    formData,
    signal: input.signal,
  });
};

// ---------------------------------------------------------------- Browser Speech helpers

export interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

export interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

const getSpeechRecognitionCtor = (): SpeechRecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
};

export const isBrowserSpeechRecognitionSupported = (): boolean => getSpeechRecognitionCtor() !== null;

export const createBrowserSpeechRecognition = (): BrowserSpeechRecognition | null => {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;
  return new Ctor();
};

export const isBrowserSpeechSynthesisSupported = (): boolean =>
  typeof window !== "undefined" && typeof window.speechSynthesis !== "undefined";

/** Turns Markdown/HTML into clean plain text so voices don't speak punctuation markup. */
export const cleanTextForSpeech = (raw: string): string =>
  raw
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~]/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Escapes plain text paragraphs into clean HTML for saving as a Learn note. */
export const transcriptToNoteHtml = (transcript: string): string => {
  const paragraphs = transcript
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "<p></p>";
  return paragraphs
    .map((p) => {
      const escaped = p
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br />");
      return `<p>${escaped}</p>`;
    })
    .join("");
};
