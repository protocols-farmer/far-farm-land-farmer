// Reports (phase 5) and appeals (phase 6) end-to-end. API on :5055, NODE_ENV=test.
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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 700));
  }
};

type Session = { cookie: string };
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

const NAMES = ["feadmsuper", "feadmadmin", "feadmadmin2", "feadmmember", "feadmmember2", "feadmmember3", "feadmmember4"];
const ROLE: Record<string, string> = {
  feadmsuper: "developer_super_admin",
  feadmadmin: "developer_admin",
  feadmadmin2: "developer_admin",
  feadmmember: "user",
  feadmmember2: "user",
  feadmmember3: "user",
  feadmmember4: "user",
};
const cleanupData = async () => {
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
const makePost = async (author: string, title: string) => {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'BLOG', $2, 'A description for the report test.', 'Body of the report test post.', now()) RETURNING id`,
    [ids[author], title],
  );
  await pool.query("INSERT INTO post_stats (post_id) VALUES ($1)", [r.rows[0]!.id]);
  return r.rows[0]!.id;
};
const S: Record<string, Session> = {};
for (const name of NAMES) {
  const l = await login(name);
  if (l.session === null) throw new Error(`login ${name}: ${l.status}`);
  S[name] = l.session;
}
const commentsCount = async (postId: string) =>
  Number((await pool.query("SELECT comments_count FROM post_stats WHERE post_id = $1", [postId])).rows[0].comments_count);

// =================================================================== REPORTS
console.log("\n1. Reporting");
const postA = await makePost("feadmmember", "Reported post A");
const postB = await makePost("feadmmember", "Reported post B");
const adminPost = await makePost("feadmadmin", "Admin post that gets reported");

check("report a post -> 204", (await call(S.feadmmember2!, "POST", `/posts/${postA}/reports`, { reason: "SPAM", details: "Links everywhere" })).status === 204);
check("same member again -> 409", (await call(S.feadmmember2!, "POST", `/posts/${postA}/reports`, { reason: "SPAM" })).status === 409);
check("own post -> 400", (await call(S.feadmmember!, "POST", `/posts/${postA}/reports`, { reason: "SPAM" })).json?.error?.code === "CANNOT_REPORT_OWN");
check("OTHER without details -> 400", (await call(S.feadmmember3!, "POST", `/posts/${postA}/reports`, { reason: "OTHER" })).json?.error?.fields?.details !== undefined);
check("bad reason -> 400", (await call(S.feadmmember3!, "POST", `/posts/${postA}/reports`, { reason: "UGLY" })).status === 400);
check("unknown post -> 404", (await call(S.feadmmember3!, "POST", `/posts/00000000-0000-7000-8000-000000000000/reports`, { reason: "SPAM" })).status === 404);
check("logged out -> 401", (await call(null, "POST", `/posts/${postA}/reports`, { reason: "SPAM" })).status === 401);
check("2nd reporter -> still visible", (await call(S.feadmmember3!, "POST", `/posts/${postA}/reports`, { reason: "SCAM" })).status === 204 && (await call(null, "GET", `/posts/${postA}`)).status === 200);
check("3rd reporter -> 204", (await call(S.feadmmember4!, "POST", `/posts/${postA}/reports`, { reason: "OTHER", details: "Copies other people's work" })).status === 204);
check("hidden from the public after 3 reports", (await call(null, "GET", `/posts/${postA}`)).status === 404);
check("hidden from its author too", (await call(S.feadmmember!, "GET", `/posts/${postA}`)).status === 404);
const ap = await call(S.feadmadmin!, "GET", `/admin/posts/${postA}`);
check("admin sees it as automatic, no delete date", ap.json?.post?.removal?.automatic === true && ap.json.post.removal.deleteAfter === null && ap.json.post.removal.removedBy === null, ap.json?.post?.removal);

for (const r of ["feadmmember2", "feadmmember3", "feadmmember4"]) await call(S[r]!, "POST", `/posts/${adminPost}/reports`, { reason: "OFFENSIVE" });
check("an admin's post is never hidden automatically", (await call(null, "GET", `/posts/${adminPost}`)).status === 200);

check("report a profile -> 204", (await call(S.feadmmember2!, "POST", `/profile/u/FEADMMEMBER/reports`, { reason: "IMPERSONATION", details: "Pretends to be someone" })).status === 204);
check("own profile -> 400", (await call(S.feadmmember!, "POST", `/profile/u/feadmmember/reports`, { reason: "SPAM" })).status === 400);
check("unknown profile -> 404", (await call(S.feadmmember!, "POST", `/profile/u/nobody-here-xyz/reports`, { reason: "SPAM" })).status === 404);

const cm = await call(S.feadmmember!, "POST", `/posts/${postB}/comments`, { text: "A comment people will report" });
const cmId = cm.json?.comment?.id;
const before = await commentsCount(postB);
for (const r of ["feadmmember2", "feadmmember3", "feadmmember4"]) await call(S[r]!, "POST", `/comments/${cmId}/reports`, { reason: "HARASSMENT" });
check("comment hidden after 3 reports (shows as removed)", (await call(null, "GET", `/posts/${postB}/comments`)).json?.comments?.find((c: any) => c.id === cmId)?.state === "removed");
check("and taken off the comment count", (await commentsCount(postB)) === before - 1, { before, after: await commentsCount(postB) });
check("hidden comment can't be reported again", (await call(S.feadmsuper!, "POST", `/comments/${cmId}/reports`, { reason: "SPAM" })).status === 404);

// =================================================================== QUEUE
console.log("\n2. Admin queue");
const f = new FormData();
f.set("title", "Report queue job");
f.set("companyName", "Fe Test Farm");
f.set("location", "Kigali");
f.set("employmentType", "FULL_TIME");
f.set("workMode", "ON_SITE");
f.set("applyUrl", "https://example.com/apply");
f.set("description", "We need someone to help with the harvest and the animals on the farm every day.");
const opp = await call(S.feadmmember!, "POST", "/opportunities", f);
const oppId = opp.json?.opportunity?.id;
await call(S.feadmadmin!, "POST", `/opportunities/${oppId}/approve`);
await call(S.feadmmember2!, "POST", `/opportunities/${oppId}/reports`, { reason: "SCAM", details: "Asks for a fee" });

const q = await call(S.feadmadmin!, "GET", "/admin/reports?limit=100");
const groups = q.json?.reports ?? [];
const gPost = groups.find((g: any) => g.target.id === postA);
check("queue 200", q.status === 200, q.json);
check("post group: 3 reports, 3 reporters, reasons, hidden", gPost?.openReportsCount === 3 && gPost.reportersCount === 3 && gPost.reasons.SPAM === 1 && gPost.target.hiddenByReports === true && gPost.target.owner.username === "feadmmember", gPost);
check("comment, profile and opportunity are in the same queue", groups.some((g: any) => g.target.id === cmId && g.target.type === "comment" && g.target.post?.id === postB) && groups.some((g: any) => g.target.type === "user" && g.target.id === ids.feadmmember) && groups.some((g: any) => g.target.type === "opportunity" && g.target.id === oppId));
check("type filter", (await call(S.feadmadmin!, "GET", "/admin/reports?targetType=user&limit=100")).json?.reports?.every((g: any) => g.target.type === "user"));
check("reason filter", (await call(S.feadmadmin!, "GET", "/admin/reports?reason=IMPERSONATION&limit=100")).json?.reports?.some((g: any) => g.target.type === "user"));
check("bad reason filter -> 400", (await call(S.feadmadmin!, "GET", "/admin/reports?reason=NOPE")).status === 400);
const q1 = await call(S.feadmadmin!, "GET", "/admin/reports?limit=2");
const q2 = await call(S.feadmadmin!, "GET", `/admin/reports?limit=2&cursor=${q1.json?.nextCursor}`);
check("queue paging", q1.json?.reports?.length === 2 && q2.json?.reports?.length >= 1 && q1.json.reports[1].target.id !== q2.json.reports[0].target.id);
check("member can't see the queue", (await call(S.feadmmember!, "GET", "/admin/reports")).status === 403);
const det = await call(S.feadmadmin!, "GET", `/admin/reports/post/${postA}`);
check("detail: 3 open reports with reporters", det.json?.openReportsCount === 3 && det.json.reports.length === 3 && det.json.reports.every((r: any) => r.reporter !== null), det.json);
check("detail of nothing -> 404", (await call(S.feadmadmin!, "GET", `/admin/reports/post/${postB}`)).status === 404);

console.log("\n3. Decisions");
check("resolve while hidden -> 409", (await call(S.feadmadmin!, "POST", `/admin/reports/post/${postA}/resolve`, { decision: "resolve", note: "Looked at it" })).json?.error?.code === "HIDDEN_NEEDS_DECISION");
check("no note -> 400", (await call(S.feadmadmin!, "POST", `/admin/reports/post/${postA}/resolve`, { decision: "dismiss" })).status === 400);
const dis = await call(S.feadmadmin!, "POST", `/admin/reports/post/${postA}/resolve`, { decision: "dismiss", note: "Nothing wrong with it" });
check("dismiss: 3 closed, hide lifted", dis.status === 200 && dis.json.reportsClosed === 3 && dis.json.hiddenLifted === true && dis.json.removed === false, dis.json);
check("post public again", (await call(null, "GET", `/posts/${postA}`)).status === 200);
check("again -> 409 no open reports", (await call(S.feadmadmin!, "POST", `/admin/reports/post/${postA}/resolve`, { decision: "dismiss", note: "Again" })).status === 409);
check("detail keeps the history (dismissed + note)", (await call(S.feadmadmin!, "GET", `/admin/reports/post/${postA}`)).json?.reports?.every((r: any) => r.status === "dismissed" && r.resolutionNote === "Nothing wrong with it" && r.resolvedBy?.username === "feadmadmin"));
check("dismissed reports let members report again", (await call(S.feadmmember2!, "POST", `/posts/${postA}/reports`, { reason: "SPAM" })).status === 204);

const rmC = await call(S.feadmadmin!, "POST", `/admin/reports/comment/${cmId}/resolve`, { decision: "remove", note: "Harassing another member" });
check("remove the hidden comment", rmC.status === 200 && rmC.json.removed === true && rmC.json.reportsClosed === 3, rmC.json);
const cl = await call(S.feadmadmin!, "GET", `/admin/comments?state=removed&postId=${postB}`);
const cRow = cl.json?.comments?.find((c: any) => c.id === cmId);
check("now a moderator's removal with a delete date", cRow?.removal?.automatic === false && cRow.removal.deleteAfter !== null && cRow.removal.removedBy?.username === "feadmadmin" && cRow.removal.reason === "Harassing another member", cRow?.removal);
check("comment count still correct", (await commentsCount(postB)) === before - 1);

const rmU = await call(S.feadmadmin!, "POST", `/admin/reports/user/${ids.feadmmember}/resolve`, { decision: "remove", note: "No way" });
check("remove a member -> 400", rmU.json?.error?.code === "DECISION_NOT_APPLICABLE", rmU);
check("resolve the profile reports", (await call(S.feadmadmin!, "POST", `/admin/reports/user/${ids.feadmmember}/resolve`, { decision: "resolve", note: "Asked them to change the name" })).json?.reportsClosed === 1);

check("admin can't decide on reports about their own post", (await call(S.feadmadmin!, "POST", `/admin/reports/post/${adminPost}/resolve`, { decision: "dismiss", note: "Mine" })).json?.error?.code === "CANNOT_ACT_ON_SELF");
check("another admin can't decide on reports about a peer admin's post -> 403", (await call(S.feadmadmin2!, "POST", `/admin/reports/post/${adminPost}/resolve`, { decision: "dismiss", note: "Peer" })).json?.error?.code === "FORBIDDEN_TARGET");
check("super admin can decide on reports about an admin's post", (await call(S.feadmsuper!, "POST", `/admin/reports/post/${adminPost}/resolve`, { decision: "dismiss", note: "Fine" })).json?.reportsClosed === 3);

const disO = await call(S.feadmadmin!, "POST", `/admin/reports/opportunity/${oppId}/resolve`, { decision: "dismiss", note: "Legit job" });
check("opportunity reports dismissed from the same queue", disO.json?.reportsClosed === 1, disO.json);

// Admin content tools and reports
const rmP = await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/remove`, { reason: "Off topic" });
check("removing a reported post resolves its open reports", rmP.status === 200 && (await call(S.feadmadmin!, "GET", `/admin/reports/post/${postA}`)).json?.openReportsCount === 0);
await call(S.feadmadmin!, "POST", `/admin/posts/${postA}/restore`, {});
for (const r of ["feadmmember2", "feadmmember3", "feadmmember4"]) await call(S[r]!, "POST", `/posts/${postB}/reports`, { reason: "SPAM" });
check("postB hidden by reports", (await call(null, "GET", `/posts/${postB}`)).status === 404);
const rs = await call(S.feadmadmin!, "POST", `/admin/posts/${postB}/restore`, {});
check("restoring a hidden post dismisses its reports", rs.status === 200 && (await call(S.feadmadmin!, "GET", `/admin/reports/post/${postB}`)).json?.reports?.every((r: any) => r.status === "dismissed"));

// Cleanup never deletes a hide
for (const r of ["feadmmember2", "feadmmember3", "feadmmember4"]) await call(S[r]!, "POST", `/posts/${postA}/reports`, { reason: "MISLEADING" });
const hiddenNow = (await pool.query("SELECT removed_automatically FROM posts WHERE id = $1", [postA])).rows[0]?.removed_automatically;
await pool.query("UPDATE posts SET removed_at = now() - interval '40 days' WHERE id = $1", [postA]);
await runModerationCleanup();
check("cleanup keeps a post hidden by reports", hiddenNow === true && (await pool.query("SELECT 1 FROM posts WHERE id = $1", [postA])).rowCount === 1);

const dash = await call(S.feadmadmin!, "GET", "/admin/dashboard");
const dd = dash.json?.dashboard;
check("dashboard: report numbers", dd?.reports?.hiddenByReports >= 1 && dd.reports.openTargets >= 1 && dd.needsAttention.reportQueue === dd.reports.openTargets && dd.reports.openByType.post >= 1, dd?.reports);

// =================================================================== APPEALS
console.log("\n4. Appeals: member side");
await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/suspend`, { reason: "Spamming links", durationDays: 3 });
const l1 = await login("feadmmember");
const token1 = l1.json?.error?.appealToken;
check("banned login answer carries an appeal code", l1.status === 403 && l1.json.error.code === "ACCOUNT_BANNED" && typeof token1 === "string" && token1.length === 43, l1.json);
const st = await call(null, "POST", "/appeals/status", { token: token1 });
check("status: suspended, can appeal", st.status === 200 && st.json.sanctioned === true && st.json.sanction.kind === "suspension" && st.json.sanction.reason === "Spamming links" && st.json.canAppeal === true && st.json.appeal === null, st.json);
check("bad code -> 400", (await call(null, "POST", "/appeals/status", { token: "x".repeat(43) })).json?.error?.code === "APPEAL_TOKEN_INVALID");
check("malformed code -> 400", (await call(null, "POST", "/appeals/status", { token: "abc" })).json?.error?.code === "APPEAL_TOKEN_INVALID");
check("too short appeal -> 400 with field", (await call(null, "POST", "/appeals", { token: token1, message: "pls" })).json?.error?.fields?.message !== undefined);
const sub = await call(null, "POST", "/appeals", { token: token1, message: "Those links were to my own farm blog, not spam. Sorry for posting so many." });
check("appeal sent -> 201 pending", sub.status === 201 && sub.json.appeal?.status === "pending" && sub.json.canAppeal === false, sub.json);
check("code used up", (await call(null, "POST", "/appeals", { token: token1, message: "Second try with the same code please" })).json?.error?.code === "APPEAL_TOKEN_INVALID");
const l2 = await login("feadmmember");
check("second appeal for the same suspension -> 409", (await call(null, "POST", "/appeals", { token: l2.json?.error?.appealToken, message: "Second try with a new code please" })).json?.error?.code === "ALREADY_APPEALED");
check("status shows the pending appeal", (await call(null, "POST", "/appeals/status", { token: l2.json?.error?.appealToken })).json?.appeal?.status === "pending");

console.log("\n5. Appeals: admin side");
const al = await call(S.feadmadmin!, "GET", "/admin/appeals");
const appeal1 = al.json?.appeals?.find((a: any) => a.user.username === "feadmmember");
check("pending list has it", al.status === 200 && appeal1?.sanction?.kind === "suspension" && appeal1.sanction.active === true && appeal1.sanction.createdBy?.username === "feadmadmin", al.json);
const ad = await call(S.feadmadmin!, "GET", `/admin/appeals/${appeal1?.id}`);
check("the admin who suspended can't decide (viewerCan)", ad.json?.appeal?.viewerCan?.decide === false, ad.json?.appeal?.viewerCan);
const own = await call(S.feadmadmin!, "POST", `/admin/appeals/${appeal1?.id}/approve`, { note: "Okay then" });
check("approve by that admin -> 403 OWN_DECISION", own.json?.error?.code === "OWN_DECISION", own);
check("another admin sees decide=true", (await call(S.feadmadmin2!, "GET", `/admin/appeals/${appeal1?.id}`)).json?.appeal?.viewerCan?.decide === true);
const appr = await call(S.feadmadmin2!, "POST", `/admin/appeals/${appeal1?.id}/approve`, { note: "Checked the blog, it is theirs" });
check("approve -> 200 approved", appr.status === 200 && appr.json.appeal.status === "approved" && appr.json.appeal.decidedBy.username === "feadmadmin2", appr.json);
check("member can log in again", (await login("feadmmember")).status === 200);
check("approve again -> 409", (await call(S.feadmadmin2!, "POST", `/admin/appeals/${appeal1?.id}/approve`, { note: "Again" })).status === 409);
const ud = await call(S.feadmadmin!, "GET", `/admin/users/${ids.feadmmember}`);
const sanc = ud.json?.user?.sanctions?.[0];
check("user detail: sanction lifted by the appeal, appeal shown", sanc?.liftReason?.startsWith("Appeal accepted:") && sanc.appeal?.status === "approved", sanc);

await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember}/ban`, { reason: "Came back spamming" });
const l3 = await login("feadmmember");
await call(null, "POST", "/appeals", { token: l3.json?.error?.appealToken, message: "Please give me one more chance, I will stop." });
const appeal2 = (await call(S.feadmadmin2!, "GET", "/admin/appeals")).json?.appeals?.find((a: any) => a.user.username === "feadmmember");
const rej = await call(S.feadmadmin2!, "POST", `/admin/appeals/${appeal2?.id}/reject`, { note: "Second time, the ban stays" });
check("reject -> 200 rejected", rej.status === 200 && rej.json.appeal.status === "rejected", rej.json);
const l4 = await login("feadmmember");
check("still banned after rejection", l4.status === 403);
const st4 = await call(null, "POST", "/appeals/status", { token: l4.json?.error?.appealToken });
check("status shows the rejection and its note, no new appeal", st4.json?.appeal?.status === "rejected" && st4.json.appeal.decisionNote === "Second time, the ban stays" && st4.json.canAppeal === false, st4.json);
check("rejected list", (await call(S.feadmadmin!, "GET", "/admin/appeals?status=rejected")).json?.appeals?.some((a: any) => a.id === appeal2?.id));

// Lifting closes a pending appeal
await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember2}/suspend`, { reason: "Rude replies", durationDays: 2 });
const l5 = await login("feadmmember2");
await call(null, "POST", "/appeals", { token: l5.json?.error?.appealToken, message: "I was rude, sorry, it won't happen again." });
const appeal3 = (await call(S.feadmadmin2!, "GET", "/admin/appeals")).json?.appeals?.find((a: any) => a.user.username === "feadmmember2");
await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember2}/unban`, { reason: "Lifted early" });
check("lifting closes the pending appeal", (await call(S.feadmadmin2!, "GET", `/admin/appeals/${appeal3?.id}`)).json?.appeal?.status === "closed");

// A suspension that ran out
await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember3}/suspend`, { reason: "Off-topic posts", durationDays: 1 });
const l6 = await login("feadmmember3");
await call(null, "POST", "/appeals", { token: l6.json?.error?.appealToken, message: "My posts were about farming tools, which is on topic." });
const appeal4 = (await call(S.feadmadmin2!, "GET", "/admin/appeals")).json?.appeals?.find((a: any) => a.user.username === "feadmmember3");
await pool.query("UPDATE user_sanctions SET created_at = now() - interval '2 days', ends_at = now() - interval '1 minute' WHERE user_id = $1", [ids.feadmmember3]);
await pool.query("UPDATE users SET banned_until = now() - interval '1 minute' WHERE id = $1", [ids.feadmmember3]);
const ended = await call(S.feadmadmin2!, "POST", `/admin/appeals/${appeal4?.id}/approve`, { note: "Okay then" });
check("deciding after it ran out -> 409 SANCTION_ENDED", ended.json?.error?.code === "SANCTION_ENDED", ended);
check("and the appeal is closed", (await call(S.feadmadmin2!, "GET", `/admin/appeals/${appeal4?.id}`)).json?.appeal?.status === "closed");
check("they log in normally", (await login("feadmmember3")).status === 200);

// The cleanup closes appeals whose suspension ran out
await call(S.feadmadmin!, "POST", `/admin/users/${ids.feadmmember4}/suspend`, { reason: "Spam", durationDays: 1 });
const l7 = await login("feadmmember4");
await call(null, "POST", "/appeals", { token: l7.json?.error?.appealToken, message: "That was not spam, it was a real offer." });
await pool.query("UPDATE user_sanctions SET created_at = now() - interval '2 days', ends_at = now() - interval '1 minute' WHERE user_id = $1", [ids.feadmmember4]);
await runModerationCleanup();
check("cleanup closes it", (await pool.query("SELECT status FROM user_appeals WHERE user_id = $1", [ids.feadmmember4])).rows[0]?.status === "closed");

// An admin's appeal: only a super admin decides
await call(S.feadmsuper!, "POST", `/admin/users/${ids.feadmadmin2}/suspend`, { reason: "Removed posts without reason", durationDays: 1 });
const l8 = await login("feadmadmin2");
await call(null, "POST", "/appeals", { token: l8.json?.error?.appealToken, message: "Each of those posts broke the rules, see the log." });
const appeal5 = (await call(S.feadmsuper!, "GET", "/admin/appeals")).json?.appeals?.find((a: any) => a.user.username === "feadmadmin2");
const adm = await call(S.feadmadmin!, "POST", `/admin/appeals/${appeal5?.id}/approve`, { note: "Okay then" });
check("admin can't decide an admin's appeal -> 403", adm.json?.error?.code === "FORBIDDEN_TARGET", adm);
check("super admin can, even their own sanction", (await call(S.feadmsuper!, "POST", `/admin/appeals/${appeal5?.id}/approve`, { note: "Checked the log, fair" })).status === 200);

console.log("\n6. Log, dashboard, emails");
const log = await call(S.feadmsuper!, "GET", "/admin/actions?limit=100");
const acts = new Set((log.json?.actions ?? []).map((a: any) => a.action));
for (const a of ["report.dismiss", "report.resolve", "comment.remove", "appeal.approve", "appeal.reject"]) check(`logged: ${a}`, acts.has(a));
check("log filter by new action", (await call(S.feadmsuper!, "GET", "/admin/actions?action=appeal.reject")).json?.actions?.length === 1);
const d2 = (await call(S.feadmsuper!, "GET", "/admin/dashboard")).json?.dashboard;
check("dashboard: appeal numbers", d2?.appeals?.approvedLast30Days === 2 && d2.appeals.rejectedLast30Days === 1 && d2.appeals.pending === 0 && d2.needsAttention.pendingAppeals === 0, d2?.appeals);

await cleanupData();
check("test data gone (reports and appeals cascade)", (await pool.query("SELECT (SELECT count(*) FROM content_reports cr WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = cr.reporter_id)) AS orphan_reports, (SELECT count(*) FROM user_appeals ua JOIN users u ON u.id = ua.user_id WHERE u.username LIKE 'feadm%') AS appeals")).rows[0].appeals === "0");
await pool.end();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
