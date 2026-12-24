// src/features/learn/claude/claude.client.ts
//
// Everything Learn does with Anthropic's Claude, on the member's own key:
//   checkClaudeKey      is this key usable? (one tiny question to the cheapest model, so a
//                       key on an account with no credit is caught when it's saved)
//   streamClaudeAnswer  asks a question and passes the answer on piece by piece
//   explainClaudeError  what went wrong, in words a member understands
// Nothing here is shared with Gemini's code (learn/gemini): each follows its own API.
import { inspect } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_DEFAULT_MODEL, CLAUDE_MAX_OUTPUT_TOKENS, CLAUDE_MODELS } from "./claude.models.ts";

export type ClaudeProblem = {
  code:
    | "AI_WRONG_KEY"
    | "AI_NO_ACCESS"
    | "AI_NO_CREDIT"
    | "AI_MODEL_UNAVAILABLE"
    | "AI_LIMIT_REACHED"
    | "AI_BUSY"
    | "AI_UNREACHABLE"
    | "AI_FAILED";
  message: string;
};

export type ClaudeAnswerInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  prompt: string;
  image: { mimeType: string; base64: string } | null;
  signal: AbortSignal;
  onText: (text: string) => void;
};

export type ClaudeAnswerResult = {
  ending: "complete" | "cut_short" | "refused";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

const CLAUDE_KEY_CHECK_TIMEOUT_MS = 30000;

export const explainClaudeError = (err: unknown): ClaudeProblem => {
  if (err instanceof Anthropic.AuthenticationError) {
    return { code: "AI_WRONG_KEY", message: "Anthropic says this Claude key isn't valid. Check it in Learn settings." };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { code: "AI_NO_ACCESS", message: "Anthropic refused this Claude key (it may be disabled). Check it in the Claude Console." };
  }
  if (err instanceof Anthropic.BadRequestError) {
    // Anthropic answers an account without credit with a plain "invalid request" error;
    // its message is the only thing that tells it apart.
    if (/credit balance/i.test(err.message)) {
      return {
        code: "AI_NO_CREDIT",
        message: "This Claude account has no credit. Add credit in the Claude Console (Plans & Billing), then try again.",
      };
    }
    return { code: "AI_FAILED", message: "Claude couldn't take this question. Try asking it another way." };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return { code: "AI_MODEL_UNAVAILABLE", message: "Anthropic doesn't offer this Claude model to your account. Pick another model." };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { code: "AI_LIMIT_REACHED", message: "Your Claude account's limit is reached for now. Wait a little, or pick another model." };
  }
  if (err instanceof Anthropic.InternalServerError) {
    return { code: "AI_BUSY", message: "Claude is busy right now. Try again in a moment." };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { code: "AI_UNREACHABLE", message: "We couldn't reach Claude. Try again in a moment." };
  }
  if (err instanceof Anthropic.APIError && typeof err.status === "number" && err.status >= 500) {
    return { code: "AI_BUSY", message: "Claude is busy right now. Try again in a moment." };
  }
  return { code: "AI_FAILED", message: "Claude couldn't answer this question. Try again." };
};

export const checkClaudeKey = async (apiKey: string): Promise<{ ok: true } | { ok: false; problem: ClaudeProblem }> => {
  const claude = new Anthropic({ apiKey: apiKey, maxRetries: 0, timeout: CLAUDE_KEY_CHECK_TIMEOUT_MS });
  try {
    await claude.messages.create({
      model: CLAUDE_DEFAULT_MODEL,
      max_tokens: 16,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Reply with the single word: ok" }],
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_CLAUDE] Checking a Claude key failed: ${detail}\n`);
    return { ok: false, problem: explainClaudeError(err) };
  }
  return { ok: true };
};

export const streamClaudeAnswer = async (input: ClaudeAnswerInput): Promise<ClaudeAnswerResult> => {
  const settings = CLAUDE_MODELS.find((model) => model.id === input.model);
  const claude = new Anthropic({ apiKey: input.apiKey });
  const messages: Anthropic.Beta.BetaMessageParam[] = input.history.map((message) => ({
    role: message.role,
    content: message.content,
  }));
  const question: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.image !== null) {
    question.push({
      type: "image",
      source: {
        type: "base64",
        media_type: input.image.mimeType as "image/png" | "image/jpeg" | "image/webp",
        data: input.image.base64,
      },
    });
  }
  question.push({ type: "text", text: input.prompt });
  messages.push({ role: "user", content: question });

  let finalMessage;
  try {
    const request: Anthropic.Beta.MessageCreateParamsStreaming = {
      model: input.model,
      max_tokens: CLAUDE_MAX_OUTPUT_TOKENS,
      output_config: { effort: settings?.effort ?? "medium" },
      system: [{ type: "text", text: input.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: messages,
      stream: true,
    };
    if (settings?.serverFallback === true) {
      request.betas = ["server-side-fallback-2026-07-01"];
      request.fallbacks = "default";
    }
    const stream = claude.beta.messages.stream(request, { signal: input.signal });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        input.onText(event.delta.text);
      }
    }
    finalMessage = await stream.finalMessage();
  } catch (err) {
    if (!input.signal.aborted) {
      const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
      process.stderr.write(`[LEARN_CLAUDE] Asking Claude (${input.model}) failed: ${detail}\n`);
    }
    throw err;
  }

  let ending: ClaudeAnswerResult["ending"] = "complete";
  if (finalMessage.stop_reason === "max_tokens") {
    ending = "cut_short";
  }
  if (finalMessage.stop_reason === "refusal") {
    ending = "refused";
  }
  const usage = finalMessage.usage;
  return {
    ending: ending,
    model: finalMessage.model,
    inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
};

export type ClaudeJsonInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  prompt: string;
  images: { mimeType: string; base64: string }[];
  signal: AbortSignal;
};

export type ClaudeJsonResult = {
  ending: "complete" | "cut_short" | "refused";
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export const generateClaudeJson = async (input: ClaudeJsonInput): Promise<ClaudeJsonResult> => {
  const settings = CLAUDE_MODELS.find((model) => model.id === input.model);
  const claude = new Anthropic({ apiKey: input.apiKey });
  const contentBlocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const image of input.images) {
    contentBlocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mimeType as "image/png" | "image/jpeg" | "image/webp",
        data: image.base64,
      },
    });
  }
  contentBlocks.push({ type: "text", text: input.prompt });

  let message;
  try {
    const request: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model: input.model,
      max_tokens: CLAUDE_MAX_OUTPUT_TOKENS,
      output_config: { effort: settings?.effort ?? "medium" },
      system: [{ type: "text", text: input.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: contentBlocks }],
      stream: false,
    };
    if (settings?.serverFallback === true) {
      request.betas = ["server-side-fallback-2026-07-01"];
      request.fallbacks = "default";
    }
    message = await claude.beta.messages.create(request, { signal: input.signal });
  } catch (err) {
    if (!input.signal.aborted) {
      const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
      process.stderr.write(`[LEARN_CLAUDE] Generating JSON with Claude (${input.model}) failed: ${detail}\n`);
    }
    throw err;
  }

  let text = "";
  for (const block of message.content) {
    if (block.type === "text") {
      text = text + block.text;
    }
  }
  let ending: ClaudeJsonResult["ending"] = "complete";
  if (message.stop_reason === "max_tokens") {
    ending = "cut_short";
  }
  if (message.stop_reason === "refusal") {
    ending = "refused";
  }
  const usage = message.usage;
  return {
    ending: ending,
    text: text,
    model: message.model,
    inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
};
