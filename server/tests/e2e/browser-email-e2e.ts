// Browser test: the unsubscribe page and the update email panel / test button.
// Client on :3055 (dev), API on :5055 (NODE_ENV=test, console email). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { createUnsubscribeToken } = await import(`${ROOT}/src/features/email/email.topics.service.ts`);
const { runEmailOutbox } = await import(`${ROOT}/src/features/email/email.outbox.ts`);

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
const cleanup = async () => {
  await pool.query(`DELETE FROM app_updates WHERE title LIKE '[e2e]%'`);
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
  for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:unsubscribe:ip:*`)) await redis.del(k);
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  const ids: Record<string, string> = {};
  for (const [name, role] of [["feadmwriter", "content_creator"], ["feadmreader", "user"], ["feadmreader2", "user"]] as const) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), $5) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name}`, hash, role],
    );
    ids[name] = r.rows[0].id;
  }
  for (const u of [ids.feadmreader, ids.feadmreader2]) {
    await pool.query(`INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_via) VALUES ($1, 'platform_updates', true, 'settings')`, [u]);
  }

  // ---------------------------------------------------------------- unsubscribe page
  console.log("\n1. Unsubscribe page (no login)");
  const guest = await browser.newContext();
  const g = await guest.newPage();
  watch(g, "guest");
  const token = createUnsubscribeToken(ids.feadmreader!, "platform_updates");
  let posts = 0;
  g.on("request", (r: any) => { if (r.url().includes("/email/unsubscribe") && r.method() === "POST") posts++; });
  await g.goto(`${WEB}/unsubscribe?token=${encodeURIComponent(token)}`, { waitUntil: "load", timeout: 600000 });
  await g.getByRole("button", { name: "Unsubscribe" }).waitFor({ timeout: 300000 });
  check("asks first, with the topic and masked address", (await g.getByText("Platform updates").count()) >= 1 && (await g.getByText("f**********@example.com").count()) === 1, await g.locator("body").innerText().catch(() => ""));
  check("opening the page changed nothing", posts === 0 && (await pool.query("SELECT subscribed FROM email_subscriptions WHERE user_id = $1 AND topic = 'platform_updates'", [ids.feadmreader])).rows[0].subscribed === true);
  await g.getByRole("button", { name: "Unsubscribe" }).click();
  await g.getByText("Done.").waitFor({ timeout: 15000 });
  check("button unsubscribes for real", (await pool.query("SELECT subscribed, changed_via FROM email_subscriptions WHERE user_id = $1 AND topic = 'platform_updates'", [ids.feadmreader])).rows[0].changed_via === "unsubscribe_page");
  await g.reload({ waitUntil: "load", timeout: 600000 });
  await g.getByText("Done.").waitFor({ timeout: 60000 });
  check("opening the link again says it's already done", (await g.getByRole("button", { name: "Unsubscribe" }).count()) === 0);
  await g.goto(`${WEB}/unsubscribe?token=bad.token.here`, { waitUntil: "load", timeout: 600000 });
  await g.getByText("settings", { exact: true }).waitFor({ timeout: 60000 });
  check("bad link: friendly message, no button", (await g.getByRole("button", { name: "Unsubscribe" }).count()) === 0 && /not valid|isn't valid|expired/i.test(await g.locator("body").innerText()), await g.locator("body").innerText());

  // ---------------------------------------------------------------- update email panel
  console.log("\n2. Emailing an update from its page");
  const w = await (await browser.newContext()).newPage();
  watch(w, "writer");
  const login = await w.request.post(`${API}/auth/login`, { data: { identifier: "feadmwriter", password: PASSWORD } });
  check("(setup) writer logged in", login.status() === 200);
  const created = await w.request.post(`${API}/updates`, { data: { title: "[e2e] Browser email update", content: "Hello **farmers**, this is the body.", category: "APP_UPDATE", version: "" } });
  const updateId = (await created.json()).update.id;
  await w.goto(`${WEB}/updates/${updateId}`, { waitUntil: "load", timeout: 600000 });
  await w.getByRole("button", { name: "Email subscribers" }).waitFor({ timeout: 300000 });
  check("panel shows 1 subscriber (the other unsubscribed)", (await w.getByText("1 person subscribed to Platform updates.").count()) === 1, await w.locator("section[aria-label='Email this update']").innerText());
  await w.getByRole("button", { name: "Email subscribers" }).click();
  await w.getByRole("alertdialog").waitFor({ timeout: 10000 });
  check("confirmation names the count", (await w.getByText("Email this update to 1 person?").count()) === 1);
  const queued = w.waitForResponse((r: any) => r.url().endsWith(`/updates/${updateId}/email`) && r.request().method() === "POST", { timeout: 15000 });
  await w.getByRole("button", { name: "Send" }).click();
  check("POST answered 202", (await queued).status() === 202);
  await w.getByText(/Emailed to 1 person/).waitFor({ timeout: 15000 });
  check("panel switches to 'Emailed', button gone", (await w.getByRole("button", { name: "Email subscribers" }).count()) === 0);
  await runEmailOutbox();
  await w.getByText(/1 sent/).waitFor({ timeout: 20000 }).catch(() => null);
  check("delivery updates to '1 sent' by itself", (await w.getByText(/1 sent/).count()) === 1, await w.locator("section[aria-label='Email this update']").innerText());
  // A normal reader sees no panel.
  const r = await (await browser.newContext()).newPage();
  await r.request.post(`${API}/auth/login`, { data: { identifier: "feadmreader2", password: PASSWORD } });
  await r.goto(`${WEB}/updates/${updateId}`, { waitUntil: "load", timeout: 600000 });
  await r.getByRole("heading", { name: "[e2e] Browser email update" }).waitFor({ timeout: 120000 });
  await r.waitForTimeout(2000);
  check("normal reader: no email panel", (await r.locator("section[aria-label='Email this update']").count()) === 0);

  // ---------------------------------------------------------------- test email from the form
  console.log("\n3. Send me a test email (form)");
  await w.goto(`${WEB}/updates/${updateId}/update`, { waitUntil: "load", timeout: 600000 });
  await w.getByRole("button", { name: "Send me a test email" }).waitFor({ timeout: 300000 });
  const testSent = w.waitForResponse((res: any) => res.url().endsWith("/updates/email-test"), { timeout: 15000 });
  await w.getByRole("button", { name: "Send me a test email" }).click();
  const testRes = await testSent;
  check("test email -> 200", testRes.status() === 200, testRes.status());
  await w.getByText("Test email sent to feadmwriter@example.com.").waitFor({ timeout: 10000 }).catch(() => null);
  check("toast says where it went", (await w.getByText("Test email sent to feadmwriter@example.com.").count()) === 1);
  check("test didn't save or re-email anything", (await pool.query("SELECT emailed_count FROM app_updates WHERE id = $1", [updateId])).rows[0].emailed_count === 1);
} finally {
  await browser.close();
  await cleanup();
  redis.disconnect();
  await pool.end();
}
const relevant = errors.filter((e) => !/Download the React DevTools|favicon|HMR|Fast Refresh|status of 4\d\d/.test(e));
console.log(`\nbrowser console errors: ${relevant.length}`);
for (const e of relevant.slice(0, 15)) console.log("  ", e.slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
