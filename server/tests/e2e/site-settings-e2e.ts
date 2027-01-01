// Site settings (phase 8) end-to-end. API on :5055, NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { SignJWT } = await import(`${ROOT}/node_modules/jose/dist/webapi/index.js`);
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS, JWT_AUDIENCE, JWT_ISSUER } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { ACCESS_TOKEN_SECRET } = await import(`${ROOT}/src/config/env.ts`);
const { loginWithOAuthIdentity } = await import(`${ROOT}/src/features/auth/auth.oauth.service.ts`);

const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 700));
  }
};
type Session = { cookie: string };
const call = async (s: Session | null, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {};
  if (s !== null) headers["cookie"] = s.cookie;
  let payload: string | undefined;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
};
const login = async (username: string) => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  const json: any = await res.json().catch(() => null);
  let session: Session | null = null;
  if (res.status === 200) session = { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
  return { status: res.status, json, session };
};

// Keep the real settings, put them back at the end whatever happens.
const original = (await pool.query("SELECT * FROM site_settings WHERE singleton")).rows[0];
const restoreSettings = async () => {
  await pool.query(
    `UPDATE site_settings SET maintenance_enabled = $1, maintenance_message = $2, maintenance_started_at = $3,
       registrations_open = $4, registrations_closed_message = $5, announcement_message = $6, announcement_tone = $7,
       announcement_link_url = $8, announcement_link_label = $9, announcement_published_at = $10, announcement_ends_at = $11,
       updated_by = $12, updated_at = $13 WHERE singleton`,
    [original.maintenance_enabled, original.maintenance_message, original.maintenance_started_at, original.registrations_open,
     original.registrations_closed_message, original.announcement_message, original.announcement_tone, original.announcement_link_url,
     original.announcement_link_label, original.announcement_published_at, original.announcement_ends_at, original.updated_by, original.updated_at],
  );
};

const NAMES = ["feadmsuper", "feadmadmin", "feadmmember"];
const ROLE: Record<string, string> = { feadmsuper: "developer_super_admin", feadmadmin: "developer_admin", feadmmember: "user" };
const cleanupData = async () => {
  await pool.query(`DELETE FROM moderation_actions WHERE actor_username LIKE 'feadm%'`);
  await pool.query(`DELETE FROM posts WHERE author_id IN (SELECT id FROM users WHERE username LIKE 'feadm%')`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%' OR email LIKE 'feadm%@example.com'`);
};

try {
  await cleanupData();
  await pool.query(
    `UPDATE site_settings SET maintenance_enabled = false, maintenance_message = NULL, maintenance_started_at = NULL,
       registrations_open = true, registrations_closed_message = NULL, announcement_message = NULL, announcement_tone = 'info',
       announcement_link_url = NULL, announcement_link_label = NULL, announcement_published_at = NULL, announcement_ends_at = NULL
     WHERE singleton`,
  );
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  const ids: Record<string, string> = {};
  for (const name of NAMES) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), $5) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name}`, hash, ROLE[name]],
    );
    ids[name] = r.rows[0].id;
  }
  const post = await pool.query(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'BLOG', 'Maintenance test post', 'A description for the test.', 'Body of the test post.', now()) RETURNING id`,
    [ids.feadmmember],
  );
  const postId = post.rows[0].id;
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [postId]);
  const S: Record<string, Session> = {};
  for (const name of NAMES) {
    const l = await login(name);
    if (l.session === null) throw new Error(`login ${name}: ${l.status}`);
    S[name] = l.session;
  }

  console.log("\n1. Reading");
  const s0 = await call(null, "GET", "/site");
  check("GET /site for everyone", s0.status === 200 && s0.json.site.maintenance.enabled === false && s0.json.site.registrations.open === true && s0.json.site.announcement === null, s0.json);
  check("member can't open admin settings", (await call(S.feadmmember!, "GET", "/admin/settings")).status === 403);
  const a0 = await call(S.feadmadmin!, "GET", "/admin/settings");
  check("admin reads settings, may only change the announcement", a0.status === 200 && a0.json.settings.viewerCan.changeMaintenance === false && a0.json.settings.viewerCan.changeAnnouncement === true, a0.json);
  check("super admin may change everything", (await call(S.feadmsuper!, "GET", "/admin/settings")).json?.settings?.viewerCan?.changeMaintenance === true);

  console.log("\n2. Announcement");
  check("empty body -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", {})).status === 400);
  check("unknown field -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { theme: "dark" })).status === 400);
  check("link without text -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi", linkUrl: "https://example.com" } })).json?.error?.fields?.announcement !== undefined);
  check("http link -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi", linkUrl: "http://example.com", linkLabel: "Go" } })).status === 400);
  check("two lines -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi\nthere" } })).status === 400);
  check("end in the past -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi", endsAt: "2020-01-01T00:00:00Z" } })).json?.error?.fields?.announcement?.[0]?.includes("future"));
  check("end too far -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi", endsAt: "2030-01-01T00:00:00Z" } })).status === 400);
  check("bad tone -> 400", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "Hi", tone: "loud" } })).status === 400);
  check("admin can't switch maintenance -> 403", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { maintenanceEnabled: true })).json?.error?.code === "SUPER_ADMIN_REQUIRED");
  check("…nor registrations, and nothing in the request is saved", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { registrationsOpen: false, announcement: { message: "Sneaky" } })).status === 403 && (await call(null, "GET", "/site")).json.site.announcement === null);

  const ends = new Date(Date.now() + 3 * 86400000).toISOString();
  const up = await call(S.feadmadmin!, "PATCH", "/admin/settings", {
    announcement: { message: "  New marketplace opens Monday!  ", tone: "success", linkUrl: "https://example.com/market", linkLabel: "Read more", endsAt: ends },
  });
  check("admin puts up an announcement", up.status === 200 && up.json.changed.join() === "announcement" && up.json.settings.announcement.live === true && up.json.settings.updatedBy.username === "feadmadmin", up.json);
  const s1 = (await call(null, "GET", "/site")).json.site;
  check("everyone sees it (trimmed, with link and end)", s1.announcement?.message === "New marketplace opens Monday!" && s1.announcement.tone === "success" && s1.announcement.link?.label === "Read more" && s1.announcement.endsAt !== null, s1);
  const same = await call(S.feadmadmin!, "PATCH", "/admin/settings", {
    announcement: { message: "New marketplace opens Monday!", tone: "success", linkUrl: "https://example.com/market", linkLabel: "Read more", endsAt: ends },
  });
  check("the same one again changes nothing (not shown again to people who closed it)", same.json?.changed?.length === 0 && same.json.settings.announcement.publishedAt === s1.announcement.publishedAt, same.json);
  const edit = await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "New marketplace opens Tuesday!" } });
  check("a new text is a new announcement (new publish time, no link, no end)", edit.json?.settings?.announcement?.publishedAt !== s1.announcement.publishedAt && edit.json.settings.announcement.link === null && edit.json.settings.announcement.endsAt === null && edit.json.settings.announcement.tone === "info", edit.json);
  await pool.query("UPDATE site_settings SET announcement_ends_at = now() - interval '1 minute'");
  check("after its end it's hidden for everyone", (await call(null, "GET", "/site")).json.site.announcement === null);
  check("admin still sees it, not live", (await call(S.feadmadmin!, "GET", "/admin/settings")).json?.settings?.announcement?.live === false);
  const down = await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: null });
  check("take it down", down.json?.changed?.join() === "announcement" && down.json.settings.announcement === null);
  check("take down again changes nothing", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: null })).json?.changed?.length === 0);

  console.log("\n3. Maintenance");
  const m = await call(S.feadmsuper!, "PATCH", "/admin/settings", { maintenanceEnabled: true, maintenanceMessage: "Upgrading the database, back by noon." });
  check("super admin switches maintenance on", m.status === 200 && m.json.settings.maintenance.enabled === true && m.json.settings.maintenance.startedAt !== null, m.json);
  const startedAt = m.json?.settings?.maintenance?.startedAt;
  const s2 = (await call(null, "GET", "/site")).json.site;
  check("everyone sees maintenance with its message", s2.maintenance.enabled === true && s2.maintenance.message === "Upgrading the database, back by noon.");
  const blocked = await call(S.feadmmember!, "POST", `/posts/${postId}/comments`, { text: "Hello during maintenance" });
  check("member's change -> 503 MAINTENANCE_MODE with the message", blocked.status === 503 && blocked.json.error.code === "MAINTENANCE_MODE" && blocked.json.error.maintenanceMessage === "Upgrading the database, back by noon.", blocked);
  check("member's like is blocked too", (await call(S.feadmmember!, "POST", `/posts/${postId}/like`)).status === 503);
  check("reading still works", (await call(S.feadmmember!, "GET", `/posts/${postId}`)).status === 200 && (await call(null, "GET", "/posts")).status === 200);
  check("sign-up blocked", (await call(null, "POST", "/auth/register", { email: "feadmnew@example.com", password: PASSWORD, confirmPassword: PASSWORD })).json?.error?.code === "MAINTENANCE_MODE");
  check("logged-out appeal submit blocked", (await call(null, "POST", "/appeals", { token: "x".repeat(43), message: "Please let me back in, thank you." })).json?.error?.code === "MAINTENANCE_MODE");
  check("appeal status check still allowed during maintenance", (await call(null, "POST", "/appeals/status", { token: "x".repeat(43) })).status !== 503);
  check("account restore still allowed during maintenance", (await call(null, "POST", "/auth/account/restore", { token: "x".repeat(43) })).status !== 503);
  const ml = await login("feadmmember");
  check("members can still log in", ml.status === 200);
  check("…and log out", ml.session !== null && (await call(ml.session, "POST", "/auth/logout")).status !== 503);
  check("forgot password still works", (await call(null, "POST", "/auth/password/forgot", { email: "feadmmember@example.com", turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" })).status !== 503);
  check("ending a session still works", (await call(S.feadmmember!, "DELETE", "/auth/sessions/00000000-0000-7000-8000-000000000000")).status !== 503);
  const ac = await call(S.feadmadmin!, "POST", `/posts/${postId}/comments`, { text: "Admin comment during maintenance" });
  check("admins can still change things", ac.status === 201, ac);
  check("admin tools work", (await call(S.feadmadmin!, "PATCH", "/admin/settings", { announcement: { message: "We're upgrading, back soon." , tone: "warning"} })).status === 200);

  const key = new TextEncoder().encode(ACCESS_TOKEN_SECRET);
  const expired = await new SignJWT({ role: "developer_admin", sid: "00000000-0000-7000-8000-000000000000", iat_ms: Date.now() - 3600000 })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(ids.feadmadmin).setIssuer(JWT_ISSUER).setAudience(JWT_AUDIENCE)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 3600).setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(key);
  const ex = await call({ cookie: `__Host-ffl_at=${expired}` }, "POST", `/posts/${postId}/comments`, { text: "Expired token" });
  check("expired token -> 401 ACCESS_TOKEN_EXPIRED (so the site refreshes and retries)", ex.status === 401 && ex.json.error.code === "ACCESS_TOKEN_EXPIRED", ex);
  const forged = await new SignJWT({ role: "developer_admin", sid: "x", iat_ms: Date.now() })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(ids.feadmmember).setIssuer(JWT_ISSUER).setAudience(JWT_AUDIENCE)
    .setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode("not-the-secret-not-the-secret-not-the-secret"));
  check("token with a wrong signature -> 503", (await call({ cookie: `__Host-ffl_at=${forged}` }, "POST", `/posts/${postId}/comments`, { text: "Forged" })).status === 503);
  await pool.query("UPDATE users SET role = 'user' WHERE id = $1", [ids.feadmadmin]);
  check("an admin demoted a minute ago is blocked (role read from the database)", (await call(S.feadmadmin!, "POST", `/posts/${postId}/comments`, { text: "Demoted" })).status === 503);
  await pool.query("UPDATE users SET role = 'developer_admin' WHERE id = $1", [ids.feadmadmin]);

  const m2 = await call(S.feadmsuper!, "PATCH", "/admin/settings", { maintenanceMessage: "Almost done." });
  check("changing the message keeps the start time", m2.json?.settings?.maintenance?.startedAt === startedAt && m2.json.settings.maintenance.message === "Almost done.", m2.json);
  const m3 = await call(S.feadmsuper!, "PATCH", "/admin/settings", { maintenanceEnabled: false, maintenanceMessage: "" });
  check("switch off ('' message = standard text)", m3.json?.settings?.maintenance?.enabled === false && m3.json.settings.maintenance.startedAt === null && m3.json.settings.maintenance.message === null, m3.json);
  check("members can change things again", (await call(S.feadmmember!, "POST", `/posts/${postId}/comments`, { text: "Hello after maintenance" })).status === 201);

  console.log("\n4. Registrations");
  const r = await call(S.feadmsuper!, "PATCH", "/admin/settings", { registrationsOpen: false, registrationsClosedMessage: "Sign-ups reopen in January." });
  check("super admin closes registrations", r.json?.settings?.registrations?.open === false);
  const reg = await call(null, "POST", "/auth/register", { email: "feadmnew@example.com", password: PASSWORD, confirmPassword: PASSWORD });
  check("sign-up -> 403 REGISTRATIONS_CLOSED with the admin's message", reg.status === 403 && reg.json.error.code === "REGISTRATIONS_CLOSED" && reg.json.error.message === "Sign-ups reopen in January.", reg);
  check("members still log in", (await login("feadmmember")).status === 200);
  const oNew = await loginWithOAuthIdentity({ provider: "github", providerUserId: "feadm-gh-1", email: "feadmgh@example.com", emailVerified: true, usernameHint: "feadmgh" });
  check("Google/GitHub can't create an account", oNew.outcome === "registrations_closed", oNew);
  const oOld = await loginWithOAuthIdentity({ provider: "github", providerUserId: "feadm-gh-2", email: "feadmmember@example.com", emailVerified: true, usernameHint: null });
  check("…but an existing member logs in with it", oOld.outcome === "logged_in", oOld);
  await call(S.feadmsuper!, "PATCH", "/admin/settings", { registrationsOpen: true });
  check("reopened: sign-up works", (await call(null, "POST", "/auth/register", { email: "feadmnew@example.com", password: PASSWORD, confirmPassword: PASSWORD, turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" })).status === 201);
  await call(S.feadmsuper!, "PATCH", "/admin/settings", { maintenanceEnabled: true });
  check("maintenance also stops Google/GitHub sign-ups", (await loginWithOAuthIdentity({ provider: "github", providerUserId: "feadm-gh-3", email: "feadmgh3@example.com", emailVerified: true, usernameHint: "feadmgh" })).outcome === "registrations_closed");
  await call(S.feadmsuper!, "PATCH", "/admin/settings", { maintenanceEnabled: false });
  check("open + no maintenance: Google/GitHub creates the account", (await loginWithOAuthIdentity({ provider: "github", providerUserId: "feadm-gh-4", email: "feadmgh4@example.com", emailVerified: true, usernameHint: "feadmgh" })).outcome === "logged_in");

  console.log("\n5. Log and dashboard");
  const log = await call(S.feadmsuper!, "GET", "/admin/actions?targetType=site&limit=100");
  const acts = log.json?.actions ?? [];
  check("every change is logged with before and after", log.status === 200 && acts.length === 11 && acts.every((a: any) => a.action === "site.settings_update"), { n: acts.length });
  const firstOn = acts.find((a: any) => a.details.after?.maintenanceEnabled === true && a.details.after?.maintenanceMessage === "Upgrading the database, back by noon.");
  check("log details", firstOn?.details?.before?.maintenanceEnabled === false && firstOn.actor.username === "feadmsuper" && firstOn.subject === null, firstOn);
  check("log filter by action", (await call(S.feadmsuper!, "GET", "/admin/actions?action=site.settings_update")).json?.actions?.length === 11);
  const d = (await call(S.feadmadmin!, "GET", "/admin/dashboard")).json?.dashboard;
  check("dashboard shows the switches", d?.site?.maintenanceEnabled === false && d.site.registrationsOpen === true && d.site.announcementLive === true, d?.site);
} finally {
  await cleanupData();
  await pool.query("DELETE FROM moderation_actions WHERE action = 'site.settings_update' AND actor_id IS NULL AND actor_username LIKE 'feadm%'");
  await restoreSettings();
  const after = (await pool.query("SELECT maintenance_enabled, registrations_open, announcement_message FROM site_settings")).rows[0];
  console.log("settings restored:", JSON.stringify(after));
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
