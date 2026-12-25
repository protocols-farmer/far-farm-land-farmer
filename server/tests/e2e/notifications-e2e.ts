// The bell end-to-end: REST + the live WebSocket. API on :5055, NODE_ENV=test,
// ALLOWED_ORIGINS=http://localhost:3055. Temporary feadm* users, deleted at the end.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { WebSocket } = await import(`${ROOT}/node_modules/ws/wrapper.mjs`);
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { runNotificationsCleanup } = await import(`${ROOT}/src/features/notifications/notifications.service.ts`);

const API = "http://localhost:5055/api/v1";
const WS_URL = "ws://localhost:5055/api/v1/chat/ws";
const ORIGIN = "http://localhost:3055";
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
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  return { status: res.status, json, headers: res.headers };
};
const login = async (username: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
};

type Live = { ws: any; frames: any[]; opened: boolean };
const connect = (cookie: string): Promise<Live> =>
  new Promise((resolve) => {
    const ws = new WebSocket(WS_URL, { headers: { origin: ORIGIN, cookie } });
    const live: Live = { ws, frames: [], opened: false };
    ws.on("message", (data: any) => live.frames.push(JSON.parse(data.toString())));
    ws.on("open", () => { live.opened = true; setTimeout(() => resolve(live), 250); });
    ws.on("close", () => resolve(live));
    ws.on("error", () => resolve(live));
  });
const waitFor = async (live: Live, pred: (f: any) => boolean, from: number, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (let i = from; i < live.frames.length; i++) if (pred(live.frames[i])) return live.frames[i];
    await sleep(40);
  }
  return null;
};

// alice: the author. bob, cara: other members. moder: a moderator.
const NAMES = ["feadmalice", "feadmbob", "feadmcara", "feadmmoder"];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};
const lives: Live[] = [];

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadm%'`);
  const userIds = users.rows.map((r) => r.id);
  await pool.query(`DELETE FROM opportunities WHERE poster_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(`DELETE FROM posts WHERE author_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(
    `DELETE FROM moderation_actions WHERE actor_username LIKE 'feadm%' OR subject_username LIKE 'feadm%'`,
  );
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
  for (const id of userIds) {
    const keys = await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${id}`);
    for (const k of keys) await redis.del(k);
  }
};

const list = async (s: Session, query = "") => (await call(s, "GET", `/notifications${query}`)).json;
const unread = async (s: Session) => (await call(s, "GET", "/notifications/unread-count")).json?.data?.unreadCount;

try {
  await cleanupData();
  for (const name of NAMES) {
    const h = createHash("sha256").update(name).digest("hex");
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:login:account:${h}|*`)) await redis.del(k);
  }
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of NAMES) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), $5) RETURNING id`,
      [`${name}@example.com`, name, name, hash, name === "feadmmoder" ? "developer_admin" : "user"],
    );
    ids[name] = r.rows[0].id;
  }
  const alice = await login("feadmalice");
  const bob = await login("feadmbob");
  const cara = await login("feadmcara");
  const moder = await login("feadmmoder");

  const postResult = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'BLOG', 'Bell test post', 'A description for the bell test.', 'Body of the bell test post.', now())
     RETURNING id`,
    [ids.feadmalice],
  );
  const postId = postResult.rows[0]!.id;
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [postId]);

  const aliceLive = await connect(alice.cookie);
  lives.push(aliceLive);

  console.log("\n# Basics");
  {
    check("needs a login", (await call(null, "GET", "/notifications")).status === 401);
    const empty = await list(alice);
    check("starts empty", Array.isArray(empty?.data) && empty.data.length === 0 && empty.nextCursor === null, empty);
    check("unread count 0", (await unread(alice)) === 0);
    const prefs = await call(alice, "GET", "/notifications/preferences");
    check("every type on by default", prefs.status === 200 && Object.values(prefs.json?.data ?? {}).every((v) => v === true) && Object.keys(prefs.json?.data ?? {}).length === 7, prefs.json);
  }

  console.log("\n# Grouping, live, withdraw");
  {
    const from = aliceLive.frames.length;
    await call(bob, "PUT", `/posts/${postId}/like`);
    const frame = await waitFor(aliceLive, (f) => f.action === "NOTIFICATION" && f.data?.type === "POST_LIKE", from);
    check("live NOTIFICATION frame on a like", frame !== null, aliceLive.frames.slice(from));
    await call(cara, "PUT", `/posts/${postId}/like`);
    await call(bob, "PUT", `/posts/${postId}/like`);
    const l = await list(alice);
    const likes = l.data.filter((n: any) => n.type === "POST_LIKE");
    check("two likes = one grouped notification", likes.length === 1 && likes[0].actorCount === 2, l.data);
    check("newest person first, with the post", likes[0]?.actors?.[0]?.username === "feadmcara" && likes[0].post?.title === "Bell test post", likes[0]);
    check("unread count 1", (await unread(alice)) === 1);
    await call(alice, "PUT", `/posts/${postId}/like`);
    check("liking your own post doesn't notify", (await list(alice)).data.filter((n: any) => n.type === "POST_LIKE")[0]?.actorCount === 2);
    await call(cara, "DELETE", `/posts/${postId}/like`);
    check("unlike removes the person", (await list(alice)).data.find((n: any) => n.type === "POST_LIKE")?.actorCount === 1);
    await call(bob, "DELETE", `/posts/${postId}/like`);
    check("nobody left: the notification goes", (await list(alice)).data.every((n: any) => n.type !== "POST_LIKE"));
    check("unread count back to 0", (await unread(alice)) === 0);

    await call(bob, "PUT", `/posts/${postId}/save`);
    await call(bob, "PUT", `/follows/${ids.feadmalice}`);
    await call(cara, "PUT", `/follows/${ids.feadmalice}`);
    const l2 = await list(alice);
    check("save notifies", l2.data.some((n: any) => n.type === "POST_SAVE" && n.actorCount === 1), l2.data);
    check("follows group", l2.data.some((n: any) => n.type === "NEW_FOLLOWER" && n.actorCount === 2), l2.data);
  }

  console.log("\n# Comments, replies, mentions, comment likes");
  let bobCommentId = "";
  {
    const c = await call(bob, "POST", `/posts/${postId}/comments`, { text: "Nice post @feadmcara look" });
    bobCommentId = c.json?.comment?.id;
    check("comment created", c.status === 201, c.json);
    const l = await list(alice);
    const pc = l.data.find((n: any) => n.type === "POST_COMMENT");
    check("the author hears about the comment, with its text", pc?.actors?.[0]?.username === "feadmbob" && pc.comment?.excerpt?.startsWith("Nice post"), pc);
    const caraList = await list(cara);
    check("the mentioned person hears about it", caraList.data.some((n: any) => n.type === "COMMENT_MENTION" && n.comment?.id === bobCommentId), caraList.data);

    const r = await call(alice, "POST", `/comments/${bobCommentId}/replies`, { text: "Thanks!" });
    check("reply created", r.status === 201, r.json);
    const bobList = await list(bob);
    check("the comment's author hears about the reply", bobList.data.some((n: any) => n.type === "COMMENT_REPLY" && n.actors[0].username === "feadmalice"), bobList.data);
    check("replying on your own post doesn't notify you", !(await list(alice)).data.some((n: any) => n.type === "POST_COMMENT" && n.actors.some((a: any) => a.username === "feadmalice")));

    const r2 = await call(cara, "POST", `/comments/${bobCommentId}/replies`, { text: "Agreed @feadmbob" });
    check("second reply", r2.status === 201, r2.json);
    const bobList2 = await list(bob);
    const replies = bobList2.data.filter((n: any) => n.type === "COMMENT_REPLY");
    check("replies to one comment group, a mention of the same person isn't doubled", replies.length === 1 && replies[0].actorCount === 2 && !bobList2.data.some((n: any) => n.type === "COMMENT_MENTION"), bobList2.data);

    await call(cara, "PUT", `/comments/${bobCommentId}/like`);
    check("comment like notifies", (await list(bob)).data.some((n: any) => n.type === "COMMENT_LIKE"));
    await call(cara, "DELETE", `/comments/${bobCommentId}/like`);
    check("comment unlike withdraws", !(await list(bob)).data.some((n: any) => n.type === "COMMENT_LIKE"));

    const edit = await call(bob, "PATCH", `/comments/${bobCommentId}`, { text: "Nice post @feadmcara and @feadmmoder" });
    check("edit ok", edit.status === 200, edit.json);
    check("an edit notifies only newly mentioned people", (await list(moder)).data.some((n: any) => n.type === "COMMENT_MENTION") && (await list(cara)).data.filter((n: any) => n.type === "COMMENT_MENTION").length === 1);
  }

  console.log("\n# Reading");
  {
    const before = await unread(alice);
    const l = await list(alice);
    const target = l.data.find((n: any) => !n.read);
    const from = aliceLive.frames.length;
    const r = await call(alice, "PATCH", `/notifications/${target.id}/read`);
    check("mark one read", r.status === 200 && (await unread(alice)) === before - 1, r.json);
    check("live NOTIFICATIONS_READ", (await waitFor(aliceLive, (f) => f.action === "NOTIFICATIONS_READ", from)) !== null);
    check("someone else's notification: 404", (await call(bob, "PATCH", `/notifications/${target.id}/read`)).status === 404);
    check("bad id: 404", (await call(alice, "PATCH", `/notifications/nope/read`)).status === 404);
    // A new like after reading starts a new notification.
    await call(cara, "PUT", `/posts/${postId}/save`);
    const saves = (await list(alice)).data.filter((n: any) => n.type === "POST_SAVE");
    check("unread group still joins", saves.length === 1 && saves[0].actorCount === 2 || saves.some((n: any) => n.read), saves);
    const all = await call(alice, "PATCH", "/notifications/read-all");
    check("mark all read", all.status === 200 && (await unread(alice)) === 0, all.json);
    await call(cara, "DELETE", `/follows/${ids.feadmalice}`);
    check("withdraw after reading leaves the read one alone", (await list(alice)).data.find((n: any) => n.type === "NEW_FOLLOWER")?.actorCount === 2);
    await call(cara, "PUT", `/follows/${ids.feadmalice}`);
    const followers = (await list(alice)).data.filter((n: any) => n.type === "NEW_FOLLOWER");
    check("a new event after reading starts a new notification", followers.length === 2 && followers[0].read === false && followers[0].actorCount === 1, followers);
    check("unread only filter", (await list(alice, "?unread=true")).data.length === 1);
    const page = await list(alice, "?limit=2");
    const page2 = await list(alice, `?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`);
    check("paging", page.data.length === 2 && page2.data.length >= 1 && page2.data[0].id !== page.data[1].id, { page, page2 });
    const del = await call(alice, "DELETE", `/notifications/${followers[0].id}`);
    check("delete one", del.status === 204 && (await unread(alice)) === 0);
  }

  console.log("\n# Preferences");
  {
    const bad = await call(alice, "PATCH", "/notifications/preferences", { CONTENT_REMOVED: false });
    check("moderation notices can't be turned off", bad.status === 400, bad.json);
    check("empty change refused", (await call(alice, "PATCH", "/notifications/preferences", {})).status === 400);
    const off = await call(alice, "PATCH", "/notifications/preferences", { POST_LIKE: false });
    check("turn likes off", off.status === 200 && off.json?.data?.POST_LIKE === false && off.json.data.POST_SAVE === true, off.json);
    await call(bob, "PUT", `/posts/${postId}/like`);
    check("no like notification when off", !(await list(alice)).data.some((n: any) => n.type === "POST_LIKE"));
    await call(alice, "PATCH", "/notifications/preferences", { POST_LIKE: true });
  }

  console.log("\n# Moderation notices");
  {
    const rm = await call(moder, "POST", `/admin/comments/${bobCommentId}/remove`, { reason: "Off topic for this post." });
    check("moderator removes the comment", rm.status === 200, rm.json);
    const n = (await list(bob)).data.find((x: any) => x.type === "CONTENT_REMOVED");
    check("the author gets a removal notice with the reason", n?.title?.includes("removed your comment") && n.body === "Reason: Off topic for this post.", n);
    const rs = await call(moder, "POST", `/admin/comments/${bobCommentId}/restore`, {});
    check("restore", rs.status === 200, rs.json);
    check("restore notice", (await list(bob)).data.some((x: any) => x.type === "CONTENT_RESTORED"));
    const rmPost = await call(moder, "POST", `/admin/posts/${postId}/remove`, { reason: "Testing the bell notice." });
    check("remove post", rmPost.status === 200, rmPost.json);
    const rsPost = await call(moder, "POST", `/admin/posts/${postId}/restore`, {});
    const restored = (await list(alice)).data.find((x: any) => x.type === "CONTENT_RESTORED");
    check("post restore notice links to the post", rsPost.status === 200 && restored?.link === `/posts/${postId}`, restored);
  }

  console.log("\n# Cleanup");
  {
    await pool.query(`UPDATE notifications SET updated_at = now() - interval '91 days' WHERE recipient_id = $1`, [ids.feadmalice]);
    await runNotificationsCleanup();
    check("older than 90 days removed", (await list(alice)).data.length === 0);
    check("others kept", (await list(bob)).data.length > 0);
  }
} catch (err) {
  failed++;
  failures.push("crashed");
  console.error("CRASHED", err);
} finally {
  for (const live of lives) {
    try { live.ws.close(); } catch { /* already closed */ }
  }
  await sleep(300);
  await cleanupData();
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users,
            (SELECT count(*) FROM notifications n LEFT JOIN users u ON u.id = n.recipient_id WHERE u.id IS NULL) AS orphan_notifications,
            (SELECT count(*) FROM moderation_actions WHERE actor_username LIKE 'feadm%' OR subject_username LIKE 'feadm%') AS mod_actions`,
  );
  console.log("left over:", JSON.stringify(left.rows[0]));
  redis.disconnect();
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
process.exit(failed > 0 ? 1 : 0);
