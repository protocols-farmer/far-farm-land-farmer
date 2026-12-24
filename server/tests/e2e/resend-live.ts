// Live Resend check: sendEmail + the outbox, to Resend's test inbox delivered@resend.dev.
const ROOT = `${import.meta.dirname}/../..`;
const { EMAIL_DRIVER, RESEND_API_KEY } = await import(`${ROOT}/src/config/env.ts`);
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { sendEmail } = await import(`${ROOT}/src/features/email/email.service.ts`);
const { runEmailOutbox } = await import(`${ROOT}/src/features/email/email.outbox.ts`);
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, info?: unknown) => { ok ? pass++ : fail++; console.log(`  ${ok ? "ok  " : "FAIL"} ${n}`, ok || info === undefined ? "" : JSON.stringify(info).slice(0, 500)); };
const TO = "delivered@resend.dev";
const getEmail = async (id: string) => (await fetch(`https://api.resend.com/emails/${id}`, { headers: { authorization: `Bearer ${RESEND_API_KEY}` } })).json();
check("driver is resend", EMAIL_DRIVER === "resend");
let userId: string | null = null;
try {
  // 1. sendEmail directly, with headers and an idempotency key; same key twice.
  const key = `far-farm-land-live-check-${Date.now()}`;
  const mail = { kind: "update_test" as const, to: TO, subject: "[Test] Far Farm Land live Resend check", html: "<p>Live check: <strong>it works</strong>.</p>", text: "Live check: it works.", headers: { "List-Unsubscribe": "<https://example.com/u>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, idempotencyKey: key };
  const id1 = await sendEmail(mail);
  check("Resend accepted the email, returned an id", typeof id1 === "string" && id1.length > 0, id1);
  const id2 = await sendEmail(mail);
  check("same idempotency key -> same email, not a second one", id2 === id1, [id1, id2]);
  await new Promise((r) => setTimeout(r, 4000));
  const e1 = await getEmail(id1!);
  check(`Resend has it (last event: ${e1.last_event})`, e1.id === id1 && e1.to?.[0] === TO && e1.subject === mail.subject, e1);
  // 2. Through the outbox, the way every topic email is sent.
  const others = await pool.query("SELECT count(*) FROM email_outbox WHERE status IN ('pending','sending')");
  if (others.rows[0].count !== "0") throw new Error(`refusing: ${others.rows[0].count} other emails are waiting in the outbox and would be sent for real`);
  const clash = await pool.query("SELECT count(*) FROM users WHERE lower(email) = $1", [TO]);
  if (clash.rows[0].count !== "0") throw new Error("refusing: a real user has that address");
  userId = (await pool.query(`INSERT INTO users (email, username, display_name, email_verified_at) VALUES ($1, 'feadmresendlive', 'Live Check', now()) RETURNING id`, [TO])).rows[0].id;
  await pool.query("INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_via) VALUES ($1, 'platform_updates', true, 'settings')", [userId]);
  await pool.query(
    `INSERT INTO email_outbox (kind, topic, user_id, to_email, subject, html, text, dedupe_key)
     VALUES ('update_announcement', 'platform_updates', $1, $2, 'Far Farm Land live outbox check',
       '<p>Hi %%DISPLAY_NAME_HTML%%,</p><p><a href="%%UNSUBSCRIBE_URL%%">Unsubscribe</a></p>', 'Hi %%DISPLAY_NAME_TEXT%%, unsubscribe: %%UNSUBSCRIBE_URL%%', 'live-resend-check')`,
    [userId, TO],
  );
  const run = await runEmailOutbox();
  const row = (await pool.query("SELECT status, provider_message_id, last_error FROM email_outbox WHERE dedupe_key = 'live-resend-check'")).rows[0];
  check("outbox sent it through Resend", run.sent === 1 && row.status === "sent" && row.provider_message_id, { run, row });
  await new Promise((r) => setTimeout(r, 4000));
  const e2 = await getEmail(row.provider_message_id);
  check(`Resend has the outbox email (last event: ${e2.last_event})`, e2.id === row.provider_message_id, e2);
  check("name filled in, real unsubscribe link, no placeholders", typeof e2.html === "string" && e2.html.includes("Hi Live Check") && e2.html.includes("/unsubscribe?token=") && !e2.html.includes("%%"), e2.html);
} finally {
  await pool.query("DELETE FROM email_outbox WHERE dedupe_key = 'live-resend-check'");
  if (userId) await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  await pool.end();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(0);
