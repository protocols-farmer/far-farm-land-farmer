// End-to-end verification for OpenAI BYOK, live model sync & refresh,
// mix-and-match providers (Claude reading + OpenAI TTS + Gemini STT),
// Claude retry after a failed turn, and Playwright UI (ModelPicker search,
// OpenAI key card, .mask-secret Show/Hide toggle, Refresh models, OpenAI audio).
// Run against API on :5055 (NODE_ENV=test) and Client on :3055.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const API = "http://localhost:5055/api/v1";
const WEB = "http://localhost:3055";
const PASSWORD = "Fe-admin-test-2026!x";
const USER = "feadmopenaia";
const STUDENT = "feadmopenaib";

let passed = 0;
let failed = 0;
const failures: string[] = [];

const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 700));
  }
};

const shows = (locator: any, timeout = 25000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

type Session = { cookie: string };
const call = async (s: Session | null, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {};
  if (s !== null) headers["cookie"] = s.cookie;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  let json: any = null;
  let buf: Buffer | null = null;
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  } else {
    buf = Buffer.from(await res.arrayBuffer());
  }
  return { status: res.status, json, buf, headers: res.headers };
};

const login = async (username: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return {
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  };
};

type AskEvent = { event: string; data: any };
const parseEvents = (text: string): AskEvent[] =>
  text
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? "";
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? "null";
      return { event, data: JSON.parse(data) };
    });

const ask = async (s: Session, chatId: string, text: string) => {
  const form = new FormData();
  form.append("text", text);
  const res = await fetch(`${API}/learn/ai/chats/${chatId}/messages`, {
    method: "POST",
    headers: { cookie: s.cookie },
    body: form,
  });
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.startsWith("text/event-stream")) {
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, events: [] as AskEvent[], answer: "", json };
  }
  const events = parseEvents(await res.text());
  const answer = events
    .filter((e) => e.event === "delta")
    .map((e) => e.data.text)
    .join("");
  return { status: res.status, events, answer, json: null };
};

const redis = new Redis(REDIS_URL);
const cleanup = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmopenai%'`);
  await pool.query(`DELETE FROM learn_classes WHERE owner_id IN (SELECT id FROM users WHERE username LIKE 'feadmopenai%')`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmopenai%'`);
  for (const row of users.rows) {
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${row.id}`)) await redis.del(k);
  }
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });

try {
  await cleanup();
  for (const name of [USER, STUDENT]) {
    const h = createHash("sha256").update(name).digest("hex");
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:login:account:${h}|*`)) await redis.del(k);
  }
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of [USER, STUDENT]) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), 'user')`,
      [`${name}@example.com`, name, `Test ${name}`, hash],
    );
  }

  const teacher = await login(USER);
  const student = await login(STUDENT);

  // -------------------------------------------------------------------------
  // 1. OpenAI key save, live model sync, and refresh endpoint
  // -------------------------------------------------------------------------
  console.log("\n1. OpenAI BYOK, synced models & refresh");
  const badOpenAi = await call(teacher, "PUT", "/learn/ai/keys/openai", { key: "test-wrong-openai" });
  check("wrong OpenAI key refused -> 422", badOpenAi.status === 422 && badOpenAi.json?.error?.reason === "AI_WRONG_KEY");

  const refreshMissing = await call(teacher, "POST", "/learn/ai/keys/openai/refresh");
  check("refreshing missing OpenAI key -> 404", refreshMissing.status === 404);

  const saveOpenAi = await call(teacher, "PUT", "/learn/ai/keys/openai", { key: "test-openai-key-O9p0" });
  const sOpenAi = saveOpenAi.json?.data?.settings;
  check(
    "OpenAI key saved with synced chat, TTS, and STT models",
    saveOpenAi.status === 200 &&
      sOpenAi?.provider === "openai" &&
      sOpenAi.providers.openai.hasKey === true &&
      sOpenAi.providers.openai.keyHint === "O9p0" &&
      typeof sOpenAi.providers.openai.modelsSyncedAt === "string" &&
      sOpenAi.providers.openai.models.some((m: any) => m.id === "gpt-5-mini" && m.isDefault) &&
      sOpenAi.audio.openaiTtsModels.some((m: any) => m.id === "gpt-4o-mini-tts") &&
      sOpenAi.audio.openaiSttModels.some((m: any) => m.id === "gpt-4o-mini-transcribe"),
    sOpenAi,
  );

  // Replace with test-refreshed-* key and verify refresh updates synced_models with new live model
  await call(teacher, "PUT", "/learn/ai/keys/openai", { key: "test-refreshed-openai-R1s2" });
  const refreshed = await call(teacher, "POST", "/learn/ai/keys/openai/refresh");
  check(
    "POST /learn/ai/keys/openai/refresh syncs newly discovered model (gpt-5-nano)",
    refreshed.status === 200 &&
      refreshed.json.data.settings.providers.openai.models.some((m: any) => m.id === "gpt-5-nano"),
    refreshed.json?.data?.settings?.providers?.openai?.models,
  );

  const setOpenAiModel = await call(teacher, "PATCH", "/learn/ai/settings", { openaiModel: "gpt-5-nano" });
  check(
    "live-synced model (gpt-5-nano) is accepted in PATCH /learn/ai/settings",
    setOpenAiModel.status === 200 && setOpenAiModel.json.data.settings.providers.openai.model === "gpt-5-nano",
  );

  // -------------------------------------------------------------------------
  // 2. OpenAI streaming chat + Homework AI suggest & grade
  // -------------------------------------------------------------------------
  console.log("\n2. OpenAI streaming chat & homework AI grading");
  const openAiChat = await call(teacher, "POST", "/learn/ai/chats", { provider: "openai", model: "gpt-5-nano" });
  const openAiChatId = openAiChat.json.data.chat.id as string;
  const openAiAsk = await ask(teacher, openAiChatId, "How does drip irrigation save water?");
  check(
    "OpenAI chat streams answer using live-synced model & member key",
    openAiAsk.status === 200 &&
      openAiAsk.answer.includes("from openai (gpt-5-nano), key …R1s2") &&
      openAiAsk.events.at(-1)?.event === "done",
    openAiAsk.answer,
  );

  // Create class & homework to test OpenAI AI suggest + AI grade
  const clsRes = await call(teacher, "POST", "/learn/classes", { name: "OpenAI Grading Class" });
  const classId = clsRes.json.data.class.id as string;
  await call(student, "POST", `/learn/classes/join/${clsRes.json.data.class.joinToken}`);

  const hwRes = await call(teacher, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Soil Quiz",
    questions: [{ kind: "short", prompt: "Why add compost to sandy soil?", points: 10 }],
  });
  const hwId = hwRes.json.data.homework.id as string;
  const qId = hwRes.json.data.homework.questions[0].id as string;

  const suggestRes = await call(teacher, "POST", `/learn/classes/${classId}/homeworks/${hwId}/ai/suggest-answer-sheet`, {
    provider: "openai",
    model: "gpt-5-nano",
  });
  check(
    "Homework AI suggest answer sheet works with OpenAI",
    suggestRes.status === 200 &&
      suggestRes.json.data.suggestion.provider === "openai" &&
      suggestRes.json.data.suggestion.model === "gpt-5-nano",
    suggestRes.json,
  );

  await call(teacher, "POST", `/learn/classes/${classId}/homeworks/${hwId}/publish`, {});
  await call(student, "POST", `/learn/classes/${classId}/homeworks/${hwId}/start`, {});
  await call(student, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qId}`, {
    answerText: "Compost holds water and nutrients in sandy soil.",
  });
  const subRes = await call(student, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submit`, {});
  const subId = subRes.json.data.submission.id as string;

  const gradeRes = await call(
    teacher,
    "POST",
    `/learn/classes/${classId}/homeworks/${hwId}/submissions/${subId}/ai-grade`,
    { provider: "openai", model: "gpt-5-nano" },
  );
  check(
    "Homework AI grade submission works with OpenAI",
    gradeRes.status === 200 &&
      gradeRes.json.data.submission.aiDraft?.provider === "openai" &&
      gradeRes.json.data.submission.aiDraft?.model === "gpt-5-nano",
    gradeRes.json?.data?.submission?.aiDraft,
  );

  // -------------------------------------------------------------------------
  // 3. Mix-and-match: Claude reading + OpenAI TTS + Gemini STT
  // -------------------------------------------------------------------------
  console.log("\n3. Mix-and-match providers (Claude reading + OpenAI TTS + Gemini STT)");
  await call(teacher, "PUT", "/learn/ai/keys/claude", { key: "test-claude-key-C1d2" });
  await call(teacher, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-key-G3h4" });

  const mixRes = await call(teacher, "PATCH", "/learn/ai/settings", {
    provider: "claude",
    ttsEngine: "openai",
    openaiTtsModel: "tts-1-hd",
    openaiTtsVoice: "nova",
    sttEngine: "gemini",
    sttModel: "gemini-3.5-transcribe",
  });
  check(
    "saved Claude for reading, OpenAI for TTS, Gemini for STT simultaneously",
    mixRes.status === 200 &&
      mixRes.json.data.settings.provider === "claude" &&
      mixRes.json.data.settings.audio.ttsEngine === "openai" &&
      mixRes.json.data.settings.audio.openaiTtsModel === "tts-1-hd" &&
      mixRes.json.data.settings.audio.openaiTtsVoice === "nova" &&
      mixRes.json.data.settings.audio.sttEngine === "gemini",
    mixRes.json?.data?.settings?.audio,
  );

  const openAiTts = await call(teacher, "POST", "/learn/audio/tts", {
    text: "Testing OpenAI speech synthesis.",
  });
  check(
    "POST /learn/audio/tts uses saved OpenAI engine, model & voice",
    openAiTts.status === 200 &&
      openAiTts.headers.get("x-learn-audio-provider") === "openai" &&
      openAiTts.headers.get("x-learn-audio-model") === "tts-1-hd" &&
      openAiTts.headers.get("x-learn-audio-voice") === "nova" &&
      openAiTts.buf !== null &&
      openAiTts.buf.subarray(0, 4).toString("ascii") === "RIFF",
  );

  const openAiSttForm = new FormData();
  openAiSttForm.append("audio", new Blob([openAiTts.buf!], { type: "audio/wav" }), "note.wav");
  openAiSttForm.append("engine", "openai");
  openAiSttForm.append("model", "gpt-4o-transcribe");
  const openAiStt = await call(teacher, "POST", "/learn/audio/stt", openAiSttForm);
  check(
    "POST /learn/audio/stt with explicit engine=openai works alongside Gemini default",
    openAiStt.status === 200 &&
      openAiStt.json.data.provider === "openai" &&
      openAiStt.json.data.model === "gpt-4o-transcribe",
    openAiStt.json,
  );

  // -------------------------------------------------------------------------
  // 4. Claude retry after failed turn (history sanitization)
  // -------------------------------------------------------------------------
  console.log("\n4. Claude consecutive-turn resilience after failed turn");
  const claudeChat = await call(teacher, "POST", "/learn/ai/chats", { provider: "claude" });
  const claudeChatId = claudeChat.json.data.chat.id as string;
  const failedTurn = await ask(teacher, claudeChatId, "Trigger failure [fail]");
  check("first Claude turn fails as expected", failedTurn.events.at(-1)?.event === "error");
  const retryTurn = await ask(teacher, claudeChatId, "Retry after failure");
  check(
    "retry after failed turn succeeds cleanly with sanitized alternating history",
    retryTurn.status === 200 &&
      retryTurn.events.at(-1)?.event === "done" &&
      retryTurn.answer.includes("Earlier messages: 0."),
    retryTurn.answer,
  );

  // -------------------------------------------------------------------------
  // 5. Playwright UI: OpenAI card, .mask-secret Show/Hide, Refresh models,
  //    searchable ModelPicker, OpenAI audio engine
  // -------------------------------------------------------------------------
  console.log("\n5. Browser UI checks");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const loginRes = await ctx.request.post(`${API}/auth/login`, { data: { identifier: USER, password: PASSWORD } });
  if (loginRes.status() !== 200) throw new Error("browser login failed");

  const page = await ctx.newPage();
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));

  await page.goto(`${WEB}/learn/settings`, { waitUntil: "load", timeout: 120000 });
  const openAiSection = page.getByRole("region", { name: "OpenAI key" });
  check("OpenAI key card shows saved hint & synced model counts", (await shows(openAiSection)) && (await shows(page.getByTestId("openai-models-synced"))));

  // Click Refresh models
  await openAiSection.getByRole("button", { name: "Refresh OpenAI models" }).click();
  check("Refresh models button succeeds with toast", await shows(page.getByText("OpenAI models refreshed.")));

  // Click Replace key -> check .mask-secret and Show/Hide toggle
  await openAiSection.getByRole("button", { name: "Replace key" }).click();
  const keyInput = openAiSection.getByLabel("Your OpenAI API key");
  const maskedBefore = ((await keyInput.getAttribute("class")) ?? "").includes("mask-secret");
  await openAiSection.getByRole("button", { name: "Show OpenAI key" }).click();
  const maskedAfterShow = ((await keyInput.getAttribute("class")) ?? "").includes("mask-secret");
  check("Show/Hide toggles .mask-secret on key input", maskedBefore && !maskedAfterShow);
  await openAiSection.getByRole("button", { name: "Cancel" }).click();

  // Searchable ModelPicker in Default OpenAI model
  const openAiPicker = page.getByRole("combobox", { name: "Default OpenAI model" });
  await openAiPicker.click();
  const searchBox = page.getByRole("textbox", { name: "Search models" });
  check("ModelPicker opens with search input", await shows(searchBox));
  await searchBox.fill("nano");
  check(
    "ModelPicker filters live to matching model",
    (await page.getByRole("option").count()) === 1 && (await shows(page.getByRole("option", { name: "GPT-5 Nano" }))),
  );
  await page.getByRole("option", { name: "GPT-5 Nano" }).click();

  // Audio settings shows OpenAI engine radio selected for TTS
  const ttsRadioGroup = page.getByRole("radiogroup", { name: "Read aloud (Text-to-Speech)" });
  check(
    "Audio settings shows OpenAI TTS engine active",
    (await ttsRadioGroup.getByRole("radio", { name: "OpenAI" }).getAttribute("aria-checked")) === "true",
  );

  // Ask AI page: grouped searchable ModelPicker across Gemini, Claude, OpenAI
  await page.goto(`${WEB}/learn/ai?chat=${openAiChatId}`, { waitUntil: "load", timeout: 120000 });
  const chatModelPicker = page.getByRole("combobox", { name: "Model" });
  check("Ask AI chat shows OpenAI model in picker", await shows(chatModelPicker.getByText("GPT-5 Nano")));
  await chatModelPicker.click();
  check(
    "Grouped ModelPicker shows all 3 providers (Gemini, Claude, OpenAI)",
    (await page.getByRole("group", { name: "Gemini" }).count()) === 1 &&
      (await page.getByRole("group", { name: "Claude" }).count()) === 1 &&
      (await page.getByRole("group", { name: "OpenAI" }).count()) === 1,
  );
  await page.getByRole("textbox", { name: "Search models" }).fill("haiku");
  check("Grouped ModelPicker search filters across providers", (await page.getByRole("option").count()) === 1);

  const relevantErrors = consoleErrors.filter((e) => !/Download the React DevTools|\[Fast Refresh\]|favicon/.test(e));
  check("Zero browser console or page errors", relevantErrors.length === 0, relevantErrors);

  console.log(`\nResult: ${passed}/${passed + failed} passed${failed > 0 ? ` (FAILED: ${failures.join(", ")})` : ""}`);
  if (failed > 0) process.exitCode = 1;
} catch (err) {
  check("crashed", false, String(err));
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser.close();
  await cleanup();
  try {
    await runLearnCleanup();
  } catch {
    // ignore
  }
  await redis.quit();
  await pool.end();
}
