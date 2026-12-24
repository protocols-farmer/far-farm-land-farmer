// Browser test for the chat tools the other browser suites don't click through:
// reply, edit, search and jump, polls, reports (send, review), permissions, timeouts
// (give, remove from the moderation panel), the activity log and slow mode.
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
const ROOM_NAME = "[e2e] Moderation room";
const OWNER = "feadmmodowner";
const MEMBER = "feadmmodmember";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
// Waits up to `timeout` for the element to show (isVisible() would look only once).
const shows = (locator: any, timeout = 15000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);
const gone = (locator: any, timeout = 15000): Promise<boolean> =>
  locator.waitFor({ state: "detached", timeout }).then(() => true, () => false);

const cleanup = async () => {
  await pool.query(`DELETE FROM chat_rooms WHERE name LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmmod%'`);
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
  const ids: Record<string, string> = {};
  for (const name of [OWNER, MEMBER]) {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = inserted.rows[0]!.id;
  }
  const ownerCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const memberCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  for (const [ctx, name] of [[ownerCtx, OWNER], [memberCtx, MEMBER]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }

  // The room and the membership are set up over the API: the lobby is covered elsewhere.
  const created = await ownerCtx.request.post(`${API}/chat/rooms`, {
    data: { name: ROOM_NAME, description: "Moderation tools", category: "general", isPublic: true, slowModeDelay: 0 },
  });
  if (!created.ok()) throw new Error(`create room: ${created.status()} ${await created.text()}`);
  const roomId = (await created.json()).data.id as string;
  const joined = await memberCtx.request.post(`${API}/chat/rooms/${roomId}/join`, { data: { textColor: "#10b981" } });
  if (!joined.ok()) throw new Error(`join room: ${joined.status()}`);

  const o = await ownerCtx.newPage();
  const m = await memberCtx.newPage();
  watch(o, "owner");
  watch(m, "member");
  await o.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  await m.goto(`${WEB}/chat/pub/${roomId}`, { waitUntil: "load", timeout: 900000 });
  const oInput = o.getByLabel("Message", { exact: true });
  const mInput = m.getByLabel("Message", { exact: true });
  await oInput.waitFor({ timeout: 300000 });
  await mInput.waitFor({ timeout: 300000 });

  // The ⋯ menu of the first message containing `text` (a reply also contains the text
  // it quotes, so the original comes first), opened on `page`.
  const messageMenu = async (page: any, text: string) => {
    const row = page.locator('[id^="chat-message-"]', { hasText: text }).first();
    await row.hover();
    await row.getByRole("button", { name: "Message actions" }).click();
  };

  console.log("\n1. Reply and edit");
  await oInput.fill("Owner says hello");
  await oInput.press("Enter");
  check("member gets the owner's message live", await shows(m.getByText("Owner says hello")));
  await messageMenu(m, "Owner says hello");
  await m.getByRole("menuitem", { name: "Reply" }).click();
  await mInput.fill("A reply from the member");
  await mInput.press("Enter");
  check("the reply arrives with a link to the original", await shows(o.getByRole("button", { name: `Go to the message from @${OWNER}` })));
  await messageMenu(m, "A reply from the member");
  await m.getByRole("menuitem", { name: "Edit" }).click();
  check("editing puts the text in the box", (await mInput.inputValue()) === "A reply from the member");
  await mInput.fill("A reply, edited");
  await mInput.press("Enter");
  check("the edit shows live for the owner", await shows(o.getByText("A reply, edited")));

  console.log("\n2. Search and jump");
  const search = m.getByLabel("Search messages in this room");
  await search.fill("hello");
  await search.press("Enter");
  const result = m.getByRole("button", { name: /Owner says hello/ }).last();
  check("search finds the message", await shows(result));
  await result.click();
  const helloRow = await pool.query<{ id: string }>(
    `SELECT id FROM chat_messages WHERE room_id = $1 AND content = 'Owner says hello'`, [roomId],
  );
  const highlighted = m.locator(`#chat-message-${helloRow.rows[0]?.id} [class*="outline-primary/40"], #chat-message-${helloRow.rows[0]?.id}[class*="outline-primary/40"]`);
  check("clicking a result lights the message up", await shows(highlighted.first(), 5000));

  console.log("\n3. Polls");
  await oInput.fill("/poll Best crop? | Maize | Beans");
  await oInput.press("Enter");
  check("the poll shows for the member", await shows(m.getByText("Best crop?")));
  await m.getByRole("button", { name: /Maize/ }).click();
  check("voting is confirmed", await shows(m.getByText("Vote recorded successfully.")));
  const votes = await pool.query(
    `SELECT count(*)::int AS n FROM chat_poll_votes v JOIN chat_polls p ON p.id = v.poll_id WHERE p.room_id = $1`, [roomId],
  ).catch((error: unknown) => ({ rows: [{ n: -1 }], error }));
  check("the vote is saved", votes.rows[0]?.n === 1, votes);
  // The owner hasn't voted: they see the count, not the percentages.
  check("the owner's poll updates live (1 vote)", await shows(o.getByText("1 Vote", { exact: true })));

  console.log("\n4. Reports");
  await messageMenu(m, "Owner says hello");
  await m.getByRole("menuitem", { name: "Report" }).click();
  await m.getByPlaceholder("e.g. Spamming the same link in every conversation.").fill("Testing the report flow end to end.");
  await m.getByRole("button", { name: "Send report" }).click();
  check("report sent", await shows(m.getByText("Report sent to the moderators.")));
  await o.getByRole("button", { name: "Moderation" }).first().click();
  await o.getByRole("tab", { name: /Reports/ }).click();
  check("the owner sees the report", await shows(o.getByText("Testing the report flow end to end.")));
  await o.getByRole("button", { name: "Mark handled" }).first().click();
  await o.getByPlaceholder("e.g. Deleted the message and gave a 15-minute timeout.").fill("Looked at it, nothing to do.");
  await o.getByRole("dialog").getByRole("button", { name: "Mark handled" }).click();
  check("report marked handled", await shows(o.getByText("Report marked handled.")));
  const report = await pool.query(`SELECT status FROM chat_reports WHERE room_id = $1`, [roomId]);
  check("the report is saved as reviewed", report.rows[0]?.status === "REVIEWED", report.rows);

  console.log("\n5. Permissions");
  await o.getByRole("button", { name: "Back to the chat" }).first().click();
  const memberRow = o.getByRole("button", { name: new RegExp(`^\\s*FE\\s*${MEMBER}\\s*$`) });
  await memberRow.click();
  await o.getByRole("menuitem", { name: "Edit permissions..." }).click();
  await o.getByRole("dialog").getByText("Time out", { exact: true }).click();
  await o.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  check("permissions saved", await shows(o.getByText(new RegExp(`${MEMBER} is now a`))));
  const perms = await pool.query(
    `SELECT permissions FROM chat_members WHERE room_id = $1 AND user_id = $2`, [roomId, ids[MEMBER]],
  );
  check("the permission is in the database", JSON.stringify(perms.rows[0]?.permissions ?? "").includes("TIMEOUT"), perms.rows);

  console.log("\n6. Timeout, then removed from the panel");
  await memberRow.click();
  await o.getByRole("menuitem", { name: "Time out..." }).click();
  await o.getByPlaceholder("Shown to the room in quotes").fill("Cooling off");
  await o.getByRole("dialog").getByRole("button", { name: "Time out" }).click();
  check("the member's box is locked", await shows(m.getByText(/Timeout expires at/), 20000));
  await o.getByRole("button", { name: "Moderation" }).first().click();
  await o.getByRole("tab", { name: "Active" }).click();
  await o.getByRole("button", { name: "Remove timeout" }).click();
  check("the member can write again", await gone(m.getByText(/Timeout expires at/), 20000));

  console.log("\n7. Activity log");
  await o.getByRole("tab", { name: "History" }).click();
  check("the log lists the timeout", await shows(o.getByText(/timed out|time out|timeout/i).first()));

  console.log("\n8. Slow mode");
  await o.getByRole("button", { name: "Back to the chat" }).first().click();
  await o.getByRole("button", { name: "About", exact: true }).first().click();
  await o.getByRole("group", { name: "Slow mode" }).getByRole("button", { name: "10s" }).click();
  check("slow mode saved", await shows(o.getByText("Slow mode set to 10s.")));
  const room = await pool.query(`SELECT slow_mode_seconds FROM chat_rooms WHERE id = $1`, [roomId]);
  check("slow mode is in the database", room.rows[0]?.slow_mode_seconds === 10, room.rows);

  check("no errors in the browser console", errors.length === 0, errors);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await cleanup();
  const leftRooms = await pool.query(`SELECT count(*) AS n FROM chat_rooms WHERE name LIKE '[e2e]%'`);
  const leftUsers = await pool.query(`SELECT count(*) AS n FROM users WHERE username LIKE 'feadmmod%'`);
  console.log(`left over: ${JSON.stringify({ rooms: leftRooms.rows[0].n, users: leftUsers.rows[0].n })}`);
  await browser.close();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
