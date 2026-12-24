// Browser test for unread counts, mentions, the "new messages" line, the Chats list,
// mute, owner tools and audio/video files. Two people in two browsers.
// Client on :3055 (NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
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
const ROOM_NAME = "[e2e] Unread room";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};

// One second of quiet 8 kHz mono WAV: Cloudinary stores it as a video-type file.
const wav = (() => {
  const samples = 8000;
  const buffer = Buffer.alloc(44 + samples);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + samples, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(8000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(samples, 40);
  for (let i = 0; i < samples; i++) buffer[44 + i] = 128 + Math.round(20 * Math.sin(i / 4));
  return buffer;
})();

const cleanup = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadm%'`);
  const userIds = users.rows.map((r) => r.id);
  const rooms = await pool.query<{ id: string }>(
    `SELECT id FROM chat_rooms
      WHERE name LIKE '[e2e]%'
         OR (is_direct_message AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = chat_rooms.id AND m.user_id = ANY($1::uuid[])))`,
    [userIds],
  );
  const roomIds = rooms.rows.map((r) => r.id);
  const files = await pool.query<{ public_id: string; resource_type: string }>(
    `SELECT public_id, resource_type FROM chat_attachments WHERE room_id = ANY($1::uuid[]) OR uploader_id = ANY($2::uuid[])`,
    [roomIds, userIds],
  );
  for (const file of files.rows) {
    await cloudinary.uploader.destroy(file.public_id, { resource_type: file.resource_type, invalidate: true }).catch(() => {});
  }
  await pool.query(`DELETE FROM chat_rooms WHERE id = ANY($1::uuid[])`, [roomIds]);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (msg: any) => { if (msg.type() === "error") errors.push(`${label}: ${msg.text()}`); });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};
const textOf = async (locator: any) => ((await locator.count()) > 0 ? ((await locator.first().textContent()) ?? "").trim() : "");

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of ["feadmowner", "feadmmember"]) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now())`,
      [`${name}@example.com`, name, name, hash],
    );
  }
  const ownerCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const memberCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  for (const [ctx, name] of [[ownerCtx, "feadmowner"], [memberCtx, "feadmmember"]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }
  // Set up through the API: a room both are in, and a friendship (with its conversation).
  const created = await (await ownerCtx.request.post(`${API}/chat/rooms`, { data: { name: ROOM_NAME, category: "general" } })).json();
  const roomId: string = created.data.id;
  await memberCtx.request.post(`${API}/chat/rooms/${roomId}/join`, { data: {} });
  const memberId = (await pool.query(`SELECT id FROM users WHERE username = 'feadmmember'`)).rows[0].id;
  const request = await (await ownerCtx.request.post(`${API}/friends/request`, { data: { targetUserId: memberId } })).json();
  const accepted = await (await memberCtx.request.post(`${API}/friends/accept/${request.data.id}`)).json();
  const dmRoomId: string = accepted.data.dmRoomId ?? (await pool.query(
    `SELECT r.id FROM chat_rooms r JOIN chat_members cm ON cm.room_id = r.id WHERE r.is_direct_message AND cm.user_id = $1`, [memberId],
  )).rows[0].id;

  const o = await ownerCtx.newPage();
  const m = await memberCtx.newPage();
  watch(o, "owner");
  watch(m, "member");

  console.log("\n1. Mentions while the room is closed");
  await m.goto(`${WEB}/chat?tab=JOINED`, { waitUntil: "load", timeout: 900000 });
  await m.getByText(ROOM_NAME).first().waitFor({ timeout: 300000 });
  await o.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  const oInput = o.getByLabel("Message", { exact: true });
  await oInput.waitFor({ timeout: 300000 });
  await oInput.fill("hello everyone");
  await oInput.press("Enter");
  await o.getByText("hello everyone").waitFor({ timeout: 20000 });
  await oInput.fill("@feadmmember please look at this");
  await oInput.press("Enter");
  await o.getByText("please look at this").waitFor({ timeout: 20000 });

  const chatLink = m.locator("header").getByRole("link", { name: /^Chat/ });
  await m.waitForFunction(() => {
    const link = [...document.querySelectorAll("header a")].find((a) => a.textContent?.startsWith("Chat"));
    return !!link && /1/.test(link.textContent ?? "");
  }, null, { timeout: 20000 }).catch(() => {});
  check("the Chat link counts the mention live", (await textOf(chatLink)).replace(/\s/g, "") === "Chat1", await textOf(chatLink));
  const card = m.locator('[data-slot="card"]', { hasText: ROOM_NAME });
  check("the room card shows 1 for you", (await card.getByLabel("1 for you").count()) === 1, await textOf(card));
  check("the Joined tab counts it too", (await m.getByRole("button", { name: /Joined/ }).getByLabel("1 mentions").count()) === 1);

  console.log("\n2. Direct messages");
  await o.goto(`${WEB}/chat/dm/${dmRoomId}`, { waitUntil: "load", timeout: 900000 });
  const oDmInput = o.getByLabel("Message", { exact: true });
  await oDmInput.waitFor({ timeout: 300000 });
  await oDmInput.fill("dm one");
  await oDmInput.press("Enter");
  await o.getByText("dm one").waitFor({ timeout: 20000 });
  await oDmInput.fill("dm two");
  await oDmInput.press("Enter");
  await o.getByText("dm two").waitFor({ timeout: 20000 });
  await m.waitForFunction(() => {
    const link = [...document.querySelectorAll("header a")].find((a) => a.textContent?.startsWith("Chat"));
    return !!link && /3/.test(link.textContent ?? "");
  }, null, { timeout: 20000 }).catch(() => {});
  check("Chat link: 1 mention + 2 messages = 3", (await textOf(chatLink)).replace(/\s/g, "") === "Chat3", await textOf(chatLink));
  await m.getByRole("button", { name: /^Friends/ }).click();
  const chatsRow = m.locator(`a[href="/chat/dm/${dmRoomId}"]`);
  await chatsRow.waitFor({ timeout: 60000 }).catch(() => {});
  const rowText = await textOf(chatsRow);
  check("the Chats list shows the friend, the last message and 2 unread", rowText.includes("feadmowner") && rowText.includes("dm two") && /2$/.test(rowText), rowText);

  console.log("\n3. Opening the room: the new-messages line, and the count clears");
  await m.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await m.getByLabel("Message", { exact: true }).waitFor({ timeout: 300000 });
  const divider = m.getByRole("separator").filter({ hasText: /new messages?/ });
  await divider.first().waitFor({ timeout: 20000 }).catch(() => {});
  check("\"2 new messages\" line above the first unread", (await textOf(divider)) === "2 new messages", await textOf(divider));
  const mentionBubble = m.getByText("please look at this").first();
  check("the mention is highlighted", (await m.getByText("Mentioned you").count()) > 0 && (await mentionBubble.count()) > 0);
  await m.waitForFunction(() => {
    const link = [...document.querySelectorAll("header a")].find((a) => a.textContent?.startsWith("Chat"));
    return !!link && (link.textContent ?? "").replace(/\s/g, "") === "Chat2";
  }, null, { timeout: 20000 }).catch(() => {});
  check("reading the room leaves only the 2 messages", (await textOf(chatLink)).replace(/\s/g, "") === "Chat2", await textOf(chatLink));

  console.log("\n4. Reading as it arrives");
  await o.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await oInput.waitFor({ timeout: 300000 });
  await oInput.fill("while you watch");
  await oInput.press("Enter");
  await m.getByText("while you watch").waitFor({ timeout: 20000 });
  await m.waitForTimeout(2000);
  const unreadNow = await (await memberCtx.request.get(`${API}/chat/unread`)).json();
  const roomRow = unreadNow.data.find((r: any) => r.roomId === roomId);
  check("a message seen live is read straight away", roomRow?.unreadCount === 0, roomRow);

  console.log("\n5. Mute");
  await m.goto(`${WEB}/chat/dm/${dmRoomId}`, { waitUntil: "load", timeout: 900000 });
  await m.getByLabel("Message", { exact: true }).waitFor({ timeout: 300000 });
  const dmDivider = m.getByRole("separator").filter({ hasText: /new messages?/ });
  await dmDivider.first().waitFor({ timeout: 20000 }).catch(() => {});
  check("the conversation shows its new-messages line too", (await textOf(dmDivider)) === "2 new messages", await textOf(dmDivider));
  await m.getByRole("button", { name: "Conversation options" }).click();
  await m.getByRole("menuitem", { name: "Mute" }).click();
  await m.getByRole("menuitem", { name: "For 8 hours" }).click();
  await m.getByText("Muted. You'll only see a dot for new messages.").waitFor({ timeout: 15000 }).catch(() => {});
  const mutedRow = (await (await memberCtx.request.get(`${API}/chat/unread`)).json()).data.find((r: any) => r.roomId === dmRoomId);
  check("muting saves (8 hours)", typeof mutedRow?.mutedUntil === "string" && mutedRow.mutedUntil !== "forever", mutedRow);
  await m.goto(`${WEB}/chat?tab=FRIENDS`, { waitUntil: "load", timeout: 900000 });
  await m.locator(`a[href="/chat/dm/${dmRoomId}"]`).waitFor({ timeout: 60000 });
  await o.goto(`${WEB}/chat/dm/${dmRoomId}`, { waitUntil: "load", timeout: 900000 });
  await oDmInput.waitFor({ timeout: 300000 });
  await oDmInput.fill("dm three while muted");
  await oDmInput.press("Enter");
  await m.locator(`a[href="/chat/dm/${dmRoomId}"]`, { hasText: "dm three while muted" }).waitFor({ timeout: 20000 }).catch(() => {});
  const mutedText = await textOf(m.locator(`a[href="/chat/dm/${dmRoomId}"]`));
  check("the Chats list updates live (latest message)", mutedText.includes("dm three while muted"), mutedText);
  check("a muted chat shows the muted icon", (await m.locator(`a[href="/chat/dm/${dmRoomId}"] [aria-label^="Muted until"]`).count()) === 1);
  check("a muted chat adds nothing to the Chat link", (await textOf(chatLink)).replace(/\s/g, "") === "Chat", await textOf(chatLink));

  console.log("\n6. Audio plays in the chat");
  await o.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await oInput.waitFor({ timeout: 300000 });
  await m.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await m.getByLabel("Message", { exact: true }).waitFor({ timeout: 300000 });
  await o.locator('input[type="file"]').setInputFiles({ name: "beep.wav", mimeType: "audio/wav", buffer: wav });
  await o.waitForFunction(() => {
    const b = document.querySelector('button[aria-label="Send"]') as HTMLButtonElement | null;
    return b !== null && !b.disabled;
  }, null, { timeout: 60000 }).catch(() => {});
  await o.getByRole("button", { name: "Send" }).click();
  const audio = m.locator('audio[src*="res.cloudinary.com"]');
  await audio.first().waitFor({ state: "attached", timeout: 60000 }).catch(() => {});
  check("an audio file arrives as a player", (await audio.count()) === 1);

  console.log("\n7. Owner tools");
  await o.getByRole("button", { name: "More" }).click();
  await o.getByRole("menuitem", { name: "Edit room" }).click();
  const nameField = o.getByRole("dialog").getByRole("textbox").first();
  await nameField.fill("[e2e] Unread renamed");
  await o.getByRole("button", { name: "Save" }).click();
  await o.getByText("Room saved.").waitFor({ timeout: 20000 }).catch(() => {});
  await m.getByText("[e2e] Unread renamed").first().waitFor({ timeout: 20000 }).catch(() => {});
  check("the member sees the new name live", (await m.getByText("[e2e] Unread renamed").count()) > 0);

  await o.getByRole("button", { name: "More" }).click();
  await o.getByRole("menuitem", { name: "Delete room" }).click();
  const deleteButton = o.getByRole("button", { name: "Delete room" });
  check("delete waits for the name to be typed", await deleteButton.isDisabled());
  await o.getByLabel("Room name to confirm").fill("[e2e] Unread renamed");
  await deleteButton.click();
  await o.waitForURL(`${WEB}/chat`, { timeout: 30000 }).catch(() => {});
  await m.waitForURL(`${WEB}/chat`, { timeout: 30000 }).catch(() => {});
  check("the owner lands in the lobby", o.url() === `${WEB}/chat`, o.url());
  check("members are sent to the lobby", m.url() === `${WEB}/chat`, m.url());
  check("...and told why", (await m.getByText('The room "[e2e] Unread renamed" was deleted by its owner.').count()) > 0);
  const gone = await pool.query(`SELECT count(*)::int AS n FROM chat_rooms WHERE id = $1`, [roomId]);
  check("the room is gone from the database", gone.rows[0].n === 0, gone.rows[0]);

  const relevant = errors.filter((e) => !e.includes("Download the React DevTools") && !e.includes("favicon"));
  check("no errors in the browser console", relevant.length === 0, relevant);
} catch (err) {
  failed++;
  failures.push("crashed");
  console.error("CRASHED", err);
} finally {
  await browser.close();
  await cleanup();
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM chat_rooms WHERE name LIKE '[e2e]%') AS rooms, (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users`,
  );
  console.log("left over:", JSON.stringify(left.rows[0]));
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
process.exit(failed > 0 ? 1 : 0);
