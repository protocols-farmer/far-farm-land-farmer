// src/features/learn/claude/claude.models.ts
//
// The Claude models members can pick in Learn, with the settings each one is called
// with. The default is the cheapest (Haiku); it's marked in the dropdown. To update this
// list, run tests/e2e/learn-ai-models-check.ts: it compares it with the models Anthropic
// lists for a key, and prints what's new and what's gone. Only the newest model of each
// family is listed (older ones, like Sonnet 5.5 or Opus 5, are left out on purpose).
//   effort          how hard the model thinks before answering (low / medium / high)
//   serverFallback  when the model declines a question for safety reasons, Anthropic's
//                   API retries it on another Claude model (not offered for Haiku)

export type ClaudeModel = {
  id: string;
  label: string;
  effort: "low" | "medium" | "high";
  serverFallback: boolean;
};

export const CLAUDE_DEFAULT_MODEL = "claude-haiku-5-5";

export const CLAUDE_MODELS: readonly ClaudeModel[] = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", effort: "medium", serverFallback: false },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", effort: "medium", serverFallback: true },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", effort: "medium", serverFallback: true },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", effort: "high", serverFallback: true },
];

// The longest answer, in tokens.
export const CLAUDE_MAX_OUTPUT_TOKENS = 16000;
