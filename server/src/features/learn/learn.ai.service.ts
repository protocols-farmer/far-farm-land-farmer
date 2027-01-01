// src/features/learn/learn.ai.service.ts
//
// Learn, phase 2: the AI tutor's data. Each member brings their own Gemini and/or
// Claude key (saved encrypted, AES-256-GCM with LEARN_AI_KEY_SECRET; never sent back),
// picks a default AI and a default model for each, and each chat can use its own AI
// and model. Chats are about one document, or general. With a question the AI is given
// the pages being read, a selected passage, and the pages of the chat's documents that
// best match the question. Talking to the AI itself is in learn.ai.providers.ts; the
// streaming answer is written by the controller.
// Every chat belongs to one member: someone else's chat answers "not_found".
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { LEARN_AI_KEY_SECRET } from "../../config/env.ts";
import { buildWholeAppContext } from "./learn.ai.appcontext.ts";
import {
  checkAiKey,
  geminiDefaultTtsVoice,
  geminiTtsVoiceOptions,
  isGeminiTtsVoice,
  isOpenAiTtsVoice,
  openaiDefaultTtsVoice,
  openaiTtsVoiceOptions,
} from "./learn.ai.providers.ts";
import type { AiProblem } from "./learn.ai.providers.ts";
import {
  LEARN_AI_CONTEXT_MAX_CHARS,
  LEARN_AI_DEFAULT_CHAT_TITLE,
  LEARN_AI_HISTORY_MESSAGES,
  LEARN_AI_MATCHING_PAGES,
} from "./learn.types.ts";
import type {
  LearnAiChatSummary,
  LearnAiChatView,
  LearnAiContextDocument,
  LearnAiHistoryMessage,
  LearnAiMessageView,
  LearnAiModelOption,
  LearnAiProvider,
  LearnAiProviderInfo,
  LearnAiSettingsView,
  LearnAiSource,
  LearnAiSyncedModels,
  LearnAudioEngine,
  LearnViewMode,
} from "./learn.types.ts";

// The columns a chat summary is built from (with learn_documents d LEFT JOINed on the
// chat's document). Text only: it holds the SELECT list, it does nothing.
const AI_CHAT_JSON = `json_build_object(
  'id', c.id, 'documentId', c.document_id, 'documentTitle', d.title, 'title', c.title,
  'provider', c.provider, 'model', c.model, 'appContext', c.app_context,
  'messageCount', (SELECT count(*)::int FROM learn_ai_messages m WHERE m.chat_id = c.id),
  'createdAt', c.created_at, 'updatedAt', c.updated_at)`;

const AI_MESSAGE_JSON = `json_build_object(
  'id', m.id, 'role', m.role, 'content', m.content, 'pageNumber', m.page_number, 'pageTo', m.page_to,
  'selection', m.selection, 'hadImage', m.had_image, 'sources', m.sources,
  'provider', m.provider, 'model', m.model, 'status', m.status, 'errorMessage', m.error_message,
  'createdAt', m.created_at)`;

// ---------------------------------------------------------------------------
// Keys (encrypted) and settings
// ---------------------------------------------------------------------------
// A saved key is "v1.<iv>.<tag>.<ciphertext>" (base64url). The member and the AI are
// bound into the encryption, so a key copied to another row can't be read there.
const encryptAiKey = (userId: string, provider: LearnAiProvider, apiKey: string): string => {
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(LEARN_AI_KEY_SECRET, "base64"), iv);
    cipher.setAAD(Buffer.from(`${userId}:${provider}`, "utf8"));
    const encrypted = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_AI_KEYS] Encrypting the ${provider} key of user ${userId} failed: ${detail}\n`);
    throw err;
  }
};

// null: the key can't be read (LEARN_AI_KEY_SECRET changed, or the row was altered).
const decryptAiKey = (userId: string, provider: LearnAiProvider, stored: string): string | null => {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    return null;
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(LEARN_AI_KEY_SECRET, "base64"),
      Buffer.from(parts[1] ?? "", "base64url"),
    );
    decipher.setAAD(Buffer.from(`${userId}:${provider}`, "utf8"));
    decipher.setAuthTag(Buffer.from(parts[2] ?? "", "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3] ?? "", "base64url")), decipher.final()]).toString("utf8");
  } catch (err) {
    process.stderr.write(`[LEARN_AI_KEYS] The ${provider} key of user ${userId} can't be decrypted: ${inspect(err, { depth: null })}\n`);
    return null;
  }
};

type StoredKeyRow = {
  provider: LearnAiProvider;
  hint: string;
  savedAt: string;
  syncedModels: unknown;
  modelsSyncedAt: string | null;
};

type SettingsRow = {
  provider: LearnAiProvider | null;
  gemini_model: string | null;
  claude_model: string | null;
  openai_model: string | null;
  tts_engine: LearnAudioEngine | null;
  tts_model: string | null;
  tts_voice: string | null;
  openai_tts_model: string | null;
  openai_tts_voice: string | null;
  stt_engine: LearnAudioEngine | null;
  stt_model: string | null;
  openai_stt_model: string | null;
  library_view_mode: LearnViewMode | null;
  keys: StoredKeyRow[];
};

const readSettingsRow = async (userId: string): Promise<SettingsRow> => {
  let found;
  try {
    found = await pool.query<SettingsRow>(
      `SELECT s.provider, s.gemini_model, s.claude_model, s.openai_model,
              s.tts_engine, s.tts_model, s.tts_voice, s.openai_tts_model, s.openai_tts_voice,
              s.stt_engine, s.stt_model, s.openai_stt_model, s.library_view_mode,
              COALESCE((SELECT json_agg(json_build_object(
                  'provider', k.provider,
                  'hint', k.key_hint,
                  'savedAt', k.updated_at,
                  'syncedModels', k.synced_models,
                  'modelsSyncedAt', k.models_synced_at
                ))
                          FROM learn_ai_keys k WHERE k.user_id = $1), '[]'::json) AS keys
         FROM (SELECT $1::uuid AS user_id) me
         LEFT JOIN learn_ai_settings s ON s.user_id = me.user_id`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Reading the AI settings of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    throw new Error("Reading the AI settings returned no row.");
  }
  return row;
};

const parseSyncedBucket = (raw: unknown, bucket: "chat" | "tts" | "stt"): LearnAiModelOption[] => {
  if (typeof raw !== "object" || raw === null) {
    return [];
  }
  const candidate = (raw as Record<string, unknown>)[bucket];
  if (!Array.isArray(candidate)) {
    return [];
  }
  const items: LearnAiModelOption[] = [];
  for (const entry of candidate) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as Record<string, unknown>)["id"] === "string" &&
      typeof (entry as Record<string, unknown>)["label"] === "string"
    ) {
      const id = ((entry as Record<string, unknown>)["id"] as string).trim();
      const label = ((entry as Record<string, unknown>)["label"] as string).trim();
      const isDefault = (entry as Record<string, unknown>)["isDefault"] === true;
      if (id !== "" && label !== "") {
        items.push({ id: id, label: label, isDefault: isDefault });
      }
    }
  }
  return items;
};

const pickEffectiveModel = (saved: string | null, options: LearnAiModelOption[]): string | null => {
  if (options.length === 0) {
    return null;
  }
  if (saved !== null && options.some((option) => option.id === saved)) {
    return saved;
  }
  const markedDefault = options.find((option) => option.isDefault);
  if (markedDefault !== undefined) {
    return markedDefault.id;
  }
  return options[0]?.id ?? null;
};

const settingsView = (row: SettingsRow): LearnAiSettingsView => {
  const geminiKey = row.keys.find((key) => key.provider === "gemini");
  const claudeKey = row.keys.find((key) => key.provider === "claude");
  const openaiKey = row.keys.find((key) => key.provider === "openai");

  // Strictly live-synced models per saved key — no hardcoded fallback model lists.
  const geminiModels = geminiKey !== undefined ? parseSyncedBucket(geminiKey.syncedModels, "chat") : [];
  const claudeModels = claudeKey !== undefined ? parseSyncedBucket(claudeKey.syncedModels, "chat") : [];
  const openaiModels = openaiKey !== undefined ? parseSyncedBucket(openaiKey.syncedModels, "chat") : [];

  const gemini: LearnAiProviderInfo = {
    hasKey: geminiKey !== undefined,
    keyHint: geminiKey?.hint ?? null,
    keySavedAt: geminiKey?.savedAt ?? null,
    modelsSyncedAt: geminiKey?.modelsSyncedAt ?? null,
    model: pickEffectiveModel(row.gemini_model, geminiModels),
    models: geminiModels,
  };
  const claude: LearnAiProviderInfo = {
    hasKey: claudeKey !== undefined,
    keyHint: claudeKey?.hint ?? null,
    keySavedAt: claudeKey?.savedAt ?? null,
    modelsSyncedAt: claudeKey?.modelsSyncedAt ?? null,
    model: pickEffectiveModel(row.claude_model, claudeModels),
    models: claudeModels,
  };
  const openai: LearnAiProviderInfo = {
    hasKey: openaiKey !== undefined,
    keyHint: openaiKey?.hint ?? null,
    keySavedAt: openaiKey?.savedAt ?? null,
    modelsSyncedAt: openaiKey?.modelsSyncedAt ?? null,
    model: pickEffectiveModel(row.openai_model, openaiModels),
    models: openaiModels,
  };

  // The saved choice if it has a key; else the first provider that has one; else none.
  let provider: LearnAiProvider | null = null;
  if (row.provider === "gemini" && gemini.hasKey) {
    provider = "gemini";
  } else if (row.provider === "claude" && claude.hasKey) {
    provider = "claude";
  } else if (row.provider === "openai" && openai.hasKey) {
    provider = "openai";
  } else if (gemini.hasKey) {
    provider = "gemini";
  } else if (claude.hasKey) {
    provider = "claude";
  } else if (openai.hasKey) {
    provider = "openai";
  }

  let ttsEngine: LearnAudioEngine = "browser";
  if (row.tts_engine === "gemini" && gemini.hasKey) {
    ttsEngine = "gemini";
  } else if (row.tts_engine === "openai" && openai.hasKey) {
    ttsEngine = "openai";
  }

  let sttEngine: LearnAudioEngine = "browser";
  if (row.stt_engine === "gemini" && gemini.hasKey) {
    sttEngine = "gemini";
  } else if (row.stt_engine === "openai" && openai.hasKey) {
    sttEngine = "openai";
  }

  const geminiTtsModels = geminiKey !== undefined ? parseSyncedBucket(geminiKey.syncedModels, "tts") : [];
  const geminiSttModels = geminiKey !== undefined ? parseSyncedBucket(geminiKey.syncedModels, "stt") : [];

  const openaiTtsModels = openaiKey !== undefined ? parseSyncedBucket(openaiKey.syncedModels, "tts") : [];
  const openaiSttModels = openaiKey !== undefined ? parseSyncedBucket(openaiKey.syncedModels, "stt") : [];

  const ttsModel = pickEffectiveModel(row.tts_model, geminiTtsModels);
  const ttsVoice =
    row.tts_voice !== null && isGeminiTtsVoice(row.tts_voice) ? row.tts_voice : geminiDefaultTtsVoice();
  const sttModel = pickEffectiveModel(row.stt_model, geminiSttModels);

  const openaiTtsModel = pickEffectiveModel(row.openai_tts_model, openaiTtsModels);
  const openaiTtsVoice =
    row.openai_tts_voice !== null && isOpenAiTtsVoice(row.openai_tts_voice)
      ? row.openai_tts_voice
      : openaiDefaultTtsVoice();
  const openaiSttModel = pickEffectiveModel(row.openai_stt_model, openaiSttModels);

  const libraryViewMode: LearnViewMode =
    row.library_view_mode === "bookshelf" ? "bookshelf" : "grid";

  return {
    provider: provider,
    providers: { gemini: gemini, claude: claude, openai: openai },
    audio: {
      ttsEngine: ttsEngine,
      ttsModel: ttsModel,
      ttsVoice: ttsVoice,
      ttsModels: geminiTtsModels,
      ttsVoices: gemini.hasKey ? geminiTtsVoiceOptions() : [],
      openaiTtsModel: openaiTtsModel,
      openaiTtsVoice: openaiTtsVoice,
      openaiTtsModels: openaiTtsModels,
      openaiTtsVoices: openai.hasKey ? openaiTtsVoiceOptions() : [],
      sttEngine: sttEngine,
      sttModel: sttModel,
      sttModels: geminiSttModels,
      openaiSttModel: openaiSttModel,
      openaiSttModels: openaiSttModels,
    },
    libraryViewMode: libraryViewMode,
  };
};

export const getAiSettings = async (userId: string): Promise<LearnAiSettingsView> => {
  let row;
  try {
    row = await readSettingsRow(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Reading AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return settingsView(row);
};

export type ResolveMemberAiCredentialResult =
  | { outcome: "ready"; provider: LearnAiProvider; model: string; apiKey: string }
  | { outcome: "no_key"; provider: LearnAiProvider | null }
  | { outcome: "invalid_model" }
  | { outcome: "key_unreadable"; provider: LearnAiProvider };

export const resolveMemberAiCredential = async (
  userId: string,
  requestedProvider?: LearnAiProvider | undefined,
  requestedModel?: string | undefined,
  options?: { requireChatModel?: boolean },
): Promise<ResolveMemberAiCredentialResult> => {
  let settingsRow;
  try {
    settingsRow = await readSettingsRow(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CREDENTIAL] Reading AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const view = settingsView(settingsRow);
  const requireChatModel = options?.requireChatModel !== false;

  let provider: LearnAiProvider | null = null;
  if (requestedProvider !== undefined) {
    provider = requestedProvider;
  } else {
    provider = view.provider;
  }

  if (provider === null) {
    return { outcome: "no_key", provider: null };
  }

  const providerInfo = view.providers[provider];
  if (!providerInfo.hasKey) {
    return { outcome: "no_key", provider: provider };
  }

  let model = providerInfo.model ?? "";
  if (requireChatModel) {
    if (requestedModel !== undefined) {
      if (!providerInfo.models.some((option) => option.id === requestedModel)) {
        return { outcome: "invalid_model" };
      }
      model = requestedModel;
    }
    if (model === "") {
      return { outcome: "invalid_model" };
    }
  }

  let keyResult;
  try {
    keyResult = await pool.query<{ encrypted_key: string }>(
      `SELECT encrypted_key FROM learn_ai_keys WHERE user_id = $1 AND provider = $2`,
      [userId, provider],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_CREDENTIAL] Reading the ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const encrypted = keyResult.rows[0]?.encrypted_key;
  if (encrypted === undefined) {
    return { outcome: "no_key", provider: provider };
  }
  const apiKey = decryptAiKey(userId, provider, encrypted);
  if (apiKey === null) {
    return { outcome: "key_unreadable", provider: provider };
  }
  return { outcome: "ready", provider: provider, model: model, apiKey: apiKey };
};

export type UpdateAiSettingsResult =
  | { outcome: "updated"; settings: LearnAiSettingsView }
  | { outcome: "no_key"; provider: LearnAiProvider }
  | { outcome: "unknown_model"; provider: LearnAiProvider }
  | { outcome: "unknown_voice" };

export const updateAiSettings = async (
  userId: string,
  input: {
    provider?: LearnAiProvider | undefined;
    geminiModel?: string | undefined;
    claudeModel?: string | undefined;
    openaiModel?: string | undefined;
    ttsEngine?: LearnAudioEngine | undefined;
    ttsModel?: string | undefined;
    ttsVoice?: string | undefined;
    openaiTtsModel?: string | undefined;
    openaiTtsVoice?: string | undefined;
    sttEngine?: LearnAudioEngine | undefined;
    sttModel?: string | undefined;
    openaiSttModel?: string | undefined;
    libraryViewMode?: LearnViewMode | undefined;
  },
): Promise<UpdateAiSettingsResult> => {
  let beforeRow;
  try {
    beforeRow = await readSettingsRow(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Reading existing AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const before = settingsView(beforeRow);

  if (input.provider !== undefined && !before.providers[input.provider].hasKey) {
    return { outcome: "no_key", provider: input.provider };
  }
  if ((input.ttsEngine === "gemini" || input.sttEngine === "gemini") && !before.providers.gemini.hasKey) {
    return { outcome: "no_key", provider: "gemini" };
  }
  if ((input.ttsEngine === "openai" || input.sttEngine === "openai") && !before.providers.openai.hasKey) {
    return { outcome: "no_key", provider: "openai" };
  }

  if (input.geminiModel !== undefined && !before.providers.gemini.models.some((m) => m.id === input.geminiModel)) {
    return { outcome: "unknown_model", provider: "gemini" };
  }
  if (input.claudeModel !== undefined && !before.providers.claude.models.some((m) => m.id === input.claudeModel)) {
    return { outcome: "unknown_model", provider: "claude" };
  }
  if (input.openaiModel !== undefined && !before.providers.openai.models.some((m) => m.id === input.openaiModel)) {
    return { outcome: "unknown_model", provider: "openai" };
  }
  if (input.ttsModel !== undefined && !before.audio.ttsModels.some((m) => m.id === input.ttsModel)) {
    return { outcome: "unknown_model", provider: "gemini" };
  }
  if (input.sttModel !== undefined && !before.audio.sttModels.some((m) => m.id === input.sttModel)) {
    return { outcome: "unknown_model", provider: "gemini" };
  }
  if (input.openaiTtsModel !== undefined && !before.audio.openaiTtsModels.some((m) => m.id === input.openaiTtsModel)) {
    return { outcome: "unknown_model", provider: "openai" };
  }
  if (input.openaiSttModel !== undefined && !before.audio.openaiSttModels.some((m) => m.id === input.openaiSttModel)) {
    return { outcome: "unknown_model", provider: "openai" };
  }
  if (input.ttsVoice !== undefined && !isGeminiTtsVoice(input.ttsVoice)) {
    return { outcome: "unknown_voice" };
  }
  if (input.openaiTtsVoice !== undefined && !isOpenAiTtsVoice(input.openaiTtsVoice)) {
    return { outcome: "unknown_voice" };
  }

  const insertDefaultProvider: LearnAiProvider = input.provider ?? before.provider ?? "gemini";

  try {
    await pool.query(
      `INSERT INTO learn_ai_settings
         (user_id, provider, gemini_model, claude_model, openai_model,
          tts_engine, tts_model, tts_voice, openai_tts_model, openai_tts_voice,
          stt_engine, stt_model, openai_stt_model, library_view_mode)
       VALUES (
         $1, $15, $3, $4, $5,
         COALESCE($6, 'browser'), $7, $8, $9, $10,
         COALESCE($11, 'browser'), $12, $13, COALESCE($14, 'grid')
       )
       ON CONFLICT (user_id) DO UPDATE
         SET provider = COALESCE($2, learn_ai_settings.provider),
             gemini_model = COALESCE($3, learn_ai_settings.gemini_model),
             claude_model = COALESCE($4, learn_ai_settings.claude_model),
             openai_model = COALESCE($5, learn_ai_settings.openai_model),
             tts_engine = COALESCE($6, learn_ai_settings.tts_engine),
             tts_model = COALESCE($7, learn_ai_settings.tts_model),
             tts_voice = COALESCE($8, learn_ai_settings.tts_voice),
             openai_tts_model = COALESCE($9, learn_ai_settings.openai_tts_model),
             openai_tts_voice = COALESCE($10, learn_ai_settings.openai_tts_voice),
             stt_engine = COALESCE($11, learn_ai_settings.stt_engine),
             stt_model = COALESCE($12, learn_ai_settings.stt_model),
             openai_stt_model = COALESCE($13, learn_ai_settings.openai_stt_model),
             library_view_mode = COALESCE($14, learn_ai_settings.library_view_mode),
             updated_at = now()`,
      [
        userId,
        input.provider ?? null,
        input.geminiModel ?? null,
        input.claudeModel ?? null,
        input.openaiModel ?? null,
        input.ttsEngine ?? null,
        input.ttsModel ?? null,
        input.ttsVoice ?? null,
        input.openaiTtsModel ?? null,
        input.openaiTtsVoice ?? null,
        input.sttEngine ?? null,
        input.sttModel ?? null,
        input.openaiSttModel ?? null,
        input.libraryViewMode ?? null,
        insertDefaultProvider,
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Saving the AI settings of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let settings;
  try {
    settings = await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_SETTINGS] Reading back AI settings of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return { outcome: "updated", settings: settings };
};

// The key was already checked with its AI (the controller does that first).
export const saveAiKey = async (
  userId: string,
  provider: LearnAiProvider,
  apiKey: string,
  syncedModels: LearnAiSyncedModels,
): Promise<LearnAiSettingsView> => {
  const encrypted = encryptAiKey(userId, provider, apiKey);
  try {
    await pool.query(
      `INSERT INTO learn_ai_keys (user_id, provider, encrypted_key, key_hint, synced_models, models_synced_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, now())
       ON CONFLICT (user_id, provider) DO UPDATE
         SET encrypted_key = EXCLUDED.encrypted_key,
             key_hint = EXCLUDED.key_hint,
             synced_models = EXCLUDED.synced_models,
             models_synced_at = now(),
             updated_at = now()`,
      [userId, provider, encrypted, apiKey.slice(-4), JSON.stringify(syncedModels)],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_KEYS] Saving the ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    return await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_KEYS] Reading back AI settings after saving ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
};

export type RefreshAiKeyModelsResult =
  | { outcome: "refreshed"; settings: LearnAiSettingsView }
  | { outcome: "not_found" }
  | { outcome: "key_unreadable" }
  | { outcome: "key_refused"; problem: AiProblem };

export const refreshAiKeyModels = async (
  userId: string,
  provider: LearnAiProvider,
): Promise<RefreshAiKeyModelsResult> => {
  let keyRow;
  try {
    keyRow = await pool.query<{ encrypted_key: string }>(
      `SELECT encrypted_key FROM learn_ai_keys WHERE user_id = $1 AND provider = $2`,
      [userId, provider],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEYS] Reading the ${provider} key of user ${userId} to refresh models failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const encrypted = keyRow.rows[0]?.encrypted_key;
  if (encrypted === undefined) {
    return { outcome: "not_found" };
  }
  const apiKey = decryptAiKey(userId, provider, encrypted);
  if (apiKey === null) {
    return { outcome: "key_unreadable" };
  }

  let check;
  try {
    check = await checkAiKey(provider, apiKey, { skipProbe: true });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(
      `[LEARN_AI_KEYS] Refreshing ${provider} models for user ${userId} failed: ${detail}\n`,
    );
    throw err;
  }
  if (!check.ok) {
    return { outcome: "key_refused", problem: check.problem };
  }

  try {
    await pool.query(
      `UPDATE learn_ai_keys
          SET synced_models = $3::jsonb,
              models_synced_at = now(),
              updated_at = now()
        WHERE user_id = $1 AND provider = $2`,
      [userId, provider, JSON.stringify(check.syncedModels)],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEYS] Saving refreshed ${provider} models for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let settings;
  try {
    settings = await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEYS] Reading back AI settings after refreshing ${provider} models of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return { outcome: "refreshed", settings: settings };
};

export const removeAiKey = async (
  userId: string,
  provider: LearnAiProvider,
): Promise<{ outcome: "removed"; settings: LearnAiSettingsView } | { outcome: "not_found" }> => {
  let deleted;
  try {
    deleted = await pool.query(`DELETE FROM learn_ai_keys WHERE user_id = $1 AND provider = $2`, [userId, provider]);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_KEYS] Removing the ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((deleted.rowCount ?? 0) === 0) {
    return { outcome: "not_found" };
  }
  let settings;
  try {
    settings = await getAiSettings(userId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEYS] Reading AI settings after removing ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  // Reset any stored default pointing to the removed provider so re-adding it later never silently hijacks defaults.
  const nextProvider: LearnAiProvider = settings.provider ?? "gemini";
  try {
    await pool.query(
      `UPDATE learn_ai_settings
          SET provider = CASE WHEN provider = $2 THEN $3 ELSE provider END,
              tts_engine = CASE WHEN tts_engine = $2 THEN 'browser' ELSE tts_engine END,
              stt_engine = CASE WHEN stt_engine = $2 THEN 'browser' ELSE stt_engine END,
              updated_at = now()
        WHERE user_id = $1`,
      [userId, provider, nextProvider],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_AI_KEYS] Resetting settings after removing ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  return { outcome: "removed", settings: settings };
};

// ---------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------
export const listAiChats = async (
  userId: string,
  filter: { documentId?: string | undefined; scope?: "general" | undefined },
): Promise<LearnAiChatSummary[]> => {
  let found;
  try {
    found = await pool.query<{ chat: LearnAiChatSummary }>(
      `SELECT ${AI_CHAT_JSON} AS chat
         FROM learn_ai_chats c
         LEFT JOIN learn_documents d ON d.id = c.document_id
         LEFT JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE c.owner_id = $1
          AND ($2::uuid IS NULL OR c.document_id = $2)
          AND ($3::boolean = false OR c.document_id IS NULL)
          AND (
            c.document_id IS NULL
            OR (s.class_id IS NULL AND d.owner_id = $1)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $1
            ))
          )
        ORDER BY c.updated_at DESC, c.id DESC`,
      [userId, filter.documentId ?? null, filter.scope === "general"],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHATS] Listing the AI chats of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  return found.rows.map((row) => row.chat);
};

const readChat = async (userId: string, chatId: string): Promise<LearnAiChatView | null> => {
  let found;
  try {
    found = await pool.query<{
      chat: LearnAiChatSummary;
      context_documents: LearnAiContextDocument[];
      messages: LearnAiMessageView[];
    }>(
      `SELECT ${AI_CHAT_JSON} AS chat,
              COALESCE((SELECT json_agg(json_build_object('id', cd.id, 'title', cd.title, 'kind', cd.kind, 'pageCount', cd.page_count)
                                ORDER BY x.added_at)
                          FROM learn_ai_chat_documents x
                          JOIN learn_documents cd ON cd.id = x.document_id
                          JOIN learn_shelves cs ON cs.id = cd.shelf_id
                         WHERE x.chat_id = c.id
                           AND (
                             (cs.class_id IS NULL AND cd.owner_id = $2)
                             OR (cs.class_id IS NOT NULL AND EXISTS (
                               SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = cs.class_id AND lcm.user_id = $2
                             ))
                           )), '[]'::json) AS context_documents,
              COALESCE((SELECT json_agg(${AI_MESSAGE_JSON} ORDER BY m.created_at, m.id)
                          FROM learn_ai_messages m WHERE m.chat_id = c.id), '[]'::json) AS messages
         FROM learn_ai_chats c
         LEFT JOIN learn_documents d ON d.id = c.document_id
         LEFT JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE c.id = $1 AND c.owner_id = $2
          AND (
            c.document_id IS NULL
            OR (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
            ))
          )`,
      [chatId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_GET] Reading AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return null;
  }
  return { ...row.chat, contextDocuments: row.context_documents, messages: row.messages };
};

export const getAiChat = async (
  userId: string,
  chatId: string,
): Promise<{ outcome: "found"; chat: LearnAiChatView } | { outcome: "not_found" }> => {
  let chat;
  try {
    chat = await readChat(userId, chatId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT] Reading AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (chat === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "found", chat: chat };
};

export type CreateAiChatResult =
  | { outcome: "created"; chat: LearnAiChatView }
  | { outcome: "document_not_found" }
  | { outcome: "no_key"; provider: LearnAiProvider }
  | { outcome: "unknown_model"; provider: LearnAiProvider };

// Without provider and model the chat follows the member's defaults.
export const createAiChat = async (
  userId: string,
  input: {
    documentId?: string | undefined;
    title?: string | undefined;
    provider?: LearnAiProvider | undefined;
    model?: string | undefined;
    appContext?: boolean | undefined;
  },
): Promise<CreateAiChatResult> => {
  let checked;
  try {
    checked = await pool.query<{ document_found: boolean; has_key: boolean }>(
      `SELECT ($2::uuid IS NULL OR EXISTS (
                 SELECT 1 FROM learn_documents d
                 JOIN learn_shelves s ON s.id = d.shelf_id
                WHERE d.id = $2
                  AND (
                    (s.class_id IS NULL AND d.owner_id = $1)
                    OR (s.class_id IS NOT NULL AND EXISTS (
                      SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $1
                    ))
                  )
              )) AS document_found,
              ($3::text IS NULL OR EXISTS (SELECT 1 FROM learn_ai_keys WHERE user_id = $1 AND provider = $3)) AS has_key`,
      [userId, input.documentId ?? null, input.provider ?? null],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_CREATE] Checking a new AI chat for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const checkRow = checked.rows[0];
  if (checkRow === undefined || !checkRow.document_found) {
    return { outcome: "document_not_found" };
  }
  if (input.provider !== undefined && !checkRow.has_key) {
    return { outcome: "no_key", provider: input.provider };
  }
  let model: string | null = null;
  if (input.provider !== undefined) {
    let resolvedSettings;
    try {
      resolvedSettings = await getAiSettings(userId);
    } catch (err) {
      process.stderr.write(`[LEARN_AI_CHAT_CREATE] Reading AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (
      input.model !== undefined &&
      !resolvedSettings.providers[input.provider].models.some((option) => option.id === input.model)
    ) {
      return { outcome: "unknown_model", provider: input.provider };
    }
    model = input.model ?? resolvedSettings.providers[input.provider].model;
  }
  let inserted;
  try {
    inserted = await pool.query<{ id: string }>(
      `INSERT INTO learn_ai_chats (owner_id, document_id, title, provider, model, app_context) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        userId,
        input.documentId ?? null,
        input.title ?? LEARN_AI_DEFAULT_CHAT_TITLE,
        input.provider ?? null,
        model,
        input.documentId === undefined && input.appContext === true,
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_CREATE] Creating an AI chat for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const chatId = inserted.rows[0]?.id;
  if (chatId === undefined) {
    throw new Error("Creating the AI chat returned no row.");
  }
  let chat;
  try {
    chat = await readChat(userId, chatId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_CREATE] Reading back AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (chat === null) {
    throw new Error(`The new AI chat ${chatId} couldn't be read back.`);
  }
  return { outcome: "created", chat: chat };
};

export type UpdateAiChatResult =
  | { outcome: "updated"; chat: LearnAiChatView }
  | { outcome: "not_found" }
  | { outcome: "document_not_found" }
  | { outcome: "own_document" }
  | { outcome: "no_key"; provider: LearnAiProvider }
  | { outcome: "unknown_model"; provider: LearnAiProvider };

export const updateAiChat = async (
  userId: string,
  chatId: string,
  input: {
    title?: string | undefined;
    contextDocumentIds?: string[] | undefined;
    provider?: LearnAiProvider | undefined;
    model?: string | undefined;
    appContext?: boolean | undefined;
  },
): Promise<UpdateAiChatResult> => {
  let existing;
  try {
    existing = await pool.query<{ document_id: string | null; has_key: boolean }>(
      `SELECT c.document_id,
              ($3::text IS NULL OR EXISTS (SELECT 1 FROM learn_ai_keys k WHERE k.user_id = $2 AND k.provider = $3)) AS has_key
         FROM learn_ai_chats c
         LEFT JOIN learn_documents d ON d.id = c.document_id
         LEFT JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE c.id = $1 AND c.owner_id = $2
          AND (
            c.document_id IS NULL
            OR (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
            ))
          )`,
      [chatId, userId, input.provider ?? null],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Reading AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const existingRow = existing.rows[0];
  if (existingRow === undefined) {
    return { outcome: "not_found" };
  }
  if (input.provider !== undefined && !existingRow.has_key) {
    return { outcome: "no_key", provider: input.provider };
  }
  if (input.provider !== undefined && input.model !== undefined) {
    let currentSettings;
    try {
      currentSettings = await getAiSettings(userId);
    } catch (err) {
      process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Reading AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (!currentSettings.providers[input.provider].models.some((option) => option.id === input.model)) {
      return { outcome: "unknown_model", provider: input.provider };
    }
  }
  const contextIds = input.contextDocumentIds;
  if (contextIds !== undefined) {
    if (existingRow.document_id !== null && contextIds.includes(existingRow.document_id)) {
      return { outcome: "own_document" };
    }
    if (contextIds.length > 0) {
      let owned;
      try {
        owned = await pool.query<{ count: number }>(
          `SELECT count(*)::int AS count
             FROM learn_documents d
             JOIN learn_shelves s ON s.id = d.shelf_id
            WHERE d.id = ANY($1::uuid[])
              AND (
                (s.class_id IS NULL AND d.owner_id = $2)
                OR (s.class_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
                ))
              )`,
          [contextIds, userId],
        );
      } catch (err) {
        process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Checking the documents for AI chat ${chatId} failed: ${inspect(err, { depth: null })}\n`);
        throw err;
      }
      if ((owned.rows[0]?.count ?? 0) !== contextIds.length) {
        return { outcome: "document_not_found" };
      }
    }
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Getting a database connection for AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  try {
    await client.query("BEGIN");
    if (input.title !== undefined) {
      await client.query(`UPDATE learn_ai_chats SET title = $1 WHERE id = $2`, [input.title, chatId]);
    }
    if (input.provider !== undefined && input.model !== undefined) {
      await client.query(`UPDATE learn_ai_chats SET provider = $1, model = $2 WHERE id = $3`, [
        input.provider,
        input.model,
        chatId,
      ]);
    }
    if (input.appContext !== undefined) {
      await client.query(`UPDATE learn_ai_chats SET app_context = $1 WHERE id = $2`, [input.appContext, chatId]);
    }
    if (contextIds !== undefined) {
      // Documents already listed keep when they were added (their order).
      await client.query(
        `DELETE FROM learn_ai_chat_documents WHERE chat_id = $1 AND NOT (document_id = ANY($2::uuid[]))`,
        [chatId, contextIds],
      );
      for (const documentId of contextIds) {
        await client.query(
          `INSERT INTO learn_ai_chat_documents (chat_id, document_id, added_at) VALUES ($1, $2, clock_timestamp()) ON CONFLICT DO NOTHING`,
          [chatId, documentId],
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Updating AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Rolling back the update of AI chat ${chatId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }
  let chat;
  try {
    chat = await readChat(userId, chatId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_UPDATE] Reading back AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (chat === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "updated", chat: chat };
};

export const deleteAiChat = async (userId: string, chatId: string): Promise<{ outcome: "deleted" } | { outcome: "not_found" }> => {
  let deleted;
  try {
    deleted = await pool.query(`DELETE FROM learn_ai_chats WHERE id = $1 AND owner_id = $2`, [chatId, userId]);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_CHAT_DELETE] Deleting AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((deleted.rowCount ?? 0) === 0) {
    return { outcome: "not_found" };
  }
  return { outcome: "deleted" };
};

// ---------------------------------------------------------------------------
// Asking a question
// ---------------------------------------------------------------------------
export type PreparedAiQuestion = {
  outcome: "ready";
  provider: LearnAiProvider;
  model: string;
  // The member's own key for that AI (decrypted; never logged, never sent back).
  apiKey: string;
  userMessage: LearnAiMessageView;
  // Earlier messages of the chat, oldest first, starting with a question.
  history: LearnAiHistoryMessage[];
  // The question as the AI reads it: the pages, the selection, then the question.
  prompt: string;
  sources: LearnAiSource[];
};

export type PrepareAiQuestionResult =
  | PreparedAiQuestion
  | { outcome: "not_found" }
  // No key for the chat's AI (provider null: no key at all).
  | { outcome: "no_key"; provider: LearnAiProvider | null }
  | { outcome: "no_models"; provider: LearnAiProvider }
  | { outcome: "key_unreadable"; provider: LearnAiProvider };

type ContextPage = { document_id: string; title: string; page_number: number; content: string };

// Keeps study material from closing the tag it is placed in.
const tagSafe = (text: string): string => text.replace(/<\/?\s*(document|selection|context|app_context)\b/gi, "‹$1");
const attributeSafe = (text: string): string => text.replace(/["<>\n\r]/g, " ");

export const prepareAiQuestion = async (
  userId: string,
  chatId: string,
  input: {
    text: string;
    pageNumber?: number | undefined;
    pageFrom?: number | undefined;
    pageTo?: number | undefined;
    selection?: string | undefined;
    hasImage: boolean;
  },
): Promise<PrepareAiQuestionResult> => {
  let found;
  try {
    found = await pool.query<{
      document_id: string | null;
      document_title: string | null;
      document_pages: number | null;
      title: string;
      messages: number;
      context_ids: string[];
      provider: LearnAiProvider | null;
      model: string | null;
      app_context: boolean;
    }>(
      `SELECT c.document_id, d.title AS document_title, d.page_count AS document_pages, c.title, c.provider, c.model, c.app_context,
              (SELECT count(*)::int FROM learn_ai_messages m WHERE m.chat_id = c.id) AS messages,
              COALESCE((SELECT array_agg(x.document_id ORDER BY x.added_at) FROM learn_ai_chat_documents x WHERE x.chat_id = c.id),
                       '{}'::uuid[]) AS context_ids
         FROM learn_ai_chats c
         LEFT JOIN learn_documents d ON d.id = c.document_id
         LEFT JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE c.id = $1 AND c.owner_id = $2
          AND (
            c.document_id IS NULL
            OR (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
            ))
          )`,
      [chatId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Reading AI chat ${chatId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const chat = found.rows[0];
  if (chat === undefined) {
    return { outcome: "not_found" };
  }
  // The chat's AI (else the member's default) and its model (else their default for it).
  let settingsRow;
  try {
    settingsRow = await readSettingsRow(userId);
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Reading AI settings for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const settings = settingsView(settingsRow);
  const provider = chat.provider ?? settings.provider;
  if (provider === null) {
    return { outcome: "no_key", provider: null };
  }
  if (!settings.providers[provider].hasKey) {
    return { outcome: "no_key", provider: provider };
  }
  let model = settings.providers[provider].model;
  if (
    chat.model !== null &&
    chat.provider === provider &&
    settings.providers[provider].models.some((option) => option.id === chat.model)
  ) {
    model = chat.model;
  }
  if (model === null) {
    return { outcome: "no_models", provider: provider };
  }
  let keyRow;
  try {
    keyRow = await pool.query<{ encrypted_key: string }>(
      `SELECT encrypted_key FROM learn_ai_keys WHERE user_id = $1 AND provider = $2`,
      [userId, provider],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Reading the ${provider} key of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const encryptedKey = keyRow.rows[0]?.encrypted_key;
  if (encryptedKey === undefined) {
    return { outcome: "no_key", provider: provider };
  }
  const apiKey = decryptAiKey(userId, provider, encryptedKey);
  if (apiKey === null) {
    return { outcome: "key_unreadable", provider: provider };
  }

  // --- What the AI reads --------------------------------------------------
  const pages: ContextPage[] = [];
  const seen = new Set<string>();
  let usedChars = 0;
  const addPage = (page: ContextPage): void => {
    const key = `${page.document_id}:${page.page_number}`;
    if (seen.has(key) || page.content.trim() === "") {
      return;
    }
    if (usedChars + page.content.length > LEARN_AI_CONTEXT_MAX_CHARS) {
      return;
    }
    seen.add(key);
    usedChars = usedChars + page.content.length;
    pages.push(page);
  };

  // 1. The chat's own document: strictly the explicit range (pageFrom..pageTo), or strictly
  // the single scrolled page (pageNumber), defaulting to page 1. Never leaks other pages.
  let savedPageFrom: number | null = null;
  let savedPageTo: number | null = null;
  if (chat.document_id !== null) {
    const totalDocPages = Math.max(1, chat.document_pages ?? 1);
    let fromPage = 1;
    let toPage = 1;
    if (input.pageFrom !== undefined && input.pageTo !== undefined) {
      fromPage = Math.max(1, Math.min(totalDocPages, input.pageFrom));
      toPage = Math.max(fromPage, Math.min(totalDocPages, input.pageTo));
    } else if (input.pageNumber !== undefined) {
      fromPage = Math.max(1, Math.min(totalDocPages, input.pageNumber));
      toPage = fromPage;
    }
    savedPageFrom = fromPage;
    savedPageTo = toPage > fromPage ? toPage : null;

    let ownPages;
    try {
      ownPages = await pool.query<ContextPage>(
        `SELECT p.document_id, d.title, p.page_number, p.content
           FROM learn_document_pages p JOIN learn_documents d ON d.id = p.document_id
          WHERE p.document_id = $1 AND p.page_number BETWEEN $2 AND $3
          ORDER BY p.page_number`,
        [chat.document_id, fromPage, toPage],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_AI_ASK] Reading the pages of document ${chat.document_id} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const page of ownPages.rows) {
      addPage(page);
    }
  } else if (input.pageFrom !== undefined && input.pageTo !== undefined) {
    savedPageFrom = input.pageFrom;
    savedPageTo = input.pageTo > input.pageFrom ? input.pageTo : null;
  } else if (input.pageNumber !== undefined) {
    savedPageFrom = input.pageNumber;
  }

  // 2. For extra attached documents (0/5) or general chats, find pages matching the question.
  // Never search the open document itself so strict page focus is always respected.
  const searchIds = chat.context_ids;
  if (searchIds.length > 0) {
    let matching;
    try {
      matching = await pool.query<ContextPage>(
        `WITH words AS (
           SELECT string_agg(quote_literal(word), ' | ') AS query
             FROM unnest(tsvector_to_array(to_tsvector('english', $1))) AS word
         )
         SELECT p.document_id, d.title, p.page_number, p.content
           FROM learn_document_pages p
           JOIN learn_documents d ON d.id = p.document_id
           JOIN learn_shelves s ON s.id = d.shelf_id
           CROSS JOIN words
          WHERE words.query IS NOT NULL
            AND p.document_id = ANY($2::uuid[])
            AND (
              (s.class_id IS NULL AND d.owner_id = $3)
              OR (s.class_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $3
              ))
            )
            AND p.search @@ to_tsquery('english', words.query)
          ORDER BY ts_rank(p.search, to_tsquery('english', words.query)) DESC, p.page_number
          LIMIT $4`,
        [`${input.text} ${input.selection ?? ""}`, searchIds, userId, LEARN_AI_MATCHING_PAGES],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_AI_ASK] Searching the pages for AI chat ${chatId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const page of matching.rows) {
      addPage(page);
    }
  }

  // 3. The first page of each other document, so the AI knows what it is.
  if (chat.context_ids.length > 0) {
    let firstPages;
    try {
      firstPages = await pool.query<ContextPage>(
        `SELECT p.document_id, d.title, p.page_number, p.content
           FROM learn_document_pages p
           JOIN learn_documents d ON d.id = p.document_id
           JOIN learn_shelves s ON s.id = d.shelf_id
          WHERE p.document_id = ANY($1::uuid[]) AND p.page_number = 1
            AND (
              (s.class_id IS NULL AND d.owner_id = $2)
              OR (s.class_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
              ))
            )`,
        [chat.context_ids, userId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_AI_ASK] Reading the first pages for AI chat ${chatId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const page of firstPages.rows) {
      addPage(page);
    }
  }

  // Documents in the order they were added, pages in order.
  const documentOrder = [...(chat.document_id === null ? [] : [chat.document_id]), ...chat.context_ids];
  pages.sort((a, b) => {
    const byDocument = documentOrder.indexOf(a.document_id) - documentOrder.indexOf(b.document_id);
    if (byDocument !== 0) {
      return byDocument;
    }
    return a.page_number - b.page_number;
  });

  const parts: string[] = [];
  const sources: LearnAiSource[] = pages.map((page) => ({
    documentId: page.document_id,
    title: page.title,
    page: page.page_number,
  }));

  let appDocBlocks: string[] = [];
  if (chat.app_context && chat.document_id === null) {
    let appCtx;
    try {
      appCtx = await buildWholeAppContext(userId, input.text);
    } catch (err) {
      process.stderr.write(`[LEARN_AI_ASK] Building whole-app context for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    parts.push(appCtx.block);
    appDocBlocks = appCtx.docBlocks;
    for (const src of appCtx.sources) {
      const exists = sources.some((s) => s.documentId === src.documentId && s.page === src.page);
      if (!exists) {
        sources.push(src);
      }
    }
  }

  if (pages.length > 0 || appDocBlocks.length > 0) {
    parts.push("<context>");
    for (const page of pages) {
      parts.push(`<document title="${attributeSafe(page.title)}" page="${page.page_number}">\n${tagSafe(page.content)}\n</document>`);
    }
    for (const block of appDocBlocks) {
      parts.push(block);
    }
    parts.push("</context>");
  }
  if (chat.document_id !== null && chat.document_title !== null) {
    const totalLabel = chat.document_pages ?? "?";
    let where: string;
    if (savedPageFrom !== null && savedPageTo !== null) {
      where = `The member has "${attributeSafe(chat.document_title)}" open (${totalLabel} pages total) and strictly selected pages ${savedPageFrom}-${savedPageTo}. ONLY pages ${savedPageFrom}-${savedPageTo} of this document are provided above.`;
    } else if (savedPageFrom !== null) {
      where = `The member has "${attributeSafe(chat.document_title)}" open on page ${savedPageFrom} of ${totalLabel}. ONLY page ${savedPageFrom} of this document is provided above.`;
    } else {
      where = `The member has "${attributeSafe(chat.document_title)}" open (${totalLabel} pages total).`;
    }
    parts.push(where);
  }
  if (input.selection !== undefined && input.selection !== "") {
    const pageAttribute = savedPageFrom === null ? "" : ` page="${savedPageFrom}"`;
    parts.push(`They selected this passage:\n<selection${pageAttribute}>\n${tagSafe(input.selection)}\n</selection>`);
  }
  if (input.hasImage) {
    parts.push("They attached a picture of their screen.");
  }
  parts.push(`Question: ${input.text}`);
  const prompt = parts.join("\n\n");

  // --- Earlier messages (finished answers only) ------------------------------
  let earlier;
  try {
    earlier = await pool.query<{ role: "user" | "assistant"; content: string }>(
      `SELECT role, content FROM (
         SELECT role, content, created_at, id FROM learn_ai_messages
          WHERE chat_id = $1 AND (role = 'user' OR (status IN ('complete', 'cut_short', 'stopped') AND content <> ''))
          ORDER BY created_at DESC, id DESC
          LIMIT $2
       ) recent ORDER BY created_at, id`,
      [chatId, LEARN_AI_HISTORY_MESSAGES],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Reading the earlier messages of AI chat ${chatId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const history: LearnAiHistoryMessage[] = [];
  for (const message of earlier.rows) {
    // Starts with a question, and never two of the same side in a row (an unanswered
    // question is merged into the next).
    if (history.length === 0 && message.role !== "user") {
      continue;
    }
    const last = history[history.length - 1];
    if (last !== undefined && last.role === message.role) {
      last.content = `${last.content}\n\n${message.content}`;
      continue;
    }
    history.push({ role: message.role, content: message.content });
  }
  // The new question follows: the history must end with an answer.
  const lastHistory = history[history.length - 1];
  if (lastHistory !== undefined && lastHistory.role === "user") {
    history.pop();
  }

  // --- Save the question ------------------------------------------------------
  let saved;
  try {
    saved = await pool.query<{ message: LearnAiMessageView }>(
      `WITH added AS (
         INSERT INTO learn_ai_messages (chat_id, role, content, page_number, page_to, selection, had_image)
         VALUES ($1, 'user', $2, $3, $4, $5, $6)
         RETURNING *
       ), touched AS (
         UPDATE learn_ai_chats
            SET updated_at = now(),
                title = CASE WHEN title = $7 AND $8::int = 0 THEN $9 ELSE title END
          WHERE id = $1
       )
       SELECT ${AI_MESSAGE_JSON} AS message FROM added m`,
      [
        chatId,
        input.text,
        savedPageFrom,
        savedPageTo,
        input.selection === undefined || input.selection === "" ? null : input.selection,
        input.hasImage,
        LEARN_AI_DEFAULT_CHAT_TITLE,
        chat.messages,
        titleFromQuestion(input.text),
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Saving the question in AI chat ${chatId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const userMessage = saved.rows[0]?.message;
  if (userMessage === undefined) {
    throw new Error("Saving the question returned no row.");
  }

  return {
    outcome: "ready",
    provider: provider,
    model: model,
    apiKey: apiKey,
    userMessage: userMessage,
    history: history,
    prompt: prompt,
    sources: sources,
  };
};

// A new chat is named after its first question (a word boundary near 60 characters).
const titleFromQuestion = (text: string): string => {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= 60) {
    return oneLine;
  }
  const cut = oneLine.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trim()}…`;
};

export const saveAiAnswer = async (input: {
  chatId: string;
  content: string;
  status: LearnAiMessageView["status"];
  errorMessage?: string | null | undefined;
  sources: LearnAiSource[];
  provider: LearnAiProvider | "test";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}): Promise<LearnAiMessageView> => {
  const clampedContent = input.content.length > 100000 ? input.content.slice(0, 100000) : input.content;
  let saved;
  try {
    saved = await pool.query<{ message: LearnAiMessageView }>(
      `WITH added AS (
         INSERT INTO learn_ai_messages (chat_id, role, content, sources, provider, model, status, error_message, input_tokens, output_tokens)
         VALUES ($1, 'assistant', $2, $3::jsonb, $4, $5, $6, $7, $8, $9)
         RETURNING *
       ), touched AS (
         UPDATE learn_ai_chats SET updated_at = now() WHERE id = $1
       )
       SELECT ${AI_MESSAGE_JSON} AS message FROM added m`,
      [
        input.chatId,
        clampedContent,
        JSON.stringify(input.sources),
        input.provider,
        input.model,
        input.status,
        input.errorMessage ?? null,
        input.inputTokens,
        input.outputTokens,
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_AI_ASK] Saving the answer in AI chat ${input.chatId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const message = saved.rows[0]?.message;
  if (message === undefined) {
    throw new Error("Saving the answer returned no row.");
  }
  return message;
};
