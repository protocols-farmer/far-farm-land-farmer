// Email features end-to-end: preferences, unsubscribe, webhook, outbox, update emails,
// digests, opportunity review emails. API on :5055 (NODE_ENV=test, console email,
// EMAIL_OUTBOX_INTERVAL_SECONDS=3600 so only this script runs the sender,
// RESEND_WEBHOOK_SECRET=TEST_WHSEC). Run from server/ with EMAIL_DIGEST_HOUR_UTC=0.
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
const ROOT = `${import.meta.dirname}/../..`;
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { createUnsubscribeToken } = await import(`${ROOT}/src/features/email/email.topics.service.ts`);
const { runEmailOutbox } = await import(`${ROOT}/src/features/email/email.outbox.ts`);
const { runOpportunityDigestIfDue, runActivityDigestIfDue } = await import(`${ROOT}/src/features/email/email.digests.ts`);

const WHSEC = process.env["TEST_WHSEC"]!;
const API_LOG = process.env["API_LOG"]!;
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 600)); }
};
type Session = { cookie: string };
const call = async (s: Session | null, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
  const headers: Record<string, string> = { ...extraHeaders };
  if (s !== null) headers["cookie"] = s.cookie;
  if (body !== undefined && headers["content-type"] === undefined) headers["content-type"] = "application/json";
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
};
const login = async (username: string) => {
  const res = await fetch(API + "/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username}: ${res.status} ${await res.text()}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
};
const logSince = (offset: number) => readFileSync(API_LOG, "utf8").slice(offset);
const logSize = () => readFileSync(API_LOG, "utf8").length;
const outbox = async (where: string, params: unknown[]) =>
  (await pool.query(`SELECT * FROM email_outbox WHERE ${where} ORDER BY created_at`, params)).rows;
const sign = (body: string, ts = Math.floor(Date.now() / 1000), id = "msg_" + randomBytes(6).toString("hex")) => {
  const sig = createHmac("sha256", Buffer.from(WHSEC.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}`, "content-type": "application/json" };
};

const NAMES = ["feadmstaff", "feadmcreator", "feadmamara", "feadmjonas", "feadmkofi", "feadmunver", "feadmposter", "feadmbounce"];
const redis = new Redis(REDIS_URL);
const cleanup = async () => {
  await pool.query(`DELETE FROM email_suppressions WHERE email LIKE 'feadm%@example.com'`);
  await pool.query(`DELETE FROM app_updates WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM opportunities WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM posts WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM moderation_actions WHERE actor_username LIKE 'feadm%'`).catch(() => null);
  await pool.query(
    `DELETE FROM chat_rooms
      WHERE name LIKE '[e2e]%'
         OR (is_direct_message AND EXISTS (
               SELECT 1 FROM chat_members m JOIN users u ON u.id = m.user_id
                WHERE m.room_id = chat_rooms.id AND u.username LIKE 'feadm%'))`,
  );
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
  await pool.query(`DELETE FROM email_digest_runs`);
};
const ids: Record<string, string> = {};
const runsBefore = (await pool.query("SELECT count(*) FROM email_digest_runs")).rows[0].count;
// Checked BEFORE the try: refusing must not run the cleanup (which empties the table).
if (runsBefore !== "0") {
  console.error("email_digest_runs is not empty (a running server's digests?); refusing to reset it");
  redis.disconnect();
  await pool.end();
  process.exit(1);
}
try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of NAMES) {
    const role = name === "feadmstaff" ? "developer_admin" : name === "feadmcreator" ? "content_creator" : "user";
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), CASE WHEN $5 THEN NULL ELSE now() END, $6) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name.slice(5)}`, hash, name === "feadmunver", role],
    );
    ids[name] = r.rows[0].id;
    for (const k of ["profile", "update-write", "email-test"]) await redis.del(`${REDIS_KEY_PREFIX}rl:${k}:account:${r.rows[0].id}`);
  }
  await redis.del(`${REDIS_KEY_PREFIX}rl:unsubscribe:ip:127.0.0.1`, `${REDIS_KEY_PREFIX}rl:unsubscribe:ip:::1`, `${REDIS_KEY_PREFIX}rl:unsubscribe:ip:::ffff:127.0.0.1`);
  const S: Record<string, Session> = {};
  for (const name of NAMES) S[name] = await login(name);

  // ------------------------------------------------------------------ preferences
  console.log("\n1. Email preferences");
  const p0 = await call(S.feadmamara!, "GET", "/email/preferences");
  check("logged out -> 401", (await call(null, "GET", "/email/preferences")).status === 401);
  check("11 topics, defaults: announcements off, activity on",
    p0.status === 200 && Object.keys(p0.json.preferences.topics).length === 11 &&
    p0.json.preferences.topics.news_and_offers.subscribed === false &&
    p0.json.preferences.topics.platform_updates.subscribed === false &&
    p0.json.preferences.topics.opportunity_digest.subscribed === false &&
    p0.json.preferences.topics.activity_post_likes.subscribed === true &&
    p0.json.preferences.topics.activity_post_likes.changedAt === null, p0.json);
  const p1 = await call(S.feadmamara!, "PATCH", "/email/preferences", { topics: { platform_updates: true, news_and_offers: true, opportunity_digest: true } });
  check("turn three on -> 200", p1.status === 200 && p1.json.preferences.topics.platform_updates.subscribed && p1.json.preferences.topics.platform_updates.changedAt !== null, p1.json);
  const consent = await pool.query("SELECT changed_via FROM email_subscriptions WHERE user_id = $1 AND topic = 'platform_updates'", [ids.feadmamara]);
  check("consent recorded (via settings)", consent.rows[0]?.changed_via === "settings");
  check("unknown topic -> 400", (await call(S.feadmamara!, "PATCH", "/email/preferences", { topics: { spam: true } })).status === 400);
  check("empty body -> 400", (await call(S.feadmamara!, "PATCH", "/email/preferences", {})).status === 400);
  check("bad filter value -> 400", (await call(S.feadmamara!, "PATCH", "/email/preferences", { opportunityFilters: { employmentTypes: ["CEO"], workModes: [] } })).status === 400);
  const f1 = await call(S.feadmamara!, "PATCH", "/email/preferences", { opportunityFilters: { employmentTypes: ["INTERNSHIP", "FULL_TIME", "INTERNSHIP"], workModes: ["REMOTE"] } });
  check("filters saved, sorted, no duplicates", JSON.stringify(f1.json?.preferences?.opportunityFilters) === JSON.stringify({ employmentTypes: ["FULL_TIME", "INTERNSHIP"], workModes: ["REMOTE"] }), f1.json);
  const un1 = await call(S.feadmunver!, "PATCH", "/email/preferences", { topics: { news_and_offers: true } });
  check("unverified can't turn one on -> 403", un1.status === 403 && un1.json.error.code === "EMAIL_NOT_VERIFIED");
  check("unverified can turn one off", (await call(S.feadmunver!, "PATCH", "/email/preferences", { topics: { activity_post_likes: false } })).status === 200);
  const me = await call(S.feadmamara!, "GET", "/auth/me");
  check("/auth/me works, no marketingOptIn left", me.status === 200 && !("marketingOptIn" in me.json.user));
  await call(S.feadmjonas!, "PATCH", "/email/preferences", { topics: { platform_updates: true, news_and_offers: true } });
  await call(S.feadmkofi!, "PATCH", "/email/preferences", { topics: { platform_updates: true, opportunity_digest: true } });
  await call(S.feadmbounce!, "PATCH", "/email/preferences", { topics: { platform_updates: true } });
  const adminView = await call(S.feadmstaff!, "GET", `/admin/users/${ids.feadmamara}`);
  check("admin user details: marketingOptIn from News and offers", adminView.status === 200 && adminView.json.user?.marketingOptIn === true, adminView.json);

  // ------------------------------------------------------------------ webhook
  console.log("\n2. Resend webhook");
  const bounceBody = JSON.stringify({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: "em_1", to: ["FeadmBounce@example.com"], bounce: { type: "Permanent", subType: "General", message: "Mailbox does not exist" } } });
  check("no signature -> 400", (await call(null, "POST", "/email/webhooks/resend", bounceBody, { "content-type": "application/json" })).status === 400);
  const badSig = sign(bounceBody); badSig["svix-signature"] = "v1," + Buffer.alloc(32).toString("base64");
  check("bad signature -> 401", (await call(null, "POST", "/email/webhooks/resend", bounceBody, badSig)).status === 401);
  check("old timestamp -> 400", (await call(null, "POST", "/email/webhooks/resend", bounceBody, sign(bounceBody, Math.floor(Date.now() / 1000) - 3600))).status === 400);
  const transient = JSON.stringify({ type: "email.bounced", data: { email_id: "em_0", to: ["feadmjonas@example.com"], bounce: { type: "Transient", message: "Mailbox full" } } });
  check("transient bounce -> 200, ignored", (await call(null, "POST", "/email/webhooks/resend", transient, sign(transient))).status === 200);
  check("permanent bounce -> 200", (await call(null, "POST", "/email/webhooks/resend", bounceBody, sign(bounceBody))).status === 200);
  const sup = await pool.query("SELECT email, reason FROM email_suppressions WHERE email LIKE 'feadm%'");
  check("only the permanent bounce suppressed (lowercased)", sup.rows.length === 1 && sup.rows[0].email === "feadmbounce@example.com" && sup.rows[0].reason === "bounced", sup.rows);
  const opened = JSON.stringify({ type: "email.opened", data: { email_id: "em_2", to: ["x@example.com"] } });
  check("other events -> 200, ignored", (await call(null, "POST", "/email/webhooks/resend", opened, sign(opened))).status === 200);

  // ------------------------------------------------------------------ update emails
  console.log("\n3. Emailing an update (campaigns)");
  const created = await call(S.feadmcreator!, "POST", "/updates", { title: "[e2e] Version 9.9 is out", content: "## What's new\n\n- **Faster** search\n- A [guide](https://example.com/guide)\n\n<script>alert(1)</script>", category: "APP_UPDATE", version: "v9.9.0-e2e" });
  check("(setup) creator posted an update", created.status === 201, created.json);
  const updateId = created.json?.update?.id;
  const st0 = await call(S.feadmcreator!, "GET", `/updates/${updateId}/email`);
  check("status: topic, subscribers, not emailed yet", st0.status === 200 && st0.json.email.topic === "platform_updates" && st0.json.email.emailed === null && st0.json.email.subscribers >= 3, st0.json);
  check("normal user can't see status -> 403", (await call(S.feadmjonas!, "GET", `/updates/${updateId}/email`)).status === 403);
  check("normal user can't email -> 403", (await call(S.feadmjonas!, "POST", `/updates/${updateId}/email`)).status === 403);
  let off = logSize();
  const test1 = await call(S.feadmcreator!, "POST", "/updates/email-test", { title: "[e2e] Draft", content: "Twenty characters at least here.", category: "MARKETING" });
  check("test email -> 200 to own address", test1.status === 200 && test1.json.sentTo === "feadmcreator@example.com", test1.json);
  await new Promise((r) => setTimeout(r, 300));
  check("test email printed with [Test] subject", /to:\s+feadmcreator@example.com[\s\S]*subject: \[Test\] \[e2e\] Draft/.test(logSince(off)));
  check("test: bad draft -> 400", (await call(S.feadmcreator!, "POST", "/updates/email-test", { title: "x", content: "y", category: "APP_UPDATE" })).status === 400);
  const q1 = await call(S.feadmcreator!, "POST", `/updates/${updateId}/email`);
  check("email it -> 202 with count", q1.status === 202 && q1.json.queued.topic === "platform_updates" && q1.json.queued.count >= 2, q1.json);
  const rows1 = await outbox("dedupe_key LIKE $1", [`update:${updateId}:%`]);
  const to1 = rows1.map((r: any) => r.user_id);
  check("queued for subscribers only (amara, jonas, kofi)", [ids.feadmamara, ids.feadmjonas, ids.feadmkofi].every((x) => to1.includes(x)) && !to1.includes(ids.feadmposter), rows1.length);
  check("suppressed address not queued", !to1.includes(ids.feadmbounce));
  check("unverified not queued", !to1.includes(ids.feadmunver));
  check("html: Markdown rendered, script gone, placeholders in place",
    rows1[0].html.includes("<strong>Faster</strong>") && !rows1[0].html.includes("<script") && rows1[0].html.includes("%%UNSUBSCRIBE_URL%%") && rows1[0].html.includes("%%DISPLAY_NAME_HTML%%"));
  check("subject has the version", rows1[0].subject === "[e2e] Version 9.9 is out (v9.9.0-e2e)", rows1[0].subject);
  const q2 = await call(S.feadmcreator!, "POST", `/updates/${updateId}/email`);
  check("second time -> 409 ALREADY_EMAILED", q2.status === 409 && q2.json.error.code === "ALREADY_EMAILED");
  const st1 = await call(S.feadmstaff!, "GET", `/updates/${updateId}/email`);
  check("admin sees it emailed, delivery pending", st1.json?.email?.emailed?.count === rows1.length && st1.json.email.delivery?.pending === rows1.length, st1.json);
  // Jonas unsubscribes between queueing and sending.
  await call(S.feadmjonas!, "PATCH", "/email/preferences", { topics: { platform_updates: false } });
  off = logSize();
  const run1 = await runEmailOutbox();
  await new Promise((r) => setTimeout(r, 300));
  check("sender: sent the others, skipped Jonas", run1.sent >= 2 && run1.skipped >= 1, run1);
  const rows2 = await outbox("dedupe_key LIKE $1", [`update:${updateId}:%`]);
  const jonasRow = rows2.find((r: any) => r.user_id === ids.feadmjonas);
  const amaraRow = rows2.find((r: any) => r.user_id === ids.feadmamara);
  check("Jonas skipped: unsubscribed", jonasRow?.status === "skipped" && jonasRow.skip_reason === "unsubscribed", jonasRow);
  check("Amara sent", amaraRow?.status === "sent" && amaraRow.sent_at !== null, amaraRow?.status);
  // The console driver prints our email (sendEmail log in this process, not the API's).
  const st2 = await call(S.feadmstaff!, "GET", `/updates/${updateId}/email`);
  check("delivery counts after sending", st2.json.email.delivery.sent >= 2 && st2.json.email.delivery.skipped >= 1 && st2.json.email.delivery.pending === 0, st2.json.email.delivery);
  // Another creator can't email someone else's update; marketing -> news_and_offers.
  const created2 = await call(S.feadmstaff!, "POST", "/updates", { title: "[e2e] Spring market day", content: "Come to the market, twenty chars.", category: "COMMUNITY" });
  check("creator can't email an admin's update -> 403", (await call(S.feadmcreator!, "POST", `/updates/${created2.json.update.id}/email`)).status === 403);
  const q3 = await call(S.feadmstaff!, "POST", `/updates/${created2.json.update.id}/email`);
  check("COMMUNITY goes to News and offers subscribers", q3.status === 202 && q3.json.queued.topic === "news_and_offers", q3.json);
  const nRows = await outbox("dedupe_key LIKE $1", [`update:${created2.json.update.id}:%`]);
  check("…amara and jonas (not kofi)", nRows.some((r: any) => r.user_id === ids.feadmamara) && !nRows.some((r: any) => r.user_id === ids.feadmkofi));

  // ------------------------------------------------------------------ unsubscribe links
  console.log("\n4. Unsubscribe links");
  const tokenA = createUnsubscribeToken(ids.feadmamara!, "news_and_offers");
  const info = await call(null, "GET", `/email/unsubscribe?token=${encodeURIComponent(tokenA)}`);
  check("info: topic, masked address, subscribed", info.status === 200 && info.json.unsubscribe.topic === "news_and_offers" && info.json.unsubscribe.email === "f*********@example.com" && info.json.unsubscribe.subscribed === true, info.json);
  check("GET never unsubscribes", (await pool.query("SELECT subscribed FROM email_subscriptions WHERE user_id = $1 AND topic = 'news_and_offers'", [ids.feadmamara])).rows[0].subscribed === true);
  const tampered = tokenA.replace("news_and_offers", "platform_updates");
  check("tampered token -> 400", (await call(null, "GET", `/email/unsubscribe?token=${encodeURIComponent(tampered)}`)).status === 400);
  check("garbage token -> 400", (await call(null, "POST", "/email/unsubscribe", { token: "abc" })).status === 400);
  const u1 = await call(null, "POST", "/email/unsubscribe", { token: tokenA });
  check("unsubscribe page button -> 200", u1.status === 200 && u1.json.unsubscribed.topic === "news_and_offers");
  const viaRow = (await pool.query("SELECT subscribed, changed_via FROM email_subscriptions WHERE user_id = $1 AND topic = 'news_and_offers'", [ids.feadmamara])).rows[0];
  check("off, recorded as unsubscribe_page", viaRow.subscribed === false && viaRow.changed_via === "unsubscribe_page", viaRow);
  check("other topics untouched", (await pool.query("SELECT subscribed FROM email_subscriptions WHERE user_id = $1 AND topic = 'platform_updates'", [ids.feadmamara])).rows[0].subscribed === true);
  check("again -> still 200 (idempotent)", (await call(null, "POST", "/email/unsubscribe", { token: tokenA })).status === 200);
  const tokenAct = createUnsubscribeToken(ids.feadmkofi!, "activity");
  const oc = await call(null, "POST", `/email/unsubscribe/one-click?token=${encodeURIComponent(tokenAct)}`, "List-Unsubscribe=One-Click", { "content-type": "application/x-www-form-urlencoded" });
  check("one-click (mail app button) -> 200", oc.status === 200, oc.json);
  const kofiAct = await pool.query("SELECT count(*) FILTER (WHERE NOT subscribed AND changed_via = 'one_click') AS off FROM email_subscriptions WHERE user_id = $1 AND topic LIKE 'activity_%'", [ids.feadmkofi]);
  check("activity link turns off all 8 activity topics", kofiAct.rows[0].off === "8", kofiAct.rows[0]);
  await pool.query("UPDATE site_settings SET maintenance_enabled = true, maintenance_started_at = now()");
  const tokenJ = createUnsubscribeToken(ids.feadmjonas!, "news_and_offers");
  check("unsubscribe works during maintenance", (await call(null, "POST", "/email/unsubscribe", { token: tokenJ })).status === 200);
  await pool.query("UPDATE site_settings SET maintenance_enabled = false, maintenance_started_at = NULL");

  // ------------------------------------------------------------------ complaint + outbox edge cases
  console.log("\n5. Complaints and the sender");
  const complaint = JSON.stringify({ type: "email.complained", data: { email_id: "em_3", to: ["feadmamara@example.com"] } });
  check("complaint -> 200", (await call(null, "POST", "/email/webhooks/resend", complaint, sign(complaint))).status === 200);
  const amaraTopics = await pool.query("SELECT count(*) FILTER (WHERE NOT subscribed) AS off, count(*) AS total FROM email_subscriptions WHERE user_id = $1", [ids.feadmamara]);
  check("complaint: every topic off for that address", amaraTopics.rows[0].off === "11" && amaraTopics.rows[0].total === "11", amaraTopics.rows[0]);
  // A news email still waiting for Amara is now skipped (suppressed).
  await runEmailOutbox();
  const amaraNews = (await outbox("dedupe_key = $1", [`update:${created2.json.update.id}:${ids.feadmamara}`]))[0];
  check("queued email to a complained address skipped", amaraNews?.status === "skipped" && ["suppressed", "unsubscribed"].includes(amaraNews.skip_reason), amaraNews?.skip_reason);
  // Stuck row recovery.
  await pool.query(
    `INSERT INTO email_outbox (kind, topic, user_id, to_email, subject, html, text, dedupe_key, status, locked_at, attempts)
     VALUES ('update_announcement', 'platform_updates', $1, 'x', 'Stuck', '<p>%%UNSUBSCRIBE_URL%%</p>', 'x', 'e2e-stuck', 'sending', now() - interval '1 hour', 1)`,
    [ids.feadmkofi],
  );
  const run2 = await runEmailOutbox();
  const stuck = (await outbox("dedupe_key = 'e2e-stuck'", []))[0];
  check("stuck 'sending' row recovered and sent", run2.recovered >= 1 && stuck.status === "sent" && stuck.attempts === 2 && stuck.to_email === "feadmkofi@example.com", { run2, status: stuck.status, attempts: stuck.attempts });

  // ------------------------------------------------------------------ opportunity review emails
  console.log("\n6. Opportunity review emails");
  const mkOpp = async (title: string, status: string, publishedAgo: string | null, type = "INTERNSHIP", mode = "REMOTE", poster = ids.feadmposter) => {
    const r = await pool.query(
      `INSERT INTO opportunities (poster_id, status, title, company_name, location, employment_type, work_mode, summary, description, apply_url, closes_at, published_at)
       VALUES ($1, $2, $3, 'Fe Farms', 'Kigali', $4, $5, 'Summary.', 'Description.', 'https://example.com/apply', now() + interval '30 days', ${publishedAgo === null ? "NULL" : `now() - interval '${publishedAgo}'`}) RETURNING id`,
      [poster, status, title, type, mode],
    );
    return r.rows[0].id as string;
  };
  const pending = await mkOpp("[e2e] Pending intern role", "pending", null);
  off = logSize();
  const ap = await call(S.feadmstaff!, "POST", `/opportunities/${pending}/approve`);
  check("(setup) approved", ap.status === 200, ap.json);
  await new Promise((r) => setTimeout(r, 500));
  check("poster got 'Your opportunity is live'", /to:\s+feadmposter@example.com\nsubject: Your opportunity is live/.test(logSince(off)), logSince(off).slice(-400));
  off = logSize();
  const rj = await call(S.feadmstaff!, "POST", `/opportunities/${pending}/reject`, { reason: "The apply link is broken, please fix it." });
  check("(setup) taken down", rj.status === 200, rj.json);
  await new Promise((r) => setTimeout(r, 500));
  check("poster got 'was taken down' with the reason", /subject: Your opportunity was taken down[\s\S]*apply link is broken/.test(logSince(off)));

  // ------------------------------------------------------------------ opportunity digest
  console.log("\n7. Opportunity digest");
  const o1 = await mkOpp("[e2e] Remote internship", "published", "2 hours", "INTERNSHIP", "REMOTE");
  const o2 = await mkOpp("[e2e] On-site full time", "published", "3 hours", "FULL_TIME", "ON_SITE");
  const o3 = await mkOpp("[e2e] Old remote internship", "published", "3 days", "INTERNSHIP", "REMOTE");
  // Kofi: no filters (everything); Amara complained (all off); poster subscribes too (own ones left out).
  await call(S.feadmposter!, "PATCH", "/email/preferences", { topics: { opportunity_digest: true } });
  await call(S.feadmjonas!, "PATCH", "/email/preferences", { topics: { opportunity_digest: true }, opportunityFilters: { employmentTypes: ["FULL_TIME"], workModes: [] } });
  const d1 = await runOpportunityDigestIfDue(new Date());
  check("digest ran", d1.ran === true, d1);
  const dRows = await outbox("kind = 'opportunity_digest'", []);
  const kofiD = dRows.find((r: any) => r.user_id === ids.feadmkofi);
  const jonasD = dRows.find((r: any) => r.user_id === ids.feadmjonas);
  check("Kofi (no filters): both new ones, not the 3-day-old one", kofiD && kofiD.text.includes("Remote internship") && kofiD.text.includes("On-site full time") && !kofiD.text.includes("Old remote"), kofiD?.text);
  check("subject counts them", kofiD?.subject === "2 new opportunities on Far Farm Land", kofiD?.subject);
  check("Jonas (FULL_TIME only): just the full-time one", jonasD && jonasD.text.includes("On-site full time") && !jonasD.text.includes("Remote internship") && jonasD.subject === "1 new opportunity on Far Farm Land", jonasD?.text);
  check("poster gets none (only their own were new)", !dRows.some((r: any) => r.user_id === ids.feadmposter));
  check("Amara (all off) gets none", !dRows.some((r: any) => r.user_id === ids.feadmamara));
  const d2 = await runOpportunityDigestIfDue(new Date());
  check("second run the same day does nothing", d2.ran === false && (await outbox("kind = 'opportunity_digest'", [])).length === dRows.length, d2);
  void o1; void o2; void o3;

  // ------------------------------------------------------------------ activity digest
  console.log("\n8. Activity digest");
  const post = (await pool.query(
    `INSERT INTO posts (author_id, category, title, description, content, published_at, created_at)
     VALUES ($1, 'BLOG', '[e2e] My farm blog', 'A description for the digest test.', '<p>Hi</p>', now() - interval '2 days', now() - interval '2 days') RETURNING id`,
    [ids.feadmposter],
  )).rows[0].id;
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [post]);
  await call(S.feadmjonas!, "PUT", `/posts/${post}/like`);
  await call(S.feadmkofi!, "PUT", `/posts/${post}/like`);
  await call(S.feadmposter!, "PUT", `/posts/${post}/like`); // own: not counted
  await call(S.feadmjonas!, "PUT", `/posts/${post}/save`);
  await call(S.feadmjonas!, "PUT", `/follows/${ids.feadmposter}`);
  await pool.query("INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [ids.feadmkofi, ids.feadmposter]);
  const top = await call(S.feadmposter!, "POST", `/posts/${post}/comments`, { text: "Thanks everyone for reading" });
  const reply = await call(S.feadmjonas!, "POST", `/comments/${top.json?.comment?.id}/replies`, { text: "Great post, thanks!" });
  check("(setup) comment + reply", top.status === 201 && reply.status === 201, [top.json, reply.json]);
  await call(S.feadmkofi!, "POST", `/posts/${post}/comments`, { text: "Interesting read" });
  // Chat: an unread DM from Jonas, a muted DM from Kofi, a room message mentioning the
  // poster and one that doesn't.
  const dmKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const dmJonas = (await pool.query(
    `INSERT INTO chat_rooms (name, is_direct_message, dm_key) VALUES ('dm', true, $1) RETURNING id`,
    [dmKey(ids.feadmjonas!, ids.feadmposter!)],
  )).rows[0].id;
  const dmKofi = (await pool.query(
    `INSERT INTO chat_rooms (name, is_direct_message, dm_key) VALUES ('dm', true, $1) RETURNING id`,
    [dmKey(ids.feadmkofi!, ids.feadmposter!)],
  )).rows[0].id;
  const digestRoom = (await pool.query(
    `INSERT INTO chat_rooms (name, category, owner_id) VALUES ('[e2e] Digest room', 'general', $1) RETURNING id`,
    [ids.feadmjonas],
  )).rows[0].id;
  await pool.query(
    `INSERT INTO chat_members (room_id, user_id, last_read_at, alerts_muted_until) VALUES
       ($1, $3, now() - interval '1 hour', NULL), ($1, $4, now() - interval '1 hour', NULL),
       ($2, $5, now() - interval '1 hour', NULL), ($2, $4, now() - interval '1 hour', 'infinity'),
       ($6, $3, now() - interval '1 hour', NULL), ($6, $4, now() - interval '1 hour', NULL)`,
    [dmJonas, dmKofi, ids.feadmjonas, ids.feadmposter, ids.feadmkofi, digestRoom],
  );
  await pool.query(
    `INSERT INTO chat_messages (room_id, sender_id, content) VALUES ($1, $2, 'hello there'), ($3, $4, 'muted hello')`,
    [dmJonas, ids.feadmjonas, dmKofi, ids.feadmkofi],
  );
  // Calls from Jonas: a missed one counts like a message, an answered one doesn't.
  await pool.query(
    `INSERT INTO chat_messages (room_id, sender_id, type, content, call_kind, call_outcome, call_length_seconds)
     VALUES ($1, $2, 'CALL', 'Missed voice call', 'audio', 'missed', 0),
            ($1, $2, 'CALL', 'Video call · 2:05', 'video', 'completed', 125)`,
    [dmJonas, ids.feadmjonas],
  );
  const roomMention = (await pool.query(
    `INSERT INTO chat_messages (room_id, sender_id, content) VALUES ($1, $2, '@feadmposter look') RETURNING id`,
    [digestRoom, ids.feadmjonas],
  )).rows[0].id;
  await pool.query(`INSERT INTO chat_mentions (message_id, user_id, room_id) VALUES ($1, $2, $3)`, [roomMention, ids.feadmposter, digestRoom]);
  await pool.query(`INSERT INTO chat_messages (room_id, sender_id, content) VALUES ($1, $2, 'just chatting')`, [digestRoom, ids.feadmjonas]);
  // Poster turned post likes off: that section must not appear.
  await call(S.feadmposter!, "PATCH", "/email/preferences", { topics: { activity_post_likes: false } });
  const a1 = await runActivityDigestIfDue(new Date());
  check("activity digest ran", a1.ran === true, a1);
  const posterA = (await outbox("kind = 'activity_digest' AND user_id = $1", [ids.feadmposter]))[0];
  check("poster gets one activity digest", posterA !== undefined);
  const t = posterA?.text ?? "";
  check("followers listed (Jonas/Kofi)", /new follower/.test(t) && t.includes("Fe kofi"), t);
  check("reply to their comment counted as a reply", /1 reply to your comments/.test(t), t);
  check("Kofi's comment counted as a comment on the post (reply not double-counted)", /1 comment on your posts/.test(t), t);
  check("saves: count only, no names", /saved once/.test(t) && !/My farm blog: Fe jonas\n.*saved/.test(t), t);
  check("likes section left out (turned off)", !/like on your posts|likes on your posts/.test(t), t);
  check("own like not counted anywhere", !/Fe feadmposter|Fe poster.*liked/.test(t));
  check("unread DMs: the message and the missed call from Jonas (not the answered call), linked (the muted one left out)", /2 unread direct messages\n/.test(t) && t.includes(`/chat/dm/${dmJonas}`) && !t.includes(`/chat/dm/${dmKofi}`), t);
  check("room: only the message for them, with the room name", /1 unread message for you in chat rooms/.test(t) && t.includes("[e2e] Digest room") && t.includes(`/chat/pub/${digestRoom}`), t);
  check("Kofi (activity all off) gets none", (await outbox("kind = 'activity_digest' AND user_id = $1", [ids.feadmkofi])).length === 0);
  check("same day again: nothing", (await runActivityDigestIfDue(new Date())).ran === false);
  const sentA = await runEmailOutbox();
  const posterSent = (await outbox("kind = 'activity_digest' AND user_id = $1", [ids.feadmposter]))[0];
  check("digest sent by the sender, name filled in", posterSent.status === "sent" && sentA.sent >= 1, posterSent.status);
} finally {
  await pool.query("UPDATE site_settings SET maintenance_enabled = false, maintenance_started_at = NULL");
  await cleanup();
  await pool.query("DELETE FROM email_outbox WHERE dedupe_key = 'e2e-stuck'");
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users,
            (SELECT count(*) FROM email_outbox) AS outbox,
            (SELECT count(*) FROM email_suppressions WHERE email LIKE 'feadm%') AS sup,
            (SELECT count(*) FROM app_updates WHERE title LIKE '[e2e]%') AS updates,
            (SELECT count(*) FROM email_digest_runs) AS runs`,
  );
  console.log("left over:", JSON.stringify(left.rows[0]));
  redis.disconnect();
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
