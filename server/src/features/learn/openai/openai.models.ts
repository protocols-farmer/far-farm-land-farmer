// src/features/learn/openai/openai.models.ts
//
// Fallback OpenAI model seeds and curated TTS voices. When a member saves or refreshes
// their OpenAI API key, the server queries GET /v1/models live and stores the member's
// own synced chat, TTS, and STT models in learn_ai_keys.synced_models.

export type OpenAiModel = { id: string; label: string };

export const OPENAI_DEFAULT_MODEL = "gpt-5-mini";

export const OPENAI_MODELS: readonly OpenAiModel[] = [
  { id: "gpt-5-mini", label: "GPT-5 Mini" },
  { id: "gpt-5", label: "GPT-5" },
  { id: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
  { id: "gpt-4.1", label: "GPT-4.1" },
  { id: "gpt-4o-mini", label: "GPT-4o Mini" },
  { id: "gpt-4o", label: "GPT-4o" },
  { id: "o4-mini", label: "o4-mini" },
];

export const OPENAI_MAX_OUTPUT_TOKENS = 16000;

export const OPENAI_DEFAULT_TTS_MODEL = "gpt-4o-mini-tts";

export const OPENAI_TTS_MODELS: readonly OpenAiModel[] = [
  { id: "gpt-4o-mini-tts", label: "GPT-4o Mini TTS" },
  { id: "tts-1", label: "TTS-1" },
  { id: "tts-1-hd", label: "TTS-1 HD" },
];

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

export const OPENAI_DEFAULT_STT_MODEL = "gpt-4o-mini-transcribe";

export const OPENAI_STT_MODELS: readonly OpenAiModel[] = [
  { id: "gpt-4o-mini-transcribe", label: "GPT-4o Mini Transcribe" },
  { id: "gpt-4o-transcribe", label: "GPT-4o Transcribe" },
  { id: "whisper-1", label: "Whisper 1" },
];
