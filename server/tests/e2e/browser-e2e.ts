// Browser test: theme, Top of the week, version header, settings toggles, mock-free pages.
// Client on :3055 (dev), API on :5055 (NODE_ENV=test). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
const redis = new Redis(REDIS_URL);
const TOP_KEY = `${REDIS_KEY_PREFIX}cache:posts-top-week`;
const cleanup = async () => {
  await pool.query(`DELETE FROM posts WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
  await redis.del(TOP_KEY);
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
  for (const name of ["feadmauthor", "feadmfan1"]) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name}`, hash],
    );
    ids[name] = r.rows[0].id;
  }

  // ---------------------------------------------------------------- guest, empty week
  console.log("\n1. Home page as a guest");
  const apiTop = await (await fetch(`${API}/posts/top-week`)).json();
  const guest = await browser.newContext();
  const g = await guest.newPage();
  watch(g, "guest");
  await g.goto(WEB + "/", { waitUntil: "load", timeout: 600000 });
  const settle = async (page: any) => {
    await page.getByRole("heading", { name: "Top of the Week" }).waitFor({ timeout: 120000 });
    await page.waitForFunction(() => {
      const t = document.body.innerText;
      return t.includes("Nothing yet this week.") || document.querySelector('[role="tabpanel"]') !== null || t.includes("couldn't load this week");
    }, null, { timeout: 60000 });
  };
  await settle(g);
  check("heading says Top of the Week", (await g.getByRole("heading", { name: "Top of the Week" }).count()) === 1);
  check("no fake entries left (old mock title)", (await g.getByText("solar soil-moisture logger").count()) === 0);
  if (apiTop.posts.length === 0) {
    check("empty week: honest note", await g.getByText("Nothing yet this week.").waitFor({ timeout: 15000 }).then(() => true, () => false));
    check("empty week: link to share a post", (await g.getByRole("link", { name: "Share a post" }).getAttribute("href")) === "/posts/create");
  } else {
    console.log("  (the database already has activity this week; empty-state check skipped)");
  }
  const latest = await fetch(`${API}/updates/latest-version`).then((r) => r.json()).catch(() => null);
  const headerText = await g.locator("header").innerText();
  console.log("  latest version from the API:", JSON.stringify(latest));
  check("header: no hard-coded mock version", !headerText.includes("v1.0.0-rc.5"));
  check("header: shows a version or 'Updates'", /Version : v|Updates/.test(headerText), headerText.slice(0, 200));
  check("guest: site default theme is dark", (await g.evaluate(() => document.documentElement.className)).includes("dark"));

  // ---------------------------------------------------------------- top week with activity
  console.log("\n2. Top of the week with activity");
  const makePost = async (title: string) => {
    const r = await pool.query(
      `INSERT INTO posts (author_id, category, title, description, content, published_at, created_at)
       VALUES ($1, 'BLOG', $2, 'A description for the weekly list test.', '<p>Hi</p>', now() - interval '1 day', now() - interval '1 day') RETURNING id`,
      [ids.feadmauthor, title],
    );
    await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [r.rows[0].id]);
    return r.rows[0].id as string;
  };
  const A = await makePost("[e2e] Browser post A");
  const B = await makePost("[e2e] Browser post B");
  await pool.query("INSERT INTO post_likes (user_id, post_id) VALUES ($1, $2)", [ids.feadmfan1, A]);
  await pool.query("INSERT INTO post_saves (user_id, post_id) VALUES ($1, $2)", [ids.feadmfan1, B]);
  await redis.del(TOP_KEY);
  await g.goto(WEB + "/", { waitUntil: "load", timeout: 600000 });
  await settle(g);
  const tabs = g.getByRole("tab");
  const tabTitles = await tabs.allInnerTexts();
  const iB = tabTitles.findIndex((t: string) => t.includes("Browser post B"));
  const iA = tabTitles.findIndex((t: string) => t.includes("Browser post A"));
  check("both posts listed, B (save=2) above A (like=1)", iB >= 0 && iA > iB, tabTitles);
  await tabs.nth(iB).click();
  const panel = g.getByRole("tabpanel");
  check("card: author and handle", await panel.getByText("By Fe feadmauthor (@feadmauthor)").waitFor({ timeout: 15000 }).then(() => true, () => false));
  check("card: what happened this week", await panel.getByText("this week: 1 save").waitFor({ timeout: 15000 }).then(() => true, () => false));
  check("card: links to the post", (await panel.getByRole("link", { name: "Read post" }).getAttribute("href"))?.includes(B) === true);
  await panel.getByRole("link", { name: "Read post" }).click();
  await g.waitForURL(`**/${B}**`, { timeout: 600000 });
  check("link opens the post page", g.url().includes(B));

  // ---------------------------------------------------------------- theme follows the account
  console.log("\n3. Theme saved on the account");
  await pool.query("UPDATE users SET theme_preference = 'light' WHERE id = $1", [ids.feadmfan1]);
  const member = await browser.newContext();
  const m = await member.newPage();
  watch(m, "member");
  const login = await m.request.post(`${API}/auth/login`, { data: { identifier: "feadmfan1", password: PASSWORD } });
  check("(setup) logged in", login.status() === 200, login.status());
  await m.goto(WEB + "/", { waitUntil: "load", timeout: 600000 });
  await m.getByRole("button", { name: "Toggle theme" }).waitFor({ timeout: 120000 });
  await m.waitForFunction(() => document.documentElement.classList.contains("light"), null, { timeout: 15000 }).catch(() => null);
  check("saved light theme applied after login", (await m.evaluate(() => document.documentElement.className)).includes("light"));
  await m.getByRole("button", { name: "Toggle theme" }).click();
  const themeSaved = m.waitForResponse((r: any) => r.url().endsWith("/profile/theme") && r.request().method() === "PUT", { timeout: 15000 });
  await m.getByRole("menuitem", { name: "Dark mode" }).click();
  const themeRes = await themeSaved;
  check("PUT /profile/theme answered 200", themeRes.status() === 200, themeRes.status());
  check("page switched to dark", (await m.evaluate(() => document.documentElement.className)).includes("dark"));
  const saved = await pool.query("SELECT theme_preference FROM users WHERE id = $1", [ids.feadmfan1]);
  check("dark saved on the account", saved.rows[0].theme_preference === "dark", saved.rows[0]);
  // Another device (fresh browser, nothing in its storage) gets dark.
  const other = await browser.newContext();
  const o = await other.newPage();
  watch(o, "other-device");
  await o.request.post(`${API}/auth/login`, { data: { identifier: "feadmfan1", password: PASSWORD } });
  await pool.query("UPDATE users SET theme_preference = 'light' WHERE id = $1", [ids.feadmfan1]);
  await o.goto(WEB + "/", { waitUntil: "load", timeout: 600000 });
  await o.waitForFunction(() => document.documentElement.classList.contains("light"), null, { timeout: 15000 }).catch(() => null);
  check("another device follows the account (light)", (await o.evaluate(() => document.documentElement.className)).includes("light"));

  // ---------------------------------------------------------------- settings page
  console.log("\n4. Settings page");
  await m.goto(WEB + "/settings", { waitUntil: "load", timeout: 600000 });
  await m.locator("#email-news_and_offers").waitFor({ timeout: 120000 });
  check("no 'Coming soon' email toggles left", (await m.getByText("Coming soon").count()) === 0);
  const emailSwitches = await m.locator('[id^="email-"]').count();
  const disabledSwitches = await m.locator('[id^="email-"]:disabled').count();
  check("11 real email switches, all enabled", emailSwitches === 11 && disabledSwitches === 0, [emailSwitches, disabledSwitches]);
  await m.locator("#in-app-NEW_FOLLOWER").waitFor({ timeout: 60000 });
  check("7 in-app notification switches", (await m.locator('[id^="in-app-"]').count()) === 7);
  check("announcements off, activity on by default",
    (await m.locator("#email-news_and_offers").getAttribute("aria-checked")) === "false" &&
    (await m.locator("#email-activity_post_likes").getAttribute("aria-checked")) === "true");
  check("opportunity filters hidden while alerts are off", (await m.getByText("Job types").count()) === 0);
  const digestSaved = m.waitForResponse((r: any) => r.url().includes("/email/preferences") && r.request().method() === "PATCH", { timeout: 15000 });
  await m.locator("#email-opportunity_digest").click();
  check("turning alerts on -> PATCH 200", (await digestSaved).status() === 200);
  await m.getByText("Job types").waitFor({ timeout: 10000 });
  const filterSaved = m.waitForResponse((r: any) => r.url().includes("/email/preferences") && r.request().method() === "PATCH", { timeout: 15000 });
  await m.getByRole("button", { name: "Internship" }).click();
  await filterSaved;
  check("chip shows chosen", (await m.getByRole("button", { name: "Internship" }).getAttribute("aria-pressed")) === "true");
  const likesSaved = m.waitForResponse((r: any) => r.url().includes("/email/preferences") && r.request().method() === "PATCH", { timeout: 15000 });
  await m.locator("#email-activity_post_likes").click();
  await likesSaved;
  const subs = await pool.query("SELECT topic, subscribed FROM email_subscriptions WHERE user_id = $1 ORDER BY topic", [ids.feadmfan1]);
  const filt = await pool.query("SELECT employment_types FROM email_opportunity_filters WHERE user_id = $1", [ids.feadmfan1]);
  check("saved for real: alerts on, post likes off, internship filter",
    JSON.stringify(subs.rows) === JSON.stringify([{ topic: "activity_post_likes", subscribed: false }, { topic: "opportunity_digest", subscribed: true }]) &&
    JSON.stringify(filt.rows[0]?.employment_types) === JSON.stringify(["INTERNSHIP"]), [subs.rows, filt.rows]);

  // ---------------------------------------------------------------- pages switched to the real user
  console.log("\n5. Pages that used the mock user");
  for (const [path, expectGone] of [["/liked", "Please log in"], ["/saved", "Please log in"], ["/posts/my", "Workbench locked"]] as const) {
    const res = await m.goto(WEB + path, { waitUntil: "load", timeout: 600000 });
    if (res?.status() === 404) { console.log(`  (${path} is not a page here, skipped)`); continue; }
    await m.waitForTimeout(4000);
    check(`${path}: logged-in member sees their page`, (await m.getByText(expectGone).count()) === 0);
  }
  await g.goto(WEB + "/posts/my", { waitUntil: "load", timeout: 600000 });
  await g.getByText("Workbench locked").first().waitFor({ timeout: 30000 }).catch(() => null);
  const guestLocked = await g.getByText("Workbench locked").count();
  check("/posts/my-posts: guest sees the login card", guestLocked >= 1 || (await g.title()).includes("404"));
} finally {
  await browser.close();
  await cleanup();
  redis.disconnect();
  await pool.end();
}
const relevant = errors.filter((e) => !/Download the React DevTools|favicon|HMR|Fast Refresh/.test(e));
console.log(`\nbrowser console errors: ${relevant.length}`);
for (const e of relevant.slice(0, 15)) console.log("  ", e.slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
