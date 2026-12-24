// Browser test for chat on the real backend: two people in two browsers.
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
const ROOM_NAME = "[e2e] Browser room";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Waits up to `timeout` for the element to show. (Playwright's isVisible() looks once
// and ignores its timeout, which made checks fail on a slow first load.)
const shows = (locator: any, timeout: number): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

// A real 16x16 red PNG.
const { deflateSync, crc32 } = await import("node:zlib");
const pngChunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData) >>> 0);
  return Buffer.concat([length, typeAndData, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(16, 0);
ihdr.writeUInt32BE(16, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const pixelRows = [];
for (let y = 0; y < 16; y++) {
  pixelRows.push(Buffer.from([0]));
  for (let x = 0; x < 16; x++) pixelRows.push(Buffer.from([255, 0, 0]));
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(Buffer.concat(pixelRows))),
  pngChunk("IEND", Buffer.alloc(0)),
]);

const cleanup = async () => {
  const files = await pool.query<{ public_id: string; resource_type: string }>(
    `SELECT a.public_id, a.resource_type FROM chat_attachments a JOIN chat_rooms r ON r.id = a.room_id WHERE r.name LIKE '[e2e]%'`,
  );
  for (const file of files.rows) {
    await cloudinary.uploader.destroy(file.public_id, { resource_type: file.resource_type, invalidate: true }).catch(() => {});
  }
  await pool.query(`DELETE FROM chat_rooms WHERE name LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (m: any) => { if (m.type() === "error") errors.push(`${label}: ${m.text()}`); });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};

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
  const o = await ownerCtx.newPage();
  const m = await memberCtx.newPage();
  watch(o, "owner");
  watch(m, "member");

  console.log("\n1. Owner creates a room");
  await o.goto(`${WEB}/chat`, { waitUntil: "load", timeout: 900000 });
  await o.getByRole("button", { name: "Create room" }).first().click({ timeout: 300000 });
  await o.getByPlaceholder("e.g. Rust beginners").fill(ROOM_NAME);
  await o.getByText("Pick what the room is about").click();
  await o.getByRole("option", { name: "General" }).click();
  await o.getByRole("button", { name: "Create", exact: true }).click();
  await o.waitForURL(/\/chat\/pub\/[0-9a-f-]{36}$/, { timeout: 300000 });
  const roomId = o.url().split("/").pop() as string;
  const oInput = o.getByLabel("Message", { exact: true });
  await oInput.waitFor({ timeout: 300000 });
  check("room created and opened", roomId.length === 36);
  const dbRoom = await pool.query(`SELECT name, category FROM chat_rooms WHERE id = $1`, [roomId]);
  check("room saved in the database", dbRoom.rows[0]?.name === ROOM_NAME && dbRoom.rows[0]?.category === "general", dbRoom.rows[0]);

  await oInput.fill("Hello from the owner");
  await oInput.press("Enter");
  await o.getByText("Hello from the owner").waitFor({ timeout: 20000 });
  check("owner's message shows (sent over the live connection)", true);

  console.log("\n2. Member joins from the lobby");
  await m.goto(`${WEB}/chat`, { waitUntil: "load", timeout: 900000 });
  await m.getByPlaceholder("Search rooms by name or description...").fill("Browser room", { timeout: 300000 });
  const card = m.locator("div", { hasText: ROOM_NAME }).getByRole("button", { name: "Join", exact: true }).first();
  await card.click({ timeout: 60000 });
  await m.getByRole("button", { name: "Join room" }).click();
  await m.waitForURL(new RegExp(`/chat/pub/${roomId}$`), { timeout: 300000 });
  await m.getByText("Hello from the owner").waitFor({ timeout: 120000 });
  check("member joined and sees the history", true);
  const joinLine = await shows(o.getByText(/feadmmember.*joined/i).first(), 15000);
  check("owner sees the join line live", joinLine);

  console.log("\n3. Live messages and typing");
  const mInput = m.getByLabel("Message", { exact: true });
  await mInput.pressSequentially("Hi owner", { delay: 60 });
  check("owner sees the member typing", await shows(o.getByText(/feadmmember is typing/i), 8000));
  await mInput.press("Enter");
  await o.getByText("Hi owner", { exact: true }).waitFor({ timeout: 20000 });
  check("owner gets the member's message without reloading", true);

  console.log("\n4. Refresh and direct links");
  await m.reload({ waitUntil: "load", timeout: 300000 });
  await m.getByText("Hi owner", { exact: true }).waitFor({ timeout: 120000 }).catch(() => {});
  check("member stays in the room after a refresh", m.url().endsWith(`/chat/pub/${roomId}`) && (await m.getByText("Hi owner", { exact: true }).count()) > 0, m.url());
  await m.getByLabel("Message", { exact: true }).fill("After the refresh");
  await m.getByLabel("Message", { exact: true }).press("Enter");
  await o.getByText("After the refresh").waitFor({ timeout: 20000 }).catch(() => {});
  check("sending still works after the refresh", (await o.getByText("After the refresh").count()) > 0);

  const other = await o.request.post(`${API}/chat/rooms`, { data: { name: "[e2e] Not joined", category: "help" } });
  const otherId = (await other.json()).data.id;
  const m2 = await memberCtx.newPage();
  watch(m2, "member-tab2");
  await m2.goto(`${WEB}/chat/pub/${otherId}`, { waitUntil: "load", timeout: 300000 });
  await m2.waitForURL(`${WEB}/chat`, { timeout: 60000 }).catch(() => {});
  check("direct link to a room you're not in -> lobby", m2.url() === `${WEB}/chat`, m2.url());
  check("...with a hint to join", (await m2.getByText("Join [e2e] Not joined to read and send messages.").count()) > 0);
  await m2.goto(`${WEB}/chat/pub/0190a000-0000-7000-8000-000000000000`, { waitUntil: "load", timeout: 300000 });
  await m2.waitForURL(`${WEB}/chat`, { timeout: 60000 }).catch(() => {});
  check("link to a room that doesn't exist -> lobby", m2.url() === `${WEB}/chat`, m2.url());
  await m2.close();

  console.log("\n5. Files");
  await m.locator('input[type="file"]').setInputFiles({ name: "red.png", mimeType: "image/png", buffer: PNG });
  await m.waitForTimeout(500);
  const sendButton = m.getByRole("button", { name: "Send" });
  await m.waitForFunction(() => {
    const b = document.querySelector('button[aria-label="Send"]') as HTMLButtonElement | null;
    return b !== null && !b.disabled;
  }, null, { timeout: 60000 }).catch(() => {});
  await sendButton.click();
  const img = o.locator('img[src*="res.cloudinary.com"]');
  await img.first().waitFor({ timeout: 60000 }).catch(() => {});
  check("an uploaded picture reaches the other person", (await img.count()) > 0);
  const saved = await pool.query(`SELECT count(*)::int AS n FROM chat_attachments WHERE room_id = $1 AND message_id IS NOT NULL`, [roomId]);
  check("the file is attached to a message in the database", saved.rows[0].n === 1, saved.rows[0]);

  console.log("\n6. Small screen");
  await m.setViewportSize({ width: 320, height: 700 });
  await m.waitForTimeout(800);
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("no sideways scrolling at 320 px", overflow <= 0, overflow);
  await m.setViewportSize({ width: 1366, height: 860 });

  console.log("\n7. Kicked");
  await oInput.fill('/kick feadmmember "testing the kick"');
  await oInput.press("Enter");
  await m.waitForURL(`${WEB}/chat`, { timeout: 30000 }).catch(() => {});
  check("kicked member is sent back to the lobby", m.url() === `${WEB}/chat`, m.url());
  check("...and told why", (await m.getByText(/You were removed from the room\. Reason: "testing the kick"/).count()) > 0);
  await o.getByText(/feadmmember was kicked/).waitFor({ timeout: 15000 }).catch(() => {});
  check("the room sees the kick", (await o.getByText(/feadmmember was kicked/).count()) > 0);

  // member-tab2 opens a room that doesn't exist on purpose: the browser logs that 404.
  const relevant = errors.filter(
    (e) => !e.includes("Download the React DevTools") && !e.includes("favicon") && !(e.startsWith("member-tab2:") && e.includes("404")),
  );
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
