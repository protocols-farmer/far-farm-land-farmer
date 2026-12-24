// Browser test for the bell: the live count, the list (grouped), reading, removing and
// the in-app switches in Settings. Client on :3055 (NEXT_PUBLIC_API_URL=
// http://localhost:5055/api/v1), API on :5055 (NODE_ENV=test,
// ALLOWED_ORIGINS=http://localhost:3055). Run from server/. Temporary feadm* users.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const POST_TITLE = "[e2e] Bell browser post";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};

const cleanup = async () => {
  await pool.query(`DELETE FROM posts WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (msg: any) => { if (msg.type() === "error") errors.push(`${label}: ${msg.text()}`); });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  const ids: Record<string, string> = {};
  for (const name of ["feadmalice", "feadmbob", "feadmcara"]) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = r.rows[0].id;
  }
  const post = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'BLOG', $2, 'A description for the bell browser test.', 'Body of the bell browser test post.', now())
     RETURNING id`,
    [ids.feadmalice, POST_TITLE],
  );
  const postId = post.rows[0]!.id;
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [postId]);

  const aliceCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const bobCtx = await browser.newContext();
  const caraCtx = await browser.newContext();
  for (const [ctx, name] of [[aliceCtx, "feadmalice"], [bobCtx, "feadmbob"], [caraCtx, "feadmcara"]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }

  const a = await aliceCtx.newPage();
  watch(a, "alice");

  console.log("\n1. The bell counts live");
  await a.goto(`${WEB}/`, { waitUntil: "load", timeout: 900000 });
  const bell = a.locator("header").getByRole("link", { name: /^Notifications/ });
  await bell.waitFor({ timeout: 300000 });
  check("bell shown, no count at first", (await a.locator("header [data-testid=notification-count]").count()) === 0);
  // Let the socket connect before anything happens.
  await a.waitForTimeout(2500);
  await bobCtx.request.put(`${API}/posts/${postId}/like`);
  await a.locator("header [data-testid=notification-count]").waitFor({ timeout: 15000 });
  check("a like shows 1 without reloading", (await a.locator("header [data-testid=notification-count]").textContent())?.trim() === "1");
  await bobCtx.request.put(`${API}/follows/${ids.feadmalice}`);
  await a.waitForFunction(
    () => document.querySelector("header [data-testid=notification-count]")?.textContent?.trim() === "2",
    null,
    { timeout: 15000 },
  );
  check("a follow makes it 2", true);
  await caraCtx.request.put(`${API}/posts/${postId}/like`);
  await a.waitForTimeout(1500);
  check("a second like joins the same notification (still 2)", (await a.locator("header [data-testid=notification-count]").textContent())?.trim() === "2");

  console.log("\n2. The list");
  await bell.click();
  await a.waitForURL(/\/notifications$/, { timeout: 600000 });
  const items = a.locator("[data-testid=notification-item]");
  await items.first().waitFor({ timeout: 600000 });
  const texts = await items.allTextContents();
  check("two notifications", texts.length === 2, texts);
  check("grouped like: newest person first, with the post title", texts.some((t) => t.includes("feadmcara and feadmbob") && t.includes(`liked your post "${POST_TITLE}"`)), texts);
  check("follow", texts.some((t) => t.includes("feadmbob") && t.includes("started following you")), texts);
  await bobCtx.request.post(`${API}/posts/${postId}/comments`, { data: { text: "Lovely post @feadmalice" } });
  await a.getByText("commented on your post").waitFor({ timeout: 15000 });
  check("a new comment appears in the open list live, with its text", (await items.allTextContents()).some((t) => t.includes("Lovely post")));
  await a.waitForFunction(
    () => document.querySelector("header [data-testid=notification-count]")?.textContent?.trim() === "3",
    null,
    { timeout: 15000 },
  );
  check("count 3", true);

  console.log("\n3. Reading");
  await items.filter({ hasText: "liked your post" }).getByRole("link").click();
  await a.waitForURL(new RegExp(`/posts/${postId}$`), { timeout: 600000 });
  check("clicking opens the post", true);
  await a.waitForFunction(
    () => document.querySelector("header [data-testid=notification-count]")?.textContent?.trim() === "2",
    null,
    { timeout: 15000 },
  );
  check("and marks it read (count 2)", true);
  await a.goBack({ waitUntil: "load" });
  await items.first().waitFor({ timeout: 300000 });
  await a.getByRole("button", { name: "Mark all as read" }).click();
  await a.getByText("All caught up!").waitFor({ timeout: 15000 });
  await a.waitForFunction(() => !document.querySelector("header [data-testid=notification-count]"), null, { timeout: 15000 });
  check("mark all as read clears the count", true);
  const before = await items.count();
  await items.first().getByRole("button", { name: "Remove notification" }).click();
  await a.waitForFunction((n) => document.querySelectorAll("[data-testid=notification-item]").length === n - 1, before, { timeout: 15000 });
  check("remove one", true);

  console.log("\n4. Settings");
  await a.goto(`${WEB}/settings`, { waitUntil: "load", timeout: 900000 });
  await a.getByText("Notifications on the website").waitFor({ timeout: 600000 });
  const likeSwitch = a.locator("#in-app-POST_LIKE");
  await likeSwitch.waitFor({ timeout: 60000 });
  check("likes switch on by default", (await likeSwitch.getAttribute("aria-checked")) === "true");
  await likeSwitch.click();
  await a.getByText("Notification settings saved.").waitFor({ timeout: 15000 });
  const prefs = await (await aliceCtx.request.get(`${API}/notifications/preferences`)).json();
  check("turned off on the server", prefs.data?.POST_LIKE === false && prefs.data?.NEW_FOLLOWER === true, prefs);
  check("the email switch for unread chat messages is there", (await a.locator("#email-activity_unread_messages").count()) === 1);

  check("no console errors", errors.length === 0, errors);
} catch (err) {
  failed++;
  failures.push("crashed");
  console.error("CRASHED", err);
} finally {
  await browser.close();
  await cleanup();
  const left = await pool.query(`SELECT (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users, (SELECT count(*) FROM posts WHERE title LIKE '[e2e]%') AS posts`);
  console.log("left over:", JSON.stringify(left.rows[0]));
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
process.exit(failed > 0 ? 1 : 0);
