// src/features/learn/learn.audio.service.ts
//
// Learn, phase 6: Audio (Text-to-Speech & Speech-to-Text on the member's own Gemini
// or OpenAI key, plus clean page-text lookup so the Document Reader can read any page
// aloud via free browser voices, Gemini TTS, or OpenAI TTS).
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { getAiSettings, resolveMemberAiCredential } from "./learn.ai.service.ts";
import {
  explainAiError,
  isGeminiTtsVoice,
  isOpenAiTtsVoice,
  synthesizeSpeech,
  transcribeAudio,
} from "./learn.ai.providers.ts";
import type { AiProblem } from "./learn.ai.providers.ts";

const AUDIO_TTS_TIMEOUT_MS = 180_000;
const AUDIO_STT_TIMEOUT_MS = 240_000;

export type AudioAiProvider = "gemini" | "openai";

// ===========================================================================
// GET /learn/documents/:documentId/pages/:pageNumber
// ===========================================================================
export type ReadDocumentPageTextResult =
  | { outcome: "found"; pageNumber: number; pageCount: number; content: string }
  | { outcome: "not_found" };

export const readDocumentPageText = async (
  userId: string,
  documentId: string,
  pageNumber: number,
): Promise<ReadDocumentPageTextResult> => {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    return { outcome: "not_found" };
  }

  let docRes;
  try {
    docRes = await pool.query<{ id: string; page_count: number }>(
      `SELECT d.id, d.page_count
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE d.id = $1
          AND (
            (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members m WHERE m.class_id = s.class_id AND m.user_id = $2
            ))
          )`,
      [documentId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_PAGE] Checking access to document ${documentId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const docRow = docRes.rows[0];
  if (docRow === undefined) {
    return { outcome: "not_found" };
  }

  let pageRes;
  try {
    pageRes = await pool.query<{ content: string }>(
      `SELECT content FROM learn_document_pages WHERE document_id = $1 AND page_number = $2`,
      [documentId, pageNumber],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_PAGE] Reading page ${pageNumber} of document ${documentId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const pageRow = pageRes.rows[0];
  if (pageRow === undefined) {
    if (pageNumber <= docRow.page_count) {
      return { outcome: "found", pageNumber: pageNumber, pageCount: docRow.page_count, content: "" };
    }
    return { outcome: "not_found" };
  }
  return {
    outcome: "found",
    pageNumber: pageNumber,
    pageCount: docRow.page_count,
    content: pageRow.content,
  };
};

// ===========================================================================
// POST /learn/audio/tts
// ===========================================================================
export type GenerateLearnTtsResult =
  | { outcome: "audio"; wavBuffer: Buffer; provider: AudioAiProvider; model: string; voice: string }
  | { outcome: "no_key"; provider: AudioAiProvider }
  | { outcome: "key_unreadable"; provider: AudioAiProvider }
  | { outcome: "unknown_model"; provider: AudioAiProvider }
  | { outcome: "unknown_voice"; provider: AudioAiProvider }
  | { outcome: "empty_audio"; provider: AudioAiProvider }
  | { outcome: "ai_problem"; problem: AiProblem };

export const generateLearnTts = async (
  userId: string,
  input: { text: string; engine?: AudioAiProvider | undefined; model?: string | undefined; voice?: string | undefined },
): Promise<GenerateLearnTtsResult> => {
  let settings;
  try {
    settings = await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AUDIO_TTS] Reading AI settings for ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let engine: AudioAiProvider;
  if (input.engine !== undefined) {
    engine = input.engine;
  } else if (settings.audio.ttsEngine === "gemini" || settings.audio.ttsEngine === "openai") {
    engine = settings.audio.ttsEngine;
  } else if (settings.providers.gemini.hasKey) {
    engine = "gemini";
  } else if (settings.providers.openai.hasKey) {
    engine = "openai";
  } else {
    return { outcome: "no_key", provider: "gemini" };
  }

  if (!settings.providers[engine].hasKey) {
    return { outcome: "no_key", provider: engine };
  }

  const allowedModels = engine === "openai" ? settings.audio.openaiTtsModels : settings.audio.ttsModels;
  const defaultModel = engine === "openai" ? settings.audio.openaiTtsModel : settings.audio.ttsModel;
  const model = input.model !== undefined ? input.model : defaultModel;
  if (model === null || !allowedModels.some((m) => m.id === model)) {
    return { outcome: "unknown_model", provider: engine };
  }

  const defaultVoice = engine === "openai" ? settings.audio.openaiTtsVoice : settings.audio.ttsVoice;
  const voice = input.voice !== undefined ? input.voice : defaultVoice;
  const validVoice = engine === "openai" ? isOpenAiTtsVoice(voice) : isGeminiTtsVoice(voice);
  if (!validVoice) {
    return { outcome: "unknown_voice", provider: engine };
  }

  let credential;
  try {
    credential = await resolveMemberAiCredential(userId, engine, undefined, { requireChatModel: false });
  } catch (err) {
    process.stderr.write(`[LEARN_AUDIO_TTS] Resolving ${engine} key for ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (credential.outcome === "no_key") {
    return { outcome: "no_key", provider: engine };
  }
  if (credential.outcome === "key_unreadable") {
    return { outcome: "key_unreadable", provider: engine };
  }
  if (credential.outcome !== "ready") {
    return { outcome: "unknown_model", provider: engine };
  }

  let result;
  try {
    result = await synthesizeSpeech({
      provider: engine,
      apiKey: credential.apiKey,
      model: model,
      voice: voice,
      text: input.text,
      signal: AbortSignal.timeout(AUDIO_TTS_TIMEOUT_MS),
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(credential.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_AUDIO_TTS] Synthesizing speech with ${engine}/${model} for ${userId} failed: ${detail}\n`);
    const problem = explainAiError(engine, err, AUDIO_TTS_TIMEOUT_MS);
    return { outcome: "ai_problem", problem: problem };
  }
  if (result.outcome === "empty") {
    return { outcome: "empty_audio", provider: engine };
  }
  return {
    outcome: "audio",
    wavBuffer: result.wavBuffer,
    provider: engine,
    model: result.model,
    voice: voice,
  };
};

// ===========================================================================
// POST /learn/audio/stt
// ===========================================================================
export type TranscribeLearnAudioResult =
  | { outcome: "transcribed"; text: string; provider: AudioAiProvider; model: string; mimeType: string; sizeBytes: number }
  | { outcome: "no_key"; provider: AudioAiProvider }
  | { outcome: "key_unreadable"; provider: AudioAiProvider }
  | { outcome: "unknown_model"; provider: AudioAiProvider }
  | { outcome: "unsupported_audio" }
  | { outcome: "empty_audio" }
  | { outcome: "ai_problem"; problem: AiProblem };

export const transcribeLearnAudio = async (
  userId: string,
  file: { buffer: Buffer; originalName: string; mimeType: string },
  input: { engine?: AudioAiProvider | undefined; model?: string | undefined; language?: string | undefined },
): Promise<TranscribeLearnAudioResult> => {
  if (file.buffer.length === 0) {
    return { outcome: "empty_audio" };
  }

  let settings;
  try {
    settings = await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AUDIO_STT] Reading AI settings for ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let engine: AudioAiProvider;
  if (input.engine !== undefined) {
    engine = input.engine;
  } else if (settings.audio.sttEngine === "gemini" || settings.audio.sttEngine === "openai") {
    engine = settings.audio.sttEngine;
  } else if (settings.providers.gemini.hasKey) {
    engine = "gemini";
  } else if (settings.providers.openai.hasKey) {
    engine = "openai";
  } else {
    return { outcome: "no_key", provider: "gemini" };
  }

  if (!settings.providers[engine].hasKey) {
    return { outcome: "no_key", provider: engine };
  }

  const allowedModels = engine === "openai" ? settings.audio.openaiSttModels : settings.audio.sttModels;
  const defaultModel = engine === "openai" ? settings.audio.openaiSttModel : settings.audio.sttModel;
  const model = input.model !== undefined ? input.model : defaultModel;
  if (model === null || !allowedModels.some((m) => m.id === model)) {
    return { outcome: "unknown_model", provider: engine };
  }

  // Detect real audio format from magic bytes first, then filename / declared MIME.
  const b = file.buffer;
  const lowerName = file.originalName.toLowerCase();
  const baseMime = (file.mimeType.split(";")[0] ?? "").trim().toLowerCase();

  let detectedMime: string | null = null;
  const isWav =
    b.length >= 12 &&
    b.subarray(0, 4).toString("ascii") === "RIFF" &&
    b.subarray(8, 12).toString("ascii") === "WAVE";
  const isWebm = b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
  const isOgg = b.length >= 4 && b.subarray(0, 4).toString("ascii") === "OggS";
  const isFlac = b.length >= 4 && b.subarray(0, 4).toString("ascii") === "fLaC";
  const isMp3 =
    (b.length >= 3 && b.subarray(0, 3).toString("ascii") === "ID3") ||
    (b.length >= 2 && b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0);
  const isMp4Box = b.length >= 8 && b.subarray(4, 8).toString("ascii") === "ftyp";

  if (isWav) {
    detectedMime = "audio/wav";
  } else if (isWebm) {
    detectedMime = "audio/webm";
  } else if (isOgg) {
    detectedMime = "audio/ogg";
  } else if (isFlac) {
    detectedMime = "audio/flac";
  } else if (isMp4Box) {
    detectedMime = "audio/mp4";
  } else if (isMp3) {
    detectedMime = lowerName.endsWith(".aac") ? "audio/aac" : "audio/mp3";
  } else if (
    baseMime === "audio/webm" ||
    baseMime === "audio/ogg" ||
    baseMime === "audio/mpeg" ||
    baseMime === "audio/mp3" ||
    baseMime === "audio/mp4" ||
    baseMime === "audio/x-m4a" ||
    baseMime === "audio/m4a" ||
    baseMime === "audio/wav" ||
    baseMime === "audio/wave" ||
    baseMime === "audio/x-wav" ||
    baseMime === "audio/flac" ||
    baseMime === "audio/aac"
  ) {
  if (baseMime === "audio/mpeg") {
      detectedMime = "audio/mp3";
    } else if (baseMime === "audio/x-m4a" || baseMime === "audio/m4a") {
      detectedMime = "audio/mp4";
    } else {
      detectedMime = baseMime;
    }
  }

  if (detectedMime === null) {
    return { outcome: "unsupported_audio" };
  }

  let credential;
  try {
    credential = await resolveMemberAiCredential(userId, engine, undefined, { requireChatModel: false });
  } catch (err) {
    process.stderr.write(`[LEARN_AUDIO_STT] Resolving ${engine} key for ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (credential.outcome === "no_key") {
    return { outcome: "no_key", provider: engine };
  }
  if (credential.outcome === "key_unreadable") {
    return { outcome: "key_unreadable", provider: engine };
  }
  if (credential.outcome !== "ready") {
    return { outcome: "unknown_model", provider: engine };
  }

  let result;
  try {
    result = await transcribeAudio({
      provider: engine,
      apiKey: credential.apiKey,
      model: model,
      mimeType: detectedMime,
      buffer: file.buffer,
      languageHint: input.language,
      signal: AbortSignal.timeout(AUDIO_STT_TIMEOUT_MS),
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(credential.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_AUDIO_STT] Transcribing audio with ${engine}/${model} for ${userId} failed: ${detail}\n`);
    const problem = explainAiError(engine, err, AUDIO_STT_TIMEOUT_MS);
    return { outcome: "ai_problem", problem: problem };
  }

  return {
    outcome: "transcribed",
    text: result.text,
    provider: engine,
    model: result.model,
    mimeType: detectedMime,
    sizeBytes: file.buffer.length,
  };
};
