// src/features/learn/learn.audio.service.ts
//
// Learn, phase 6: Audio (Text-to-Speech & Speech-to-Text on the member's own Gemini
// key, plus clean page-text lookup so the Document Reader can read any page aloud via
// either free browser voices or Gemini TTS).
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { getAiSettings, resolveMemberAiCredential } from "./learn.ai.service.ts";
import {
  explainAiError,
  isGeminiSttModel,
  isGeminiTtsModel,
  isGeminiTtsVoice,
  synthesizeSpeech,
  transcribeAudio,
} from "./learn.ai.providers.ts";
import type { AiProblem } from "./learn.ai.providers.ts";

const AUDIO_TTS_TIMEOUT_MS = 60_000;
const AUDIO_STT_TIMEOUT_MS = 90_000;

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
  | { outcome: "audio"; wavBuffer: Buffer; model: string; voice: string }
  | { outcome: "no_gemini_key" }
  | { outcome: "key_unreadable" }
  | { outcome: "unknown_model" }
  | { outcome: "unknown_voice" }
  | { outcome: "empty_audio" }
  | { outcome: "ai_problem"; problem: AiProblem };

export const generateLearnTts = async (
  userId: string,
  input: { text: string; model?: string | undefined; voice?: string | undefined },
): Promise<GenerateLearnTtsResult> => {
  const settings = await getAiSettings(userId);
  if (!settings.providers.gemini.hasKey) {
    return { outcome: "no_gemini_key" };
  }

  const model = input.model !== undefined ? input.model : settings.audio.ttsModel;
  if (!isGeminiTtsModel(model)) {
    return { outcome: "unknown_model" };
  }
  const voice = input.voice !== undefined ? input.voice : settings.audio.ttsVoice;
  if (!isGeminiTtsVoice(voice)) {
    return { outcome: "unknown_voice" };
  }

  const credential = await resolveMemberAiCredential(userId, "gemini");
  if (credential.outcome === "no_key") {
    return { outcome: "no_gemini_key" };
  }
  if (credential.outcome === "key_unreadable") {
    return { outcome: "key_unreadable" };
  }
  if (credential.outcome !== "ready") {
    return { outcome: "unknown_model" };
  }

  let result;
  try {
    result = await synthesizeSpeech({
      apiKey: credential.apiKey,
      model: model,
      voice: voice,
      text: input.text,
      signal: AbortSignal.timeout(AUDIO_TTS_TIMEOUT_MS),
    });
  } catch (err) {
    const problem = explainAiError("gemini", err);
    return { outcome: "ai_problem", problem: problem };
  }
  if (result.outcome === "empty") {
    return { outcome: "empty_audio" };
  }
  return { outcome: "audio", wavBuffer: result.wavBuffer, model: result.model, voice: voice };
};

// ===========================================================================
// POST /learn/audio/stt
// ===========================================================================
export type TranscribeLearnAudioResult =
  | { outcome: "transcribed"; text: string; model: string; mimeType: string; sizeBytes: number }
  | { outcome: "no_gemini_key" }
  | { outcome: "key_unreadable" }
  | { outcome: "unknown_model" }
  | { outcome: "unsupported_audio" }
  | { outcome: "empty_audio" }
  | { outcome: "ai_problem"; problem: AiProblem };

export const transcribeLearnAudio = async (
  userId: string,
  file: { buffer: Buffer; originalName: string; mimeType: string },
  input: { model?: string | undefined; language?: string | undefined },
): Promise<TranscribeLearnAudioResult> => {
  if (file.buffer.length === 0) {
    return { outcome: "empty_audio" };
  }

  const settings = await getAiSettings(userId);
  if (!settings.providers.gemini.hasKey) {
    return { outcome: "no_gemini_key" };
  }

  const model = input.model !== undefined ? input.model : settings.audio.sttModel;
  if (!isGeminiSttModel(model)) {
    return { outcome: "unknown_model" };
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
    detectedMime = baseMime === "audio/mpeg" ? "audio/mp3" : baseMime === "audio/x-m4a" || baseMime === "audio/m4a" ? "audio/mp4" : baseMime;
  }

  if (detectedMime === null) {
    return { outcome: "unsupported_audio" };
  }

  const credential = await resolveMemberAiCredential(userId, "gemini");
  if (credential.outcome === "no_key") {
    return { outcome: "no_gemini_key" };
  }
  if (credential.outcome === "key_unreadable") {
    return { outcome: "key_unreadable" };
  }
  if (credential.outcome !== "ready") {
    return { outcome: "unknown_model" };
  }

  let result;
  try {
    result = await transcribeAudio({
      apiKey: credential.apiKey,
      model: model,
      mimeType: detectedMime,
      buffer: file.buffer,
      languageHint: input.language,
      signal: AbortSignal.timeout(AUDIO_STT_TIMEOUT_MS),
    });
  } catch (err) {
    const problem = explainAiError("gemini", err);
    return { outcome: "ai_problem", problem: problem };
  }

  return {
    outcome: "transcribed",
    text: result.text,
    model: result.model,
    mimeType: detectedMime,
    sizeBytes: file.buffer.length,
  };
};
