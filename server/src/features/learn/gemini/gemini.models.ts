// src/features/learn/gemini/gemini.models.ts
//
// The Gemini models members can pick in Learn: text models only (no image, music,
// embedding or agent models). The default is the cheap and reliable one; it's marked in
// the dropdown. To update this list, run tests/e2e/learn-ai-models-check.ts: it compares
// it with the models Google lists for a key, and prints what's new and what's gone.
// Checked 2026-12-23 with a free-tier key: 3.1 Flash Lite, 3.5 Flash Lite, 3.6 Flash and
// Helium answered; the 3.5-3.8 Flash and 4 models were busy or outside the free plan.
// Left out on purpose: the 2.5 models and Gemini 4 Argon (Google still lists them, but
// answers "no longer available to new users").
// (Phase 6 adds Gemini's speech models here.)

export type GeminiModel = { id: string; label: string };

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

export const GEMINI_MODELS: readonly GeminiModel[] = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
  { id: "gemini-3.7-flash", label: "Gemini 3.7 Flash" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "gemini-helium", label: "Gemini Helium" },
  { id: "gemini-4-helium", label: "Gemini 4 Helium" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
];

// The longest answer, in tokens.
export const GEMINI_MAX_OUTPUT_TOKENS = 16000;

// Phase 6: Text-to-Speech (TTS) models & voices (verified live via v1beta).
export const GEMINI_DEFAULT_TTS_MODEL = "gemini-3.8-flash-lite-tts";

export const GEMINI_TTS_MODELS: readonly GeminiModel[] = [
  { id: "gemini-3.8-flash-lite-tts", label: "Gemini 3.8 Flash Lite TTS" },
  { id: "gemini-3.8-flash-tts", label: "Gemini 3.8 Flash TTS" },
  { id: "gemini-3.1-flash-tts-preview", label: "Gemini 3.1 Flash TTS Preview" },
];

export type GeminiVoice = { id: string; label: string; description: string };

export const GEMINI_DEFAULT_TTS_VOICE = "Kore";

export const GEMINI_TTS_VOICES: readonly GeminiVoice[] = [
  { id: "Kore", label: "Kore", description: "Clear, firm" },
  { id: "Puck", label: "Puck", description: "Upbeat, lively" },
  { id: "Aoede", label: "Aoede", description: "Warm, breezy" },
  { id: "Charon", label: "Charon", description: "Deep, informative" },
  { id: "Fenrir", label: "Fenrir", description: "Expressive" },
  { id: "Leda", label: "Leda", description: "Youthful, bright" },
  { id: "Orus", label: "Orus", description: "Calm, steady" },
  { id: "Zephyr", label: "Zephyr", description: "Gentle, light" },
];

// Phase 6: Speech-to-Text (STT) transcription models (verified live via v1beta).
export const GEMINI_DEFAULT_STT_MODEL = "gemini-3.5-transcribe";

export const GEMINI_STT_MODELS: readonly GeminiModel[] = [
  { id: "gemini-3.5-transcribe", label: "Gemini 3.5 Transcribe" },
  { id: "gemini-transcribe-1", label: "Gemini Transcribe 1" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
];
