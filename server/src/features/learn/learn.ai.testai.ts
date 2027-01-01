// src/features/learn/learn.ai.testai.ts
//
// The built-in test AI, used instead of Gemini and Claude when NODE_ENV=test (no
// network, no real keys), like emails are printed instead of sent. It says what it was
// given (the question, the pages, a selection, a picture, how many earlier messages, the
// model), so the tests can check what the AI would read.
// Keys: any key works except ones starting with "test-wrong" (refused as a wrong key) or
// "test-nocredit" (refused as an account without credit).
// Questions: "[slow]" answers slowly (for stopping), "[fail]" fails after the first
// words, "[busy]" fails at once as a busy AI, "[decline]" declines.

import { inspect } from "node:util";
import type { LearnAiModelOption, LearnAiProvider, LearnAiSyncedModels } from "./learn.types.ts";

// Offline test fixtures returned ONLY when checkTestKey() runs under NODE_ENV=test.
// Production & development never use these — they always sync live from the provider's Models API.
export const TEST_GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const TEST_CLAUDE_DEFAULT_MODEL = "claude-haiku-5-5";

const TEST_GEMINI_CHAT: readonly LearnAiModelOption[] = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", isDefault: true },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite", isDefault: false },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", isDefault: false },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", isDefault: false },
  { id: "gemini-3.7-flash", label: "Gemini 3.7 Flash", isDefault: false },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", isDefault: false },
  { id: "gemini-4-helium", label: "Gemini 4 Helium", isDefault: false },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", isDefault: false },
];

const TEST_GEMINI_TTS: readonly LearnAiModelOption[] = [
  { id: "gemini-3.8-flash-lite-tts", label: "Gemini 3.8 Flash Lite TTS", isDefault: true },
  { id: "gemini-3.8-flash-tts", label: "Gemini 3.8 Flash TTS", isDefault: false },
  { id: "gemini-3.1-flash-tts-preview", label: "Gemini 3.1 Flash TTS Preview", isDefault: false },
];

const TEST_GEMINI_STT: readonly LearnAiModelOption[] = [
  { id: "gemini-3.5-transcribe", label: "Gemini 3.5 Transcribe", isDefault: true },
  { id: "gemini-transcribe-1", label: "Gemini Transcribe 1", isDefault: false },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", isDefault: false },
];

const TEST_CLAUDE_CHAT: readonly LearnAiModelOption[] = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", isDefault: true },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", isDefault: false },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", isDefault: false },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", isDefault: false },
];

const TEST_OPENAI_CHAT: readonly LearnAiModelOption[] = [
  { id: "gpt-5-mini", label: "GPT-5 Mini", isDefault: true },
  { id: "gpt-5", label: "GPT-5", isDefault: false },
  { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", isDefault: false },
  { id: "gpt-4o-mini", label: "GPT-4o Mini", isDefault: false },
  { id: "o4-mini", label: "o4-mini", isDefault: false },
];

const TEST_OPENAI_TTS: readonly LearnAiModelOption[] = [
  { id: "gpt-4o-mini-tts", label: "GPT-4o Mini TTS", isDefault: true },
  { id: "tts-1", label: "TTS-1", isDefault: false },
  { id: "tts-1-hd", label: "TTS-1 HD", isDefault: false },
];

const TEST_OPENAI_STT: readonly LearnAiModelOption[] = [
  { id: "gpt-4o-mini-transcribe", label: "GPT-4o Mini Transcribe", isDefault: true },
  { id: "gpt-4o-transcribe", label: "GPT-4o Transcribe", isDefault: false },
  { id: "whisper-1", label: "Whisper 1", isDefault: false },
];

export type TestAiProblem = { code: string; message: string };

export class TestAiError extends Error {
  readonly problem: TestAiProblem;
  constructor(problem: TestAiProblem) {
    super(problem.message);
    this.problem = problem;
  }
}

export const checkTestKey = (
  provider: LearnAiProvider,
  apiKey: string,
): { ok: true; syncedModels: LearnAiSyncedModels } | { ok: false; problem: TestAiProblem } => {
  if (apiKey.startsWith("test-wrong")) {
    return { ok: false, problem: { code: "AI_WRONG_KEY", message: "The test AI says this key isn't valid." } };
  }
  if (apiKey.startsWith("test-nocredit")) {
    return { ok: false, problem: { code: "AI_NO_CREDIT", message: "The test AI says this account has no credit." } };
  }
  const withExtra = apiKey.startsWith("test-refreshed");
  if (provider === "gemini") {
    const chat = [...TEST_GEMINI_CHAT];
    if (withExtra) {
      chat.push({ id: "gemini-4-helium-live", label: "Gemini 4 Helium Live", isDefault: false });
    }
    return {
      ok: true,
      syncedModels: {
        chat: chat,
        tts: [...TEST_GEMINI_TTS],
        stt: [...TEST_GEMINI_STT],
      },
    };
  }
  if (provider === "claude") {
    const chat = [...TEST_CLAUDE_CHAT];
    if (withExtra) {
      chat.push({ id: "claude-sonnet-5-7", label: "Claude Sonnet 5.7", isDefault: false });
    }
    return {
      ok: true,
      syncedModels: {
        chat: chat,
        tts: [],
        stt: [],
      },
    };
  }
  const chat = [...TEST_OPENAI_CHAT];
  if (withExtra) {
    chat.push({ id: "gpt-5-nano", label: "GPT-5 Nano", isDefault: false });
  }
  return {
    ok: true,
    syncedModels: {
      chat: chat,
      tts: [...TEST_OPENAI_TTS],
      stt: [...TEST_OPENAI_STT],
    },
  };
};

export const explainTestError = (err: unknown): TestAiProblem => {
  if (err instanceof TestAiError) {
    return err.problem;
  }
  return { code: "AI_FAILED", message: "The test AI couldn't answer this question. Try again." };
};

export const streamTestAnswer = async (input: {
  provider: string;
  model: string;
  apiKey: string;
  history: { role: "user" | "assistant"; content: string }[];
  prompt: string;
  image: { mimeType: string; base64: string } | null;
  signal: AbortSignal;
  onText: (text: string) => void;
}): Promise<{ ending: "complete" | "cut_short" | "refused"; model: string; inputTokens: number | null; outputTokens: number | null }> => {
  const questionStart = input.prompt.lastIndexOf("Question: ");
  const question = questionStart === -1 ? input.prompt : input.prompt.slice(questionStart + "Question: ".length);
  if (question.includes("[decline]")) {
    return { ending: "refused", model: input.model, inputTokens: 10, outputTokens: 0 };
  }
  if (question.includes("[busy]")) {
    throw new TestAiError({ code: "AI_BUSY", message: "The test AI is busy right now. Try again in a moment." });
  }
  const pages = [...input.prompt.matchAll(/<document title="([^"]*)" page="(\d+)">/g)].map(
    (match) => `${match[1]} p${match[2]}`,
  );
  const selection = /<selection[^>]*>\n([\s\S]*?)\n<\/selection>/.exec(input.prompt)?.[1];
  const appCtxMatch = /<app_context>([\s\S]*?)<\/app_context>/.exec(input.prompt);
  let appCtxLine: string | null = null;
  if (appCtxMatch !== null) {
    const body = appCtxMatch[1] ?? "";
    const hasGuide = body.includes("Far Farm Land features");
    const shelfCount = [...body.matchAll(/\[shelf:/g)].length;
    const classCount = [...body.matchAll(/\[class:/g)].length;
    const hwCount = [...body.matchAll(/\[homework:/g)].length;
    const postCount = [...body.matchAll(/\[post:/g)].length;
    const oppCount = [...body.matchAll(/\[opportunity:/g)].length;
    const updateCount = [...body.matchAll(/\[update:/g)].length;
    appCtxLine = `App context: yes (guide=${hasGuide}, shelves=${shelfCount}, classes=${classCount}, homework=${hwCount}, posts=${postCount}, opportunities=${oppCount}, updates=${updateCount}).`;
  }
  const lines = [
    `**Test answer** from ${input.provider} (${input.model}), key …${input.apiKey.slice(-4)}.`,
    "",
    `You asked: ${question}`,
    "",
    `Pages read: ${pages.length === 0 ? "none" : pages.join("; ")}.`,
    `Selection: ${selection ?? "none"}.`,
    `Picture: ${input.image === null ? "no" : `yes (${input.image.mimeType})`}.`,
    `Earlier messages: ${input.history.length}.`,
    ...(appCtxLine !== null ? [appCtxLine] : []),
    "",
    "- First point",
    "- Second point",
  ];
  const answer = lines.join("\n");
  const slow = question.includes("[slow]");
  const pieceLength = slow ? 4 : 24;
  const pause = slow ? 250 : 5;
  for (let start = 0; start < answer.length; start = start + pieceLength) {
    if (input.signal.aborted) {
      throw new Error("The test answer was stopped.");
    }
    input.onText(answer.slice(start, start + pieceLength));
    if (start === 0 && question.includes("[fail]")) {
      throw new Error("The test AI failed on purpose.");
    }
    try {
      await new Promise((resolve) => setTimeout(resolve, pause));
    } catch (err) {
      process.stderr.write(`[LEARN_TEST_AI] Pausing test AI stream failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }
  return { ending: "complete", model: input.model, inputTokens: input.prompt.length, outputTokens: answer.length };
};

export const generateTestJson = async (input: {
  provider: string;
  model: string;
  apiKey: string;
  systemPrompt: string;
  prompt: string;
  images: { mimeType: string; base64: string }[];
  signal: AbortSignal;
}): Promise<{
  ending: "complete" | "cut_short" | "refused";
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}> => {
  if (input.signal.aborted) {
    throw new Error("The test JSON request was stopped.");
  }
  if (input.prompt.includes("[decline]")) {
    return { ending: "refused", text: "", model: input.model, inputTokens: 10, outputTokens: 0 };
  }
  if (input.prompt.includes("[busy]")) {
    throw new TestAiError({ code: "AI_BUSY", message: "The test AI is busy right now. Try again in a moment." });
  }
  if (input.prompt.includes("[fail]")) {
    throw new Error("The test AI failed on purpose.");
  }

  // Parse <task>suggest_answer_sheet</task> vs <task>grade_submission</task>
  const taskMatch = /<task>([^<]+)<\/task>/.exec(input.prompt);
  const task = taskMatch?.[1] ?? "";

  const refDocs = [...new Set([...input.prompt.matchAll(/<reference_doc title="([^"]*)"[^>]*>/g)].map((m) => m[1] ?? ""))];
  const privDocs = [...new Set([...input.prompt.matchAll(/<private_reference_file name="([^"]*)"[^>]*>/g)].map((m) => m[1] ?? ""))];

  if (task === "extract_questions") {
    const srcMatch = /<source_document name="([^"]*)">([\s\S]*?)<\/source_document>/.exec(input.prompt);
    const srcName = srcMatch?.[1] ?? "document";
    const srcText = (srcMatch?.[2] ?? "").trim();
    if (srcText.includes("[empty_questions]")) {
      const emptyJson = JSON.stringify({ title: "", instructions: "", questions: [] });
      return {
        ending: "complete",
        text: emptyJson,
        model: input.model,
        inputTokens: input.prompt.length,
        outputTokens: emptyJson.length,
      };
    }
    const payload = {
      title: `Imported from ${srcName}`,
      instructions: "Answer all questions carefully. Show code examples where requested.",
      timeLimitMinutes: 90,
      questions: [
        {
          kind: "mcq",
          prompt: "Which keyword declares a constant variable in JavaScript?",
          points: 1,
          options: ["var", "let", "const", "static"],
          allowMultiple: false,
          correctOptionIndices: [2],
        },
        {
          kind: "mcq",
          prompt: "Select all valid React Hooks:",
          points: 2,
          options: ["useState", "useEffect", "useComponent", "useRef"],
          allowMultiple: true,
          correctOptionIndices: [0, 1, 3],
        },
        {
          kind: "short",
          prompt: "Write a TypeScript variable declaration for `age` storing only numbers.",
          points: 2,
        },
        {
          kind: "long",
          prompt: "Explain asynchronous JavaScript using `async/await` with an example.",
          points: 5,
        },
        {
          kind: "file",
          prompt: "Upload your TypeScript solution files (`app.ts` and `types.ts`).",
          points: 3,
          maxFiles: 2,
        },
      ],
    };
    const jsonText = JSON.stringify(payload);
    return {
      ending: "complete",
      text: jsonText,
      model: input.model,
      inputTokens: input.prompt.length,
      outputTokens: jsonText.length,
    };
  }

  if (task === "suggest_answer_sheet") {
    const questionMatches = [
      ...input.prompt.matchAll(
        /<question id="([^"]*)" position="(\d+)" kind="([^"]*)" points="([0-9]+(?:\.[0-9]+)?)">([\s\S]*?)<\/question>/g,
      ),
    ];
    const rubrics: { questionId: string; modelAnswer: string; gradingCriteria: string }[] = [];
    for (const match of questionMatches) {
      const qId = match[1] ?? "";
      const pos = match[2] ?? "1";
      const kind = match[3] ?? "short";
      const pts = match[4] ?? "1";
      let sourceNote = "";
      if (privDocs.length > 0) {
        sourceNote = ` (using private doc: ${privDocs.join(", ")})`;
      } else if (refDocs.length > 0) {
        sourceNote = ` (using class doc: ${refDocs.join(", ")})`;
      }
      rubrics.push({
        questionId: qId,
        modelAnswer: `Suggested model answer for Q${pos} (${kind}).`,
        gradingCriteria:
          kind === "mcq"
            ? ""
            : `Award up to ${pts} pts for a clear, accurate response covering key concepts${sourceNote}.`,
      });
    }
    const payload = {
      gradingNotes: `Test AI (${input.provider}/${input.model}) grading guide. Class docs: ${refDocs.length > 0 ? refDocs.join(", ") : "none"}. Private docs: ${privDocs.length > 0 ? privDocs.join(", ") : "none"}.`,
      rubrics: rubrics,
    };
    const jsonText = JSON.stringify(payload);
    return { ending: "complete", text: jsonText, model: input.model, inputTokens: input.prompt.length, outputTokens: jsonText.length };
  }

  if (task === "grade_submission") {
    const itemMatches = [
      ...input.prompt.matchAll(
        /<item question_id="([^"]*)" position="(\d+)" kind="([^"]*)" points="([0-9]+(?:\.[0-9]+)?)">([\s\S]*?)<\/item>/g,
      ),
    ];
    const grades: { questionId: string; pointsAwarded: number; feedback: string; needsReview: boolean }[] = [];
    for (const match of itemMatches) {
      const qId = match[1] ?? "";
      const pos = match[2] ?? "1";
      const kind = match[3] ?? "short";
      const maxPts = Number(match[4] ?? "1");
      const body = match[5] ?? "";
      const answerMatch = /<student_answer>([\s\S]*?)<\/student_answer>/.exec(body);
      const answerText = (answerMatch?.[1] ?? "").trim();
      const unreadable = body.includes("<file_status>unreadable</file_status>");
      const hasImage =
        body.includes("<file_status>image_attached</file_status>") ||
        body.includes("<file_status>mixed_files</file_status>");

      if (unreadable) {
        grades.push({
          questionId: qId,
          pointsAwarded: 0,
          feedback: "Uploaded file had no readable text — please review manually.",
          needsReview: true,
        });
      } else if (hasImage) {
        grades.push({
          questionId: qId,
          pointsAwarded: maxPts,
          feedback: `Reviewed attached image (${input.images.length} image(s) sent) for Q${pos}. Good work.`,
          needsReview: false,
        });
      } else if (answerText === "" || answerText === "(no answer)") {
        grades.push({
          questionId: qId,
          pointsAwarded: 0,
          feedback: "No answer submitted.",
          needsReview: false,
        });
      } else {
        const lower = answerText.toLowerCase();
        let awarded = maxPts;
        if (lower.includes("[partial_quarter]")) {
          awarded = Math.round(maxPts * 25) / 100;
        } else if (lower.includes("[partial_half]")) {
          awarded = Math.round(maxPts * 50) / 100;
        } else if (lower.includes("partial")) {
          awarded = Math.max(0, Math.floor(maxPts / 2));
        }
        grades.push({
          questionId: qId,
          pointsAwarded: awarded,
          feedback: `AI (${input.provider}/${input.model}) graded Q${pos} (${kind}): clear response matching rubric.`,
          needsReview: false,
        });
      }
    }
    const payload = {
      overallFeedback: `AI draft feedback from ${input.provider} (${input.model}). Refs: ${refDocs.length} class, ${privDocs.length} private.`,
      grades: grades,
    };
    const jsonText = JSON.stringify(payload);
    return { ending: "complete", text: jsonText, model: input.model, inputTokens: input.prompt.length, outputTokens: jsonText.length };
  }

  const fallback = JSON.stringify({ ok: true });
  return { ending: "complete", text: fallback, model: input.model, inputTokens: input.prompt.length, outputTokens: fallback.length };
};

export const synthesizeTestSpeech = async (input: {
  model: string;
  voice: string;
  text: string;
  signal: AbortSignal;
}): Promise<{ outcome: "audio"; wavBuffer: Buffer; model: string } | { outcome: "empty" }> => {
  if (input.signal.aborted) {
    throw new Error("The test TTS request was stopped.");
  }
  if (input.text.includes("[busy]")) {
    throw new TestAiError({ code: "AI_BUSY", message: "The test AI is busy right now. Try again in a moment." });
  }
  if (input.text.includes("[fail]")) {
    throw new Error("The test TTS failed on purpose.");
  }
  if (input.text.includes("[empty]")) {
    return { outcome: "empty" };
  }

  // Build a real, valid, playable 0.25 s 16-bit mono 24 kHz WAV file with a gentle tone
  // so <audio> elements in Playwright Chrome decode and play it without error.
  const sampleRate = 24000;
  const numSamples = 6000;
  const pcm = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 2000);
    pcm.writeInt16LE(sample, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);

  return { outcome: "audio", wavBuffer: Buffer.concat([header, pcm]), model: input.model };
};

export const transcribeTestAudio = async (input: {
  model: string;
  mimeType: string;
  byteLength: number;
  languageHint?: string | undefined;
  signal: AbortSignal;
}): Promise<{ text: string; model: string }> => {
  if (input.signal.aborted) {
    throw new Error("The test STT request was stopped.");
  }
  if (input.languageHint?.includes("[busy]")) {
    throw new TestAiError({ code: "AI_BUSY", message: "The test AI is busy right now. Try again in a moment." });
  }
  if (input.languageHint?.includes("[fail]")) {
    throw new Error("The test STT failed on purpose.");
  }
  const langSuffix =
    input.languageHint !== undefined && input.languageHint.trim() !== ""
      ? ` [lang: ${input.languageHint.trim()}]`
      : "";
  return {
    text: `Test transcript (${input.model}, ${input.mimeType}, ${input.byteLength} bytes)${langSuffix}: Compost improves soil moisture and microbial life.`,
    model: input.model,
  };
};
