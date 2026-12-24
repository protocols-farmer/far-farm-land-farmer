// Run by hand when Google or Anthropic release or retire models: compares Learn's model
// lists (src/features/learn/gemini/gemini.models.ts, .../claude/claude.models.ts) with
// the models each provider lists for your key (LEARN_LIVE_TEST_GEMINI_KEY,
// LEARN_LIVE_TEST_CLAUDE_KEY in .env), and prints what's new and what's gone. Listing
// models is free. Then edit those two files by hand.
//   node --env-file=.env tests/e2e/learn-ai-models-check.ts
import { GoogleGenAI } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
const ROOT = `${import.meta.dirname}/../..`;
const { GEMINI_MODELS } = await import(`${ROOT}/src/features/learn/gemini/gemini.models.ts`);
const { CLAUDE_MODELS } = await import(`${ROOT}/src/features/learn/claude/claude.models.ts`);

const report = (name: string, ours: string[], theirs: string[], fits: (id: string) => boolean): void => {
  const fitting = theirs.filter(fits);
  const added = fitting.filter((id) => !ours.includes(id));
  const gone = ours.filter((id) => !theirs.includes(id));
  console.log(`\n== ${name}: ${ours.length} in our list, ${fitting.length} text models offered to this key`);
  console.log(added.length === 0 ? "new: none" : `new (not in our list): ${added.join(", ")}`);
  console.log(gone.length === 0 ? "gone: none" : `gone (in our list, no longer offered): ${gone.join(", ")}`);
};

const geminiKey = process.env["LEARN_LIVE_TEST_GEMINI_KEY"]?.trim() ?? "";
if (geminiKey === "") {
  console.log("\n== Gemini: skipped (no LEARN_LIVE_TEST_GEMINI_KEY)");
} else {
  const gemini = new GoogleGenAI({ apiKey: geminiKey });
  const theirs: string[] = [];
  for await (const model of await gemini.models.list({ config: { pageSize: 200 } })) {
    if ((model.supportedActions ?? []).includes("generateContent") && typeof model.name === "string") {
      theirs.push(model.name.replace(/^models\//, ""));
    }
  }
  // Text chat models: not image, music, speech, embedding, agent or research models.
  const fits = (id: string): boolean =>
    /^gemini-/.test(id) && !/image|banana|tts|audio|live|embedding|omni|robotics|computer/.test(id);
  report("Gemini", GEMINI_MODELS.map((m: { id: string }) => m.id), theirs, fits);
}

const claudeKey = process.env["LEARN_LIVE_TEST_CLAUDE_KEY"]?.trim() ?? "";
if (claudeKey === "") {
  console.log("\n== Claude: skipped (no LEARN_LIVE_TEST_CLAUDE_KEY)");
} else {
  const claude = new Anthropic({ apiKey: claudeKey });
  const theirs: string[] = [];
  for await (const model of claude.models.list()) {
    theirs.push(model.id);
  }
  // Every Claude model is a text model; only the current generation fits the list.
  const fits = (id: string): boolean => /^claude-(haiku|sonnet|opus|fable)-5/.test(id);
  report("Claude", CLAUDE_MODELS.map((m: { id: string }) => m.id), theirs, fits);
}
