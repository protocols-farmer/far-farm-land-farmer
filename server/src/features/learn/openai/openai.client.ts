// src/features/learn/openai/openai.client.ts
//
// Everything Learn does with OpenAI, on the member's own key:
//   checkOpenAiKey         verifies the key via GET /v1/models and syncs chat/tts/stt models
//   streamOpenAiAnswer     streams a Responses API answer piece by piece
//   generateOpenAiJson     requests structured JSON for homework answer sheets & grading
//   synthesizeOpenAiSpeech converts text to playable WAV audio via Audio Speech API
//   transcribeOpenAiAudio  transcribes uploaded audio via Audio Transcriptions API
//   explainOpenAiError     translates OpenAI errors into plain user-facing messages
// Nothing here is shared with Gemini (learn/gemini) or Claude (learn/claude).
import { inspect } from "node:util";
import OpenAI, { toFile } from "openai";
import type { ResponseInput, ResponseInputContent } from "openai/resources/responses/responses";
import { OPENAI_MAX_OUTPUT_TOKENS } from "./openai.models.ts";

export type OpenAiProblem = {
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

export type OpenAiSyncedModel = {
  id: string;
  label: string;
  isDefault: boolean;
};

export type OpenAiSyncedModels = {
  chat: OpenAiSyncedModel[];
  tts: OpenAiSyncedModel[];
  stt: OpenAiSyncedModel[];
};

export type OpenAiAnswerInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  prompt: string;
  image: { mimeType: string; base64: string } | null;
  signal: AbortSignal;
  onText: (text: string) => void;
};

export type OpenAiAnswerResult = {
  ending: "complete" | "cut_short" | "refused";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type OpenAiJsonInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  prompt: string;
  images: { mimeType: string; base64: string }[];
  signal: AbortSignal;
};

export type OpenAiJsonResult = {
  ending: "complete" | "cut_short" | "refused";
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type OpenAiTtsInput = {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  signal: AbortSignal;
};

export type OpenAiTtsResult =
  | { outcome: "audio"; wavBuffer: Buffer; model: string }
  | { outcome: "empty" };

export type OpenAiSttInput = {
  apiKey: string;
  model: string;
  mimeType: string;
  buffer: Buffer;
  languageHint?: string | undefined;
  signal: AbortSignal;
};

export type OpenAiSttResult = {
  text: string;
  model: string;
};

const OPENAI_KEY_CHECK_TIMEOUT_MS = 45000;

export const explainOpenAiError = (err: unknown, timeoutMs?: number): OpenAiProblem => {
  let detailSuffix = "";
  if (err instanceof OpenAI.APIError) {
    let providerMessage = typeof err.message === "string" ? err.message.trim() : "";
    if (typeof err.status === "number" && providerMessage.startsWith(`${err.status} `)) {
      providerMessage = providerMessage.slice(`${err.status} `.length).trim();
    }
    const codePart = typeof err.code === "string" && err.code.trim() !== "" ? err.code.trim() : "";
    const statusPart = typeof err.status === "number" ? `HTTP ${err.status}` : "API error";
    const statusLabel = codePart !== "" ? `${statusPart} ${codePart}` : statusPart;
    const cleanDetail = providerMessage.replace(/\s+/g, " ").slice(0, 400);
    detailSuffix = cleanDetail !== "" ? ` (${statusLabel}: ${cleanDetail})` : ` (${statusLabel})`;
  }

  if (err instanceof OpenAI.AuthenticationError) {
    return {
      code: "AI_WRONG_KEY",
      message: `OpenAI says this API key isn't valid. Check it in Learn settings.${detailSuffix}`,
    };
  }
  if (err instanceof OpenAI.PermissionDeniedError) {
    return {
      code: "AI_NO_ACCESS",
      message: `OpenAI refused this API key (it may lack permission for this model or endpoint). Check it in the OpenAI Platform.${detailSuffix}`,
    };
  }
  if (err instanceof OpenAI.NotFoundError) {
    return {
      code: "AI_MODEL_UNAVAILABLE",
      message: `OpenAI doesn't offer this model to your account. Pick another model or refresh your model list.${detailSuffix}`,
    };
  }
  if (err instanceof OpenAI.RateLimitError) {
    if (/insufficient_quota|exceeded your current quota|billing/i.test(err.message)) {
      return {
        code: "AI_NO_CREDIT",
        message: `This OpenAI account has no remaining credit or quota. Check billing in the OpenAI Platform.${detailSuffix}`,
      };
    }
    return {
      code: "AI_LIMIT_REACHED",
      message: `Your OpenAI rate limit is reached for now. Wait a moment, or pick another model.${detailSuffix}`,
    };
  }
  if (err instanceof OpenAI.BadRequestError) {
    if (/billing|credit|quota/i.test(err.message)) {
      return {
        code: "AI_NO_CREDIT",
        message: `This OpenAI account has a billing issue. Check Plans & Billing in the OpenAI Platform.${detailSuffix}`,
      };
    }
    return {
      code: "AI_FAILED",
      message: `OpenAI couldn't take this request.${detailSuffix}`,
    };
  }
  if (err instanceof OpenAI.InternalServerError) {
    return {
      code: "AI_BUSY",
      message: `OpenAI is busy right now. Try again in a moment.${detailSuffix}`,
    };
  }
  if (
    err instanceof OpenAI.APIConnectionTimeoutError ||
    err instanceof OpenAI.APIUserAbortError ||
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
      message: `OpenAI took too long to respond${waitedLabel}. Try again in a moment, or pick a faster model.${detail}`,
    };
  }
  if (err instanceof OpenAI.APIConnectionError) {
    const detail = err.message.trim() !== "" ? ` (${err.message.trim().replace(/\s+/g, " ").slice(0, 200)})` : "";
    return { code: "AI_UNREACHABLE", message: `We couldn't reach OpenAI. Try again in a moment.${detail}` };
  }
  if (err instanceof OpenAI.APIError && typeof err.status === "number" && err.status >= 500) {
    return { code: "AI_BUSY", message: `OpenAI is busy right now. Try again in a moment.${detailSuffix}` };
  }
  if (err instanceof OpenAI.APIError) {
    return { code: "AI_FAILED", message: `OpenAI couldn't complete this request.${detailSuffix}` };
  }
  if (err instanceof Error && err.message.trim() !== "") {
    return {
      code: "AI_FAILED",
      message: `OpenAI couldn't complete this request. (${err.message.trim().replace(/\s+/g, " ").slice(0, 300)})`,
    };
  }
  return { code: "AI_FAILED", message: "OpenAI couldn't complete this request. Try again." };
};

export const checkOpenAiKey = async (
  apiKey: string,
): Promise<{ ok: true; syncedModels: OpenAiSyncedModels } | { ok: false; problem: OpenAiProblem }> => {
  const client = new OpenAI({ apiKey: apiKey, maxRetries: 0, timeout: OPENAI_KEY_CHECK_TIMEOUT_MS });
  const rawModels: { id: string; created: number }[] = [];
  try {
    const page = await client.models.list({ signal: AbortSignal.timeout(OPENAI_KEY_CHECK_TIMEOUT_MS) });
    for (const model of page.data) {
      if (typeof model.id === "string" && model.id.trim() !== "") {
        rawModels.push({ id: model.id.trim(), created: typeof model.created === "number" ? model.created : 0 });
      }
    }
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_OPENAI] Checking an OpenAI key failed: ${detail}\n`);
    return { ok: false, problem: explainOpenAiError(err, OPENAI_KEY_CHECK_TIMEOUT_MS) };
  }

  rawModels.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));

  const seenChat = new Set<string>();
  const seenTts = new Set<string>();
  const seenStt = new Set<string>();
  const chatRaw: { id: string; label: string }[] = [];
  const ttsRaw: { id: string; label: string }[] = [];
  const sttRaw: { id: string; label: string }[] = [];

  for (const item of rawModels) {
    const id = item.id;
    const lower = id.toLowerCase();

    if (lower.includes("tts") && !lower.includes("realtime")) {
      if (!seenTts.has(id)) {
        seenTts.add(id);
        ttsRaw.push({ id: id, label: id });
      }
      continue;
    }

    if ((lower.includes("transcribe") || lower.includes("whisper")) && !lower.includes("realtime") && !lower.includes("live")) {
      if (!seenStt.has(id)) {
        seenStt.add(id);
        sttRaw.push({ id: id, label: id });
      }
      continue;
    }

    const isChatFamily =
      lower.startsWith("gpt-") ||
      lower.startsWith("o1") ||
      lower.startsWith("o3") ||
      lower.startsWith("o4") ||
      lower.startsWith("chatgpt-");
    const isExcluded =
      /tts|transcribe|whisper|embedding|moderation|dall-e|image|sora|realtime|audio|instruct|babbage|davinci|search-preview|codex|diarize/i.test(
        lower,
      );
    if (isChatFamily && !isExcluded && !seenChat.has(id)) {
      seenChat.add(id);
      chatRaw.push({ id: id, label: id });
    }
  }

  // Pick lightweight defaults dynamically from whatever OpenAI returned (already sorted newest-first).
  const miniChat = chatRaw.find((m) => /mini/i.test(m.id));
  const defaultChatId = miniChat?.id ?? chatRaw[0]?.id ?? "";

  const miniTts = ttsRaw.find((m) => /mini-tts/i.test(m.id));
  const defaultTtsId = miniTts?.id ?? ttsRaw[0]?.id ?? "";

  const miniStt = sttRaw.find((m) => /mini-transcribe/i.test(m.id));
  const anyTranscribeStt = sttRaw.find((m) => /transcribe/i.test(m.id));
  const defaultSttId = miniStt?.id ?? anyTranscribeStt?.id ?? sttRaw[0]?.id ?? "";

  return {
    ok: true,
    syncedModels: {
      chat: chatRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultChatId })),
      tts: ttsRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultTtsId })),
      stt: sttRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultSttId })),
    },
  };
};

export const streamOpenAiAnswer = async (input: OpenAiAnswerInput): Promise<OpenAiAnswerResult> => {
  const client = new OpenAI({ apiKey: input.apiKey });

  // Collapse consecutive same-role turns and drop any trailing unanswered user turn.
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
  while (sanitizedHistory.length > 0 && sanitizedHistory[sanitizedHistory.length - 1]?.role === "user") {
    sanitizedHistory.pop();
  }

  const items: ResponseInput = sanitizedHistory.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  const questionContent: ResponseInputContent[] = [];
  if (input.image !== null) {
    questionContent.push({
      type: "input_image",
      image_url: `data:${input.image.mimeType};base64,${input.image.base64}`,
      detail: "auto",
    });
  }
  questionContent.push({ type: "input_text", text: input.prompt });
  items.push({ role: "user", content: questionContent });

  let gotText = false;
  let finalResponse;
  try {
    const stream = client.responses.stream(
      {
        model: input.model,
        instructions: input.systemPrompt,
        input: items,
        max_output_tokens: OPENAI_MAX_OUTPUT_TOKENS,
      },
      { signal: input.signal },
    );
    for await (const event of stream) {
      if (event.type === "response.output_text.delta" && typeof event.delta === "string" && event.delta !== "") {
        gotText = true;
        input.onText(event.delta);
      }
    }
    finalResponse = await stream.finalResponse();
  } catch (err) {
    if (!input.signal.aborted) {
      const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
      process.stderr.write(`[LEARN_OPENAI] Asking OpenAI (${input.model}) failed: ${detail}\n`);
    }
    throw err;
  }

  if (finalResponse.status === "failed") {
    const errMsg = finalResponse.error?.message ?? "OpenAI failed to generate a response.";
    throw new Error(errMsg);
  }
  let ending: OpenAiAnswerResult["ending"] = "complete";
  if (finalResponse.status === "incomplete" && finalResponse.incomplete_details?.reason === "max_output_tokens") {
    ending = "cut_short";
  }
  if (!gotText && finalResponse.status === "incomplete" && finalResponse.incomplete_details?.reason === "content_filter") {
    ending = "refused";
  }
  if (!gotText) {
    for (const outItem of finalResponse.output ?? []) {
      if (outItem.type === "message") {
        for (const contentPart of outItem.content) {
          if (contentPart.type === "refusal") {
            ending = "refused";
          }
        }
      }
    }
  }

  return {
    ending: ending,
    model: typeof finalResponse.model === "string" && finalResponse.model !== "" ? finalResponse.model : input.model,
    inputTokens: finalResponse.usage?.input_tokens ?? null,
    outputTokens: finalResponse.usage?.output_tokens ?? null,
  };
};

export const generateOpenAiJson = async (input: OpenAiJsonInput): Promise<OpenAiJsonResult> => {
  const client = new OpenAI({ apiKey: input.apiKey });
  const content: ResponseInputContent[] = [];
  for (const image of input.images) {
    content.push({
      type: "input_image",
      image_url: `data:${image.mimeType};base64,${image.base64}`,
      detail: "auto",
    });
  }
  content.push({ type: "input_text", text: input.prompt });

  let response;
  try {
    response = await client.responses.create(
      {
        model: input.model,
        instructions: input.systemPrompt,
        input: [{ role: "user", content: content }],
        text: { format: { type: "json_object" } },
        max_output_tokens: OPENAI_MAX_OUTPUT_TOKENS,
      },
      { signal: input.signal },
    );
  } catch (err) {
    if (!input.signal.aborted) {
      const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
      process.stderr.write(`[LEARN_OPENAI] Generating JSON with OpenAI (${input.model}) failed: ${detail}\n`);
    }
    throw err;
  }

  if (response.status === "failed") {
    const errMsg = response.error?.message ?? "OpenAI failed to generate a response.";
    throw new Error(errMsg);
  }
  const text = typeof response.output_text === "string" ? response.output_text : "";
  let ending: OpenAiJsonResult["ending"] = "complete";
  if (response.status === "incomplete" && response.incomplete_details?.reason === "max_output_tokens") {
    ending = "cut_short";
  }
  if (text === "" && response.status === "incomplete" && response.incomplete_details?.reason === "content_filter") {
    ending = "refused";
  }
  if (text === "") {
    for (const outItem of response.output ?? []) {
      if (outItem.type === "message") {
        for (const contentPart of outItem.content) {
          if (contentPart.type === "refusal") {
            ending = "refused";
          }
        }
      }
    }
  }

  return {
    ending: ending,
    text: text,
    model: typeof response.model === "string" && response.model !== "" ? response.model : input.model,
    inputTokens: response.usage?.input_tokens ?? null,
    outputTokens: response.usage?.output_tokens ?? null,
  };
};

export const synthesizeOpenAiSpeech = async (input: OpenAiTtsInput): Promise<OpenAiTtsResult> => {
  const client = new OpenAI({ apiKey: input.apiKey });
  let response;
  try {
    response = await client.audio.speech.create(
      {
        model: input.model,
        voice: input.voice,
        input: input.text,
        response_format: "wav",
      },
      { signal: input.signal },
    );
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_OPENAI_TTS] Synthesizing speech with ${input.model} failed: ${detail}\n`);
    throw err;
  }

  let wavBuffer: Buffer;
  try {
    wavBuffer = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_OPENAI_TTS] Reading WAV response from ${input.model} failed: ${detail}\n`);
    throw err;
  }

  if (wavBuffer.length === 0) {
    return { outcome: "empty" };
  }
  return { outcome: "audio", wavBuffer: wavBuffer, model: input.model };
};

export const transcribeOpenAiAudio = async (input: OpenAiSttInput): Promise<OpenAiSttResult> => {
  const client = new OpenAI({ apiKey: input.apiKey });
  let ext = "webm";
  let normalizedMime = input.mimeType;
  if (input.mimeType === "audio/wav" || input.mimeType === "audio/wave" || input.mimeType === "audio/x-wav") {
    ext = "wav";
    normalizedMime = "audio/wav";
  } else if (input.mimeType === "audio/mpeg" || input.mimeType === "audio/mp3") {
    ext = "mp3";
    normalizedMime = "audio/mpeg";
  } else if (input.mimeType === "audio/aac") {
    ext = "aac";
    normalizedMime = "audio/aac";
  } else if (input.mimeType === "audio/ogg") {
    ext = "ogg";
  } else if (input.mimeType === "audio/mp4") {
    ext = "m4a";
  } else if (input.mimeType === "audio/flac") {
    ext = "flac";
  }

  let file;
  try {
    file = await toFile(input.buffer, `recording.${ext}`, { type: normalizedMime });
  } catch (err) {
    process.stderr.write(`[LEARN_OPENAI_STT] Wrapping audio buffer failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  // OpenAI's language parameter expects a short ISO-639-1 code (e.g. "en"); if the user
  // wrote a longer name like "English", pass it via prompt hint instead so OpenAI doesn't 400.
  const trimmedLang = input.languageHint?.trim() ?? "";
  const isIsoCode = /^[a-z]{2}$/i.test(trimmedLang);

  let response;
  try {
    response = await client.audio.transcriptions.create(
      {
        file: file,
        model: input.model,
        ...(isIsoCode ? { language: trimmedLang.toLowerCase() } : {}),
        ...(!isIsoCode && trimmedLang !== "" ? { prompt: `Spoken language: ${trimmedLang}.` } : {}),
      },
      { signal: input.signal },
    );
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_OPENAI_STT] Transcribing audio with ${input.model} failed: ${detail}\n`);
    throw err;
  }

  const text = typeof response.text === "string" ? response.text.trim() : "";
  return { text: text, model: input.model };
};
