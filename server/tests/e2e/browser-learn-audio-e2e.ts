// Browser test for Learn Audio (phase 6), clicking through end-to-end:
// Learn settings Audio card (Browser Free default -> Gemini disabled until key added ->
// save Gemini key -> switch TTS & STT to Gemini AI & persist across reload), Library
// Voice note dialog (upload real WAV -> Gemini STT transcript -> Save as note -> opens
// reader), Document Reader Listen bar (Gemini AI Generate & play -> real playable <audio>
// WAV + Browser Free toggle), AI tutor Listen button & Speak question mic button,
// Note editor Dictate button, 390px phone viewport check, and zero console/page errors.
// Client on :3055, API on :5055 (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055).
const ROOT = `${import.meta.dirname}/../..`;
const { writeFileSync, unlinkSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const USER = "feadmaudba";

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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500));
  }
};
const shows = (locator: any, timeout = 25000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

// Build a valid tiny WAV file on disk for Playwright file input upload
const makeWavFile = (filePath: string) => {
  const sampleRate = 24000;
  const numSamples = 2400;
  const pcm = Buffer.alloc(numSamples * 2);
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
  writeFileSync(filePath, Buffer.concat([header, pcm]));
};

const wavPath = join(tmpdir(), `ffl-voice-test-${Date.now()}.wav`);

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username = $1`, [USER]);
  try {
    unlinkSync(wavPath);
  } catch {
    // ignore
  }
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];

try {
  await cleanup();
  makeWavFile(wavPath);
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [`${USER}@example.com`, USER, "Audio Tester", hash],
  );

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const loginRes = await ctx.request.post(`${API}/auth/login`, {
    data: { identifier: USER, password: PASSWORD },
  });
  if (loginRes.status() !== 200) throw new Error(`login failed: ${loginRes.status()}`);

  // Create a shelf for the voice note
  await ctx.request.post(`${API}/learn/shelves`, { data: { name: "Field Audio Shelf" } });

  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

  // -------------------------------------------------------------------------
  // 1. Learn settings: Audio card (Browser Free default -> Gemini AI unlocked)
  // -------------------------------------------------------------------------
  console.log("\n1. Learn settings Audio card");
  await page.goto(`${WEB}/learn/settings`, { waitUntil: "load", timeout: 900000 });
  check("Audio settings card renders", await shows(page.getByText("Audio (Listen & Dictate)"), 180000));

  const ttsGroup = page.getByRole("radiogroup", { name: "Read aloud (Text-to-Speech)" });
  const sttGroup = page.getByRole("radiogroup", { name: "Voice notes & dictation (Speech-to-Text)" });
  check(
    "TTS & STT default to Browser (Free) and Gemini AI is disabled without a Gemini key",
    (await ttsGroup.getByRole("radio", { name: "Browser (Free)" }).getAttribute("aria-checked")) === "true" &&
      (await ttsGroup.getByRole("radio", { name: "Gemini AI" }).isDisabled()) &&
      (await sttGroup.getByRole("radio", { name: "Gemini AI" }).isDisabled()),
  );

  // Add Gemini key via UI
  await page.getByLabel("Your Gemini API key").fill("test-gemini-audio-ui-8888");
  await page.locator('section[aria-label="Gemini key"]').getByRole("button", { name: "Save key" }).click();
  check("Gemini key saved toast appears", await shows(page.getByText("Gemini key saved.")));

  // Switch both TTS & STT to Gemini AI
  await ttsGroup.getByRole("radio", { name: "Gemini AI" }).click();
  check("TTS switched to Gemini AI", await shows(page.getByText("Audio settings saved.").first()));
  await sttGroup.getByRole("radio", { name: "Gemini AI" }).click();

  await page.reload({ waitUntil: "load" });
  check(
    "Gemini AI audio settings persist across reload",
    (await ttsGroup.getByRole("radio", { name: "Gemini AI" }).getAttribute("aria-checked")) === "true" &&
      (await sttGroup.getByRole("radio", { name: "Gemini AI" }).getAttribute("aria-checked")) === "true",
  );

  // -------------------------------------------------------------------------
  // 2. Voice Note (STT audio upload -> Save as note)
  // -------------------------------------------------------------------------
  console.log("\n2. Voice note upload -> Gemini STT -> Save as note");
  await page.goto(`${WEB}/learn`, { waitUntil: "load", timeout: 900000 });
  check("Voice note button visible in Library", await shows(page.getByRole("button", { name: "Voice note" }), 120000));
  await page.getByRole("button", { name: "Voice note" }).click();
  const voiceDialog = page.getByRole("dialog", { name: "New voice note" });
  check("Voice note dialog opens", await shows(voiceDialog));

  await voiceDialog.locator("#voice-note-audio-file").setInputFiles(wavPath);
  check("Audio transcribed toast appears", await shows(page.getByText("Audio transcribed into note draft.")));
  const transcriptVal = await voiceDialog.locator("#voice-note-transcript").inputValue();
  check(
    "Transcript box populated with Gemini STT output",
    transcriptVal.includes("Compost improves soil moisture"),
    transcriptVal,
  );

  await voiceDialog.getByLabel("Note title").fill("My Compost Voice Note");
  await voiceDialog.getByRole("button", { name: "Save as note" }).click();
  await page.waitForURL(/\/learn\/doc\//, { timeout: 120000 });
  check(
    "Saved voice note opens in Document Reader with transcript text",
    await shows(page.getByRole("heading", { level: 1, name: "My Compost Voice Note" }), 120000) &&
      (await shows(page.getByText(/Compost improves soil moisture/).first())),
  );

  // -------------------------------------------------------------------------
  // 3. Document Reader Listen bar (Gemini WAV playback + cached replay + Browser Free switch)
  // -------------------------------------------------------------------------
  console.log("\n3. Document Reader Listen bar");
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  const listenBar = page.getByTestId("document-listen-bar");
  check("Listen bar opens", await shows(listenBar));
  await listenBar.getByRole("button", { name: "Generate & listen" }).click();
  const audioEl = listenBar.locator("audio");
  check("Gemini TTS renders playable <audio> element with WAV blob", await shows(audioEl));
  const audioSrc = await audioEl.getAttribute("src");
  check("Audio element has blob: URL", typeof audioSrc === "string" && audioSrc.startsWith("blob:"), audioSrc);
  check("Download WAV button visible", await shows(listenBar.getByRole("link", { name: "Download WAV audio" })));
  check(
    "After generation, Listen/Pause and Regenerate buttons replace Generate & listen",
    (await shows(listenBar.getByRole("button", { name: "Regenerate" }))) &&
      ((await shows(listenBar.getByRole("button", { name: "Listen" }), 2000)) ||
        (await shows(listenBar.getByRole("button", { name: "Pause" }), 2000))),
  );

  // Switch Listen engine to Browser (Free), then back to Gemini AI — cached audio stays ready
  await listenBar.getByRole("combobox", { name: "Listen engine" }).click();
  await page.getByRole("option", { name: "Browser (Free)" }).click();
  check("Switching to Browser (Free) shows Play button", await shows(listenBar.getByRole("button", { name: "Play" })));

  await listenBar.getByRole("combobox", { name: "Listen engine" }).click();
  await page.getByRole("option", { name: "Gemini AI" }).click();
  check(
    "Switching back to Gemini AI reuses cached audio with Listen + Regenerate",
    (await shows(listenBar.getByRole("button", { name: "Listen" }))) &&
      (await shows(listenBar.getByRole("button", { name: "Regenerate" }))),
  );

  // -------------------------------------------------------------------------
  // 4. AI Tutor audio controls (Speak question mic + Generate & listen on answer)
  // -------------------------------------------------------------------------
  console.log("\n4. AI Tutor mic & Listen on answer");
  await page.getByRole("button", { name: "Start a chat" }).click();
  check("Speak question mic button visible in AI composer", await shows(page.getByRole("button", { name: "Speak question" })));
  await page.getByLabel("Your question").fill("Summarize my voice note.");
  await page.getByRole("button", { name: "Send" }).click();
  const aiAnswer = page.getByTestId("ai-answer").first();
  check(
    "AI answer renders with Generate & listen button",
    (await shows(aiAnswer)) &&
      (await shows(aiAnswer.getByRole("button", { name: "Generate and listen to answer" }))),
  );

  // -------------------------------------------------------------------------
  // 5. Note editor Dictate button & phone viewport check
  // -------------------------------------------------------------------------
  console.log("\n5. Note editor Dictate button & phone viewport");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  check("Dictate button visible in Note editor", await shows(page.getByRole("button", { name: "Dictate" })));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${WEB}/learn/settings`, { waitUntil: "load" });
  await shows(page.getByText("Audio (Listen & Dictate)"));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("Audio settings fits 390px viewport without overflow", overflow <= 2, { overflow });

  check("Zero browser console or page errors", errors.length === 0, errors);

  console.log(`\nResult: ${passed}/${passed + failed} passed${failed > 0 ? ` (FAILED: ${failures.join(", ")})` : ""}`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await browser.close();
  await cleanup();
  await pool.end();
}
