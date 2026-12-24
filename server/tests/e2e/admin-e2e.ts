// Admin backend end-to-end test (phases 1-4). Run with the API on :5055, NODE_ENV=test.
import argon2 from "../../node_modules/argon2/argon2.cjs";
import { pool } from "../../src/db/psql.ts";
import { ARGON2_OPTIONS } from "../../src/features/auth/auth.types.ts";
import { runModerationCleanup } from "../../src/features/admin/admin.cleanup.ts";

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

type Session = { cookie: string; name: string };
const call = async (s: Session | null, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {};
  if (s !== null) headers["cookie"] = s.cookie;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json, headers: res.headers };
};

const login = async (username: string): Promise<{ status: number; session: Session | null; json: any }> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  const json = await res.json().catch(() => null);
  if (res.status !== 200) return { status: res.status, session: null, json };
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { status: 200, session: { cookie, name: username }, json };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ setup
const NAMES = ["feadmsuper", "feadmadmin", "feadmadmin2", "feadmmember", "feadmmember2", "feadmcreator"] as const;
const ROLE: Record<string, string> = {
  feadmsuper: "developer_super_admin",
  feadmadmin: "developer_admin",
  feadmadmin2: "developer_admin",
  feadmmember: "user",
  feadmmember2: "user",
  feadmcreator: "content_creator",
};

const cleanupData = async () => {
  // Content of the test users, then the users (moderation rows keep snapshots; delete them too).
  await pool.query(`DELETE FROM moderation_actions WHERE actor_username LIKE 'feadm%' OR subject_username LIKE 'feadm%'`);
  await pool.query(`DELETE FROM app_updates WHERE author_id IN (SELECT id FROM users WHERE username LIKE 'feadm%')`);
  await pool.query(`DELETE FROM opportunities WHERE poster_id IN (SELECT id FROM users WHERE username LIKE 'feadm%')`);
  await pool.query(`DELETE FROM posts WHERE author_id IN (SELECT id FROM users WHERE username LIKE 'feadm%')`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
};

await cleanupData();
const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
const ids: Record<string, string> = {};
for (const name of NAMES) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
     VALUES ($1, $2, $3, $4, now(), now(), $5) RETURNING id`,
    [`${name}@example.com`, name, `Fe ${name}`, hash, ROLE[name]],
  );
  ids[name] = r.rows[0]!.id;
}

// Posts straight in the database (no images: nothing to clean in Cloudinary).
const makePost = async (author: string, title: string) => {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'BLOG', $2, 'A description for the admin test.', 'Body of the admin test post.', now())
     RETURNING id`,
    [ids[author], title],
  );
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [r.rows[0]!.id]);
  return r.rows[0]!.id;
};
const postA = await makePost("feadmmember", "Admin test post A");
const postB = await makePost("feadmmember", "Admin test post B");
const postC = await makePost("feadmmember2", "Admin test post C (purge)");

const S: Record<string, Session> = {};
for (const name of NAMES) {
  const l = await login(name);
  if (l.session === null) throw new Error(`login ${name} failed: ${l.status} ${JSON.stringify(l.json)}`);
  S[name] = l.session;
}
const relogin = async (name: string) => {
  const l = await login(name);
  if (l.session !== null) S[name] = l.session;
  return l;
};

// ------------------------------------------------------------------ 1. guard
console.log("\n1. Access");
check("no login -> 401", (await call(null, "GET", "/admin/dashboard")).status === 401);
check("member -> 403", (await call(S.feadmmember!, "GET", "/admin/dashboard")).status === 403);
check("content creator -> 403", (await call(S.feadmcreator!, "GET", "/admin/dashboard")).status === 403);
const dash1 = await call(S.feadmadmin!, "GET", "/admin/dashboard");
check("admin dashboard 200", dash1.status === 200, dash1.json);
const d = dash1.json?.dashboard;
check(
  "dashboard has every section",
  d && d.users && d.posts && d.comments && d.opportunities && d.updates && d.engagement && d.needsAttention && Array.isArray(d.recentActions),
  d,
);
check("signupsByDay has 30 days", d?.signupsByDay?.length === 30, d?.signupsByDay?.length);
check("byRole counts super admin", (d?.users?.byRole?.developer_super_admin ?? 0) >= 1, d?.users?.byRole);
check("no-store header", dash1.headers.get("cache-control") === "no-store");

// ------------------------------------------------------------------ 2. users list
console.log("\n2. Members list and detail");
const list = await call(S.feadmadmin!, "GET", "/admin/users?q=feadm&limit=100");
check("search finds the 6 test users", list.status === 200 && list.json.users.length === 6, list.json);
const p1 = await call(S.feadmadmin!, "GET", "/admin/users?q=feadm&limit=4");
const p2 = await call(S.feadmadmin!, "GET", `/admin/users?q=feadm&limit=4&cursor=${p1.json?.nextCursor}`);
const allIds = [...(p1.json?.users ?? []), ...(p2.json?.users ?? [])].map((u: any) => u.id);
check("paging: 4 + 2, no repeats, no next cursor at the end", p1.json?.users?.length === 4 && p2.json?.users?.length === 2 && new Set(allIds).size === 6 && p2.json.nextCursor === null, { p1: p1.json?.nextCursor, p2: p2.json });
const oldest = await call(S.feadmadmin!, "GET", "/admin/users?q=feadm&sort=oldest&limit=1");
check("sort oldest", oldest.json?.users?.[0]?.username === "feadmsuper", oldest.json);
check("role filter", (await call(S.feadmadmin!, "GET", "/admin/users?q=feadm&role=developer_admin")).json?.users?.length === 2);
check("search escapes %", (await call(S.feadmadmin!, "GET", "/admin/users?q=%25")).json?.users?.length === 0);
check("bad cursor -> 400", (await call(S.feadmadmin!, "GET", "/admin/users?cursor=nope")).status === 400);
check("bad filter -> 400 with fields", (await call(S.feadmadmin!, "GET", "/admin/users?role=king")).json?.error?.fields?.role !== undefined);
const det = await call(S.feadmadmin!, "GET", `/admin/users/${ids.feadmmember}`);
check("detail 200 with counts", det.status === 200 && det.json.user.counts.postsPublished === 2, det.json);
check("admin may suspend a member, not change roles", det.json?.user?.viewerCan?.suspend === true && det.json.user.viewerCan.changeRole === false, det.json?.user?.viewerCan);
check("detail of unknown id -> 404", (await call(S.feadmadmin!, "GET", "/admin/users/00000000-0000-7000-8000-000000000000")).status === 404);
check("detail of non-uuid -> 404", (await call(S.feadmadmin!, "GET", "/admin/users/abc")).status === 404);

// ------------------------------------------------------------------ 3. suspend / ban / lift
console.log("\n3. Suspend, ban, lift");
check("suspend without reason -> 400", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/suspend`, { durationDays: 3 })).json?.error?.fields?.reason !== undefined);
check("suspend 400 days -> 400", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/suspend`, { reason: "Spam links", durationDays: 400 })).status === 400);
check("suspend self -> 400", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmadmin}/suspend`, { reason: "Testing self", durationDays: 3 })).status === 400);
check("admin suspends admin -> 403", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmadmin2}/suspend`, { reason: "Testing rank", durationDays: 3 })).status === 403);
check("admin bans super -> 403", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmsuper}/ban`, { reason: "Testing rank" })).status === 403);

const susp = await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/suspend`, { reason: "Posting spam links", durationDays: 3 });
check("suspend member -> 200 suspended", susp.status === 200 && susp.json.user.status === "suspended" && susp.json.user.bannedUntil !== null, susp.json);
check("old session refused at once", (await call(S.feadmmember!, "GET", "/auth/me")).status === 401);
const suspLogin = await login("feadmmember");
check("login refused while suspended", suspLogin.status === 403, suspLogin);
check("their post is hidden from the public", (await call(null, "GET", `/posts/${postA}`)).status === 404);
check("suspended filter", (await call(S.feadmadmin!, "GET", "/admin/users?q=feadm&status=suspended")).json?.users?.length === 1);

const ban = await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/ban`, { reason: "Kept posting spam" });
check("ban replaces the suspension", ban.status === 200 && ban.json.user.status === "banned", ban.json);
const sanctions = ban.json?.user?.sanctions ?? [];
check("history: ban active, suspension lifted (replaced)", sanctions.length === 2 && sanctions[0].kind === "ban" && sanctions[0].active && sanctions[1].liftedAt !== null && sanctions[1].liftReason.startsWith("Replaced"), sanctions);
check("ban again -> 409", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/ban`, { reason: "Again" })).status === 409);
check("suspend a banned account -> 409", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/suspend`, { reason: "Shorter", durationDays: 2 })).status === 409);

const unban = await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/unban`, { reason: "Appeal accepted" });
check("unban -> active", unban.status === 200 && unban.json.user.status === "active", unban.json);
check("all sanctions inactive", (unban.json?.user?.sanctions ?? []).every((x: any) => !x.active));
check("unban again -> 409", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/unban`, { reason: "Again" })).status === 409);
check("can log in again", (await relogin("feadmmember")).status === 200);
check("post visible again", (await call(null, "GET", `/posts/${postA}`)).status === 200);

const superSusp = await call(S.feadmsuper!, "POST", `/admin/users/${ids.feadmadmin2}/suspend`, { reason: "Super test", durationDays: 1 });
check("super suspends an admin", superSusp.status === 200, superSusp.json);
check("suspended admin is locked out of /admin at once", (await call(S.feadmadmin2!, "GET", "/admin/dashboard")).status === 401);
check("super lifts it", (await call(S.feadmsuper!, "POST", `/admin/users/${ids.feadmadmin2}/unban`, { reason: "Done testing" })).status === 200);
await relogin("feadmadmin2");

// ------------------------------------------------------------------ 4. roles, logout
console.log("\n4. Roles and sessions");
check("admin can't change roles -> 403", (await call(S.feadmadmin!, "PATCH", `/admin/users/${ids.feadmmember}/role`, { role: "content_creator", reason: "Good posts" })).status === 403);
check("granting super -> 400", (await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmmember}/role`, { role: "developer_super_admin", reason: "No" })).status === 400);
check("own role -> 400", (await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmsuper}/role`, { role: "user", reason: "Self" })).status === 400);
const promote = await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmmember}/role`, { role: "content_creator", reason: "Great guides" });
check("super promotes member -> content_creator", promote.status === 200 && promote.json.user.role === "content_creator", promote.json);
check("same role -> 409", (await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmmember}/role`, { role: "content_creator", reason: "Again" })).status === 409);
const demote = await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmadmin2}/role`, { role: "user", reason: "Left the team" });
check("super demotes admin2", demote.status === 200, demote.json);
check("demoted admin's old token refused by /admin", [401, 403].includes((await call(S.feadmadmin2!, "GET", "/admin/dashboard")).status));
const relog2 = await relogin("feadmadmin2");
check("after refresh/login the new role applies (403)", relog2.status === 200 && (await call(S.feadmadmin2!, "GET", "/admin/dashboard")).status === 403);
await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmadmin2}/role`, { role: "developer_admin", reason: "Back on the team" });
await call(S.feadmsuper!, "PATCH", `/admin/users/${ids.feadmmember}/role`, { role: "user", reason: "Test reset" });

await relogin("feadmmember");
const lo = await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/logout-all`, { reason: "Account looks hijacked" });
check("logout-all ends sessions", lo.status === 200 && lo.json.sessionsEnded >= 1, lo.json);
check("member's session refused", (await call(S.feadmmember!, "GET", "/auth/me")).status === 401);
check("logout-all self -> 400", (await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmadmin}/logout-all`, { reason: "Self" })).status === 400);
await relogin("feadmmember");

// ------------------------------------------------------------------ 5. posts
console.log("\n5. Posts");
const rp = await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/remove`, { reason: "Copied from another site" });
check("remove post -> 200 with removal", rp.status === 200 && rp.json.removal.reason === "Copied from another site" && rp.json.removal.removedBy.username === "feadmadmin" && rp.json.removal.deleteAfter, rp.json);
check("public 404", (await call(null, "GET", `/posts/${postA}`)).status === 404);
check("author 404 too", (await call(S.feadmmember!, "GET", `/posts/${postA}`)).status === 404);
const pub = await call(null, "GET", "/posts?limit=50");
check("not in the public list", pub.status === 200 && !JSON.stringify(pub.json).includes(postA));
const editForm = new FormData();
editForm.set("title", "Sneaky edit back");
const editTry = await call(S.feadmmember!, "PATCH", `/posts/${postA}`, editForm);
check("author can't edit it", editTry.status === 404, editTry);
check("author can't like it", (await call(S.feadmmember2!, "PUT", `/posts/${postA}/like`)).status === 404);
check("remove again -> 409", (await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/remove`, { reason: "Again" })).status === 409);
const rl = await call(S.feadmadmin!, "GET", "/admin/posts?state=removed&q=admin%20test");
check("admin removed list has it", rl.json?.posts?.some((p: any) => p.id === postA && p.removal !== null), rl.json);
const vl = await call(S.feadmadmin!, "GET", "/admin/posts?state=visible&q=admin%20test");
check("admin visible list doesn't", vl.status === 200 && !vl.json.posts.some((p: any) => p.id === postA));
const pd = await call(S.feadmadmin!, "GET", `/admin/posts/${postA}`);
check("admin reads the removed post", pd.status === 200 && pd.json.post.content.length > 0 && pd.json.post.removal !== null, pd.json);
const rs = await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/restore`, {});
check("restore with no reason -> 200", rs.status === 200, rs.json);
check("public again", (await call(null, "GET", `/posts/${postA}`)).status === 200);
check("restore again -> 409", (await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/restore`, {})).status === 409);

// ------------------------------------------------------------------ 6. comments
console.log("\n6. Comments");
const c1 = await call(S.feadmmember2!, "POST", `/posts/${postA}/comments`, { text: "Rude comment to be removed" });
check("comment created", c1.status === 201, c1.json);
const c1id = c1.json?.comment?.id;
const r1 = await call(S.feadmmember!, "POST", `/comments/${c1id}/replies`, { text: "A fair reply" });
check("reply created", r1.status === 201, r1.json);
const countBefore = Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postA])).rows[0].comments_count);
const rc = await call(S.feadmadmin!, "POST", `/admin/comments/${c1id}/remove`, { reason: "Insults another member" });
check("remove comment -> 200", rc.status === 200, rc.json);
const countAfter = Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postA])).rows[0].comments_count);
check("comment count down by 1", countAfter === countBefore - 1, { countBefore, countAfter });
const thread = await call(null, "GET", `/posts/${postA}/comments`);
const shown = thread.json?.comments?.find((c: any) => c.id === c1id);
check("thread shows it as removed, no text, no author", shown?.state === "removed" && !shown.text && !shown.author, shown);
const replies = await call(null, "GET", `/comments/${c1id}/replies`);
check("its reply is still visible", replies.status === 200 && replies.json?.comments?.[0]?.state === "visible", replies.json);
check("can't reply to a removed comment", (await call(S.feadmmember!, "POST", `/comments/${c1id}/replies`, { text: "Another" })).status === 404);
check("writer can't edit it", (await call(S.feadmmember2!, "PATCH", `/comments/${c1id}`, { text: "Edited back" })).status === 404);
const cl = await call(S.feadmadmin!, "GET", `/admin/comments?state=removed&postId=${postA}`);
check("admin list shows the text", cl.json?.comments?.[0]?.text === "Rude comment to be removed", cl.json);
check("restore comment", (await call(S.feadmadmin!, "POST", `/admin/comments/${c1id}/restore`, { reason: "Context was a joke" })).status === 200);
const countRestored = Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postA])).rows[0].comments_count);
check("count back", countRestored === countBefore, { countBefore, countRestored });

// Existing path: admin deletes someone's comment -> logged
const c2 = await call(S.feadmmember2!, "POST", `/posts/${postA}/comments`, { text: "Comment an admin deletes" });
const del = await call(S.feadmadmin!, "DELETE", `/comments/${c2.json?.comment?.id}`);
check("admin delete of a comment works", del.status === 200 || del.status === 204, del.json);

// ------------------------------------------------------------------ 7. opportunities
console.log("\n7. Opportunities");
const makeOpp = async (s: Session, title: string) => {
  const f = new FormData();
  f.set("title", title);
  f.set("companyName", "Fe Test Farm");
  f.set("location", "Kigali");
  f.set("employmentType", "FULL_TIME");
  f.set("workMode", "ON_SITE");
  f.set("applyUrl", "https://example.com/apply");
  f.set("description", "We need someone to help with the harvest and the animals on the farm every day.");
  return call(s, "POST", "/opportunities", f);
};
const o1 = await makeOpp(S.feadmmember!, "Harvest helper wanted");
check("opportunity created", o1.status === 201, o1.json);
const o1id = o1.json?.opportunity?.id;
const ap = await call(S.feadmadmin!, "POST", `/opportunities/${o1id}/approve`);
check("approve (existing path)", ap.status === 200, ap.json);
const rep = await call(S.feadmmember2!, "POST", `/opportunities/${o1id}/reports`, { reason: "SCAM", details: "Asks for money" });
check("report it", rep.status >= 200 && rep.status < 300, rep);
const ol = await call(S.feadmadmin!, "GET", "/admin/opportunities?reported=true&q=harvest");
check("admin list reported filter", ol.json?.opportunities?.some((o: any) => o.id === o1id && o.openReportsCount === 1), ol.json);
const ro = await call(S.feadmadmin!, "POST", `/admin/opportunities/${o1id}/remove`, { reason: "Confirmed scam" });
check("remove opportunity", ro.status === 200, ro.json);
check("public 404", (await call(null, "GET", `/opportunities/${o1id}`)).status === 404);
const od = await call(S.feadmadmin!, "GET", `/admin/opportunities/${o1id}`);
check("detail: report resolved by the removal", od.json?.opportunity?.reports?.[0]?.status === "resolved" && od.json.opportunity.openReportsCount === 0, od.json?.opportunity?.reports);
check("restore opportunity", (await call(S.feadmadmin!, "POST", `/admin/opportunities/${o1id}/restore`, {})).status === 200);
check("public again", (await call(null, "GET", `/opportunities/${o1id}`)).status === 200);
const o2 = await makeOpp(S.feadmmember!, "Fence builder wanted");
const rj = await call(S.feadmadmin!, "POST", `/opportunities/${o2.json?.opportunity?.id}/reject`, { reason: "Missing pay details" });
check("reject (existing path)", rj.status === 200, rj.json);
const pending = await call(S.feadmadmin!, "GET", "/admin/opportunities?status=rejected&q=fence");
check("status filter rejected", pending.json?.opportunities?.length === 1, pending.json);
const newClose = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
const resubmitForm = new FormData();
resubmitForm.set("closesAt", newClose);
const resub = await call(S.feadmmember!, "PATCH", `/opportunities/${o2.json?.opportunity?.id}`, resubmitForm);
check("editing only closesAt on a rejected opportunity resubmits it to pending", resub.status === 200 && resub.json?.opportunity?.status === "pending", resub.json);
await call(S.feadmadmin!, "POST", `/opportunities/${o2.json?.opportunity?.id}/reject`, { reason: "Missing pay details again" });

// ------------------------------------------------------------------ 8. updates
console.log("\n8. Updates");
const u1 = await call(S.feadmcreator!, "POST", "/updates", { title: "Creator test update", content: "Some news about the farm app.", category: "COMMUNITY" });
check("update created", u1.status === 201, u1.json);
const u1id = u1.json?.update?.id;
check("remove update", (await call(S.feadmadmin!, "POST", `/admin/updates/${u1id}/remove`, { reason: "Wrong information" })).status === 200);
check("public 404", (await call(null, "GET", `/updates/${u1id}`)).status === 404);
check("admin detail has content", (await call(S.feadmadmin!, "GET", `/admin/updates/${u1id}`)).json?.update?.content === "Some news about the farm app.");
check("restore update", (await call(S.feadmadmin!, "POST", `/admin/updates/${u1id}/restore`, {})).status === 200);
const us = await call(S.feadmsuper!, "POST", "/updates", { title: "Super admin update", content: "Official news from the team.", category: "APP_UPDATE" });
const usid = us.json?.update?.id;
check("admin can't remove a super admin's update -> 403", (await call(S.feadmadmin!, "POST", `/admin/updates/${usid}/remove`, { reason: "Trying" })).status === 403);
await pool.query("UPDATE users SET role = 'developer_admin' WHERE id = $1", [ids.feadmadmin2]);
await relogin("feadmadmin2");
const ua2 = await call(S.feadmadmin2!, "POST", "/updates", { title: "Peer admin update", content: "Peer admin announcement text.", category: "COMMUNITY" });
const ua2id = ua2.json?.update?.id;
check("admin can't remove another admin's update -> 403", (await call(S.feadmadmin!, "POST", `/admin/updates/${ua2id}/remove`, { reason: "Peer trying" })).status === 403);
check("super admin can remove an admin's update -> 200", (await call(S.feadmsuper!, "POST", `/admin/updates/${ua2id}/remove`, { reason: "Super admin cleanup" })).status === 200);
await pool.query("UPDATE users SET role = 'user' WHERE id = $1", [ids.feadmadmin2]);
const pubProfile = await call(null, "GET", "/profile/u/feadmmember");
check("public profile includes real postsCount", pubProfile.status === 200 && typeof pubProfile.json?.profile?.postsCount === "number" && pubProfile.json.profile.postsCount >= 1, pubProfile.json?.profile);
check("super can", (await call(S.feadmsuper!, "POST", `/admin/updates/${usid}/remove`, { reason: "Outdated" })).status === 200);
const delU = await call(S.feadmadmin!, "DELETE", `/updates/${u1id}`);
check("admin deletes creator's update (existing path)", delU.status === 200 || delU.status === 204, delU.json);

// Existing path: admin deletes someone's post -> logged
const delP = await call(S.feadmadmin!, "DELETE", `/posts/${postB}`);
check("admin deletes member's post (existing path)", delP.status === 200 || delP.status === 204, delP.json);

// ------------------------------------------------------------------ 9. log
console.log("\n9. Moderation log");
const log = await call(S.feadmadmin!, "GET", "/admin/actions?limit=100");
const actions = new Set((log.json?.actions ?? []).filter((a: any) => a.actor.username.startsWith("feadm")).map((a: any) => a.action));
for (const a of [
  "user.suspend", "user.ban", "user.unban", "user.role_change", "user.logout_all",
  "post.remove", "post.restore", "post.delete", "comment.remove", "comment.restore", "comment.delete",
  "opportunity.approve", "opportunity.reject", "opportunity.remove", "opportunity.restore",
  "update.remove", "update.restore", "update.delete",
]) {
  check(`logged: ${a}`, actions.has(a));
}
const byMember = await call(S.feadmadmin!, "GET", `/admin/actions?subjectUserId=${ids.feadmmember}&action=user.ban`);
check("filter by member + action", byMember.json?.actions?.length === 1 && byMember.json.actions[0].reason === "Kept posting spam", byMember.json);
const roleLog = await call(S.feadmadmin!, "GET", `/admin/actions?action=user.role_change&subjectUserId=${ids.feadmadmin2}`);
check("role change details from/to", roleLog.json?.actions?.some((a: any) => a.details.from === "developer_admin" && a.details.to === "user"), roleLog.json);
const lp1 = await call(S.feadmadmin!, "GET", "/admin/actions?limit=3");
const lp2 = await call(S.feadmadmin!, "GET", `/admin/actions?limit=3&cursor=${lp1.json?.nextCursor}`);
check("log paging", lp1.json?.actions?.length === 3 && lp2.json?.actions?.length === 3 && lp1.json.actions[2].id !== lp2.json.actions[0].id);
const dash2 = await call(S.feadmadmin!, "GET", "/admin/dashboard");
check("dashboard recent actions filled", dash2.json?.dashboard?.recentActions?.length === 10);
check("dashboard removed counts", dash2.json?.dashboard?.updates?.removed >= 1, dash2.json?.dashboard?.updates);

// ------------------------------------------------------------------ 10. purge
console.log("\n10. 30-day cleanup");
// A removed post, a removed comment with a reply and one without, a removed opportunity, a removed update, all 31 days old.
const c3 = await call(S.feadmmember2!, "POST", `/posts/${postA}/comments`, { text: "Old removed with reply" });
const c3id = c3.json?.comment?.id;
await call(S.feadmmember!, "POST", `/comments/${c3id}/replies`, { text: "Reply that stays" });
const c4 = await call(S.feadmmember2!, "POST", `/posts/${postA}/comments`, { text: "Old removed no reply" });
const c4id = c4.json?.comment?.id;
await call(S.feadmadmin!, "POST", `/admin/comments/${c3id}/remove`, { reason: "Old one" });
await call(S.feadmadmin!, "POST", `/admin/comments/${c4id}/remove`, { reason: "Old one" });
await call(S.feadmadmin!, "POST", `/admin/posts/${postC}/remove`, { reason: "Old one" });
await call(S.feadmadmin!, "POST", `/admin/opportunities/${o1id}/remove`, { reason: "Old one" });
// A fresh removal that must survive.
await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/remove`, { reason: "Fresh one" });
const countBeforePurge = Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postA])).rows[0].comments_count);
await pool.query(`UPDATE posts SET removed_at = now() - interval '31 days' WHERE id = $1`, [postC]);
await pool.query(`UPDATE comments SET removed_at = now() - interval '31 days' WHERE id = ANY($1)`, [[c3id, c4id]]);
await pool.query(`UPDATE opportunities SET removed_at = now() - interval '31 days' WHERE id = $1`, [o1id]);
await pool.query(`UPDATE app_updates SET removed_at = now() - interval '31 days' WHERE id = $1`, [usid]);
await runModerationCleanup();
check("old removed post gone", (await pool.query("SELECT 1 FROM posts WHERE id = $1", [postC])).rowCount === 0);
check("fresh removed post kept", (await pool.query("SELECT 1 FROM posts WHERE id = $1 AND removed_at IS NOT NULL", [postA])).rowCount === 1);
const c3row = (await pool.query("SELECT body, author_id, deleted_at, removed_at FROM comments WHERE id = $1", [c3id])).rows[0];
check("comment with reply became a [deleted] placeholder", c3row && c3row.body === "" && c3row.author_id === null && c3row.deleted_at !== null && c3row.removed_at === null, c3row);
check("comment without reply gone", (await pool.query("SELECT 1 FROM comments WHERE id = $1", [c4id])).rowCount === 0);
const countAfterPurge = Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postA])).rows[0].comments_count);
const realCount = Number((await pool.query("SELECT count(*) FROM comments WHERE post_id = $1 AND deleted_at IS NULL AND removed_at IS NULL", [postA])).rows[0].count);
check("comment count unchanged by the purge and correct", countAfterPurge === countBeforePurge && countAfterPurge === realCount, { countBeforePurge, countAfterPurge, realCount });
check("old removed opportunity gone", (await pool.query("SELECT 1 FROM opportunities WHERE id = $1", [o1id])).rowCount === 0);
check("old removed update gone", (await pool.query("SELECT 1 FROM app_updates WHERE id = $1", [usid])).rowCount === 0);
check("log rows survive the purge", (await pool.query("SELECT 1 FROM moderation_actions WHERE target_id = $1", [postC])).rowCount! >= 1);

// ------------------------------------------------------------------ cleanup
await cleanupData();
await pool.end();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
