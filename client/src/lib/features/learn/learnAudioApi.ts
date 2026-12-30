// src/lib/features/learn/learnAudioApi.ts
//
// Phase 6 audio helpers:
//   - fetchDocumentPageText: reads clean extracted page text from /learn/documents/:id/pages/:page
//   - requestLearnTts: calls POST /learn/audio/tts (with automatic 401 token refresh) -> audio/wav Blob
//   - requestLearnStt: calls POST /learn/audio/stt -> transcribed text
//   - Browser speechSynthesis & Web Speech SpeechRecognition utilities
import { API_URL, ApiError, apiRequest, endSession, refreshSession } from "@/lib/api/client";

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
    let code = "";
    try {
      const json = (await response.clone().json()) as { error?: { code?: string } };
      code = json.error?.code ?? "";
    } catch {
      // ignore
    }
    if (code === "SESSION_REVOKED") {
      endSession("revoked");
      throw new ApiError(401, { code, message: "Your session has ended. Please log in again." });
    }
    if (code === "ACCESS_TOKEN_EXPIRED") {
      const refreshErr = await refreshSession();
      if (refreshErr === null) {
        response = await send();
      } else {
        endSession("expired");
        throw refreshErr;
      }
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

// ---------------------------------------------------------------- In-memory TTS audio cache (LRU)
// Keeps generated WAV blobs alive across Stop/Listen replays, page switches, voice
// switches, and closing/reopening the Listen bar so replaying never re-spends AI tokens.

const TTS_CACHE_MAX_ENTRIES = 24;

export interface CachedTtsAudio {
  url: string;
  provider: string;
  model: string;
  voice: string;
}

const ttsAudioCache = new Map<string, CachedTtsAudio>();

export const makeTtsTextCacheKey = (input: {
  engine: "gemini" | "openai";
  model?: string | null;
  voice?: string | null;
  text: string;
}): string => `text|${input.engine}|${input.model ?? ""}|${input.voice ?? ""}|${input.text}`;

export const makeTtsDocCacheKey = (input: {
  documentId: string;
  updatedAt?: string | null;
  pageNumber: number;
  selectionText?: string | null;
  engine: "gemini" | "openai";
  model?: string | null;
  voice?: string | null;
}): string => {
  const scope = input.selectionText ? `sel:${input.selectionText}` : `page:${input.pageNumber}`;
  return `doc|${input.documentId}|${input.updatedAt ?? ""}|${scope}|${input.engine}|${input.model ?? ""}|${input.voice ?? ""}`;
};

export const getCachedTtsAudio = (key: string): CachedTtsAudio | null => {
  const existing = ttsAudioCache.get(key);
  if (!existing) return null;
  // Refresh LRU recency.
  ttsAudioCache.delete(key);
  ttsAudioCache.set(key, existing);
  return existing;
};

export const setCachedTtsAudio = (
  key: string,
  input: { blob: Blob; provider: string; model: string; voice: string },
): CachedTtsAudio => {
  const previous = ttsAudioCache.get(key);
  if (previous) {
    URL.revokeObjectURL(previous.url);
    ttsAudioCache.delete(key);
  }
  const entry: CachedTtsAudio = {
    url: URL.createObjectURL(input.blob),
    provider: input.provider,
    model: input.model,
    voice: input.voice,
  };
  ttsAudioCache.set(key, entry);
  while (ttsAudioCache.size > TTS_CACHE_MAX_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = ttsAudioCache.get(oldestKey);
    if (oldest) URL.revokeObjectURL(oldest.url);
    ttsAudioCache.delete(oldestKey);
  }
  return entry;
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

const escapeHtmlParagraph = (text: string): string => {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br />");
  return `<p>${escaped}</p>`;
};

/** Splits an overly long single paragraph cleanly near sentence/word boundaries. */
const splitOversizedParagraph = (paragraph: string, maxChars: number): string[] => {
  const chunks: string[] = [];
  let rest = paragraph;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const minBreak = Math.floor(maxChars * 0.6);
    const sentenceEnd = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    let splitAt = sentenceEnd >= minBreak ? sentenceEnd + 1 : window.lastIndexOf(" ");
    if (splitAt < minBreak) splitAt = maxChars;
    const piece = rest.slice(0, splitAt).trim();
    if (piece) chunks.push(piece);
    rest = rest.slice(splitAt).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
};

/**
 * Escapes plain text paragraphs into clean HTML for saving as a Learn note.
 * When `paginate` is true and the text exceeds `pageChars` (default 3,000),
 * inserts `<div data-type="page-marker" data-page="N"></div>` dividers between
 * pages so the reader and AI tutor track pages 1-to-1.
 */
export const transcriptToNoteHtml = (
  transcript: string,
  options?: { paginate?: boolean; pageChars?: number },
): string => {
  const rawParagraphs = transcript
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (rawParagraphs.length === 0) return "<p></p>";

  if (!options?.paginate) {
    return rawParagraphs.map(escapeHtmlParagraph).join("");
  }

  const pageChars = options.pageChars ?? 3000;
  const pages: string[][] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const para of rawParagraphs) {
    const pieces = para.length > pageChars ? splitOversizedParagraph(para, pageChars) : [para];
    for (const piece of pieces) {
      if (current.length > 0 && currentLen + piece.length + 2 > pageChars) {
        pages.push(current);
        current = [];
        currentLen = 0;
      }
      current.push(piece);
      currentLen += (current.length > 1 ? 2 : 0) + piece.length;
    }
  }
  if (current.length > 0) {
    pages.push(current);
  }

  // Single-page transcripts stay clean without page dividers.
  if (pages.length <= 1) {
    return (pages[0] ?? rawParagraphs).map(escapeHtmlParagraph).join("");
  }

  return pages
    .map(
      (pageParas, index) =>
        `<div data-type="page-marker" data-page="${index + 1}"></div>${pageParas.map(escapeHtmlParagraph).join("")}`,
    )
    .join("");
};
