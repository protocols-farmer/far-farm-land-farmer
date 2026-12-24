// Issue reports (phase 7) end-to-end. API on :5055, NODE_ENV=test. Real Cloudinary.
const ROOT = `${import.meta.dirname}/../..`;
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { cloudinary } = await import(`${ROOT}/src/db/cloudinary.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL, CLOUDINARY_CLOUD_NAME } = await import(`${ROOT}/src/config/env.ts`);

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
const call = async (s: Session | null, method: string, path: string, body?: unknown, extra?: { redirect?: RequestRedirect }) => {
  const headers: Record<string, string> = {};
  if (s !== null) headers["cookie"] = s.cookie;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload, redirect: extra?.redirect ?? "follow" });
  let json: any = null;
  let text = "";
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try { json = await res.json(); } catch { json = null; }
  } else {
    text = await res.text().catch(() => "");
  }
  return { status: res.status, json, text, headers: res.headers };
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

// A real 16x16 red PNG, built here (Cloudinary must be able to read it).
const { deflateSync, crc32 } = await import("node:zlib");
const pngChunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData) >>> 0);
  return Buffer.concat([length, typeAndData, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(16, 0);
ihdr.writeUInt32BE(16, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // RGB
const rows = [];
for (let y = 0; y < 16; y++) {
  rows.push(Buffer.from([0]));
  for (let x = 0; x < 16; x++) rows.push(Buffer.from([255, 0, 0]));
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
  pngChunk("IEND", Buffer.alloc(0)),
]);
const form = (fields: Record<string, string>, files: { name: string; data: Buffer | string; type?: string }[] = []) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  for (const file of files) f.append("attachments", new Blob([file.data], { type: file.type ?? "application/octet-stream" }), file.name);
  return f;
};
const BASE = {
  title: "[e2e] Feed crashes on scroll",
  description: "When I scroll the feed past twenty posts the page goes blank and stops responding.",
  reproductionSteps: "1. Open the feed\n2. Scroll down fast\n3. Wait a second",
  type: "bug",
  severity: "high",
};

const NAMES = ["feadmsuper", "feadmadmin", "feadmmember", "feadmmember2", "feadmunverified"];
const ROLE: Record<string, string> = { feadmsuper: "developer_super_admin", feadmadmin: "developer_admin", feadmmember: "user", feadmmember2: "user", feadmunverified: "user" };
const redis = new Redis(REDIS_URL);
const cleanupData = async () => {
  const left = await pool.query(
    `SELECT a.image_public_id FROM issue_report_attachments a JOIN issue_reports r ON r.id = a.report_id
      WHERE r.title LIKE '[e2e]%' AND a.image_public_id IS NOT NULL`,
  );
  for (const row of left.rows) {
    await cloudinary.uploader.destroy(row.image_public_id, { resource_type: "image", type: "private", invalidate: true }).catch(() => {});
  }
  await pool.query(`DELETE FROM issue_reports WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM moderation_actions WHERE actor_username LIKE 'feadm%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
};

const ids: Record<string, string> = {};
try {
  await cleanupData();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of NAMES) {
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), CASE WHEN $6 THEN NULL ELSE now() END, $5) RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name}`, hash, ROLE[name], name === "feadmunverified"],
    );
    ids[name] = r.rows[0].id;
    await redis.del(`${REDIS_KEY_PREFIX}rl:issue-report:account:${r.rows[0].id}`);
  }
  const S: Record<string, Session> = {};
  for (const name of NAMES) {
    const l = await login(name);
    if (l.session === null) throw new Error(`login ${name}: ${l.status}`);
    S[name] = l.session;
  }

  console.log("\n1. Sending a report");
  check("logged out -> 401", (await call(null, "POST", "/issue-reports", form(BASE))).status === 401);
  check("unverified email -> 403", (await call(S.feadmunverified!, "POST", "/issue-reports", form(BASE))).status === 403);
  const bad = await call(S.feadmmember!, "POST", "/issue-reports", form({ ...BASE, title: "Hi", type: "feature", description: "short" }));
  check("bad fields -> 400 with title, type, description", bad.status === 400 && bad.json.error.fields.title && bad.json.error.fields.type && bad.json.error.fields.description, bad.json);
  check("steps too short -> 400", (await call(S.feadmmember!, "POST", "/issue-reports", form({ ...BASE, reproductionSteps: "click" }))).json?.error?.fields?.reproductionSteps !== undefined);
  check("unknown field -> 400", (await call(S.feadmmember!, "POST", "/issue-reports", form({ ...BASE, priority: "now" }))).status === 400);
  check("an .exe -> 415", (await call(S.feadmmember!, "POST", "/issue-reports", form(BASE, [{ name: "tool.exe", data: Buffer.from("MZ\x90\x00binary") }]))).json?.error?.code === "UNSUPPORTED_ATTACHMENT");
  check("binary renamed .txt (NUL) -> 415", (await call(S.feadmmember!, "POST", "/issue-reports", form(BASE, [{ name: "x.txt", data: Buffer.from([0x41, 0x00, 0x42]) }]))).status === 415);
  check("invalid UTF-8 .log -> 415", (await call(S.feadmmember!, "POST", "/issue-reports", form(BASE, [{ name: "x.log", data: Buffer.from([0xff, 0xfe, 0xc3, 0x28]) }]))).status === 415);
  check("text over 1 MB -> 413", (await call(S.feadmmember!, "POST", "/issue-reports", form(BASE, [{ name: "big.log", data: "a".repeat(1024 * 1024 + 1) }]))).status === 413);
  const six = [];
  for (let i = 0; i < 6; i++) six.push({ name: `n${i}.txt`, data: "note" });
  check("6 files -> 400", (await call(S.feadmmember!, "POST", "/issue-reports", form(BASE, six))).json?.error?.code === "TOO_MANY_ATTACHMENTS");

  const plain = await call(S.feadmmember!, "POST", "/issue-reports", form({ ...BASE, reproductionSteps: "" }));
  check("bug without files -> 201", plain.status === 201 && plain.json.report.status === "open" && plain.json.report.reproductionSteps === null && plain.json.report.attachments.length === 0, plain.json);
  const logText = "2026-12-18 10:00 ERROR feed: undefined is not a function\nat Feed.render (feed.tsx:42)\n";
  const full = await call(
    S.feadmmember!,
    "POST",
    "/issue-reports",
    form(
      { ...BASE, title: "[e2e] Password reset link reusable", type: "vulnerability", severity: "critical", description: "The password reset link still works after it was used once, so anyone with the email can reset again." },
      [
        { name: "screenshot.png", data: PNG, type: "image/png" },
        { name: "../../console.log", data: logText, type: "text/plain" },
        { name: "request.json", data: '{"status":500,"path":"/auth/reset"}', type: "application/json" },
      ],
    ),
    { redirect: "manual" },
  );
  const vuln = full.json?.report;
  check("security report with an image, a log and a json -> 201", full.status === 201 && vuln.attachments.length === 3 && vuln.attachments[0].kind === "image" && vuln.attachments[1].kind === "text", full.json);
  check("file name stripped of its path", vuln?.attachments?.[1]?.fileName === "console.log", vuln?.attachments);
  check("the reporter sees no internal fields", vuln !== undefined && !("adminNotes" in vuln) && !("userAgent" in vuln));
  const stored = await pool.query("SELECT user_agent, (SELECT image_public_id FROM issue_report_attachments WHERE report_id = $1 AND kind = 'image') AS public_id FROM issue_reports WHERE id = $1", [vuln?.id]);
  const publicId = stored.rows[0]?.public_id;
  check("browser saved for admins", typeof stored.rows[0]?.user_agent === "string");

  console.log("\n2. The reporter's own reports");
  const mine = await call(S.feadmmember!, "GET", "/issue-reports/mine?limit=1");
  check("mine, newest first, paged", mine.status === 200 && mine.json.reports.length === 1 && mine.json.reports[0].id === vuln?.id && mine.json.nextCursor !== null);
  const mine2 = await call(S.feadmmember!, "GET", `/issue-reports/mine?limit=1&cursor=${mine.json?.nextCursor}`);
  check("mine page 2", mine2.json?.reports?.[0]?.id === plain.json?.report?.id);
  check("bad cursor -> 400", (await call(S.feadmmember!, "GET", "/issue-reports/mine?cursor=nope")).status === 400);
  check("own report -> 200", (await call(S.feadmmember!, "GET", `/issue-reports/${vuln?.id}`)).status === 200);
  check("someone else's -> 404", (await call(S.feadmmember2!, "GET", `/issue-reports/${vuln?.id}`)).status === 404);
  check("member can't use the admin list", (await call(S.feadmmember!, "GET", "/admin/issue-reports")).status === 403);
  check("member can't open a file", (await call(S.feadmmember!, "GET", `/admin/issue-reports/${vuln?.id}/attachments/${vuln?.attachments?.[1]?.id}`)).status === 403);

  console.log("\n3. Admins: list, detail, files");
  const all = await call(S.feadmadmin!, "GET", "/admin/issue-reports?limit=50");
  const row = all.json?.reports?.find((r: any) => r.id === vuln?.id);
  check("admin list", all.status === 200 && row?.attachmentsCount === 3 && row.reporter?.username === "feadmmember", row);
  check("filter by type", (await call(S.feadmadmin!, "GET", "/admin/issue-reports?type=vulnerability")).json?.reports?.every((r: any) => r.type === "vulnerability"));
  check("filter by severity", (await call(S.feadmadmin!, "GET", "/admin/issue-reports?severity=critical")).json?.reports?.some((r: any) => r.id === vuln?.id));
  check("search", (await call(S.feadmadmin!, "GET", "/admin/issue-reports?q=reset link")).json?.reports?.length >= 1);
  check("search by reporter", (await call(S.feadmadmin!, "GET", "/admin/issue-reports?q=feadmmember")).json?.reports?.length >= 2);
  check("bad filter -> 400", (await call(S.feadmadmin!, "GET", "/admin/issue-reports?status=closed")).status === 400);
  const p1 = await call(S.feadmadmin!, "GET", "/admin/issue-reports?q=feadmmember&limit=1");
  const p2 = await call(S.feadmadmin!, "GET", `/admin/issue-reports?q=feadmmember&limit=1&cursor=${p1.json?.nextCursor}`);
  check("admin paging", p1.json?.reports?.[0]?.id !== p2.json?.reports?.[0]?.id && p2.json?.reports?.length === 1);
  const det = await call(S.feadmadmin!, "GET", `/admin/issue-reports/${vuln?.id}`);
  const d = det.json?.report;
  check("detail with steps, browser and file paths", det.status === 200 && d.reproductionSteps !== null && d.userAgent !== null && d.attachments[0].path === `/admin/issue-reports/${vuln?.id}/attachments/${vuln?.attachments?.[0]?.id}`, d);
  const txt = await call(S.feadmadmin!, "GET", d?.attachments?.[1]?.path);
  check("text file: download, exact content", txt.status === 200 && txt.headers.get("content-disposition")?.startsWith("attachment;") && txt.headers.get("content-type")?.startsWith("text/plain") && txt.text === logText, { h: txt.headers.get("content-disposition"), t: txt.text.slice(0, 40) });
  const js = await call(S.feadmadmin!, "GET", d?.attachments?.[2]?.path);
  check("json file: download as application/json", js.headers.get("content-type")?.startsWith("application/json") && js.headers.get("content-disposition")?.includes("request.json"));
  const img = await call(S.feadmadmin!, "GET", d?.attachments?.[0]?.path, undefined, { redirect: "manual" });
  const signed = img.headers.get("location") ?? "";
  check("image: 302 to a signed, expiring link", img.status === 302 && signed.includes("api.cloudinary.com") && signed.includes("expires_at="), signed);
  const signedFetch = await fetch(signed);
  const signedBytes = Buffer.from(await signedFetch.arrayBuffer());
  check("the signed link gives the image", signedFetch.status === 200 && signedBytes.length > 0 && signedBytes[0] === 0x89, { status: signedFetch.status });
  const publicFetch = await fetch(`https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/${publicId}.png`);
  check("no public link to it", publicFetch.status === 404 || publicFetch.status === 401, publicFetch.status);
  check("unknown file -> 404", (await call(S.feadmadmin!, "GET", `/admin/issue-reports/${vuln?.id}/attachments/00000000-0000-7000-8000-000000000000`)).status === 404);
  check("a file of another report -> 404", (await call(S.feadmadmin!, "GET", `/admin/issue-reports/${plain.json?.report?.id}/attachments/${vuln?.attachments?.[1]?.id}`)).status === 404);

  console.log("\n4. Admins: sorting");
  check("empty change -> 400", (await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, {})).status === 400);
  check("reply while still open -> 400", (await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { status: "triaged", reply: "Thanks!" })).json?.error?.fields?.reply !== undefined);
  check("nothing saved by the refused change", (await call(S.feadmadmin!, "GET", `/admin/issue-reports/${vuln?.id}`)).json?.report?.status === "open");
  const tri = await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { status: "triaged", adminNotes: "Reproduced. Token is not marked used in resetPassword.", severity: "high" });
  check("triage with notes and new severity", tri.status === 200 && tri.json.report.status === "triaged" && tri.json.report.severity === "high" && tri.json.changed.join() === "status,severity,adminNotes", tri.json);
  check("same again changes nothing", (await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { status: "triaged" })).json?.changed?.length === 0);
  check("the reporter still sees no notes", !("adminNotes" in ((await call(S.feadmmember!, "GET", `/issue-reports/${vuln?.id}`)).json?.report ?? {})));
  const fix = await call(S.feadmsuper!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { status: "fixed", reply: "Fixed in v1.2.1: reset links now work once. Thank you!" });
  check("fixed with a reply", fix.status === 200 && fix.json.report.handledBy?.username === "feadmsuper" && fix.json.report.handledAt !== null && fix.json.report.reply !== null, fix.json);
  const seen = (await call(S.feadmmember!, "GET", `/issue-reports/${vuln?.id}`)).json?.report;
  check("the reporter sees fixed and the reply", seen?.status === "fixed" && seen.reply?.startsWith("Fixed in v1.2.1") && seen.handledAt !== null, seen);
  const re = await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { status: "open" });
  check("reopen clears who handled it and the reply", re.json?.report?.handledBy === null && re.json.report.handledAt === null && re.json.report.reply === null, re.json?.report);
  const dis = await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${plain.json?.report?.id}`, { status: "dismissed" });
  check("dismiss without a reply", dis.status === 200 && dis.json.report.status === "dismissed" && dis.json.report.reply === null);

  console.log("\n5. Limits, maintenance, deletion");
  await redis.set(`${REDIS_KEY_PREFIX}rl:issue-report:account:${ids.feadmmember2}`, "10", "EX", 3600);
  const limited = await call(S.feadmmember2!, "POST", "/issue-reports", form(BASE));
  check("11th report today -> 429 with Retry-After", limited.status === 429 && limited.headers.get("retry-after") !== null);
  await redis.del(`${REDIS_KEY_PREFIX}rl:issue-report:account:${ids.feadmmember2}`);
  await pool.query("UPDATE site_settings SET maintenance_enabled = true, maintenance_started_at = now()");
  check("maintenance blocks sending", (await call(S.feadmmember2!, "POST", "/issue-reports", form(BASE))).json?.error?.code === "MAINTENANCE_MODE");
  check("…but admins still sort", (await call(S.feadmadmin!, "PATCH", `/admin/issue-reports/${vuln?.id}`, { severity: "critical" })).status === 200);
  await pool.query("UPDATE site_settings SET maintenance_enabled = false, maintenance_started_at = NULL");

  const other = await call(S.feadmmember2!, "POST", "/issue-reports", form({ ...BASE, title: "[e2e] Duplicate of the feed crash" }));
  await pool.query("DELETE FROM users WHERE id = $1", [ids.feadmmember2]);
  const orphan = await call(S.feadmadmin!, "GET", `/admin/issue-reports/${other.json?.report?.id}`);
  check("report kept after its reporter's account is deleted", orphan.status === 200 && orphan.json.report.reporter === null);
  check("delete needs a reason", (await call(S.feadmadmin!, "POST", `/admin/issue-reports/${vuln?.id}/delete`, {})).status === 400);
  const del = await call(S.feadmadmin!, "POST", `/admin/issue-reports/${vuln?.id}/delete`, { reason: "Duplicate of an older report" });
  check("delete -> 204", del.status === 204);
  check("gone for admins and the reporter", (await call(S.feadmadmin!, "GET", `/admin/issue-reports/${vuln?.id}`)).status === 404 && (await call(S.feadmmember!, "GET", `/issue-reports/${vuln?.id}`)).status === 404);
  check("its files are gone", (await pool.query("SELECT count(*) FROM issue_report_attachments WHERE report_id = $1", [vuln?.id])).rows[0].count === "0");
  let cloudGone = false;
  try {
    await cloudinary.api.resource(publicId, { resource_type: "image", type: "private" });
  } catch (err: any) {
    cloudGone = err?.error?.http_code === 404 || err?.http_code === 404;
  }
  check("its image is deleted from Cloudinary", cloudGone);
  check("delete again -> 404", (await call(S.feadmadmin!, "POST", `/admin/issue-reports/${vuln?.id}/delete`, { reason: "Again" })).status === 404);

  console.log("\n6. Log, dashboard, emails");
  const log = await call(S.feadmsuper!, "GET", "/admin/actions?targetType=issue&limit=50");
  const acts = log.json?.actions ?? [];
  check("updates and the delete are logged", acts.filter((a: any) => a.action === "issue.update").length === 5 && acts.filter((a: any) => a.action === "issue.delete").length === 1, acts.map((a: any) => a.action));
  check("internal notes never in the log", !JSON.stringify(acts).includes("Reproduced. Token"));
  check("the delete reason and title are", acts.find((a: any) => a.action === "issue.delete")?.reason === "Duplicate of an older report" && acts.find((a: any) => a.action === "issue.delete")?.details?.title?.includes("Password reset"));
  const dash = (await call(S.feadmadmin!, "GET", "/admin/dashboard")).json?.dashboard;
  check("dashboard counts", dash?.issues?.open >= 1 && dash.needsAttention.newIssueReports === dash.issues.open && typeof dash.issues.openVulnerabilities === "number", dash?.issues);
} finally {
  await cleanupData();
  const left = await pool.query("SELECT (SELECT count(*) FROM issue_reports WHERE title LIKE '[e2e]%') AS reports, (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users");
  console.log("left over:", JSON.stringify(left.rows[0]));
  redis.disconnect();
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
