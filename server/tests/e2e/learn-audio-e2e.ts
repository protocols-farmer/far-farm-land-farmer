// Learn Audio end-to-end (phase 6): audio settings defaults (browser free), BYOK Gemini
// guards (including Claude-only users), saving/persisting TTS & STT models & voices,
// fallback to browser on key removal, POST /learn/audio/tts (WAV output, headers, errors),
// POST /learn/audio/stt (WAV/WebM upload, language hint, spoofed non-audio rejection),
// and GET /learn/documents/:id/pages/:pageNumber access control (personal + class docs).
// Run against API on :5055 with NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const { readFileSync } = await import("node:fs");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const FIXTURES = `${import.meta.dirname}/fixtures`;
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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 800));
  }
};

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
  const ct = res.headers.get("content-type") ?? "";
  let buf: Buffer | null = null;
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

const NAMES = ["feadmauda", "feadmaudb", "feadmaudc"];
const redis = new Redis(REDIS_URL);

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmaud%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmaud%'`);
  for (const row of users.rows) {
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${row.id}`)) await redis.del(k);
  }
};

try {
  await cleanupData();
  for (const name of NAMES) {
    const h = createHash("sha256").update(name).digest("hex");
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:login:account:${h}|*`)) await redis.del(k);
  }
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of NAMES) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), 'user')`,
      [`${name}@example.com`, name, name, hash],
    );
  }

  const alice = await login("feadmauda");
  const bob = await login("feadmaudb");
  const eve = await login("feadmaudc");

  // -------------------------------------------------------------------------
  // 1. Default audio settings & BYOK Gemini guards
  // -------------------------------------------------------------------------
  console.log("\n1. Default audio settings & BYOK Gemini guards");
  const s0 = await call(alice, "GET", "/learn/ai/settings");
  const audio0 = s0.json?.data?.settings?.audio;
  check(
    "defaults to browser TTS/STT with zero hardcoded models or voices before keys are added",
    s0.status === 200 &&
      audio0?.ttsEngine === "browser" &&
      audio0?.sttEngine === "browser" &&
      audio0?.ttsModel === null &&
      audio0?.sttModel === null &&
      audio0?.ttsModels?.length === 0 &&
      audio0?.ttsVoices?.length === 0 &&
      audio0?.sttModels?.length === 0 &&
      audio0?.openaiTtsModel === null &&
      audio0?.openaiSttModel === null &&
      audio0?.openaiTtsModels?.length === 0 &&
      audio0?.openaiTtsVoices?.length === 0 &&
      audio0?.openaiSttModels?.length === 0,
    audio0,
  );

  // Even with a Claude key, Gemini TTS/STT cannot be enabled
  await call(alice, "PUT", "/learn/ai/keys/claude", { key: "test-claude-only-1111" });
  const gemTtsWithoutKey = await call(alice, "PATCH", "/learn/ai/settings", { ttsEngine: "gemini" });
  check("setting ttsEngine=gemini without Gemini key -> 409 AI_NO_KEY", gemTtsWithoutKey.status === 409 && gemTtsWithoutKey.json?.error?.code === "AI_NO_KEY");
  const gemSttWithoutKey = await call(alice, "PATCH", "/learn/ai/settings", { sttEngine: "gemini" });
  check("setting sttEngine=gemini without Gemini key -> 409 AI_NO_KEY", gemSttWithoutKey.status === 409 && gemSttWithoutKey.json?.error?.code === "AI_NO_KEY");

  const ttsNoKey = await call(alice, "POST", "/learn/audio/tts", { text: "Hello farmer" });
  check("POST /learn/audio/tts without Gemini key -> 409 AI_NO_KEY", ttsNoKey.status === 409 && ttsNoKey.json?.error?.code === "AI_NO_KEY");

  const dummyForm = new FormData();
  dummyForm.append("audio", new Blob([Buffer.from("RIFF....WAVE")], { type: "audio/wav" }), "clip.wav");
  const sttNoKey = await call(alice, "POST", "/learn/audio/stt", dummyForm);
  check("POST /learn/audio/stt without Gemini key -> 409 AI_NO_KEY", sttNoKey.status === 409 && sttNoKey.json?.error?.code === "AI_NO_KEY");

  // -------------------------------------------------------------------------
  // 2. Saving Gemini key, audio settings & key-removal fallback
  // -------------------------------------------------------------------------
  console.log("\n2. Audio settings persistence & key-removal fallback");
  const savedGem = await call(alice, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-audio-2222" });
  const gemAudio = savedGem.json?.data?.settings?.audio;
  check(
    "saving Gemini key syncs Gemini TTS/STT models and unlocks Gemini voices",
    savedGem.status === 200 &&
      gemAudio?.ttsModel === "gemini-3.8-flash-lite-tts" &&
      gemAudio?.ttsVoice === "Kore" &&
      gemAudio?.sttModel === "gemini-3.5-transcribe" &&
      gemAudio?.ttsModels?.length >= 3 &&
      gemAudio?.ttsVoices?.length >= 6 &&
      gemAudio?.sttModels?.length >= 2,
    gemAudio,
  );

  const badVoice = await call(alice, "PATCH", "/learn/ai/settings", { ttsVoice: "NotARealVoice" });
  check("unknown ttsVoice -> 400 AI_UNKNOWN_VOICE", badVoice.status === 400 && badVoice.json?.error?.code === "AI_UNKNOWN_VOICE");
  const badTtsModel = await call(alice, "PATCH", "/learn/ai/settings", { ttsModel: "fake-tts" });
  check("unknown ttsModel -> 400 AI_UNKNOWN_MODEL", badTtsModel.status === 400 && badTtsModel.json?.error?.code === "AI_UNKNOWN_MODEL");
  const badSttModel = await call(alice, "PATCH", "/learn/ai/settings", { sttModel: "fake-stt" });
  check("unknown sttModel -> 400 AI_UNKNOWN_MODEL", badSttModel.status === 400 && badSttModel.json?.error?.code === "AI_UNKNOWN_MODEL");

  const savedAudio = await call(alice, "PATCH", "/learn/ai/settings", {
    ttsEngine: "gemini",
    ttsModel: "gemini-3.8-flash-tts",
    ttsVoice: "Aoede",
    sttEngine: "gemini",
    sttModel: "gemini-transcribe-1",
  });
  check(
    "updating audio preferences persists all 5 fields",
    savedAudio.status === 200 &&
      savedAudio.json.data.settings.audio.ttsEngine === "gemini" &&
      savedAudio.json.data.settings.audio.ttsModel === "gemini-3.8-flash-tts" &&
      savedAudio.json.data.settings.audio.ttsVoice === "Aoede" &&
      savedAudio.json.data.settings.audio.sttEngine === "gemini" &&
      savedAudio.json.data.settings.audio.sttModel === "gemini-transcribe-1",
    savedAudio.json?.data?.settings?.audio,
  );

  // Removing Gemini key falls back engines to browser cleanly
  const rmKey = await call(alice, "DELETE", "/learn/ai/keys/gemini");
  check(
    "removing Gemini key falls back ttsEngine & sttEngine to browser",
    rmKey.status === 200 &&
      rmKey.json.data.settings.audio.ttsEngine === "browser" &&
      rmKey.json.data.settings.audio.sttEngine === "browser",
  );
  // Re-add Gemini key for TTS/STT tests
  await call(alice, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-audio-2222" });

  // -------------------------------------------------------------------------
  // 3. POST /learn/audio/tts
  // -------------------------------------------------------------------------
  console.log("\n3. Text-to-Speech (POST /learn/audio/tts)");
  check("logged out TTS -> 401", (await call(null, "POST", "/learn/audio/tts", { text: "hi" })).status === 401);
  check("empty text TTS -> 400", (await call(alice, "POST", "/learn/audio/tts", { text: "   " })).status === 400);

  const ttsOk = await call(alice, "POST", "/learn/audio/tts", {
    text: "Compost adds organic matter to soil.",
  });
  check(
    "TTS returns valid RIFF/WAVE audio/wav with saved model & voice headers",
    ttsOk.status === 200 &&
      ttsOk.headers.get("content-type")?.includes("audio/wav") &&
      ttsOk.headers.get("x-learn-audio-model") === "gemini-3.8-flash-tts" &&
      ttsOk.headers.get("x-learn-audio-voice") === "Aoede" &&
      ttsOk.buf !== null &&
      ttsOk.buf.length > 44 &&
      ttsOk.buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      ttsOk.buf.subarray(8, 12).toString("ascii") === "WAVE",
    { status: ttsOk.status, ct: ttsOk.headers.get("content-type"), len: ttsOk.buf?.length },
  );

  const ttsOverride = await call(alice, "POST", "/learn/audio/tts", {
    text: "Override model check.",
    model: "gemini-3.8-flash-lite-tts",
    voice: "Puck",
  });
  check(
    "TTS explicit model & voice override works",
    ttsOverride.status === 200 &&
      ttsOverride.headers.get("x-learn-audio-model") === "gemini-3.8-flash-lite-tts" &&
      ttsOverride.headers.get("x-learn-audio-voice") === "Puck",
  );

  const ttsBusy = await call(alice, "POST", "/learn/audio/tts", { text: "Say [busy] now" });
  check("TTS busy error -> 502 AI_BUSY", ttsBusy.status === 502 && ttsBusy.json?.error?.code === "AI_BUSY");
  const ttsEmpty = await call(alice, "POST", "/learn/audio/tts", { text: "Say [empty] now" });
  check("TTS empty audio -> 502 AUDIO_EMPTY", ttsEmpty.status === 502 && ttsEmpty.json?.error?.code === "AUDIO_EMPTY");

  // -------------------------------------------------------------------------
  // 4. POST /learn/audio/stt
  // -------------------------------------------------------------------------
  console.log("\n4. Speech-to-Text (POST /learn/audio/stt)");
  check("missing audio file -> 400 NO_AUDIO", (await call(alice, "POST", "/learn/audio/stt", new FormData())).status === 400);

  const spoofForm = new FormData();
  spoofForm.append("audio", new Blob([Buffer.from("not an audio file at all")], { type: "text/plain" }), "fake.txt");
  const spoofRes = await call(alice, "POST", "/learn/audio/stt", spoofForm);
  check("non-audio file -> 415 UNSUPPORTED_AUDIO", spoofRes.status === 415 && spoofRes.json?.error?.code === "UNSUPPORTED_AUDIO");

  const wavForm = new FormData();
  wavForm.append("audio", new Blob([ttsOk.buf!], { type: "audio/wav" }), "voice-note.wav");
  wavForm.append("language", "English");
  const sttOk = await call(alice, "POST", "/learn/audio/stt", wavForm);
  check(
    "STT transcribes valid WAV clip using saved model & language hint",
    sttOk.status === 200 &&
      sttOk.json.data.model === "gemini-transcribe-1" &&
      sttOk.json.data.mimeType === "audio/wav" &&
      sttOk.json.data.sizeBytes === ttsOk.buf!.length &&
      sttOk.json.data.text.includes("[lang: English]") &&
      sttOk.json.data.text.includes("Compost improves soil moisture"),
    sttOk.json,
  );

  // Override STT model
  const webmHeader = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
  const webmForm = new FormData();
  webmForm.append("audio", new Blob([webmHeader], { type: "audio/webm;codecs=opus" }), "recording.webm");
  webmForm.append("model", "gemini-3.5-transcribe");
  const sttWebm = await call(alice, "POST", "/learn/audio/stt", webmForm);
  check(
    "STT detects WebM magic bytes & respects model override",
    sttWebm.status === 200 &&
      sttWebm.json.data.model === "gemini-3.5-transcribe" &&
      sttWebm.json.data.mimeType === "audio/webm",
    sttWebm.json,
  );

  // -------------------------------------------------------------------------
  // 5. GET /learn/documents/:documentId/pages/:pageNumber
  // -------------------------------------------------------------------------
  console.log("\n5. Document page text lookup (personal + class docs)");
  const shelfRes = await call(alice, "POST", "/learn/shelves", { name: "Audio Reading Shelf" });
  const shelfId = shelfRes.json.data.shelf.id as string;
  const pdfForm = new FormData();
  pdfForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "soil-and-light.pdf");
  const docRes = await call(alice, "POST", `/learn/shelves/${shelfId}/documents`, pdfForm);
  const personalDocId = docRes.json.data.document.id as string;

  const page1 = await call(alice, "GET", `/learn/documents/${personalDocId}/pages/1`);
  check(
    "owner reads personal PDF page 1 text",
    page1.status === 200 &&
      page1.json.data.pageNumber === 1 &&
      page1.json.data.pageCount >= 1 &&
      page1.json.data.content.length > 10,
    page1.json,
  );
  check("out-of-range page -> 404", (await call(alice, "GET", `/learn/documents/${personalDocId}/pages/99`)).status === 404);
  check("other user reading personal doc page -> 404", (await call(bob, "GET", `/learn/documents/${personalDocId}/pages/1`)).status === 404);

  // Class doc page lookup: participant allowed, non-member 404
  const clsRes = await call(alice, "POST", "/learn/classes", { name: "Audio Class" });
  const classId = clsRes.json.data.class.id as string;
  await call(bob, "POST", `/learn/classes/join/${clsRes.json.data.class.joinToken}`);
  const copyRes = await call(alice, "POST", `/learn/classes/${classId}/documents/copy`, { documentId: personalDocId });
  const classDocId = copyRes.json.data.document.id as string;

  const bobPage1 = await call(bob, "GET", `/learn/documents/${classDocId}/pages/1`);
  check("class member reads class doc page 1 text -> 200", bobPage1.status === 200 && bobPage1.json.data.content.length > 10);
  check("non-member reading class doc page -> 404", (await call(eve, "GET", `/learn/documents/${classDocId}/pages/1`)).status === 404);

  console.log(`\nResult: ${passed}/${passed + failed} passed${failed > 0 ? ` (FAILED: ${failures.join(", ")})` : ""}`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await cleanupData();
  try {
    await runLearnCleanup();
  } catch {
    // ignore
  }
  await redis.quit();
  await pool.end();
}
