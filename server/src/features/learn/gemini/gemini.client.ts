// src/features/learn/gemini/gemini.client.ts
//
// Everything Learn does with Google's Gemini, on the member's own key:
//   checkGeminiKey      is this key usable? (lists the models: free, and proves the key)
//   streamGeminiAnswer  asks a question and passes the answer on piece by piece
//   explainGeminiError  what went wrong, in words a member understands
// Nothing here is shared with Claude's code (learn/claude): each follows its own API.
import { inspect } from "node:util";
import { ApiError, GoogleGenAI } from "@google/genai";
import type { Content, Part } from "@google/genai";
import { GEMINI_MAX_OUTPUT_TOKENS } from "./gemini.models.ts";

export type GeminiProblem = {
  code:
    | "AI_WRONG_KEY"
    | "AI_NO_ACCESS"
    | "AI_MODEL_UNAVAILABLE"
    | "AI_LIMIT_REACHED"
    | "AI_BUSY"
    | "AI_TIMEOUT"
    | "AI_UNREACHABLE"
    | "AI_FAILED";
  message: string;
};

export type GeminiAnswerInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  prompt: string;
  image: { mimeType: string; base64: string } | null;
  signal: AbortSignal;
  onText: (text: string) => void;
};

export type GeminiAnswerResult = {
  ending: "complete" | "cut_short" | "refused";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type GeminiSyncedModel = {
  id: string;
  label: string;
  isDefault: boolean;
};

export type GeminiSyncedModels = {
  chat: GeminiSyncedModel[];
  tts: GeminiSyncedModel[];
  stt: GeminiSyncedModel[];
};

const GEMINI_KEY_CHECK_TIMEOUT_MS = 45000;

export const explainGeminiError = (err: unknown, timeoutMs?: number): GeminiProblem => {
  if (err instanceof ApiError) {
    const rawText = typeof err.message === "string" ? err.message.trim() : "";
    let providerMessage = rawText;
    let providerStatus = "";
    const jsonStart = rawText.indexOf("{");
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(rawText.slice(jsonStart)) as { error?: { message?: unknown; status?: unknown } };
        if (typeof parsed.error?.message === "string" && parsed.error.message.trim() !== "") {
          providerMessage = parsed.error.message.trim();
        }
        if (typeof parsed.error?.status === "string" && parsed.error.status.trim() !== "") {
          providerStatus = parsed.error.status.trim();
        }
      } catch (parseErr) {
        process.stderr.write(
          `[LEARN_GEMINI] Parsing Gemini error JSON failed: ${inspect(parseErr, { depth: null })}\n`,
        );
      }
    }
    const cleanDetail = providerMessage.replace(/\s+/g, " ").slice(0, 400);
    const statusLabel = providerStatus !== "" ? `HTTP ${err.status} ${providerStatus}` : `HTTP ${err.status}`;
    const detailSuffix = cleanDetail !== "" ? ` (${statusLabel}: ${cleanDetail})` : ` (${statusLabel})`;

    if (err.status === 400 && /API[_ ]key|API_KEY_INVALID/i.test(rawText)) {
      return {
        code: "AI_WRONG_KEY",
        message: `Google says this Gemini key isn't valid. Check it in Learn settings.${detailSuffix}`,
      };
    }
    if (err.status === 401 || err.status === 403) {
      return {
        code: "AI_NO_ACCESS",
        message: `Google refused this Gemini key (it may be restricted or turned off). Check it in Google AI Studio.${detailSuffix}`,
      };
    }
    if (err.status === 404) {
      return {
        code: "AI_MODEL_UNAVAILABLE",
        message: `Google doesn't offer this Gemini model to your account. Pick another model.${detailSuffix}`,
      };
    }
    if (err.status === 429) {
      return {
        code: "AI_LIMIT_REACHED",
        message: `Your Gemini plan's limit for this model is reached (or it isn't in your plan). Wait a little, or pick another model.${detailSuffix}`,
      };
    }
    if (err.status >= 500) {
      return {
        code: "AI_BUSY",
        message: `Gemini is busy right now. Try again in a moment, or pick another model.${detailSuffix}`,
      };
    }
    return {
      code: "AI_FAILED",
      message: `Gemini couldn't complete this request.${detailSuffix}`,
    };
  }
  if (
    (err instanceof DOMException || err instanceof Error) &&
    (err.name === "TimeoutError" || err.name === "AbortError")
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
      message: `Gemini took too long to respond${waitedLabel}. Try again in a moment, or pick a faster model.${detail}`,
    };
  }
  if (err instanceof TypeError) {
    // fetch failed: no connection to Google.
    const detail = err.message.trim() !== "" ? ` (${err.message.trim().slice(0, 200)})` : "";
    return { code: "AI_UNREACHABLE", message: `We couldn't reach Gemini. Try again in a moment.${detail}` };
  }
  if (err instanceof Error && err.message.trim() !== "") {
    return {
      code: "AI_FAILED",
      message: `Gemini couldn't complete this request. (${err.message.trim().replace(/\s+/g, " ").slice(0, 300)})`,
    };
  }
  return { code: "AI_FAILED", message: "Gemini couldn't complete this request. Try again." };
};

export const checkGeminiKey = async (
  apiKey: string,
): Promise<{ ok: true; syncedModels: GeminiSyncedModels } | { ok: false; problem: GeminiProblem }> => {
  const rawModels: { id: string; label: string; methods: string[] }[] = [];
  try {
    const gemini = new GoogleGenAI({ apiKey: apiKey, apiVersion: "v1beta" });
    const pager = await gemini.models.list({
      config: { pageSize: 100, abortSignal: AbortSignal.timeout(GEMINI_KEY_CHECK_TIMEOUT_MS) },
    });
    for await (const model of pager) {
      const rawName = typeof model.name === "string" ? model.name : "";
      const id = rawName.startsWith("models/") ? rawName.slice("models/".length) : rawName;
      if (id === "") {
        continue;
      }
      const label =
        typeof model.displayName === "string" && model.displayName.trim() !== ""
          ? model.displayName.trim()
          : id;
      const methods = Array.isArray(model.supportedActions)
        ? model.supportedActions
        : [];
      rawModels.push({ id: id, label: label, methods: methods });
    }
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI] Checking a Gemini key failed: ${detail}\n`);
    return { ok: false, problem: explainGeminiError(err, GEMINI_KEY_CHECK_TIMEOUT_MS) };
  }

  const seenChat = new Set<string>();
  const seenTts = new Set<string>();
  const seenStt = new Set<string>();
  const chatRaw: { id: string; label: string }[] = [];
  const ttsRaw: { id: string; label: string }[] = [];
  const sttRaw: { id: string; label: string }[] = [];

  for (const item of rawModels) {
    const id = item.id;
    const lower = id.toLowerCase();
    // Only models that support generateContent (or when API omits supportedActions, keep known gemini-*).
    const canGenerate = item.methods.length === 0 || item.methods.includes("generateContent");
    if (!canGenerate) {
      continue;
    }

    const isExcluded =
      /imagen|veo|lyria|embedding|aqa|bison|gecko|computer-use|robotics|deep-research|native-audio|image-generation|image-preview|-image\b|banana|learnlm|tuning|attribution|-live\b|-live-/i.test(
        lower,
      );
    if (isExcluded) {
      continue;
    }

    if (lower.includes("tts")) {
      if (!seenTts.has(id)) {
        seenTts.add(id);
        ttsRaw.push({ id: id, label: item.label });
      }
      continue;
    }

    if (lower.includes("transcribe")) {
      if (!seenStt.has(id)) {
        seenStt.add(id);
        sttRaw.push({ id: id, label: item.label });
      }
      continue;
    }

    if (lower.startsWith("gemini-") && !seenChat.has(id)) {
      seenChat.add(id);
      chatRaw.push({ id: id, label: item.label });
    }
  }

  // Pick lightweight default models dynamically from whatever Google returned for this key.
  const flashLiteChat = chatRaw.find((m) => /flash-lite/i.test(m.id));
  const flashChat = chatRaw.find((m) => /flash/i.test(m.id));
  const defaultChatId = flashLiteChat?.id ?? flashChat?.id ?? chatRaw[0]?.id ?? "";

  const flashLiteTts = ttsRaw.find((m) => /flash-lite/i.test(m.id));
  const defaultTtsId = flashLiteTts?.id ?? ttsRaw[0]?.id ?? "";

  // Dedicated transcribe models plus the default flash chat model (Gemini multimodal can transcribe audio too).
  if (defaultChatId !== "" && !seenStt.has(defaultChatId)) {
    const defaultChatEntry = chatRaw.find((m) => m.id === defaultChatId);
    if (defaultChatEntry !== undefined) {
      seenStt.add(defaultChatEntry.id);
      sttRaw.push({ id: defaultChatEntry.id, label: defaultChatEntry.label });
    }
  }

  const anyTranscribe = sttRaw.find((m) => /transcribe/i.test(m.id));
  const defaultSttId = anyTranscribe?.id ?? sttRaw[0]?.id ?? "";

  return {
    ok: true,
    syncedModels: {
      chat: chatRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultChatId })),
      tts: ttsRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultTtsId })),
      stt: sttRaw.map((m) => ({ id: m.id, label: m.label, isDefault: m.id === defaultSttId })),
    },
  };
};

export const streamGeminiAnswer = async (input: GeminiAnswerInput): Promise<GeminiAnswerResult> => {
  // Collapse consecutive same-role turns and strip any trailing unanswered user turn.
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

  const contents: Content[] = sanitizedHistory.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  }));
  const questionParts: Part[] = [];
  if (input.image !== null) {
    questionParts.push({ inlineData: { mimeType: input.image.mimeType, data: input.image.base64 } });
  }
  questionParts.push({ text: input.prompt });
  contents.push({ role: "user", parts: questionParts });

  let gotText = false;
  let finishReason: string | undefined;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let answeredBy = input.model;
  let promptBlocked = false;
  try {
    // Use v1beta everywhere so every model synced from v1beta models.list (including
    // *-latest aliases and preview models) works consistently.
    const gemini = new GoogleGenAI({ apiKey: input.apiKey, apiVersion: "v1beta" });
    const response = await gemini.models.generateContentStream({
      model: input.model,
      contents: contents,
      config: {
        systemInstruction: input.systemPrompt,
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
        abortSignal: input.signal,
      },
    });
    for await (const chunk of response) {
      if (chunk.promptFeedback?.blockReason !== undefined) {
        promptBlocked = true;
      }
      // Only the answer's text (not the model's thinking).
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (typeof part.text === "string" && part.text !== "" && part.thought !== true) {
          gotText = true;
          input.onText(part.text);
        }
      }
      const reason = chunk.candidates?.[0]?.finishReason;
      if (reason !== undefined) {
        finishReason = reason;
      }
      if (chunk.usageMetadata !== undefined) {
        inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
        outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
      }
      if (typeof chunk.modelVersion === "string" && chunk.modelVersion !== "") {
        answeredBy = chunk.modelVersion;
      }
    }
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI] Asking Gemini (${input.model}) failed: ${detail}\n`);
    throw err;
  }

  let ending: GeminiAnswerResult["ending"] = "complete";
  if (finishReason === "MAX_TOKENS") {
    ending = "cut_short";
  }
  if (!gotText && (promptBlocked || (finishReason !== undefined && finishReason !== "STOP" && finishReason !== "MAX_TOKENS"))) {
    ending = "refused";
  }
  return { ending: ending, model: answeredBy, inputTokens: inputTokens, outputTokens: outputTokens };
};

export type GeminiJsonInput = {
  apiKey: string;
  model: string;
  systemPrompt: string;
  prompt: string;
  images: { mimeType: string; base64: string }[];
  signal: AbortSignal;
};

export type GeminiJsonResult = {
  ending: "complete" | "cut_short" | "refused";
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export const generateGeminiJson = async (input: GeminiJsonInput): Promise<GeminiJsonResult> => {
  const parts: Part[] = [];
  for (const image of input.images) {
    parts.push({ inlineData: { mimeType: image.mimeType, data: image.base64 } });
  }
  parts.push({ text: input.prompt });

  let response;
  try {
    const gemini = new GoogleGenAI({ apiKey: input.apiKey, apiVersion: "v1beta" });
    response = await gemini.models.generateContent({
      model: input.model,
      contents: [{ role: "user", parts: parts }],
      config: {
        systemInstruction: input.systemPrompt,
        responseMimeType: "application/json",
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
        abortSignal: input.signal,
      },
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI] Generating JSON with Gemini (${input.model}) failed: ${detail}\n`);
    throw err;
  }

  let text = "";
  const candidate = response.candidates?.[0];
  const candidateParts = candidate?.content?.parts ?? [];
  for (const part of candidateParts) {
    if (typeof part.text === "string" && part.text !== "" && part.thought !== true) {
      text = text + part.text;
    }
  }
  const promptBlocked = response.promptFeedback?.blockReason !== undefined;
  const finishReason = candidate?.finishReason;
  let ending: GeminiJsonResult["ending"] = "complete";
  if (finishReason === "MAX_TOKENS") {
    ending = "cut_short";
  }
  if (text === "" && (promptBlocked || (finishReason !== undefined && finishReason !== "STOP" && finishReason !== "MAX_TOKENS"))) {
    ending = "refused";
  }
  const answeredBy =
    typeof response.modelVersion === "string" && response.modelVersion !== "" ? response.modelVersion : input.model;
  return {
    ending: ending,
    text: text,
    model: answeredBy,
    inputTokens: response.usageMetadata?.promptTokenCount ?? null,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
  };
};

// ===========================================================================
// Phase 6: Text-to-Speech and Speech-to-Text (v1beta API)
// ===========================================================================
export type GeminiTtsInput = {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  signal: AbortSignal;
};

export type GeminiTtsResult =
  | { outcome: "audio"; wavBuffer: Buffer; model: string }
  | { outcome: "empty" };

export const synthesizeGeminiSpeech = async (input: GeminiTtsInput): Promise<GeminiTtsResult> => {
  let response;
  try {
    // Gemini TTS speechConfig requires the v1beta endpoint.
    const gemini = new GoogleGenAI({ apiKey: input.apiKey, apiVersion: "v1beta" });
    response = await gemini.models.generateContent({
      model: input.model,
      contents: [
        {
          role: "user",
          parts: [{ text: input.text }],
        },
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: input.voice },
          },
        },
        abortSignal: input.signal,
      },
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI_TTS] Synthesizing speech with ${input.model} failed: ${detail}\n`);
    throw err;
  }

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  let audioData: string | null = null;
  let audioMime = "";
  for (const part of parts) {
    if (
      part.inlineData !== undefined &&
      typeof part.inlineData.data === "string" &&
      part.inlineData.data !== ""
    ) {
      audioData = part.inlineData.data;
      audioMime = (part.inlineData.mimeType ?? "").toLowerCase();
      break;
    }
  }
  if (audioData === null) {
    return { outcome: "empty" };
  }

  let wavBuffer: Buffer;
  const answeredBy =
    typeof response.modelVersion === "string" && response.modelVersion !== "" ? response.modelVersion : input.model;
  try {
    const raw = Buffer.from(audioData, "base64");

    // Some Gemini TTS models return ready-to-play audio/wav, while preview models return
    // raw 16-bit PCM (audio/l16; rate=24000; channels=1). Wrap raw PCM in a 44-byte WAV header.
    if (audioMime.includes("wav") || raw.subarray(0, 4).toString("ascii") === "RIFF") {
      wavBuffer = raw;
    } else {
      let sampleRate = 24000;
      let channels = 1;
      const rateMatch = /rate=(\d+)/i.exec(audioMime);
      if (rateMatch?.[1] !== undefined) {
        const parsedRate = Number(rateMatch[1]);
        if (Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000) {
          sampleRate = parsedRate;
        }
      }
      const chMatch = /channels=(\d+)/i.exec(audioMime);
      if (chMatch?.[1] !== undefined) {
        const parsedCh = Number(chMatch[1]);
        if (parsedCh === 1 || parsedCh === 2) {
          channels = parsedCh;
        }
      }

      const bitsPerSample = 16;
      const byteRate = sampleRate * channels * (bitsPerSample / 8);
      const blockAlign = channels * (bitsPerSample / 8);
      const header = Buffer.alloc(44);
      header.write("RIFF", 0, "ascii");
      header.writeUInt32LE(36 + raw.length, 4);
      header.write("WAVE", 8, "ascii");
      header.write("fmt ", 12, "ascii");
      header.writeUInt32LE(16, 16);
      header.writeUInt16LE(1, 20);
      header.writeUInt16LE(channels, 22);
      header.writeUInt32LE(sampleRate, 24);
      header.writeUInt32LE(byteRate, 28);
      header.writeUInt16LE(blockAlign, 32);
      header.writeUInt16LE(bitsPerSample, 34);
      header.write("data", 36, "ascii");
      header.writeUInt32LE(raw.length, 40);
      wavBuffer = Buffer.concat([header, raw]);
    }
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI_TTS] Decoding speech audio from ${input.model} failed: ${detail}\n`);
    throw err;
  }

  return { outcome: "audio", wavBuffer: wavBuffer, model: answeredBy };
};

export type GeminiSttInput = {
  apiKey: string;
  model: string;
  mimeType: string;
  base64: string;
  languageHint?: string | undefined;
  signal: AbortSignal;
};

export type GeminiSttResult = {
  text: string;
  model: string;
};

export const transcribeGeminiAudio = async (input: GeminiSttInput): Promise<GeminiSttResult> => {
  let prompt = "Transcribe this audio accurately with clear punctuation and paragraph breaks where appropriate. Output only the transcript text.";
  if (input.languageHint !== undefined && input.languageHint.trim() !== "") {
    prompt = `Transcribe this audio (spoken language hint: ${input.languageHint.trim()}) accurately with clear punctuation and paragraph breaks. Output only the transcript text.`;
  }

  let response;
  try {
    const gemini = new GoogleGenAI({ apiKey: input.apiKey, apiVersion: "v1beta" });
    response = await gemini.models.generateContent({
      model: input.model,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: input.mimeType, data: input.base64 } },
            { text: prompt },
          ],
        },
      ],
      config: {
        abortSignal: input.signal,
      },
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(input.apiKey, "[REDACTED]");
    process.stderr.write(`[LEARN_GEMINI_STT] Transcribing audio with ${input.model} failed: ${detail}\n`);
    throw err;
  }

  // Read text parts directly so dedicated transcription models don't log SDK non-text part warnings.
  let text = "";
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (typeof part.text === "string" && part.text !== "" && part.thought !== true) {
      text = text + part.text;
    }
  }
  const answeredBy =
    typeof response.modelVersion === "string" && response.modelVersion !== "" ? response.modelVersion : input.model;
  return { text: text.trim(), model: answeredBy };
};
