// src/features/learn/learn.ai.providers.ts
//
// Picks which AI's code to call. Each AI lives in its own folder and shares nothing
// with the others:
//   learn/gemini  Google's Gemini (@google/genai): live model sync, chat, JSON, TTS, STT
//   learn/claude  Anthropic's Claude (@anthropic-ai/sdk): live model sync, chat, JSON
//   learn/openai  OpenAI (openai): live model sync, chat, JSON, TTS, STT
// Every call runs on the member's own key (the app has none). Under NODE_ENV=test the
// built-in test AI (learn.ai.testai.ts) answers instead, with no network.
import { LEARN_AI_TEST_MODE } from "../../config/env.ts";
import { checkClaudeKey, explainClaudeError, generateClaudeJson, streamClaudeAnswer } from "./claude/claude.client.ts";
import { CLAUDE_DEFAULT_MODEL, CLAUDE_MODELS } from "./claude/claude.models.ts";
import {
  checkGeminiKey,
  explainGeminiError,
  generateGeminiJson,
  streamGeminiAnswer,
  synthesizeGeminiSpeech,
  transcribeGeminiAudio,
} from "./gemini/gemini.client.ts";
import {
  GEMINI_DEFAULT_MODEL,
  GEMINI_DEFAULT_STT_MODEL,
  GEMINI_DEFAULT_TTS_MODEL,
  GEMINI_DEFAULT_TTS_VOICE,
  GEMINI_MODELS,
  GEMINI_STT_MODELS,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
} from "./gemini/gemini.models.ts";
import {
  checkOpenAiKey,
  explainOpenAiError,
  generateOpenAiJson,
  streamOpenAiAnswer,
  synthesizeOpenAiSpeech,
  transcribeOpenAiAudio,
} from "./openai/openai.client.ts";
import {
  OPENAI_DEFAULT_MODEL,
  OPENAI_DEFAULT_STT_MODEL,
  OPENAI_DEFAULT_TTS_MODEL,
  OPENAI_DEFAULT_TTS_VOICE,
  OPENAI_MODELS,
  OPENAI_STT_MODELS,
  OPENAI_TTS_MODELS,
  OPENAI_TTS_VOICES,
} from "./openai/openai.models.ts";
import {
  checkTestKey,
  explainTestError,
  generateTestJson,
  streamTestAnswer,
  synthesizeTestSpeech,
  transcribeTestAudio,
} from "./learn.ai.testai.ts";
import { LEARN_AI_SYSTEM_PROMPT } from "./learn.ai.prompt.ts";
import type {
  LearnAiHistoryMessage,
  LearnAiModelOption,
  LearnAiProvider,
  LearnAiSyncedModels,
  LearnAudioVoiceOption,
} from "./learn.types.ts";

export type AiImage = { mimeType: string; base64: string };

export type AiProblem = { code: string; message: string };

export type AiStreamResult = {
  ending: "complete" | "cut_short" | "refused";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type AiStreamInput = {
  provider: LearnAiProvider;
  model: string;
  apiKey: string;
  history: LearnAiHistoryMessage[];
  prompt: string;
  image: AiImage | null;
  signal: AbortSignal;
  onText: (text: string) => void;
};

export const aiModelOptions = (provider: LearnAiProvider): LearnAiModelOption[] => {
  if (provider === "gemini") {
    return GEMINI_MODELS.map((model) => ({ id: model.id, label: model.label, isDefault: model.id === GEMINI_DEFAULT_MODEL }));
  }
  if (provider === "openai") {
    return OPENAI_MODELS.map((model) => ({ id: model.id, label: model.label, isDefault: model.id === OPENAI_DEFAULT_MODEL }));
  }
  return CLAUDE_MODELS.map((model) => ({ id: model.id, label: model.label, isDefault: model.id === CLAUDE_DEFAULT_MODEL }));
};

export const aiDefaultModel = (provider: LearnAiProvider): string => {
  if (provider === "gemini") {
    return GEMINI_DEFAULT_MODEL;
  }
  if (provider === "openai") {
    return OPENAI_DEFAULT_MODEL;
  }
  return CLAUDE_DEFAULT_MODEL;
};

export const checkAiKey = async (
  provider: LearnAiProvider,
  apiKey: string,
): Promise<{ ok: true; syncedModels: LearnAiSyncedModels } | { ok: false; problem: AiProblem }> => {
  if (LEARN_AI_TEST_MODE) {
    return checkTestKey(provider, apiKey);
  }
  if (provider === "claude") {
    return checkClaudeKey(apiKey);
  }
  if (provider === "openai") {
    return checkOpenAiKey(apiKey);
  }
  return checkGeminiKey(apiKey);
};

export const explainAiError = (provider: LearnAiProvider, err: unknown): AiProblem => {
  if (LEARN_AI_TEST_MODE) {
    return explainTestError(err);
  }
  if (provider === "claude") {
    return explainClaudeError(err);
  }
  if (provider === "openai") {
    return explainOpenAiError(err);
  }
  return explainGeminiError(err);
};

export const streamAiAnswer = async (input: AiStreamInput): Promise<AiStreamResult> => {
  if (LEARN_AI_TEST_MODE) {
    return streamTestAnswer(input);
  }
  if (input.provider === "claude") {
    return streamClaudeAnswer({ ...input, systemPrompt: LEARN_AI_SYSTEM_PROMPT });
  }
  if (input.provider === "openai") {
    return streamOpenAiAnswer({ ...input, systemPrompt: LEARN_AI_SYSTEM_PROMPT });
  }
  return streamGeminiAnswer({ ...input, systemPrompt: LEARN_AI_SYSTEM_PROMPT });
};

export type AiJsonInput = {
  provider: LearnAiProvider;
  model: string;
  apiKey: string;
  systemPrompt: string;
  prompt: string;
  images: AiImage[];
  signal: AbortSignal;
};

export type AiJsonResult = {
  ending: "complete" | "cut_short" | "refused";
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export const generateAiJson = async (input: AiJsonInput): Promise<AiJsonResult> => {
  if (LEARN_AI_TEST_MODE) {
    return generateTestJson(input);
  }
  if (input.provider === "claude") {
    return generateClaudeJson(input);
  }
  if (input.provider === "openai") {
    return generateOpenAiJson(input);
  }
  return generateGeminiJson(input);
};

// ===========================================================================
// Phase 6: Audio (Gemini & OpenAI TTS/STT; Claude has no voice API)
// ===========================================================================
export const geminiTtsModelOptions = (): LearnAiModelOption[] =>
  GEMINI_TTS_MODELS.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === GEMINI_DEFAULT_TTS_MODEL }));

export const geminiTtsVoiceOptions = (): LearnAudioVoiceOption[] =>
  GEMINI_TTS_VOICES.map((v) => ({
    id: v.id,
    label: v.label,
    description: v.description,
    isDefault: v.id === GEMINI_DEFAULT_TTS_VOICE,
  }));

export const geminiSttModelOptions = (): LearnAiModelOption[] =>
  GEMINI_STT_MODELS.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === GEMINI_DEFAULT_STT_MODEL }));

export const geminiDefaultTtsModel = (): string => GEMINI_DEFAULT_TTS_MODEL;
export const geminiDefaultTtsVoice = (): string => GEMINI_DEFAULT_TTS_VOICE;
export const geminiDefaultSttModel = (): string => GEMINI_DEFAULT_STT_MODEL;
export const isGeminiTtsVoice = (voice: string): boolean => GEMINI_TTS_VOICES.some((v) => v.id === voice);

export const openaiTtsModelOptions = (): LearnAiModelOption[] =>
  OPENAI_TTS_MODELS.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === OPENAI_DEFAULT_TTS_MODEL }));

export const openaiTtsVoiceOptions = (): LearnAudioVoiceOption[] =>
  OPENAI_TTS_VOICES.map((v) => ({
    id: v.id,
    label: v.label,
    description: v.description,
    isDefault: v.id === OPENAI_DEFAULT_TTS_VOICE,
  }));

export const openaiSttModelOptions = (): LearnAiModelOption[] =>
  OPENAI_STT_MODELS.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === OPENAI_DEFAULT_STT_MODEL }));

export const openaiDefaultTtsModel = (): string => OPENAI_DEFAULT_TTS_MODEL;
export const openaiDefaultTtsVoice = (): string => OPENAI_DEFAULT_TTS_VOICE;
export const openaiDefaultSttModel = (): string => OPENAI_DEFAULT_STT_MODEL;
export const isOpenAiTtsVoice = (voice: string): boolean => OPENAI_TTS_VOICES.some((v) => v.id === voice);

export const synthesizeSpeech = async (input: {
  provider: "gemini" | "openai";
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  signal: AbortSignal;
}): Promise<{ outcome: "audio"; wavBuffer: Buffer; model: string } | { outcome: "empty" }> => {
  if (LEARN_AI_TEST_MODE) {
    return synthesizeTestSpeech({
      model: input.model,
      voice: input.voice,
      text: input.text,
      signal: input.signal,
    });
  }
  if (input.provider === "openai") {
    return synthesizeOpenAiSpeech({
      apiKey: input.apiKey,
      model: input.model,
      voice: input.voice,
      text: input.text,
      signal: input.signal,
    });
  }
  return synthesizeGeminiSpeech({
    apiKey: input.apiKey,
    model: input.model,
    voice: input.voice,
    text: input.text,
    signal: input.signal,
  });
};

export const transcribeAudio = async (input: {
  provider: "gemini" | "openai";
  apiKey: string;
  model: string;
  mimeType: string;
  buffer: Buffer;
  languageHint?: string | undefined;
  signal: AbortSignal;
}): Promise<{ text: string; model: string }> => {
  if (LEARN_AI_TEST_MODE) {
    return transcribeTestAudio({
      model: input.model,
      mimeType: input.mimeType,
      byteLength: input.buffer.length,
      languageHint: input.languageHint,
      signal: input.signal,
    });
  }
  if (input.provider === "openai") {
    return transcribeOpenAiAudio({
      apiKey: input.apiKey,
      model: input.model,
      mimeType: input.mimeType,
      buffer: input.buffer,
      languageHint: input.languageHint,
      signal: input.signal,
    });
  }
  return transcribeGeminiAudio({
    apiKey: input.apiKey,
    model: input.model,
    mimeType: input.mimeType,
    base64: input.buffer.toString("base64"),
    languageHint: input.languageHint,
    signal: input.signal,
  });
};
