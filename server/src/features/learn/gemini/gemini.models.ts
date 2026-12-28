// src/features/learn/gemini/gemini.models.ts
//
// Gemini runtime constants and documented TTS voice enum.
// Chat, TTS, and STT model lists are NEVER hardcoded here: they are synced live from
// Google's v1beta Models API when a member saves or refreshes their Gemini key.

// The longest answer, in tokens.
export const GEMINI_MAX_OUTPUT_TOKENS = 16000;

// Google's Gemini TTS API accepts a fixed set of voice names (there is no voices-list endpoint).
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
