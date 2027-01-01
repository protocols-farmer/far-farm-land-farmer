const ROOT = `${import.meta.dirname}/../..`;
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const API = "http://localhost:5055/api/v1", MP = "http://127.0.0.1:8025/api/v1", PW = "Fe-admin-test-2026!x";
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, info?: unknown) => { ok ? pass++ : fail++; console.log(`  ${ok ? "ok  " : "FAIL"} ${n}`, ok || info === undefined ? "" : JSON.stringify(info).slice(0, 400)); };
const inbox = async (to: string) => (await (await fetch(`${MP}/search?query=${encodeURIComponent("to:" + to)}`)).json()).messages ?? [];
const waitFor = async (to: string, n: number) => { for (let i = 0; i < 30; i++) { const m = await inbox(to); if (m.length >= n) return m; await new Promise((r) => setTimeout(r, 1000)); } return inbox(to); };
const cleanup = async () => { await pool.query("DELETE FROM app_updates WHERE title LIKE '[e2e]%'"); await pool.query("DELETE FROM users WHERE username LIKE 'feadm%'"); };
try {
  await cleanup();
  const hash = await argon2.hash(PW, ARGON2_OPTIONS);
  const ids: Record<string, string> = {};
  for (const [n, role] of [["feadmmpwriter", "content_creator"], ["feadmmpreader", "user"]]) {
    ids[n] = (await pool.query(`INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role) VALUES ($1,$2,$3,$4,now(),now(),$5) RETURNING id`, [`${n}@example.com`, n, `Fe ${n.slice(5)}`, hash, role])).rows[0].id;
  }
  await pool.query("INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_via) VALUES ($1,'platform_updates',true,'settings')", [ids.feadmmpreader]);
  // 1. Auth email (forgot password) through Mailpit.
  const fp = await fetch(`${API}/auth/password/forgot`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3055" }, body: JSON.stringify({ email: "feadmmpreader@example.com", turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" }) });
  const auth = await waitFor("feadmmpreader@example.com", 1);
  check(`auth email (password reset) in Mailpit [${fp.status}]`, auth.some((m: any) => /password/i.test(m.Subject)), auth.map((m: any) => m.Subject));
  // 2. Log in writer, test email, then campaign.
  const lr = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3055" }, body: JSON.stringify({ identifier: "feadmmpwriter", password: PW }) });
  const cookie = lr.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const h = { "content-type": "application/json", origin: "http://localhost:3055", cookie };
  const draft = { title: "[e2e] Mailpit check", content: "Hello **farmers**, this went through Mailpit.", category: "APP_UPDATE", version: "" };
  await fetch(`${API}/updates/email-test`, { method: "POST", headers: h, body: JSON.stringify(draft) });
  const test = await waitFor("feadmmpwriter@example.com", 1);
  check("test email in Mailpit with [Test] subject", test.some((m: any) => m.Subject === "[Test] [e2e] Mailpit check"), test.map((m: any) => m.Subject));
  const upd = await (await fetch(`${API}/updates`, { method: "POST", headers: h, body: JSON.stringify(draft) })).json();
  const q = await fetch(`${API}/updates/${upd.update.id}/email`, { method: "POST", headers: h });
  check("campaign queued (202)", q.status === 202);
  const got = (await waitFor("feadmmpreader@example.com", 2)).find((m: any) => m.Subject === "[e2e] Mailpit check");
  check("background sender delivered the campaign within seconds", got !== undefined);
  const headers = await (await fetch(`${MP}/message/${got.ID}/headers`)).json();
  const lu = headers["List-Unsubscribe"]?.[0] ?? "";
  check("List-Unsubscribe + One-Click headers present", lu.includes("/email/unsubscribe/one-click?token=") && headers["List-Unsubscribe-Post"]?.[0] === "List-Unsubscribe=One-Click", headers);
  const msg = await (await fetch(`${MP}/message/${got.ID}`)).json();
  check("name filled in, link to unsubscribe page, no placeholders left", msg.HTML.includes("Fe mpreader") && msg.HTML.includes("/unsubscribe?token=") && !msg.HTML.includes("%%"));
  // 3. Press the mail app's one-click button using the URL from the header.
  const url = lu.replace(/^<|>$/g, "").split(">,")[0].replace(/^</, "");
  const oc = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  const sub = (await pool.query("SELECT subscribed, changed_via FROM email_subscriptions WHERE user_id = $1 AND topic = 'platform_updates'", [ids.feadmmpreader])).rows[0];
  check(`one-click from the real header unsubscribes [${oc.status}]`, oc.status === 200 && sub.subscribed === false && sub.changed_via === "one_click", sub);
} finally {
  for (const to of ["feadmmpreader@example.com", "feadmmpwriter@example.com"]) {
    const ids = (await inbox(to)).map((m: any) => m.ID);
    if (ids.length) await fetch(`${MP}/messages`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ IDs: ids }) });
  }
  await cleanup(); await pool.end();
}
console.log(`\n${pass} passed, ${fail} failed`);
