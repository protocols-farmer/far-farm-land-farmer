// Browser test for voice messages, recorded with Chrome's fake microphone (a steady
// beep): the microphone button, recording and its timer, deleting a recording, sending,
// playing it back (speed too), no Edit on it, replying to it, and the Chats list line.
// Real Cloudinary (the recording is uploaded, and an MP3 copy is made).
// Client on :3055 (dev, NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
// (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { cloudinary } = await import(`${ROOT}/src/db/cloudinary.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const OWNER = "feadmvoiceowner";
const MEMBER = "feadmvoicemember";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
// Waits up to `timeout` for the element to show (isVisible() would look only once).
const shows = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);
const gone = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "detached", timeout }).then(() => true, () => false);

const cleanup = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmvoice%'`);
  const userIds = users.rows.map((row) => row.id);
  const rooms = await pool.query<{ id: string }>(
    `SELECT DISTINCT room_id AS id FROM chat_members WHERE user_id = ANY($1::uuid[])`, [userIds],
  );
  const roomIds = rooms.rows.map((row) => row.id);
  // The recordings leave Cloudinary too.
  const files = await pool.query<{ public_id: string; resource_type: string }>(
    `SELECT public_id, resource_type FROM chat_attachments WHERE room_id = ANY($1::uuid[]) OR uploader_id = ANY($2::uuid[])`,
    [roomIds, userIds],
  );
  for (const file of files.rows) {
    await cloudinary.uploader.destroy(file.public_id, { resource_type: file.resource_type, invalidate: true }).catch(() => {});
  }
  await pool.query(`DELETE FROM chat_rooms WHERE id = ANY($1::uuid[])`, [roomIds]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
};

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  // A fake microphone that plays a beep, and no permission prompt.
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (m: any) => { if (m.type() === "error") errors.push(`${label}: ${m.text()}`); });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  const ids: Record<string, string> = {};
  for (const name of [OWNER, MEMBER]) {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = inserted.rows[0]!.id;
  }
  const ownerCtx = await browser.newContext({ viewport: { width: 1366, height: 860 }, permissions: ["microphone"] });
  const memberCtx = await browser.newContext({ viewport: { width: 1366, height: 860 }, permissions: ["microphone"] });
  for (const [ctx, name] of [[ownerCtx, OWNER], [memberCtx, MEMBER]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }
  // Set up over the API: friends, so they share a direct message room.
  const request = await (await ownerCtx.request.post(`${API}/friends/request`, { data: { targetUserId: ids[MEMBER] } })).json();
  const accepted = await (await memberCtx.request.post(`${API}/friends/accept/${request.data.id}`)).json();
  const dmRoomId: string = accepted.data?.dmRoomId ?? (await pool.query(
    `SELECT r.id FROM chat_rooms r JOIN chat_members cm ON cm.room_id = r.id WHERE r.is_direct_message AND cm.user_id = $1`,
    [ids[MEMBER]],
  )).rows[0].id;

  const o = await ownerCtx.newPage();
  const m = await memberCtx.newPage();
  watch(o, "owner");
  watch(m, "member");
  await o.goto(`${WEB}/chat/dm/${dmRoomId}`, { waitUntil: "load", timeout: 900000 });
  await m.goto(`${WEB}/chat?tab=FRIENDS`, { waitUntil: "load", timeout: 900000 });
  const oInput = o.getByLabel("Message", { exact: true });
  await oInput.waitFor({ timeout: 300000 });
  const record = o.getByRole("button", { name: "Record voice message" });
  const voiceCount = async () =>
    (await pool.query(
      `SELECT count(*)::int AS n FROM chat_attachments WHERE room_id = $1 AND voice_duration_ms IS NOT NULL`, [dmRoomId],
    )).rows[0].n as number;

  console.log("\n1. The microphone button");
  check("an empty box offers the microphone", await shows(record));
  await oInput.fill("typing something");
  check("typing turns it into Send", await shows(o.getByRole("button", { name: "Send", exact: true })) && (await record.count()) === 0);
  await oInput.fill("");
  check("an empty box offers it again", await shows(record));

  console.log("\n2. Recording, then deleting it");
  await record.click();
  const recorder = o.getByRole("group", { name: "Voice message recorder" });
  check("the recorder replaces the box", await shows(recorder) && (await oInput.count()) === 0);
  check("it is recording", await shows(o.getByText(/Recording, up to 5 minutes/)));
  check("the timer runs", await shows(o.getByText("0:02", { exact: true }), 10000));
  await o.getByRole("button", { name: "Delete recording" }).click();
  check("deleting brings the box back", await gone(recorder) && (await shows(oInput)));
  await o.waitForTimeout(1500);
  check("nothing was sent", (await voiceCount()) === 0);

  console.log("\n3. Recording and sending");
  await record.click();
  await o.getByText("0:03", { exact: true }).waitFor({ timeout: 15000 });
  await o.getByRole("button", { name: "Send voice message" }).click();
  check("sending shows progress, then the box returns", await gone(recorder, 60000) && (await shows(oInput)));
  let saved: { voice_duration_ms: number; url: string } | undefined;
  for (let i = 0; i < 40 && saved === undefined; i++) {
    saved = (await pool.query(
      `SELECT voice_duration_ms, url FROM chat_attachments WHERE room_id = $1 AND voice_duration_ms IS NOT NULL AND message_id IS NOT NULL`,
      [dmRoomId],
    )).rows[0];
    if (saved === undefined) await o.waitForTimeout(250);
  }
  check("saved with its length (about 3 s) and an MP3 copy", saved !== undefined && saved.voice_duration_ms >= 2500 && saved.voice_duration_ms <= 5000 && saved.url.endsWith(".mp3"), saved);
  const ownerPlayer = o.getByRole("button", { name: "Play voice message" });
  check("the sender sees the player", await shows(ownerPlayer));

  console.log("\n4. The Chats list");
  const chatLine = m.locator(`a[href="/chat/dm/${dmRoomId}"]`);
  check("the friend's Chats list says \"Voice message\"", await shows(chatLine.filter({ hasText: "Voice message" })));

  console.log("\n5. Playing it");
  await m.goto(`${WEB}/chat/dm/${dmRoomId}`, { waitUntil: "load", timeout: 900000 });
  const play = m.getByRole("button", { name: "Play voice message" });
  check("the friend sees the player", await shows(play, 60000));
  const length = Math.floor((saved?.voice_duration_ms ?? 0) / 1000);
  check("it shows the length before loading anything", await shows(m.getByText(`0:0${length}`, { exact: true })));
  await m.getByRole("button", { name: "Playback speed 1x" }).click();
  check("the speed button steps to 1.5x", await shows(m.getByRole("button", { name: "Playback speed 1.5x" })));
  await play.click();
  check("Play turns into Pause", await shows(m.getByRole("button", { name: "Pause voice message" })));
  let position = 0;
  // Up to 20 s: Cloudinary sometimes takes several seconds to start sending the MP3.
  for (let i = 0; i < 100 && position <= 0.3; i++) {
    position = await m.locator("audio").first().evaluate((audio: HTMLAudioElement) => audio.currentTime);
    if (position <= 0.3) await m.waitForTimeout(200);
  }
  check("the recording really plays (MP3 from Cloudinary)", position > 0.3, position);
  check("at the end it stops by itself", await shows(m.getByRole("button", { name: "Play voice message" }), 15000));

  console.log("\n6. Its menu, and replying to it");
  const row = o.locator('[id^="chat-message-"]').filter({ has: o.getByRole("button", { name: "Play voice message" }) }).first();
  await row.hover();
  await row.getByRole("button", { name: "Message actions" }).click();
  check("the menu offers Reply", await shows(o.getByRole("menuitem", { name: "Reply" })));
  check("but no Edit (no text to edit)", (await o.getByRole("menuitem", { name: "Edit" }).count()) === 0);
  await o.getByRole("menuitem", { name: "Reply" }).click();
  check("the reply bar says \"Voice message\"", await shows(o.getByText("Voice message", { exact: true }).first()));
  await oInput.fill("About my voice message");
  await oInput.press("Enter");
  check("the friend sees the reply pointing at a voice message", await shows(
    m.getByRole("button", { name: `Go to the message from @${OWNER}` }).filter({ hasText: "Voice message" }),
  ));

  check("no errors in the browser console", errors.length === 0, errors);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await cleanup();
  const leftUsers = await pool.query(`SELECT count(*) AS n FROM users WHERE username LIKE 'feadmvoice%'`);
  console.log(`left over: ${JSON.stringify({ users: leftUsers.rows[0].n })}`);
  await browser.close();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
