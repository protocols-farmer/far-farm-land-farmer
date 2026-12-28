// src/features/learn/openai/openai.models.ts
//
// OpenAI runtime constants and documented TTS voice enum.
// Chat, TTS, and STT model lists are NEVER hardcoded here: they are synced live from
// OpenAI's GET /v1/models endpoint when a member saves or refreshes their OpenAI key.

export const OPENAI_MAX_OUTPUT_TOKENS = 16000;

// OpenAI's Audio Speech API accepts a fixed set of voice names (there is no voices-list endpoint).
export type OpenAiVoice = { id: string; label: string; description: string };

export const OPENAI_DEFAULT_TTS_VOICE = "coral";

export const OPENAI_TTS_VOICES: readonly OpenAiVoice[] = [
  { id: "coral", label: "Coral", description: "Warm, natural" },
  { id: "alloy", label: "Alloy", description: "Balanced, clear" },
  { id: "ash", label: "Ash", description: "Steady, conversational" },
  { id: "ballad", label: "Ballad", description: "Soft, expressive" },
  { id: "echo", label: "Echo", description: "Smooth, calm" },
  { id: "fable", label: "Fable", description: "Storytelling, lively" },
  { id: "nova", label: "Nova", description: "Bright, energetic" },
  { id: "onyx", label: "Onyx", description: "Deep, authoritative" },
  { id: "sage", label: "Sage", description: "Measured, clear" },
  { id: "shimmer", label: "Shimmer", description: "Light, gentle" },
  { id: "verse", label: "Verse", description: "Rich, rhythmic" },
  { id: "marin", label: "Marin", description: "Crisp, modern" },
  { id: "cedar", label: "Cedar", description: "Grounded, warm" },
];
