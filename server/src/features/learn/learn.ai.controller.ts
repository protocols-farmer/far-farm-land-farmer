// src/features/learn/learn.ai.controller.ts
//
// Learn, phase 2: the AI tutor, on each member's own Gemini / Claude key. Everything
// needs a logged-in member; saving a key, starting a chat and asking also need a
// verified email (learn.routes.ts).
//   GET    /learn/ai/settings                  keys saved (last 4 characters only), the
//                                              default AI and models, the model lists
//   PATCH  /learn/ai/settings                  { provider?, geminiModel?, claudeModel? }
//   PUT    /learn/ai/keys/:provider            { key }: checked with the AI, then saved
//   DELETE /learn/ai/keys/:provider
//   GET    /learn/ai/chats?documentId=|scope=general
//   POST   /learn/ai/chats                     { documentId?, title?, provider?, model? } -> 201
//   GET    /learn/ai/chats/:chatId             with its messages and documents
//   PATCH  /learn/ai/chats/:chatId             { title?, contextDocumentIds? (at most 5),
//                                                provider + model? }
//   DELETE /learn/ai/chats/:chatId
//   POST   /learn/ai/chats/:chatId/messages    multipart: text, pageNumber?, selection?,
//                                              image? (a picture of the screen)
// Asking answers as a stream of server-sent events (text/event-stream):
//   start  { userMessage }        the question, saved
//   delta  { text }               the next piece of the answer
//   done   { message }            the answer, saved
//   error  { code, message, answer }  the AI failed or declined: the AI's own reason in
//                                     plain words (wrong key, no credit, busy...); what
//                                     had arrived is saved as answer
// Problems found before the answer starts (validation, no key) are ordinary JSON errors.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import {
  LEARN_AI_KEY_LIMIT_PER_ACCOUNT,
  LEARN_AI_KEY_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { redis } from "../../db/redis.ts";
import {
  aiKeySchema,
  aiMessageFieldsSchema,
  aiProviderParamSchema,
  aiSettingsSchema,
  createAiChatSchema,
  learnIdSchema,
  listAiChatsQuerySchema,
  updateAiChatSchema,
} from "./learn.schema.ts";
import {
  createAiChat,
  deleteAiChat,
  getAiChat,
  getAiSettings,
  listAiChats,
  prepareAiQuestion,
  refreshAiKeyModels,
  removeAiKey,
  saveAiAnswer,
  saveAiKey,
  updateAiChat,
  updateAiSettings,
} from "./learn.ai.service.ts";
import { LEARN_AI_TEST_MODE } from "../../config/env.ts";
import { checkAiKey, explainAiError, streamAiAnswer } from "./learn.ai.providers.ts";
import type { AiImage } from "./learn.ai.providers.ts";
import {
  LEARN_AI_CONTEXT_DOCUMENTS_MAX,
  LEARN_AI_IMAGE_FIELD,
  LEARN_AI_IMAGE_MAX_BYTES,
  LEARN_AI_IMAGE_TYPES,
  LEARN_AI_MESSAGE_FIELD_MAX_BYTES,
  LEARN_AI_MESSAGE_FIELDS_MAX_COUNT,
} from "./learn.types.ts";
import type { LearnAiMessageView, LearnAiProvider } from "./learn.types.ts";

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const chatNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "AI_CHAT_NOT_FOUND", message: "We couldn't find that chat." } });
};

const documentNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "DOCUMENT_NOT_FOUND", message: "We couldn't find that document." } });
};

const PROVIDER_NAMES: Record<LearnAiProvider, string> = {
  gemini: "Gemini",
  claude: "Claude",
  openai: "OpenAI",
};

// No key for that AI (null: no key at all): the member adds one in Learn settings.
const noKey = (res: Response, provider: LearnAiProvider | null): void => {
  let message = "Add your Gemini, Claude, or OpenAI key in Learn settings to use the AI.";
  if (provider !== null) {
    message = `Add your ${PROVIDER_NAMES[provider]} key in Learn settings, or pick another AI.`;
  }
  res.status(409).json({ error: { code: "AI_NO_KEY", message: message, provider: provider } });
};

const unknownModel = (res: Response, provider: LearnAiProvider): void => {
  res.status(400).json({
    error: { code: "AI_UNKNOWN_MODEL", message: `That ${PROVIDER_NAMES[provider]} model isn't in the list. Please pick another.` },
  });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

// The question's text fields and at most one picture, in memory (the picture is passed
// to the AI and not kept).
const messageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_AI_IMAGE_MAX_BYTES,
    files: 1,
    fields: LEARN_AI_MESSAGE_FIELDS_MAX_COUNT,
    fieldSize: LEARN_AI_MESSAGE_FIELD_MAX_BYTES,
    parts: 1 + LEARN_AI_MESSAGE_FIELDS_MAX_COUNT,
  },
}).single(LEARN_AI_IMAGE_FIELD);

// ===========================================================================
// GET /learn/ai/settings
// ===========================================================================
export const getAiSettingsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let settings;
  try {
    settings = await getAiSettings(authUser.userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Reading the AI settings of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't load your AI settings. Please try again.");
    return;
  }
  res.status(200).json({ data: { settings: settings } });
};

// ===========================================================================
// PATCH /learn/ai/settings
// ===========================================================================
export const updateAiSettingsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = aiSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check your AI settings.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateAiSettings(authUser.userId, parsed.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Saving the AI settings of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't save your choice. Please try again.");
    return;
  }
  if (result.outcome === "no_key") {
    noKey(res, result.provider);
    return;
  }
  if (result.outcome === "unknown_model") {
    unknownModel(res, result.provider);
    return;
  }
  if (result.outcome === "unknown_voice") {
    res.status(400).json({
      error: { code: "AI_UNKNOWN_VOICE", message: "That voice isn't in the list. Please pick another." },
    });
    return;
  }
  res.status(200).json({ data: { settings: result.settings } });
};

// ===========================================================================
// PUT /learn/ai/keys/:provider
// ===========================================================================
export const saveAiKeyController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-ai-key:account:${authUser.userId}`,
      LEARN_AI_KEY_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEY_SAVE] Rate limit check failed for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > LEARN_AI_KEY_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've checked too many AI keys in a short time. Please wait a bit and try again.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }
  const provider = aiProviderParamSchema.safeParse(req.params["provider"]);
  if (!provider.success) {
    res.status(404).json({ error: { code: "AI_NOT_FOUND", message: "Learn works with Gemini, Claude, and OpenAI." } });
    return;
  }
  const parsed = aiKeySchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check your key.", parsed.error);
    return;
  }
  // Check the key with its provider and sync live models at the same time.
  let check;
  try {
    check = await checkAiKey(provider.data, parsed.data.key);
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(parsed.data.key, "[REDACTED]");
    process.stderr.write(`[LEARN_AI_KEYS] Checking a ${provider.data} key of ${authUser.userId} failed (requestId=${req.requestId}): ${detail}\n`);
    internalError(res, "We couldn't check your key. Please try again.");
    return;
  }
  if (!check.ok) {
    res.status(422).json({
      error: { code: "AI_KEY_REFUSED", message: check.problem.message, reason: check.problem.code },
    });
    return;
  }
  let settings;
  try {
    settings = await saveAiKey(authUser.userId, provider.data, parsed.data.key, check.syncedModels);
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(parsed.data.key, "[REDACTED]");
    process.stderr.write(`[LEARN_AI_KEYS] Saving a ${provider.data} key of ${authUser.userId} failed (requestId=${req.requestId}): ${detail}\n`);
    internalError(res, "We couldn't save your key. Please try again.");
    return;
  }
  res.status(200).json({ data: { settings: settings } });
};

// ===========================================================================
// POST /learn/ai/keys/:provider/refresh
// ===========================================================================
export const refreshAiKeyModelsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-ai-key:account:${authUser.userId}`,
      LEARN_AI_KEY_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEY_REFRESH] Rate limit check failed for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > LEARN_AI_KEY_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've refreshed AI models too many times in a short window. Please wait a bit and try again.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }
  const provider = aiProviderParamSchema.safeParse(req.params["provider"]);
  if (!provider.success) {
    res.status(404).json({ error: { code: "AI_NOT_FOUND", message: "Learn works with Gemini, Claude, and OpenAI." } });
    return;
  }
  let result;
  try {
    result = await refreshAiKeyModels(authUser.userId, provider.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEY_REFRESH] Refreshing ${provider.data} models for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't refresh models right now. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "AI_KEY_NOT_FOUND", message: "There's no saved key for that AI." } });
    return;
  }
  if (result.outcome === "key_unreadable") {
    res.status(409).json({
      error: {
        code: "AI_KEY_UNREADABLE",
        message: `Your saved ${PROVIDER_NAMES[provider.data]} key couldn't be read. Please add it again in Learn settings.`,
        provider: provider.data,
      },
    });
    return;
  }
  if (result.outcome === "key_refused") {
    res.status(422).json({
      error: { code: "AI_KEY_REFUSED", message: result.problem.message, reason: result.problem.code },
    });
    return;
  }
  res.status(200).json({ data: { settings: result.settings } });
};

// ===========================================================================
// DELETE /learn/ai/keys/:provider
// ===========================================================================
export const removeAiKeyController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const provider = aiProviderParamSchema.safeParse(req.params["provider"]);
  if (!provider.success) {
    res.status(404).json({ error: { code: "AI_NOT_FOUND", message: "Learn works with Gemini, Claude, and OpenAI." } });
    return;
  }
  let result;
  try {
    result = await removeAiKey(authUser.userId, provider.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_KEYS] Removing the ${provider.data} key of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't remove your key. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "AI_KEY_NOT_FOUND", message: "There's no saved key for that AI." } });
    return;
  }
  res.status(200).json({ data: { settings: result.settings } });
};

// ===========================================================================
// GET /learn/ai/chats
// ===========================================================================
export const listAiChatsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = listAiChatsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That list can't be shown.", parsed.error);
    return;
  }
  let chats;
  try {
    chats = await listAiChats(authUser.userId, parsed.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHATS] Listing the AI chats of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't load your chats. Please try again.");
    return;
  }
  res.status(200).json({ data: { chats: chats } });
};

// ===========================================================================
// POST /learn/ai/chats
// ===========================================================================
export const createAiChatController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = createAiChatSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createAiChat(authUser.userId, parsed.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_CREATE] Creating an AI chat for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't start the chat. Please try again.");
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "no_key") {
    noKey(res, result.provider);
    return;
  }
  if (result.outcome === "unknown_model") {
    unknownModel(res, result.provider);
    return;
  }
  res.status(201).json({ data: { chat: result.chat } });
};

// ===========================================================================
// GET /learn/ai/chats/:chatId
// ===========================================================================
export const getAiChatController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const chatId = learnIdSchema.safeParse(req.params["chatId"]);
  if (!chatId.success) {
    chatNotFound(res);
    return;
  }
  let result;
  try {
    result = await getAiChat(authUser.userId, chatId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_GET] Reading AI chat ${chatId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't load this chat. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    chatNotFound(res);
    return;
  }
  res.status(200).json({ data: { chat: result.chat } });
};

// ===========================================================================
// PATCH /learn/ai/chats/:chatId
// ===========================================================================
export const updateAiChatController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const chatId = learnIdSchema.safeParse(req.params["chatId"]);
  if (!chatId.success) {
    chatNotFound(res);
    return;
  }
  const parsed = updateAiChatSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, `Please check the highlighted fields (at most ${LEARN_AI_CONTEXT_DOCUMENTS_MAX} documents).`, parsed.error);
    return;
  }
  let result;
  try {
    result = await updateAiChat(authUser.userId, chatId.data, parsed.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Updating AI chat ${chatId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't save the chat. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    chatNotFound(res);
    return;
  }
  if (result.outcome === "document_not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "own_document") {
    res.status(400).json({
      error: { code: "AI_CHAT_OWN_DOCUMENT", message: "This chat already reads that document: it's the one it's about." },
    });
    return;
  }
  if (result.outcome === "no_key") {
    noKey(res, result.provider);
    return;
  }
  if (result.outcome === "unknown_model") {
    unknownModel(res, result.provider);
    return;
  }
  res.status(200).json({ data: { chat: result.chat } });
};

// ===========================================================================
// DELETE /learn/ai/chats/:chatId
// ===========================================================================
export const deleteAiChatController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const chatId = learnIdSchema.safeParse(req.params["chatId"]);
  if (!chatId.success) {
    chatNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteAiChat(authUser.userId, chatId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_DELETE] Deleting AI chat ${chatId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't delete the chat. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    chatNotFound(res);
    return;
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// POST /learn/ai/chats/:chatId/messages
// ===========================================================================
export const askAiController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const chatId = learnIdSchema.safeParse(req.params["chatId"]);
  if (!chatId.success) {
    chatNotFound(res);
    return;
  }

  // 1. The form (multipart: the question's fields and maybe a picture).
  try {
    await new Promise<void>((resolve, reject) => {
      messageUpload(req, res, (err: unknown) => {
        if (err !== undefined && err !== null) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Reading the question form failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: `A picture can be at most ${LEARN_AI_IMAGE_MAX_BYTES / (1024 * 1024)} MB.` },
        });
        return;
      }
      res.status(400).json({ error: { code: "BAD_FORM", message: "Please send one question, with at most one picture." } });
      return;
    }
    res.status(400).json({ error: { code: "BAD_FORM", message: "We couldn't read the question. Please try again." } });
    return;
  }
  const parsed = aiMessageFieldsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check your question.", parsed.error);
    return;
  }
  let image: AiImage | null = null;
  const file = req.file;
  if (file !== undefined) {
    const bytes = file.buffer;
    let detectedType: "image/png" | "image/jpeg" | "image/webp" | null = null;
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      detectedType = "image/png";
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      detectedType = "image/jpeg";
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      detectedType = "image/webp";
    }
    if (!LEARN_AI_IMAGE_TYPES.includes(file.mimetype) || detectedType === null) {
      res.status(415).json({ error: { code: "IMAGE_TYPE", message: "A picture must be PNG, JPEG or WebP." } });
      return;
    }
    image = { mimeType: detectedType, base64: bytes.toString("base64") };
  }

  // 2. The chat's AI and the member's key, the pages to read, and the question saved.
  let prepared;
  try {
    prepared = await prepareAiQuestion(authUser.userId, chatId.data, {
      text: parsed.data.text,
      pageNumber: parsed.data.pageNumber,
      pageFrom: parsed.data.pageFrom,
      pageTo: parsed.data.pageTo,
      selection: parsed.data.selection,
      hasImage: image !== null,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Preparing a question in AI chat ${chatId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't send your question. Please try again.");
    return;
  }
  if (prepared.outcome === "not_found") {
    chatNotFound(res);
    return;
  }
  if (prepared.outcome === "no_key") {
    noKey(res, prepared.provider);
    return;
  }
  if (prepared.outcome === "no_models") {
    res.status(409).json({
      error: {
        code: "AI_NO_MODELS",
        message: `No models are loaded for ${PROVIDER_NAMES[prepared.provider]} yet. Click Refresh models in Learn settings.`,
        provider: prepared.provider,
      },
    });
    return;
  }
  if (prepared.outcome === "key_unreadable") {
    res.status(409).json({
      error: {
        code: "AI_KEY_UNREADABLE",
        message: `Your saved ${PROVIDER_NAMES[prepared.provider]} key can't be used any more. Please add it again in Learn settings.`,
        provider: prepared.provider,
      },
    });
    return;
  }

  // 3. The answer, streamed as it arrives.
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const send = (event: string, data: unknown): void => {
    if (res.writableEnded || res.destroyed) {
      return;
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  send("start", { userMessage: prepared.userMessage });

  // Stopping: the member pressed Stop (closed the request), left the page, or the model timed out.
  const AI_CHAT_STREAM_TIMEOUT_MS = 300000;
  const stopper = new AbortController();
  const timeoutSignal = AbortSignal.timeout(AI_CHAT_STREAM_TIMEOUT_MS);
  const combinedSignal = AbortSignal.any([stopper.signal, timeoutSignal]);
  res.on("close", () => {
    if (!res.writableEnded) {
      stopper.abort();
    }
  });

  let answer = "";
  let result;
  let failure: unknown = null;
  try {
    result = await streamAiAnswer({
      provider: prepared.provider,
      model: prepared.model,
      apiKey: prepared.apiKey,
      history: prepared.history,
      prompt: prepared.prompt,
      image: image,
      signal: combinedSignal,
      onText: (text: string) => {
        answer = answer + text;
        send("delta", { text: text });
      },
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(prepared.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_AI_ASK] Streaming AI answer in chat ${chatId.data} failed (requestId=${req.requestId}): ${detail}\n`);
    failure = err;
  }

  // 4. Save what arrived. A failure is explained in the AI's own terms (wrong key, no
  // credit, busy...); its whole error was logged in learn/gemini or learn/claude.
  let status: LearnAiMessageView["status"] = "complete";
  let errorCode = "";
  let errorMessage = "";
  if (failure !== null) {
    if (stopper.signal.aborted) {
      status = "stopped";
    } else {
      status = "failed";
      const problem = explainAiError(prepared.provider, failure, AI_CHAT_STREAM_TIMEOUT_MS);
      errorCode = problem.code;
      errorMessage = problem.message;
    }
  } else if (result !== undefined && result.ending === "cut_short") {
    status = "cut_short";
  } else if (result !== undefined && result.ending === "refused") {
    status = "failed";
    errorCode = "AI_DECLINED";
    errorMessage = "The AI declined to answer this question. Try asking it another way.";
  }
  let saved: LearnAiMessageView | null = null;
  try {
    saved = await saveAiAnswer({
      chatId: chatId.data,
      content: answer,
      status: status,
      errorMessage: errorMessage !== "" ? errorMessage : null,
      sources: prepared.sources,
      provider: LEARN_AI_TEST_MODE ? "test" : prepared.provider,
      model: result?.model ?? prepared.model,
      inputTokens: result?.inputTokens ?? null,
      outputTokens: result?.outputTokens ?? null,
    });
  } catch (err) {
    // The chat may have been deleted while it was answering.
    process.stderr.write(`[LEARN_AI_ASK] Saving the answer in AI chat ${chatId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
  }
  if (errorCode !== "") {
    send("error", { code: errorCode, message: errorMessage, answer: saved });
  } else if (saved === null) {
    send("error", { code: "INTERNAL_ERROR", message: "The answer couldn't be saved. Please try again." });
  } else {
    send("done", { message: saved });
  }
  if (!res.writableEnded) {
    res.end();
  }
};
