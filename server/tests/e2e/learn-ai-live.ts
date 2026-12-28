// Live check, run by hand, of Learn's real AIs on your own keys (the app has none):
// for Gemini and Claude, each with a key in .env (LEARN_LIVE_TEST_GEMINI_KEY,
// LEARN_LIVE_TEST_CLAUDE_KEY; the server never reads these), it
//   1. checks the key the way Learn settings does when a member saves it,
//   2. checks that a wrong key is refused with a plain message,
//   3. asks one short question about a page, on the default model (or the model given),
//      and prints the answer, or the plain message a member would see.
// Costs a few tokens. Run from server/ with NODE_ENV=development (test mode uses the
// test AI):
//   NODE_ENV=development node --env-file=.env tests/e2e/learn-ai-live.ts
//   NODE_ENV=development node --env-file=.env tests/e2e/learn-ai-live.ts gemini-3.6-flash claude-sonnet-5-6
const ROOT = `${import.meta.dirname}/../..`;
const env = await import(`${ROOT}/src/config/env.ts`);
const providers = await import(`${ROOT}/src/features/learn/learn.ai.providers.ts`);

if (env.LEARN_AI_TEST_MODE) {
  console.log("NODE_ENV=test answers with the test AI. Run with NODE_ENV=development.");
  process.exit(1);
}
const keys = {
  gemini: process.env["LEARN_LIVE_TEST_GEMINI_KEY"]?.trim() ?? "",
  claude: process.env["LEARN_LIVE_TEST_CLAUDE_KEY"]?.trim() ?? "",
  openai: process.env["LEARN_LIVE_TEST_OPENAI_KEY"]?.trim() ?? "",
};
const wrongKeys = {
  gemini: ["AIza", "SyWrongKeyForTheLearnLiveCheck0000000"].join(""),
  claude: ["sk-ant-", "api03-wrong-key-for-the-learn-live-check"].join(""),
  openai: ["sk-proj-", "wrong-key-for-the-learn-live-check"].join(""),
};
const askedModels = process.argv.slice(2);
const prompt = `<context>
<document title="Soil basics" page="1">
Healthy soil holds water and feeds the crops. Compost adds organic matter every season.
</document>
</context>

Question: In one sentence, what does compost add? Say which page it comes from.`;

let failures = 0;
let tried = 0;
for (const provider of ["gemini", "claude", "openai"] as const) {
  const key = keys[provider];
  if (key === "") {
    console.log(`\n== ${provider}: skipped (no LEARN_LIVE_TEST_${provider.toUpperCase()}_KEY in .env)`);
    continue;
  }
  tried++;
  console.log(`\n== ${provider}`);
  const check = await providers.checkAiKey(provider, key);
  console.log(check.ok ? `key check: accepted (${check.syncedModels.chat.length} chat models)` : `key check: REFUSED (${check.problem.code}) "${check.problem.message}"`);
  if (!check.ok) {
    failures++;
    continue;
  }
  const wrong = await providers.checkAiKey(provider, wrongKeys[provider]);
  const wrongOk = !wrong.ok && wrong.problem.code === "AI_WRONG_KEY";
  console.log(wrongOk ? `wrong key: refused as expected, "${wrong.ok ? "" : wrong.problem.message}"` : `wrong key: UNEXPECTED ${JSON.stringify(wrong)}`);
  if (!wrongOk) failures++;

  const syncedChat = check.syncedModels.chat;
  const defaultModel = syncedChat.find((m) => m.isDefault)?.id ?? syncedChat[0]?.id ?? "";
  const model = askedModels.find((id) => syncedChat.some((m) => m.id === id)) ?? defaultModel;
  let text = "";
  const started = Date.now();
  try {
    const result = await providers.streamAiAnswer({
      provider,
      model,
      apiKey: key,
      history: [],
      prompt,
      image: null,
      signal: AbortSignal.timeout(120000),
      onText: (piece: string) => { text += piece; },
    });
    console.log(`answer (${result.model}), ${Date.now() - started} ms, ${result.inputTokens} in / ${result.outputTokens} out, ${result.ending}:`);
    console.log(text);
    if (text.trim() === "" || result.ending !== "complete") failures++;
  } catch (error) {
    failures++;
    const problem = providers.explainAiError(provider, error);
    console.log(`answer (${model}) FAILED after ${Date.now() - started} ms. A member would see (${problem.code}): "${problem.message}"`);
  }
}
if (tried === 0) console.log("\nNo LEARN_LIVE_TEST_*_KEY in .env: nothing was tried.");
else console.log(failures === 0 ? `\nAll checks passed for ${tried} AI(s).` : `\n${failures} check(s) failed.`);
