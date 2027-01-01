// src/features/learn/learn.audio.controller.ts
//
// Learn, phase 6: Audio endpoints:
//   GET  /learn/documents/:documentId/pages/:pageNumber   clean page text for Listen mode
//   POST /learn/audio/tts                                 Gemini or OpenAI Text-to-Speech (WAV)
//   POST /learn/audio/stt                                 Gemini or OpenAI Speech-to-Text (transcript)
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { learnIdSchema, learnSttFieldsSchema, learnTtsSchema } from "./learn.schema.ts";
import { generateLearnTts, readDocumentPageText, transcribeLearnAudio } from "./learn.audio.service.ts";
import type { AudioAiProvider } from "./learn.audio.service.ts";
import { LEARN_STT_AUDIO_FIELD, LEARN_STT_AUDIO_MAX_BYTES } from "./learn.types.ts";

const AUDIO_PROVIDER_LABELS: Record<AudioAiProvider, string> = {
  gemini: "Gemini",
  openai: "OpenAI",
};

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

const sttAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_STT_AUDIO_MAX_BYTES,
    files: 1,
    fields: 5,
    fieldSize: 2 * 1024,
    parts: 6,
  },
}).single(LEARN_STT_AUDIO_FIELD);

// ===========================================================================
// GET /learn/documents/:documentId/pages/:pageNumber
// ===========================================================================
export const getDocumentPageTextController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  const pageRaw = Number(req.params["pageNumber"]);
  if (!documentId.success || !Number.isInteger(pageRaw) || pageRaw < 1) {
    res.status(404).json({ error: { code: "PAGE_NOT_FOUND", message: "We couldn't find that page." } });
    return;
  }

  let result;
  try {
    result = await readDocumentPageText(authUser.userId, documentId.data, pageRaw);
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_PAGE] Reading page ${pageRaw} of document ${documentId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't read that page right now. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "PAGE_NOT_FOUND", message: "We couldn't find that page." } });
    return;
  }
  res.status(200).json({
    data: {
      pageNumber: result.pageNumber,
      pageCount: result.pageCount,
      content: result.content,
    },
  });
};

// ===========================================================================
// POST /learn/audio/tts
// ===========================================================================
export const learnTtsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = learnTtsSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the text or voice settings.", parsed.error);
    return;
  }

  let result;
  try {
    result = await generateLearnTts(authUser.userId, parsed.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_TTS] Generating speech for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't generate audio right now. Please try again.");
    return;
  }

  if (result.outcome === "no_key") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(409).json({
      error: {
        code: "AI_NO_KEY",
        message: `Add your ${label} API key in Learn settings to use ${label} voices, or switch to Browser voice (Free).`,
        provider: result.provider,
      },
    });
    return;
  }
  if (result.outcome === "key_unreadable") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(409).json({
      error: {
        code: "AI_KEY_UNREADABLE",
        message: `Your saved ${label} key couldn't be read. Please re-save it in Learn settings.`,
      },
    });
    return;
  }
  if (result.outcome === "unknown_model") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(400).json({ error: { code: "AI_UNKNOWN_MODEL", message: `That ${label} TTS model isn't in the list.` } });
    return;
  }
  if (result.outcome === "unknown_voice") {
    res.status(400).json({ error: { code: "AI_UNKNOWN_VOICE", message: "That voice isn't in the list." } });
    return;
  }
  if (result.outcome === "empty_audio") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(502).json({
      error: { code: "AUDIO_EMPTY", message: `${label} returned no audio for that text. Try again or use Browser voice.` },
    });
    return;
  }
  if (result.outcome === "ai_problem") {
    res.status(502).json({ error: { code: result.problem.code, message: result.problem.message } });
    return;
  }

  res.status(200);
  res.setHeader("Content-Type", "audio/wav");
  res.setHeader("Content-Length", String(result.wavBuffer.length));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Learn-Audio-Provider", result.provider);
  res.setHeader("X-Learn-Audio-Model", result.model);
  res.setHeader("X-Learn-Audio-Voice", result.voice);
  res.send(result.wavBuffer);
};

// ===========================================================================
// POST /learn/audio/stt
// ===========================================================================
export const learnSttController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }

  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      sttAudioUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_STT] Reading uploaded audio for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: {
          code: "AUDIO_TOO_LARGE",
          message: `Audio files can be at most ${Math.round(LEARN_STT_AUDIO_MAX_BYTES / (1024 * 1024))} MB.`,
        },
      });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "We couldn't read that audio upload." } });
    return;
  }

  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: { code: "NO_AUDIO", message: "Record or choose an audio file to transcribe." } });
    return;
  }

  const fields = learnSttFieldsSchema.safeParse(req.body ?? {});
  if (!fields.success) {
    validationFailed(res, "Please check the transcription options.", fields.error);
    return;
  }

  let originalName = file.originalname;
  try {
    originalName = Buffer.from(file.originalname, "latin1").toString("utf8");
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_STT] Decoding uploaded audio filename failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let result;
  try {
    result = await transcribeLearnAudio(
      authUser.userId,
      { buffer: file.buffer, originalName: originalName, mimeType: file.mimetype },
      fields.data,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AUDIO_STT] Transcribing audio for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't transcribe that audio right now. Please try again.");
    return;
  }

  if (result.outcome === "no_key") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(409).json({
      error: {
        code: "AI_NO_KEY",
        message: `Add your ${label} API key in Learn settings to use ${label} transcription, or switch to Browser dictation (Free).`,
        provider: result.provider,
      },
    });
    return;
  }
  if (result.outcome === "key_unreadable") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(409).json({
      error: {
        code: "AI_KEY_UNREADABLE",
        message: `Your saved ${label} key couldn't be read. Please re-save it in Learn settings.`,
      },
    });
    return;
  }
  if (result.outcome === "unknown_model") {
    const label = AUDIO_PROVIDER_LABELS[result.provider];
    res.status(400).json({
      error: { code: "AI_UNKNOWN_MODEL", message: `That ${label} transcription model isn't in the list.` },
    });
    return;
  }
  if (result.outcome === "empty_audio") {
    res.status(400).json({ error: { code: "EMPTY_AUDIO", message: "That audio recording is empty." } });
    return;
  }
  if (result.outcome === "unsupported_audio") {
    res.status(415).json({
      error: {
        code: "UNSUPPORTED_AUDIO",
        message: "Upload or record a WebM, WAV, MP3, M4A, OGG, FLAC, or AAC audio clip.",
      },
    });
    return;
  }
  if (result.outcome === "ai_problem") {
    res.status(502).json({ error: { code: result.problem.code, message: result.problem.message } });
    return;
  }

  res.status(200).json({
    data: {
      text: result.text,
      provider: result.provider,
      model: result.model,
      mimeType: result.mimeType,
      sizeBytes: result.sizeBytes,
    },
  });
};
