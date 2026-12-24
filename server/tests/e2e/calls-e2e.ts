// Calls end-to-end: the relay settings (GET /chat/calls/ice-servers) and the live call
// flow over the WebSocket: ringing on every tab, busy, answering in one tab, passing the
// setup between the two tabs in the call, decline, cancel, hang up, a closed tab, an
// offline friend, the 45-second ring timeout, blocking, and the line each call leaves in
// the conversation. API on :5055, NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { WebSocket } = await import(`${ROOT}/node_modules/ws/wrapper.mjs`);
const { SignJWT, decodeJwt } = await import(`${ROOT}/node_modules/jose/dist/webapi/index.js`);
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS, JWT_AUDIENCE, JWT_ISSUER, ACCESS_TOKEN_COOKIE } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL, ACCESS_TOKEN_SECRET } = await import(`${ROOT}/src/config/env.ts`);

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
const login = async (username: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
};
const accessToken = (s: Session) => {
  const part = s.cookie.split("; ").find((c) => c.startsWith(`${ACCESS_TOKEN_COOKIE}=`));
  return part ? decodeURIComponent(part.slice(part.indexOf("=") + 1)) : "";
};

// --- Live connections ---------------------------------------------------------------
type Live = { ws: any; frames: any[]; closed: { code: number; reason: string } | null; status: number | null; opened: boolean };
const connect = (cookie: string | null, origin = ORIGIN): Promise<Live> =>
  new Promise((resolve) => {
    const headers: Record<string, string> = { origin };
    if (cookie !== null) headers["cookie"] = cookie;
    const ws = new WebSocket(WS_URL, { headers });
    const live: Live = { ws, frames: [], closed: null, status: null, opened: false };
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(live); } };
    ws.on("message", (data: any) => live.frames.push(JSON.parse(data.toString())));
    ws.on("open", () => { live.opened = true; setTimeout(finish, 250); });
    ws.on("close", (code: number, reason: Buffer) => { live.closed = { code, reason: reason.toString() }; finish(); });
    ws.on("unexpected-response", (_req: unknown, res: any) => { live.status = res.statusCode; finish(); });
    ws.on("error", () => finish());
  });
const send = (live: Live, action: string, roomId: string, payload: Record<string, unknown> = {}) =>
  live.ws.send(JSON.stringify({ action, roomId, payload }));
const waitFor = async (live: Live, pred: (f: any) => boolean, from: number, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (let i = from; i < live.frames.length; i++) if (pred(live.frames[i])) return live.frames[i];
    await sleep(40);
  }
  return null;
};
const noFrame = async (live: Live, pred: (f: any) => boolean, from: number, ms = 700) => {
  await sleep(ms);
  for (let i = from; i < live.frames.length; i++) if (pred(live.frames[i])) return false;
  return true;
};
const waitClose = async (live: Live, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && live.closed === null) await sleep(40);
  return live.closed;
};


const NAMES = ["feadmcalla", "feadmcallb", "feadmcallc"];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};
const lives: Live[] = [];
const callLines = async (roomId: string) =>
  (await pool.query<{ content: string }>(
    `SELECT content FROM chat_messages WHERE room_id = $1 AND type = 'CALL' ORDER BY created_at, id`, [roomId],
  )).rows.map((row) => row.content);

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmcall%'`);
  const userIds = users.rows.map((r) => r.id);
  await pool.query(
    `DELETE FROM chat_rooms WHERE is_direct_message
        AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = chat_rooms.id AND m.user_id = ANY($1::uuid[]))`,
    [userIds],
  );
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmcall%'`);
  for (const id of userIds) {
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${id}`)) await redis.del(k);
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}chat:call:busy:${id}`)) await redis.del(k);
  }
};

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
       VALUES ($1, $2, $3, $4, now(), now(), 'user') RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = r.rows[0].id;
  }
  const a = await login("feadmcalla");
  const b = await login("feadmcallb");
  const c = await login("feadmcallc");
  // Friends over the API; accepting opens their direct message room.
  const befriend = async (from: Session, fromId: string, to: Session, toId: string) => {
    const req = await call(from, "POST", "/friends/request", { targetUserId: toId });
    await call(to, "POST", `/friends/accept/${req.json?.data?.id}`);
    const room = await pool.query<{ id: string }>(
      `SELECT r.id FROM chat_rooms r
         JOIN chat_members x ON x.room_id = r.id AND x.user_id = $1
         JOIN chat_members y ON y.room_id = r.id AND y.user_id = $2
        WHERE r.is_direct_message`,
      [fromId, toId],
    );
    return room.rows[0]?.id ?? "";
  };
  const roomAB = await befriend(a, ids.feadmcalla, b, ids.feadmcallb);
  const roomCB = await befriend(c, ids.feadmcallc, b, ids.feadmcallb);
  if (roomAB === "" || roomCB === "") throw new Error("the direct message rooms weren't opened");

  console.log("\n# Relay settings");
  {
    const anon = await call(null, "GET", "/chat/calls/ice-servers");
    check("logged out -> 401", anon.status === 401, anon.status);
    const ice = await call(a, "GET", "/chat/calls/ice-servers");
    const servers: any[] = ice.json?.data?.iceServers ?? [];
    const urls = servers.flatMap((s) => s.urls);
    check("STUN is always there", ice.status === 200 && urls.some((u: string) => u.startsWith("stun:")), ice.json);
    if (ice.json?.data?.relay === true) {
      const turn = servers.find((s) => s.urls.some((u: string) => u.startsWith("turn")));
      check("with the Cloudflare key: TURN with a short-lived password", typeof turn?.username === "string" && typeof turn?.credential === "string", servers.map((s) => s.urls));
      check("no port 53 addresses (browsers refuse them)", !urls.some((u: string) => /:53(\?|$)/.test(u)), urls);
    } else {
      check("without the Cloudflare key: STUN only, no relay", ice.json?.data?.relay === false && !urls.some((u: string) => u.startsWith("turn")), urls);
    }
    check("never cached", ice.headers.get("cache-control") === "no-store", ice.headers.get("cache-control"));
  }

  const a1 = await connect(a.cookie);
  const a2 = await connect(a.cookie);
  const b1 = await connect(b.cookie);
  const b2 = await connect(b.cookie);
  const c1 = await connect(c.cookie);
  lives.push(a1, a2, b1, b2, c1);

  console.log("\n# Ringing");
  let callId = "";
  {
    let m = c1.frames.length;
    send(c1, "CALL_INVITE", roomAB, { kind: "audio" });
    const notYours = await waitFor(c1, (f) => f.action === "ERROR", m);
    check("only from your own conversation with a friend", notYours?.data?.message === "You can only call your friends, from your conversation with them.", notYours);

    const [ma1, ma2, mb1, mb2] = [a1.frames.length, a2.frames.length, b1.frames.length, b2.frames.length];
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    const ringing = await waitFor(a1, (f) => f.action === "CALL_RINGING", ma1);
    callId = ringing?.data?.callId ?? "";
    check("the caller's tab hears it ringing", ringing?.data?.kind === "audio" && ringing.data.peerId === ids.feadmcallb, ringing);
    check("the caller's other tab doesn't", await noFrame(a2, (f) => f.action === "CALL_RINGING", ma2));
    const in1 = await waitFor(b1, (f) => f.action === "CALL_INCOMING", mb1);
    const in2 = await waitFor(b2, (f) => f.action === "CALL_INCOMING", mb2);
    check("every tab of the friend rings, with who is calling", in1?.data?.callId === callId && in2?.data?.callId === callId && in1.data.caller.username === "feadmcalla", [in1, in2]);

    m = a1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "video" });
    const twice = await waitFor(a1, (f) => f.action === "ERROR", m);
    check("one call at a time", twice?.data?.message === "You're already in a call.", twice);
    m = c1.frames.length;
    send(c1, "CALL_INVITE", roomCB, { kind: "audio" });
    const busy = await waitFor(c1, (f) => f.action === "CALL_ENDED", m);
    check("calling someone who is in a call: busy", busy?.data?.reason === "busy", busy);

    m = b1.frames.length;
    send(a1, "CALL_SIGNAL", roomAB, { callId, signal: { type: "offer", sdp: "v=0 early" } });
    check("nothing is passed on before an answer", await noFrame(b1, (f) => f.action === "CALL_SIGNAL", m));
  }

  console.log("\n# Answering and talking");
  {
    const [ma1, mb1, mb2] = [a1.frames.length, b1.frames.length, b2.frames.length];
    const tabId = "0193b2a0-0000-7000-8000-000000000b02";
    send(b2, "CALL_ACCEPT", roomAB, { callId, tabId });
    const acceptedA = await waitFor(a1, (f) => f.action === "CALL_ACCEPTED", ma1);
    const acceptedB1 = await waitFor(b1, (f) => f.action === "CALL_ACCEPTED", mb1);
    check("the caller hears it was answered", acceptedA?.data?.callId === callId, acceptedA);
    check("the friend's other tabs stop ringing (they hear which tab answered)", acceptedB1?.data?.answeredByTabId === tabId, acceptedB1);
    const m1 = b1.frames.length;
    send(b1, "CALL_ACCEPT", roomAB, { callId });
    const second = await waitFor(b1, (f) => f.action === "CALL_ENDED", m1);
    check("answering in a second tab is refused (ended there)", second?.data?.reason === "answered_elsewhere", second);

    send(a1, "CALL_SIGNAL", roomAB, { callId, signal: { type: "offer", sdp: "v=0 offer" } });
    const offer = await waitFor(b2, (f) => f.action === "CALL_SIGNAL", mb2);
    check("the offer reaches the friend", offer?.data?.signal?.type === "offer" && offer.data.signal.sdp === "v=0 offer", offer);
    const ma = a1.frames.length;
    send(b2, "CALL_SIGNAL", roomAB, { callId, signal: { type: "answer", sdp: "v=0 answer" } });
    const answer = await waitFor(a1, (f) => f.action === "CALL_SIGNAL", ma);
    check("the answer reaches the caller", answer?.data?.signal?.sdp === "v=0 answer", answer);
    const mm = b2.frames.length;
    send(a1, "CALL_SIGNAL", roomAB, { callId, signal: { type: "media", microphoneOff: true, cameraOff: false } });
    const media = await waitFor(b2, (f) => f.action === "CALL_SIGNAL" && f.data?.signal?.type === "media", mm);
    check("mute is passed on", media?.data?.signal?.microphoneOff === true, media);
    const mx = b2.frames.length;
    send(a2, "CALL_SIGNAL", roomAB, { callId, signal: { type: "offer", sdp: "v=0 other tab" } });
    check("a tab that isn't in the call can't send into it", await noFrame(b2, (f) => f.action === "CALL_SIGNAL", mx));
    const bad = a1.frames.length;
    send(a1, "CALL_SIGNAL", roomAB, { callId, signal: { type: "offer", sdp: "x".repeat(50_000) } });
    const tooBig = await waitFor(a1, (f) => f.action === "ERROR", bad);
    check("an oversized setup is refused", tooBig?.data?.message === "The call couldn't be set up.", tooBig);

    await sleep(1300);
    const [ea, eb] = [a1.frames.length, b2.frames.length];
    send(b2, "CALL_END", roomAB, { callId });
    const endedA = await waitFor(a1, (f) => f.action === "CALL_ENDED", ea);
    const endedB = await waitFor(b2, (f) => f.action === "CALL_ENDED", eb);
    check("hanging up ends it for both, with its length", endedA?.data?.reason === "hung_up" && endedA.data.lengthSeconds >= 1 && endedB?.data?.callId === callId, [endedA, endedB]);
    await sleep(300);
    const lines = await callLines(roomAB);
    check("the conversation records it: \"Voice call · 0:01\"", /^Voice call · 0:0[1-3]$/.test(lines.at(-1) ?? ""), lines);
    const callRow = (await pool.query(
      `SELECT sender_id, call_kind, call_outcome, call_length_seconds FROM chat_messages WHERE room_id = $1 AND type = 'CALL' ORDER BY created_at DESC LIMIT 1`, [roomAB],
    )).rows[0];
    check("as a call message from the caller (kind, outcome, length)", callRow?.sender_id === ids.feadmcalla && callRow.call_kind === "audio" && callRow.call_outcome === "completed" && callRow.call_length_seconds >= 1, callRow);
    const convoB = (await call(b, "GET", "/chat/conversations")).json?.data?.find((x: any) => x.roomId === roomAB);
    check("the friend's Chats list shows the call (no text was ever sent)", convoB?.lastMessage?.call?.outcome === "completed" && convoB.lastMessage.call.kind === "audio", convoB);
    check("an answered call isn't unread", convoB?.unreadCount === 0, convoB?.unreadCount);
  }

  console.log("\n# Declined, cancelled, a closed tab");
  {
    let m = a1.frames.length;
    let mb = b1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "video" });
    const r1 = await waitFor(a1, (f) => f.action === "CALL_RINGING", m);
    check("free again after hanging up", typeof r1?.data?.callId === "string", r1);
    await waitFor(b1, (f) => f.action === "CALL_INCOMING", mb);
    m = a1.frames.length;
    send(b1, "CALL_DECLINE", roomAB, { callId: r1?.data?.callId });
    const declined = await waitFor(a1, (f) => f.action === "CALL_ENDED", m);
    check("declined", declined?.data?.reason === "declined", declined);
    await sleep(300);
    check("recorded: \"Video call declined\"", (await callLines(roomAB)).at(-1) === "Video call declined", await callLines(roomAB));

    m = a1.frames.length;
    mb = b1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    const r2 = await waitFor(a1, (f) => f.action === "CALL_RINGING", m);
    await waitFor(b1, (f) => f.action === "CALL_INCOMING", mb);
    mb = b1.frames.length;
    send(a1, "CALL_END", roomAB, { callId: r2?.data?.callId });
    const cancelled = await waitFor(b1, (f) => f.action === "CALL_ENDED", mb);
    check("cancelled before an answer: the friend's tabs stop ringing", cancelled?.data?.reason === "cancelled", cancelled);
    await sleep(300);
    check("recorded as missed", (await callLines(roomAB)).at(-1) === "Missed voice call", await callLines(roomAB));
    const missedB = (await call(b, "GET", "/chat/conversations")).json?.data?.find((x: any) => x.roomId === roomAB);
    check("a missed call is unread for the friend, and their list shows it", missedB?.unreadCount === 1 && missedB.lastMessage?.call?.outcome === "missed", missedB);
    const unreadB = (await call(b, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === roomAB);
    check("it counts in the Chat badge too", unreadB?.unreadCount === 1, unreadB);
    const missedA = (await call(a, "GET", "/chat/conversations")).json?.data?.find((x: any) => x.roomId === roomAB);
    check("not unread for the caller", missedA?.unreadCount === 0, missedA?.unreadCount);

    m = a1.frames.length;
    mb = b1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    const r3 = await waitFor(a1, (f) => f.action === "CALL_RINGING", m);
    await waitFor(b1, (f) => f.action === "CALL_INCOMING", mb);
    m = a1.frames.length;
    send(b1, "CALL_ACCEPT", roomAB, { callId: r3?.data?.callId });
    await waitFor(a1, (f) => f.action === "CALL_ACCEPTED", m);
    m = a1.frames.length;
    b1.ws.close();
    const dropped = await waitFor(a1, (f) => f.action === "CALL_ENDED", m);
    check("the friend's tab in the call closes: it ends", dropped?.data?.reason === "disconnected", dropped);
  }

  console.log("\n# Offline, unanswered, blocked");
  {
    b2.ws.close();
    await sleep(700);
    let m = a1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    const offline = await waitFor(a1, (f) => f.action === "CALL_ENDED", m);
    check("friend not on the site: missed at once", offline?.data?.reason === "unavailable", offline);

    const b3 = await connect(b.cookie);
    lives.push(b3);
    m = a1.frames.length;
    const mb = b3.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    await waitFor(b3, (f) => f.action === "CALL_INCOMING", mb);
    const timedOut = await waitFor(a1, (f) => f.action === "CALL_ENDED", m, 50_000);
    const timedOutB = await waitFor(b3, (f) => f.action === "CALL_ENDED", mb, 2000);
    check("nobody answers for 45 s: missed, ringing stops", timedOut?.data?.reason === "missed" && timedOutB?.data?.reason === "missed", [timedOut, timedOutB]);

    const blocked = await call(b, "POST", "/friends/block", { targetUserId: ids.feadmcalla });
    check("block", blocked.status === 200, blocked.json);
    m = a1.frames.length;
    send(a1, "CALL_INVITE", roomAB, { kind: "audio" });
    const refused = await waitFor(a1, (f) => f.action === "ERROR", m);
    check("no calls once blocked", refused?.data?.message === "You can only call your friends, from your conversation with them.", refused);
    const busyLeft = await redis.keys(`${REDIS_KEY_PREFIX}chat:call:busy:*`);
    const ours = busyLeft.filter((k: string) => Object.values(ids).some((id) => k.endsWith(id)));
    check("nobody is left marked as in a call", ours.length === 0, ours);
  }
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  for (const live of lives) live.ws.close();
  await sleep(500);
  await cleanupData();
  const left = await pool.query(`SELECT count(*) AS n FROM users WHERE username LIKE 'feadmcall%'`);
  console.log(`left over: ${JSON.stringify({ users: left.rows[0].n })}`);
  await redis.quit();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
