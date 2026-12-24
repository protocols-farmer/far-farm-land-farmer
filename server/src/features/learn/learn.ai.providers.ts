// src/features/learn/learn.ai.providers.ts
//
// Picks which AI's code to call. Each AI lives in its own folder and shares nothing
// with the other:
//   learn/gemini  Google's Gemini (@google/genai): models list, key check, answers
//   learn/claude  Anthropic's Claude (@anthropic-ai/sdk): models list, key check, answers
// Every call runs on the member's own key (the app has none). Under NODE_ENV=test the
// built-in test AI (learn.ai.testai.ts) answers instead, with no network.
// Stopping: the controller aborts `signal` when the member stops or leaves; the call
// then throws, and the controller saves what had arrived.
import { LEARN_AI_TEST_MODE } from "../../config/env.ts";
import { checkClaudeKey, explainClaudeError, generateClaudeJson, streamClaudeAnswer } from "./claude/claude.client.ts";
import { CLAUDE_DEFAULT_MODEL, CLAUDE_MODELS } from "./claude/claude.models.ts";
import { checkGeminiKey, explainGeminiError, generateGeminiJson, streamGeminiAnswer, synthesizeGeminiSpeech, transcribeGeminiAudio } from "./gemini/gemini.client.ts";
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
  LearnAudioVoiceOption,
} from "./learn.types.ts";

export type AiImage = { mimeType: string; base64: string };

// What went wrong, in words a member understands (code: AI_WRONG_KEY, AI_NO_CREDIT,
// AI_BUSY, AI_LIMIT_REACHED, AI_MODEL_UNAVAILABLE, AI_NO_ACCESS, AI_UNREACHABLE, AI_FAILED).
export type AiProblem = { code: string; message: string };

export type AiStreamResult = {
  // complete: finished; cut_short: hit the length limit; refused: the AI declined.
  ending: "complete" | "cut_short" | "refused";
  // The model that answered (with Claude's fallback it can differ from the one asked).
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
  return CLAUDE_MODELS.map((model) => ({ id: model.id, label: model.label, isDefault: model.id === CLAUDE_DEFAULT_MODEL }));
};

export const aiDefaultModel = (provider: LearnAiProvider): string => {
  if (provider === "gemini") {
    return GEMINI_DEFAULT_MODEL;
  }
  return CLAUDE_DEFAULT_MODEL;
};

export const isAiModel = (provider: LearnAiProvider, model: string): boolean => {
  if (provider === "gemini") {
    return GEMINI_MODELS.some((option) => option.id === model);
  }
  return CLAUDE_MODELS.some((option) => option.id === model);
};

export const checkAiKey = async (
  provider: LearnAiProvider,
  apiKey: string,
): Promise<{ ok: true } | { ok: false; problem: AiProblem }> => {
  if (LEARN_AI_TEST_MODE) {
    return checkTestKey(apiKey);
  }
  if (provider === "claude") {
    return checkClaudeKey(apiKey);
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
  return explainGeminiError(err);
};

export const streamAiAnswer = async (input: AiStreamInput): Promise<AiStreamResult> => {
  if (LEARN_AI_TEST_MODE) {
    return streamTestAnswer(input);
  }
  if (input.provider === "claude") {
    return streamClaudeAnswer({ ...input, systemPrompt: LEARN_AI_SYSTEM_PROMPT });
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
  return generateGeminiJson(input);
};

// ===========================================================================
// Phase 6: Audio (Gemini TTS & STT; Claude has no voice API)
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

export const isGeminiTtsModel = (model: string): boolean => GEMINI_TTS_MODELS.some((m) => m.id === model);
export const isGeminiTtsVoice = (voice: string): boolean => GEMINI_TTS_VOICES.some((v) => v.id === voice);
export const isGeminiSttModel = (model: string): boolean => GEMINI_STT_MODELS.some((m) => m.id === model);

export const synthesizeSpeech = async (input: {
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
  return synthesizeGeminiSpeech(input);
};

export const transcribeAudio = async (input: {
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
  return transcribeGeminiAudio({
    apiKey: input.apiKey,
    model: input.model,
    mimeType: input.mimeType,
    base64: input.buffer.toString("base64"),
    languageHint: input.languageHint,
    signal: input.signal,
  });
};
