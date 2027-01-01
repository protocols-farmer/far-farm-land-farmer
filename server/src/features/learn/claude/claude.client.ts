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
import { CLAUDE_MAX_OUTPUT_TOKENS } from "./claude.models.ts";

export type ClaudeProblem = {
  code:
    | "AI_WRONG_KEY"
    | "AI_NO_ACCESS"
    | "AI_NO_CREDIT"
    | "AI_MODEL_UNAVAILABLE"
    | "AI_LIMIT_REACHED"
    | "AI_BUSY"
    | "AI_TIMEOUT"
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

export type ClaudeSyncedModel = {
  id: string;
  label: string;
  isDefault: boolean;
};

export type ClaudeSyncedModels = {
  chat: ClaudeSyncedModel[];
  tts: ClaudeSyncedModel[];
  stt: ClaudeSyncedModel[];
};

const CLAUDE_KEY_CHECK_TIMEOUT_MS = 45000;

export const explainClaudeError = (err: unknown, timeoutMs?: number): ClaudeProblem => {
  let detailSuffix = "";
  if (err instanceof Anthropic.APIError) {
    let providerMessage = typeof err.message === "string" ? err.message.trim() : "";
    let providerType = "";
    const body = err.error as { error?: { message?: unknown; type?: unknown } } | undefined;
    if (typeof body?.error?.message === "string" && body.error.message.trim() !== "") {
      providerMessage = body.error.message.trim();
    }
    if (typeof body?.error?.type === "string" && body.error.type.trim() !== "") {
      providerType = body.error.type.trim();
    }
    const cleanDetail = providerMessage.replace(/\s+/g, " ").slice(0, 400);
    const statusPart = typeof err.status === "number" ? `HTTP ${err.status}` : "API error";
    const statusLabel = providerType !== "" ? `${statusPart} ${providerType}` : statusPart;
    detailSuffix = cleanDetail !== "" ? ` (${statusLabel}: ${cleanDetail})` : ` (${statusLabel})`;
  }

  if (err instanceof Anthropic.AuthenticationError) {
    return {
      code: "AI_WRONG_KEY",
      message: `Anthropic says this Claude key isn't valid. Check it in Learn settings.${detailSuffix}`,
    };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return {
      code: "AI_NO_ACCESS",
      message: `Anthropic refused this Claude key (it may be disabled). Check it in the Claude Console.${detailSuffix}`,
    };
  }
  if (err instanceof Anthropic.BadRequestError) {
    // Anthropic answers an account without credit with a plain "invalid request" error;
    // its message is the only thing that tells it apart.
    if (/credit balance/i.test(err.message)) {
      return {
        code: "AI_NO_CREDIT",
        message: `This Claude account has no credit. Add credit in the Claude Console (Plans & Billing), then try again.${detailSuffix}`,
      };
    }
    return {
      code: "AI_FAILED",
      message: `Claude couldn't take this request.${detailSuffix}`,
    };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return {
      code: "AI_MODEL_UNAVAILABLE",
      message: `Anthropic doesn't offer this Claude model to your account. Pick another model.${detailSuffix}`,
    };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return {
      code: "AI_LIMIT_REACHED",
      message: `Your Claude account's limit is reached for now. Wait a little, or pick another model.${detailSuffix}`,
    };
  }
  if (err instanceof Anthropic.InternalServerError) {
    return {
      code: "AI_BUSY",
      message: `Claude is busy right now. Try again in a moment.${detailSuffix}`,
    };
  }
  if (
    err instanceof Anthropic.APIConnectionTimeoutError ||
    err instanceof Anthropic.APIUserAbortError ||
    ((err instanceof DOMException || err instanceof Error) &&
      (err.name === "TimeoutError" || err.name === "AbortError"))
  ) {
    let waitedLabel = "";
    if (timeoutMs !== undefined && timeoutMs > 0) {
      if (timeoutMs >= 60_000 && timeoutMs % 60_000 === 0) {
        const mins = timeoutMs / 60_000;
        waitedLabel = ` (waited ${mins} ${mins === 1 ? "minute" : "minutes"})`;
      } else {
        const secs = Math.max(1, Math.round(timeoutMs / 1000));
        waitedLabel = ` (waited ${secs} ${secs === 1 ? "second" : "seconds"})`;
      }
    }
    const rawDetail = err.message.trim().replace(/\s+/g, " ").slice(0, 200);
    const detail = rawDetail !== "" ? ` (${err.name}: ${rawDetail})` : ` (${err.name})`;
    return {
      code: "AI_TIMEOUT",
      message: `Claude took too long to respond${waitedLabel}. Try again in a moment, or pick a faster model.${detail}`,
    };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    const detail = err.message.trim() !== "" ? ` (${err.message.trim().replace(/\s+/g, " ").slice(0, 200)})` : "";
    return { code: "AI_UNREACHABLE", message: `We couldn't reach Claude. Try again in a moment.${detail}` };
  }
  if (err instanceof Anthropic.APIError && typeof err.status === "number" && err.status >= 500) {
    return { code: "AI_BUSY", message: `Claude is busy right now. Try again in a moment.${detailSuffix}` };
  }
  if (err instanceof Anthropic.APIError) {
    return { code: "AI_FAILED", message: `Claude couldn't complete this request.${detailSuffix}` };
  }
  if (err instanceof Error && err.message.trim() !== "") {
    return {
      code: "AI_FAILED",
      message: `Claude couldn't complete this request. (${err.message.trim().replace(/\s+/g, " ").slice(0, 300)})`,
    };
  }
  return { code: "AI_FAILED", message: "Claude couldn't complete this request. Try again." };
};

export const checkClaudeKey = async (
  apiKey: string,
  options?: { skipProbe?: boolean },
): Promise<{ ok: true; syncedModels: ClaudeSyncedModels } | { ok: false; problem: ClaudeProblem }> => {
  let claude: Anthropic;
  try {
    claude = new Anthropic({ apiKey: apiKey, maxRetries: 0, timeout: CLAUDE_KEY_CHECK_TIMEOUT_MS });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_CLAUDE] Initializing Claude client failed: ${detail}\n`);
    return { ok: false, problem: explainClaudeError(err, CLAUDE_KEY_CHECK_TIMEOUT_MS) };
  }
  const chatRaw: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  try {
    let afterId: string | undefined = undefined;
    for (let page = 0; page < 5; page++) {
      const list = await claude.models.list(afterId === undefined ? { limit: 100 } : { limit: 100, after_id: afterId });
      for (const model of list.data) {
        if (typeof model.id === "string" && model.id.trim() !== "" && !seen.has(model.id)) {
          seen.add(model.id);
          const label =
            typeof model.display_name === "string" && model.display_name.trim() !== ""
              ? model.display_name.trim()
              : model.id;
          chatRaw.push({ id: model.id, label: label });
        }
      }
      if (!list.has_more || typeof list.last_id !== "string" || list.last_id === "") {
        break;
      }
      afterId = list.last_id;
    }
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_CLAUDE] Listing Claude models failed: ${detail}\n`);
    return { ok: false, problem: explainClaudeError(err, CLAUDE_KEY_CHECK_TIMEOUT_MS) };
  }

  // Pick the cheapest synced model dynamically (Haiku first, otherwise first returned model).
  const haiku = chatRaw.find((m) => /haiku/i.test(m.id));
  const defaultChatId = haiku?.id ?? chatRaw[0]?.id ?? "";
  if (defaultChatId === "") {
    return {
      ok: false,
      problem: { code: "AI_MODEL_UNAVAILABLE", message: "Anthropic didn't list any available Claude models for this key." },
    };
  }

  // On initial save, run one tiny message against the cheapest synced model so $0-credit accounts
  // are caught immediately; on model refresh, skip the billable probe.
  if (options?.skipProbe !== true) {
    try {
      await claude.messages.create({
        model: defaultChatId,
        max_tokens: 16,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      });
    } catch (err) {
      const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
      process.stderr.write(`[LEARN_CLAUDE] Checking a Claude key failed: ${detail}\n`);
      return { ok: false, problem: explainClaudeError(err, CLAUDE_KEY_CHECK_TIMEOUT_MS) };
    }
  }

  return {
    ok: true,
    syncedModels: {
      chat: chatRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultChatId })),
      tts: [],
      stt: [],
    },
  };
};

export const streamClaudeAnswer = async (input: ClaudeAnswerInput): Promise<ClaudeAnswerResult> => {
  // Anthropic requires strictly alternating user/assistant messages starting with user.
  // Collapse consecutive same-role turns and drop any leading assistant or trailing
  // unanswered user turn (e.g. from an earlier failed/stopped response).
  const sanitizedHistory: { role: "user" | "assistant"; content: string }[] = [];
  for (const message of input.history) {
    const text = message.content.trim();
    if (text === "") {
      continue;
    }
    const prev = sanitizedHistory[sanitizedHistory.length - 1];
    if (prev !== undefined && prev.role === message.role) {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      sanitizedHistory.push({ role: message.role, content: text });
    }
  }
  while (sanitizedHistory.length > 0 && sanitizedHistory[0]?.role === "assistant") {
    sanitizedHistory.shift();
  }
  while (sanitizedHistory.length > 0 && sanitizedHistory[sanitizedHistory.length - 1]?.role === "user") {
    sanitizedHistory.pop();
  }

  const messages: Anthropic.Beta.BetaMessageParam[] = sanitizedHistory.map((message) => ({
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
    const claude = new Anthropic({ apiKey: input.apiKey });
    const request: Anthropic.Beta.MessageCreateParamsStreaming = {
      model: input.model,
      max_tokens: CLAUDE_MAX_OUTPUT_TOKENS,
      system: [{ type: "text", text: input.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: messages,
      stream: true,
    };
    const stream = claude.beta.messages.stream(request, { signal: input.signal });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        input.onText(event.delta.text);
      }
    }
    finalMessage = await stream.finalMessage();
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_CLAUDE] Asking Claude (${input.model}) failed: ${detail}\n`);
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
    const claude = new Anthropic({ apiKey: input.apiKey });
    const request: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model: input.model,
      max_tokens: CLAUDE_MAX_OUTPUT_TOKENS,
      system: [{ type: "text", text: input.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: contentBlocks }],
      stream: false,
    };
    message = await claude.beta.messages.create(request, { signal: input.signal });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_CLAUDE] Generating JSON with Claude (${input.model}) failed: ${detail}\n`);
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
