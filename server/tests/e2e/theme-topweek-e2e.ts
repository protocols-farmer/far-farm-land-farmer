// Personal theme + Top of the week, end-to-end. API on :5055, NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);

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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 600));
  }
};
type Session = { cookie: string };
const call = async (s: Session | null, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {};
  if (s !== null) headers["cookie"] = s.cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json, headers: res.headers };
};
const login = async (username: string) => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username}: ${res.status}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
};

const NAMES = ["feadmauthor", "feadmfan1", "feadmfan2", "feadmfan3", "feadmunverified", "feadmbanned"];
const redis = new Redis(REDIS_URL);
const TOP_KEY = `${REDIS_KEY_PREFIX}cache:posts-top-week`;
const cleanup = async () => {
  await pool.query(`DELETE FROM posts WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
  await redis.del(TOP_KEY);
};
const top = async () => {
  await redis.del(TOP_KEY);
  return call(null, "GET", "/posts/top-week");
};
const mine = (r: any, ids: string[]) => (r.json?.posts ?? []).filter((p: any) => ids.includes(p.id));

const ids: Record<string, string> = {};
try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of NAMES) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), CASE WHEN $5 THEN NULL ELSE now() END) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name}`, hash, name === "feadmunverified"],
    );
    ids[name] = r.rows[0].id;
    await redis.del(`${REDIS_KEY_PREFIX}rl:theme:account:${r.rows[0].id}`);
  }
  const S: Record<string, Session> = {};
  for (const name of NAMES) S[name] = await login(name);

  // ------------------------------------------------------------------ theme
  console.log("\n1. Personal theme");
  const me0 = await call(S.feadmfan1!, "GET", "/auth/me");
  check("new account starts on dark (the site default)", me0.json?.user?.theme === "dark", me0.json?.user);
  check("logged out -> 401", (await call(null, "PUT", "/profile/theme", { theme: "dark" })).status === 401);
  const bad = await call(S.feadmfan1!, "PUT", "/profile/theme", { theme: "blue" });
  check("unknown theme -> 400 with the field", bad.status === 400 && bad.json?.error?.fields?.theme !== undefined, bad.json);
  check("extra field -> 400", (await call(S.feadmfan1!, "PUT", "/profile/theme", { theme: "dark", x: 1 })).status === 400);
  const light = await call(S.feadmfan1!, "PUT", "/profile/theme", { theme: "light" });
  check("set light -> 200 with the whole user", light.status === 200 && light.json?.user?.theme === "light" && light.json.user.username === "feadmfan1", light.json);
  check("kept on the account (another login sees it)", (await call(await login("feadmfan1"), "GET", "/auth/me")).json?.user?.theme === "light");
  check("back to system", (await call(S.feadmfan1!, "PUT", "/profile/theme", { theme: "system" })).json?.user?.theme === "system");
  check("works without a verified email", (await call(S.feadmunverified!, "PUT", "/profile/theme", { theme: "light" })).json?.user?.theme === "light");
  check("database refuses other values", await pool.query("UPDATE users SET theme_preference = 'pink' WHERE id = $1", [ids.feadmfan1]).then(() => false, () => true));
  await pool.query("UPDATE site_settings SET maintenance_enabled = true, maintenance_started_at = now()");
  check("allowed during maintenance", (await call(S.feadmfan2!, "PUT", "/profile/theme", { theme: "light" })).status === 200);
  check("other writes still blocked then", (await call(S.feadmfan2!, "PATCH", "/profile", { bio: "hello there" })).json?.error?.code === "MAINTENANCE_MODE");
  await pool.query("UPDATE site_settings SET maintenance_enabled = false, maintenance_started_at = NULL");
  await redis.set(`${REDIS_KEY_PREFIX}rl:theme:account:${ids.feadmfan3}`, "60", "EX", 600);
  const limited = await call(S.feadmfan3!, "PUT", "/profile/theme", { theme: "dark" });
  check("own rate limit -> 429 with Retry-After", limited.status === 429 && limited.headers.get("retry-after") !== null);
  check("…which doesn't touch the profile limit", (await call(S.feadmfan3!, "PATCH", "/profile", { bio: "still works" })).status === 200);

  // ------------------------------------------------------------------ top of the week
  console.log("\n2. Top of the week");
  const makePost = async (title: string, author: string, publishedDaysAgo = 1) => {
    const r = await pool.query(
      `INSERT INTO posts (author_id, category, title, description, content, published_at, created_at)
       VALUES ($1, 'BLOG', $2, 'A test post for the weekly top list.', '<p>Hello</p>',
               now() - make_interval(days => $3), now() - make_interval(days => $3)) RETURNING id`,
      [ids[author], title, publishedDaysAgo],
    );
    await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [r.rows[0].id]);
    return r.rows[0].id as string;
  };
  const A = await makePost("[e2e] Post A likes", "feadmauthor");
  const B = await makePost("[e2e] Post B comments", "feadmauthor");
  const C = await makePost("[e2e] Post C old likes", "feadmauthor");
  const D = await makePost("[e2e] Post D banned author", "feadmbanned");
  const E = await makePost("[e2e] Post E self-likes", "feadmauthor");
  const ours = [A, B, C, D, E];

  const empty = await top();
  check("public, no login needed", empty.status === 200 && Array.isArray(empty.json?.posts));
  check("no activity yet: none of our posts (no filler)", mine(empty, ours).length === 0, mine(empty, ours));
  check("says which window it covers", typeof empty.json?.since === "string" && typeof empty.json?.until === "string");
  const windowDays = (Date.parse(empty.json?.until) - Date.parse(empty.json?.since)) / 86400000;
  check("window is 7 days", Math.abs(windowDays - 7) < 0.01, windowDays);

  // A: 3 likes = 3 points. B: 1 like + 1 comment = 4 points. C: 2 likes, older than a week.
  for (const fan of ["feadmfan1", "feadmfan2", "feadmfan3"]) await call(S[fan]!, "PUT", `/posts/${A}/like`);
  await call(S.feadmfan1!, "PUT", `/posts/${B}/like`);
  const comment = await call(S.feadmfan2!, "POST", `/posts/${B}/comments`, { text: "Great write-up, thanks!" });
  check("(setup) comment posted", comment.status === 201, comment.json);
  for (const fan of ["feadmfan1", "feadmfan2"]) await call(S[fan]!, "PUT", `/posts/${C}/like`);
  await pool.query("UPDATE post_likes SET created_at = now() - interval '8 days' WHERE post_id = $1", [C]);
  // E: only the author likes, saves and comments on it.
  await call(S.feadmauthor!, "PUT", `/posts/${E}/like`);
  await call(S.feadmauthor!, "PUT", `/posts/${E}/save`);
  await call(S.feadmauthor!, "POST", `/posts/${E}/comments`, { text: "My own comment here" });
  // D: liked, but its author is banned.
  await call(S.feadmfan1!, "PUT", `/posts/${D}/like`);
  await pool.query("UPDATE users SET status = 'banned', banned_at = now(), ban_reason = 'test' WHERE id = $1", [ids.feadmbanned]);

  const t1 = await top();
  const list1 = mine(t1, ours);
  check("B (like + comment = 4) above A (3 likes = 3)", list1[0]?.id === B && list1[1]?.id === A, list1.map((p: any) => [p.title, p.week]));
  check("week counts and points", list1[0]?.week?.likes === 1 && list1[0].week.comments === 1 && list1[0].week.points === 4 && list1[1]?.week?.likes === 3 && list1[1].week.points === 3);
  check("likes older than 7 days don't count", !list1.some((p: any) => p.id === C));
  check("the author's own likes, saves and comments don't count", !list1.some((p: any) => p.id === E));
  check("a banned author's post is left out", !list1.some((p: any) => p.id === D));
  check("summary like the feed, all-time counts too", list1[1]?.author?.username === "feadmauthor" && list1[1].counts.likes === 3 && list1[1].status === "published" && !("viewer" in list1[1]));
  check("at most 5", t1.json.posts.length <= 5);

  // A save is worth 2: A gets 2 saves -> 3 + 4 = 7, goes first.
  await call(S.feadmfan1!, "PUT", `/posts/${A}/save`);
  await call(S.feadmfan2!, "PUT", `/posts/${A}/save`);
  const t2 = mine(await top(), ours);
  check("saves count 2 each: A (7) now first", t2[0]?.id === A && t2[0].week.saves === 2 && t2[0].week.points === 7, t2.map((p: any) => p.week));

  // An unlike takes the point away.
  await call(S.feadmfan1!, "DELETE", `/posts/${B}/like`);
  const t3 = mine(await top(), ours);
  check("unlike: B drops to 3", t3.find((p: any) => p.id === B)?.week?.points === 3);

  // A deleted comment no longer counts; B then has nothing this week.
  await call(S.feadmfan2!, "DELETE", `/comments/${comment.json?.comment?.id}`);
  const t4 = mine(await top(), ours);
  check("deleted comment no longer counts: B gone", !t4.some((p: any) => p.id === B), t4.map((p: any) => [p.title, p.week]));

  // A removed post disappears.
  await pool.query("UPDATE posts SET removed_at = now(), removal_reason = 'test' WHERE id = $1", [A]);
  check("removed post left out", !mine(await top(), ours).some((p: any) => p.id === A));
  await pool.query("UPDATE posts SET removed_at = NULL, removal_reason = NULL WHERE id = $1", [A]);

  // Cache: a second request answers from Redis until it expires.
  await redis.del(TOP_KEY);
  await call(null, "GET", "/posts/top-week");
  const ttl = await redis.ttl(TOP_KEY);
  check("cached for 5 minutes", ttl > 290 && ttl <= 300, ttl);
  await pool.query("UPDATE posts SET removed_at = now(), removal_reason = 'test' WHERE id = $1", [A]);
  check("served from the cache meanwhile", mine(await call(null, "GET", "/posts/top-week"), ours).some((p: any) => p.id === A));
  await redis.set(TOP_KEY, "not json", "EX", 60);
  check("unreadable cache -> counted again", (await call(null, "GET", "/posts/top-week")).status === 200);
  const byId = await call(null, "GET", `/posts/${B}`);
  check("/posts/:id still works (route order)", byId.status === 200, [byId.status, byId.json]);
} finally {
  await pool.query("UPDATE site_settings SET maintenance_enabled = false, maintenance_started_at = NULL");
  await cleanup();
  const left = await pool.query(
    "SELECT (SELECT count(*) FROM posts WHERE title LIKE '[e2e]%') AS posts, (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users",
  );
  console.log("left over:", JSON.stringify(left.rows[0]));
  redis.disconnect();
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
