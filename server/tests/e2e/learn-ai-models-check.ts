// Run by hand to inspect the live filtered chat/TTS/STT models Learn syncs for your
// keys (LEARN_LIVE_TEST_GEMINI_KEY, LEARN_LIVE_TEST_CLAUDE_KEY, LEARN_LIVE_TEST_OPENAI_KEY
// in .env). Listing models is free for Gemini and OpenAI (Claude also runs a 16-token
// credit check).
//   NODE_ENV=development node --env-file=.env tests/e2e/learn-ai-models-check.ts
const ROOT = `${import.meta.dirname}/../..`;
const env = await import(`${ROOT}/src/config/env.ts`);
const providers = await import(`${ROOT}/src/features/learn/learn.ai.providers.ts`);

if (env.LEARN_AI_TEST_MODE) {
  console.log("NODE_ENV=test uses the offline test AI. Run with NODE_ENV=development.");
  process.exit(1);
}

const keys = {
  gemini: process.env["LEARN_LIVE_TEST_GEMINI_KEY"]?.trim() ?? "",
  claude: process.env["LEARN_LIVE_TEST_CLAUDE_KEY"]?.trim() ?? "",
  openai: process.env["LEARN_LIVE_TEST_OPENAI_KEY"]?.trim() ?? "",
};

for (const provider of ["gemini", "claude", "openai"] as const) {
  const key = keys[provider];
  if (key === "") {
    console.log(`\n== ${provider}: skipped (no LEARN_LIVE_TEST_${provider.toUpperCase()}_KEY in .env)`);
    continue;
  }
  const res = await providers.checkAiKey(provider, key);
  if (!res.ok) {
    console.log(`\n== ${provider}: FAILED (${res.problem.code}) ${res.problem.message}`);
    continue;
  }
  const { chat, tts, stt } = res.syncedModels;
  console.log(`\n== ${provider}: ${chat.length} chat, ${tts.length} TTS, ${stt.length} STT`);
  console.log("  chat:", chat.map((m) => (m.isDefault ? `${m.id} [default]` : m.id)).join(", ") || "none");
  if (tts.length > 0) console.log("  tts:", tts.map((m) => (m.isDefault ? `${m.id} [default]` : m.id)).join(", "));
  if (stt.length > 0) console.log("  stt:", stt.map((m) => (m.isDefault ? `${m.id} [default]` : m.id)).join(", "));
}
