// Browser test for calls between two friends, with Chrome's fake camera and microphone:
// a video call (ringing on another page of the site, answering, both pictures really
// arriving, mute and camera-off shown to the other side, hanging up), a declined voice
// call, a cancelled one, and the line each call leaves in the conversation.
// Without a Cloudflare key the browsers connect directly (same machine), which is the
// same path most real calls take.
// Client on :3055 (dev, NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
// (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const CALLER = "feadmcallerx";
const FRIEND = "feadmfriendx";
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
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username IN ($1, $2)`, [CALLER, FRIEND]);
  const userIds = users.rows.map((row) => row.id);
  await pool.query(
    `DELETE FROM chat_rooms WHERE is_direct_message
        AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = chat_rooms.id AND m.user_id = ANY($1::uuid[]))`,
    [userIds],
  );
  await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
};
const lastLine = async (roomId: string) =>
  (await pool.query<{ content: string }>(
    `SELECT content FROM chat_messages WHERE room_id = $1 AND type = 'CALL' ORDER BY created_at DESC, id DESC LIMIT 1`, [roomId],
  )).rows[0]?.content ?? "";
const waitLine = async (roomId: string, pattern: RegExp) => {
  let line = "";
  for (let i = 0; i < 40 && !pattern.test(line); i++) {
    line = await lastLine(roomId);
    if (!pattern.test(line)) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return line;
};

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  // A fake camera (moving test picture) and microphone (beeps), and no permission prompt.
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
  for (const name of [CALLER, FRIEND]) {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = inserted.rows[0]!.id;
  }
  const options = { viewport: { width: 1280, height: 800 }, permissions: ["microphone", "camera"] };
  const callerCtx = await browser.newContext(options);
  const friendCtx = await browser.newContext(options);
  for (const [ctx, name] of [[callerCtx, CALLER], [friendCtx, FRIEND]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }
  const request = await (await callerCtx.request.post(`${API}/friends/request`, { data: { targetUserId: ids[FRIEND] } })).json();
  await friendCtx.request.post(`${API}/friends/accept/${request.data.id}`);
  const roomId: string = (await pool.query(
    `SELECT r.id FROM chat_rooms r
       JOIN chat_members x ON x.room_id = r.id AND x.user_id = $1
       JOIN chat_members y ON y.room_id = r.id AND y.user_id = $2
      WHERE r.is_direct_message`,
    [ids[CALLER], ids[FRIEND]],
  )).rows[0].id;

  const c = await callerCtx.newPage();
  const f = await friendCtx.newPage();
  watch(c, "caller");
  watch(f, "friend");
  // The caller is in the conversation; the friend is somewhere else on the site.
  await c.goto(`${WEB}/chat/dm/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await f.goto(`${WEB}/chat?tab=FRIENDS`, { waitUntil: "load", timeout: 900000 });
  await c.getByLabel("Message", { exact: true }).waitFor({ timeout: 300000 });
  await f.getByText("No chats yet").waitFor({ timeout: 300000 });
  // The live connection is up once the page has settled.
  await f.waitForTimeout(1500);
  const incoming = (kind: string) => f.getByRole("alertdialog", { name: `Incoming ${kind} call from ${CALLER}` });

  console.log("\n1. A video call");
  await c.getByRole("button", { name: `Video call ${FRIEND}` }).click();
  const callerScreen = c.getByRole("dialog", { name: `Video call with ${FRIEND}` });
  check("the caller sees the call screen, calling", await shows(callerScreen) && await shows(c.getByText("Calling...")));
  check("it rings for the friend on another page", await shows(incoming("video")));
  check("the call buttons rest while calling", await c.getByRole("button", { name: `Voice call ${FRIEND}` }).isDisabled());
  await f.getByRole("button", { name: "Answer call" }).click();
  const friendScreen = f.getByRole("dialog", { name: `Video call with ${CALLER}` });
  check("answering opens the friend's call screen", await shows(friendScreen) && await gone(incoming("video")));
  check("both connect: the clock runs on both sides", await shows(c.getByText(/^0:0[0-9]$/), 30000) && await shows(f.getByText(/^0:0[0-9]$/), 30000));
  const pictureArrives = async (page: any, label: string) => {
    let size = { width: 0, time: 0 };
    for (let i = 0; i < 40 && !(size.width > 0 && size.time > 0.5); i++) {
      size = await page.getByLabel(label).evaluate((video: HTMLVideoElement) => ({ width: video.videoWidth, time: video.currentTime })).catch(() => size);
      if (!(size.width > 0 && size.time > 0.5)) await page.waitForTimeout(250);
    }
    return size;
  };
  const friendPicture = await pictureArrives(c, `${FRIEND}'s camera`);
  check("the caller really sees the friend's camera", friendPicture.width > 0 && friendPicture.time > 0.5, friendPicture);
  const callerPicture = await pictureArrives(f, `${CALLER}'s camera`);
  check("the friend really sees the caller's camera", callerPicture.width > 0 && callerPicture.time > 0.5, callerPicture);
  check("each sees their own camera small", await shows(c.getByLabel("Your camera")) && await shows(f.getByLabel("Your camera")));

  await c.getByRole("button", { name: "Mute microphone" }).click();
  check("muting shows on the friend's side", await shows(f.getByLabel(`${CALLER} is muted`)));
  check("and the button says so", await shows(c.getByRole("button", { name: "Turn microphone on" })));
  await f.getByRole("button", { name: "Turn camera off" }).click();
  check("camera off shows on the caller's side", await shows(c.getByText("Camera off")));
  await f.getByRole("button", { name: "Turn camera on" }).click();
  check("and back on", await gone(c.getByText("Camera off")));

  await c.waitForTimeout(1200);
  await c.getByRole("button", { name: "Hang up" }).click();
  check("hanging up closes both call screens", await gone(callerScreen) && await gone(friendScreen));
  check("the friend is told", await shows(f.getByText("Call ended.")));
  check("the conversation records it with its length", /^Video call · 0:0[1-9]$/.test(await waitLine(roomId, /^Video call · /)), await lastLine(roomId));
  const callCard = c.locator('[id^="chat-message-"]', { hasText: "Video call" }).last();
  check("the caller sees a call card in the chat, with its length", await shows(callCard) && /0:0[1-9]/.test((await callCard.textContent()) ?? ""), await callCard.textContent().catch(() => ""));
  check("the card offers to call again", await shows(callCard.getByRole("button", { name: "Call again" })));
  const friendLine = f.locator(`a[href="/chat/dm/${roomId}"]`);
  check("the friend's Chats list shows the call (they never texted)", await shows(friendLine.filter({ hasText: /Video call · 0:0[1-9]/ })));
  const cameraOn = await c.evaluate(() => document.querySelectorAll("video").length);
  check("camera and microphone are released (no video left)", cameraOn === 0, cameraOn);

  console.log("\n2. A voice call, declined");
  await c.getByRole("button", { name: `Voice call ${FRIEND}` }).click();
  check("it rings as a voice call", await shows(incoming("voice")));
  check("the caller's voice panel says calling", await shows(c.getByRole("dialog", { name: `Voice call with ${FRIEND}` })));
  await f.getByRole("button", { name: "Decline call" }).click();
  check("declining tells the caller", await shows(c.getByText(`${FRIEND} declined the call.`)));
  check("recorded: \"Voice call declined\"", (await waitLine(roomId, /declined/)) === "Voice call declined", await lastLine(roomId));

  console.log("\n3. A voice call, cancelled");
  await c.getByRole("button", { name: `Voice call ${FRIEND}` }).click();
  check("it rings again", await shows(incoming("voice")));
  await c.getByRole("button", { name: "Cancel call" }).click();
  check("cancelling stops the friend's ringing", await gone(incoming("voice")));
  check("recorded as missed", (await waitLine(roomId, /^Missed/)) === "Missed voice call", await lastLine(roomId));
  check("the friend's Chats list: \"Missed voice call\", unread", await shows(friendLine.filter({ hasText: "Missed voice call" })) && /1/.test((await friendLine.textContent()) ?? ""), await friendLine.textContent().catch(() => ""));
  check("the caller's card says no answer", await shows(c.locator('[id^="chat-message-"]', { hasText: "No answer" }).last()));

  console.log("\n4. Calling back from a missed call");
  await f.goto(`${WEB}/chat/dm/${roomId}`, { waitUntil: "load", timeout: 900000 });
  const missedCard = f.locator('[id^="chat-message-"]', { hasText: "Missed voice call" }).last();
  check("the friend sees a missed call card", await shows(missedCard, 60000));
  await missedCard.getByRole("button", { name: "Call back" }).click();
  check("Call back rings the caller", await shows(c.getByRole("alertdialog", { name: `Incoming voice call from ${FRIEND}` })));
  await f.getByRole("button", { name: "Cancel call" }).click();
  check("and cancelling stops it", await gone(c.getByRole("alertdialog", { name: `Incoming voice call from ${FRIEND}` })));
  await waitLine(roomId, /^Missed/);

  console.log("\n5. A voice call that connects");
  await c.getByRole("button", { name: `Voice call ${FRIEND}` }).click();
  await f.getByRole("button", { name: "Answer call" }).click({ timeout: 20000 });
  check("both connect (voice panels with the clock)", await shows(c.getByText(/^0:0[0-9]$/), 30000) && await shows(f.getByText(/^0:0[0-9]$/), 30000));
  const hearing = await f.locator("audio").first().evaluate((audio: HTMLAudioElement) => {
    const stream = audio.srcObject as MediaStream | null;
    return stream ? stream.getAudioTracks().map((track) => track.readyState) : [];
  });
  check("the friend receives the caller's sound", hearing.includes("live"), hearing);
  await f.getByRole("button", { name: "Hang up" }).click();
  check("hung up by the friend: the caller is told", await shows(c.getByText("Call ended.")));

  check("no errors in the browser console", errors.length === 0, errors);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await cleanup();
  const left = await pool.query(`SELECT count(*) AS n FROM users WHERE username IN ($1, $2)`, [CALLER, FRIEND]);
  console.log(`left over: ${JSON.stringify({ users: left.rows[0].n })}`);
  await browser.close();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
