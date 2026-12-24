// Chat and friends end-to-end: REST + the live WebSocket. API on :5055, NODE_ENV=test,
// ALLOWED_ORIGINS=http://localhost:3055. Real Cloudinary (chat files).
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { WebSocket } = await import(`${ROOT}/node_modules/ws/wrapper.mjs`);
const { SignJWT, decodeJwt } = await import(`${ROOT}/node_modules/jose/dist/webapi/index.js`);
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { cloudinary } = await import(`${ROOT}/src/db/cloudinary.ts`);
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

// A real 16x16 red PNG (Cloudinary must be able to read it).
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
ihdr[8] = 8;
ihdr[9] = 2;
const pixelRows = [];
for (let y = 0; y < 16; y++) {
  pixelRows.push(Buffer.from([0]));
  for (let x = 0; x < 16; x++) pixelRows.push(Buffer.from([255, 0, 0]));
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(Buffer.concat(pixelRows))),
  pngChunk("IEND", Buffer.alloc(0)),
]);
// A real WAV recording (8 kHz mono, 16-bit): a quiet tone, `seconds` long.
const wav = (seconds: number) => {
  const rate = 8000;
  const samples = Math.round(rate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
};
const voiceForm = (data: Buffer, type: string, durationMs?: number) => {
  const f = new FormData();
  if (durationMs !== undefined) f.append("durationMs", String(durationMs));
  f.append("file", new Blob([data], { type }), "voice.wav");
  return f;
};
const fileForm = (name: string, data: Buffer | string, type: string) => {
  const f = new FormData();
  f.append("file", new Blob([data], { type }), name);
  return f;
};

// owner: makes the room. mod: gets permissions. member, member2: plain members.
// outsider: never joins. unverified: email not verified.
const NAMES = ["feadmowner", "feadmmod", "feadmmember", "feadmmember2", "feadmoutsider", "feadmunverified"];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};
const lives: Live[] = [];

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadm%'`);
  const userIds = users.rows.map((r) => r.id);
  const rooms = await pool.query<{ id: string }>(
    `SELECT id FROM chat_rooms
      WHERE name LIKE '[e2e]%'
         OR (is_direct_message AND EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = chat_rooms.id AND m.user_id = ANY($1::uuid[])))`,
    [userIds],
  );
  const roomIds = rooms.rows.map((r) => r.id);
  const files = await pool.query<{ public_id: string; resource_type: string }>(
    `SELECT public_id, resource_type FROM chat_attachments WHERE room_id = ANY($1::uuid[]) OR uploader_id = ANY($2::uuid[])`,
    [roomIds, userIds],
  );
  for (const file of files.rows) {
    await cloudinary.uploader.destroy(file.public_id, { resource_type: file.resource_type, invalidate: true }).catch(() => {});
  }
  await pool.query(`DELETE FROM chat_rooms WHERE id = ANY($1::uuid[])`, [roomIds]);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadm%'`);
  for (const id of userIds) {
    const keys = await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${id}`);
    for (const k of keys) await redis.del(k);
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
       VALUES ($1, $2, $3, $4, now(), $5, 'user') RETURNING id`,
      [`${name}@example.com`, name, name, hash, name === "feadmunverified" ? null : new Date()],
    );
    ids[name] = r.rows[0].id;
  }
  const owner = await login("feadmowner");
  const mod = await login("feadmmod");
  const member = await login("feadmmember");
  const member2 = await login("feadmmember2");
  const outsider = await login("feadmoutsider");
  const unverified = await login("feadmunverified");

  console.log("\n# Connection checks");
  {
    const bad = await connect(owner.cookie, "http://evil.example");
    check("foreign origin refused (403)", bad.status === 403, bad.status);
    const anon = await connect(null);
    const anonClose = await waitClose(anon);
    check("no cookie closes 4403", anonClose?.code === 4403, anonClose);
    const unv = await connect(unverified.cookie);
    const unvClose = await waitClose(unv);
    check("unverified email closes 4403", unvClose?.code === 4403 && unvClose.reason === "EMAIL_NOT_VERIFIED", unvClose);

    // A token already past its end: accepted, then closed 4401 so the website refreshes.
    const claims = decodeJwt(accessToken(owner));
    const key = new TextEncoder().encode(ACCESS_TOKEN_SECRET);
    const expired = await new SignJWT({ role: claims["role"], sid: claims["sid"], iat_ms: Date.now() - 120_000 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ids.feadmowner)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(key);
    const exp = await connect(`${ACCESS_TOKEN_COOKIE}=${expired}`);
    const expClose = await waitClose(exp);
    check("expired token closes 4401", expClose?.code === 4401, expClose);

    // A revoked session is refused.
    const sidKey = `${REDIS_KEY_PREFIX}revoked:sid:${claims["sid"]}`;
    await redis.set(sidKey, "1", "EX", 60);
    const rev = await connect(owner.cookie);
    const revClose = await waitClose(rev);
    await redis.del(sidKey);
    check("revoked session closes 4403", revClose?.code === 4403 && revClose.reason === "SESSION_REVOKED", revClose);

    const ok = await connect(owner.cookie);
    check("valid session connects", ok.opened && ok.closed === null, ok.closed);
    // Flood guard: more than 60 frames in 10 s.
    for (let i = 0; i < 65; i++) ok.ws.send(JSON.stringify({ action: "PRESENCE_UPDATE", roomId: "00000000-0000-7000-8000-000000000000" }));
    const floodClose = await waitClose(ok);
    check("flood closes 4429", floodClose?.code === 4429, floodClose);

    const r = await call(null, "GET", "/chat/rooms");
    check("REST without login -> 401", r.status === 401, r.json);
  }

  console.log("\n# Rooms");
  let roomId = "";
  {
    const bad = await call(owner, "POST", "/chat/rooms", { name: "ab", category: "general" });
    check("short name -> 400", bad.status === 400 && bad.json?.error?.fields?.name !== undefined, bad.json);
    const badCat = await call(owner, "POST", "/chat/rooms", { name: "[e2e] Seeds", category: "NOPE" });
    check("unknown category -> 400", badCat.status === 400, badCat.json);
    const unv = await call(unverified, "POST", "/chat/rooms", { name: "[e2e] Nope", category: "general" });
    check("unverified can't create (403)", unv.status === 403, unv.json);
    const created = await call(owner, "POST", "/chat/rooms", {
      name: "[e2e] Seeds",
      description: "Seed swaps",
      category: "general",
    });
    check("create room -> 201", created.status === 201 && created.json?.data?.isMember === true && created.json?.data?.ownerId === ids.feadmowner, created.json);
    roomId = created.json?.data?.id ?? "";
    const dup = await call(owner, "POST", "/chat/rooms", { name: "[E2E] seeds", category: "general" });
    check("same name, other case -> 409", dup.status === 409 && dup.json?.error?.code === "ROOM_NAME_TAKEN", dup.json);
    const second = await call(owner, "POST", "/chat/rooms", { name: "[e2e] Tools", category: "general" });
    check("second room -> 201", second.status === 201, second.json);
    const got = await call(member, "GET", `/chat/rooms/${roomId}`);
    check("non-member can read the room", got.status === 200 && got.json?.data?.isMember === false && got.json?.data?.membersCount === 1, got.json);
    const nf = await call(member, "GET", `/chat/rooms/0190a000-0000-7000-8000-000000000000`);
    check("unknown room -> 404", nf.status === 404, nf.json);
    const list = await call(member, "GET", `/chat/rooms?q=${encodeURIComponent("[e2e]")}&limit=1`);
    check("lobby search, page of 1 with a next cursor", list.status === 200 && list.json?.data?.length === 1 && typeof list.json?.nextCursor === "string", list.json);
    const page2 = await call(member, "GET", `/chat/rooms?q=${encodeURIComponent("[e2e]")}&limit=1&cursor=${list.json?.nextCursor}`);
    check("lobby page 2 is the other room", page2.status === 200 && page2.json?.data?.length === 1 && page2.json.data[0].id !== list.json.data[0].id, page2.json);
    const pct = await call(member, "GET", `/chat/rooms?q=${encodeURIComponent("%")}`);
    check("% is searched literally", pct.status === 200 && pct.json?.data?.every((r: any) => r.name.includes("%")), pct.json);
    const joinedScope = await call(member, "GET", `/chat/rooms?scope=joined`);
    check("scope=joined is empty before joining", joinedScope.status === 200 && !joinedScope.json.data.some((r: any) => r.id === roomId), joinedScope.json);
  }

  console.log("\n# Joining and presence");
  const ownerLive = await connect(owner.cookie);
  const memberLive = await connect(member.cookie);
  const modLive = await connect(mod.cookie);
  const member2Live = await connect(member2.cookie);
  lives.push(ownerLive, memberLive, modLive, member2Live);
  {
    let m = ownerLive.frames.length;
    send(ownerLive, "SUBSCRIBE_ROOM", roomId);
    const roster = await waitFor(ownerLive, (f) => f.action === "INITIAL_ROSTER" && f.roomId === roomId, m);
    check("owner gets the roster", Array.isArray(roster?.data) && roster.data[0]?.id === ids.feadmowner && roster.data[0].role === "RED_MOD", roster);

    let mm = memberLive.frames.length;
    send(memberLive, "SUBSCRIBE_ROOM", roomId);
    const err = await waitFor(memberLive, (f) => f.action === "ERROR", mm);
    check("subscribing before joining -> ERROR", err?.data?.message === "Join the room first.", err);

    m = ownerLive.frames.length;
    const joined = await call(member, "POST", `/chat/rooms/${roomId}/join`, { textColor: "#ff0000" });
    check("join -> 200 with the colour", joined.status === 200 && joined.json?.data?.textColor === "#ff0000" && joined.json?.data?.role === "USER", joined.json);
    const joinLine = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.type === "JOIN", m);
    check("room sees the quiet join line", joinLine?.data?.senderId === ids.feadmmember, joinLine);
    const userJoined = await waitFor(ownerLive, (f) => f.action === "USER_JOINED", m);
    check("room gets USER_JOINED with the roster entry", userJoined?.data?.user?.id === ids.feadmmember && userJoined.data.user.textColor === "#ff0000", userJoined);

    m = ownerLive.frames.length;
    const again = await call(member, "POST", `/chat/rooms/${roomId}/join`, { textColor: "#00ff00" });
    check("joining again changes the colour only", again.status === 200 && again.json?.data?.textColor === "#00ff00", again.json);
    check("no second join line", await noFrame(ownerLive, (f) => f.data?.type === "JOIN", m));

    m = ownerLive.frames.length;
    mm = memberLive.frames.length;
    send(memberLive, "SUBSCRIBE_ROOM", roomId);
    const memberRoster = await waitFor(memberLive, (f) => f.action === "INITIAL_ROSTER", mm);
    check("member roster shows the owner online", memberRoster?.data?.find((x: any) => x.id === ids.feadmowner)?.isOnline === true, memberRoster);
    const online = await waitFor(ownerLive, (f) => f.action === "PRESENCE_UPDATE" && f.data?.user?.id === ids.feadmmember, m);
    check("owner sees the member come online", online?.data?.status === "ONLINE", online);

    for (const [s, live] of [[mod, modLive], [member2, member2Live]] as const) {
      await call(s, "POST", `/chat/rooms/${roomId}/join`, {});
      const n = live.frames.length;
      send(live, "SUBSCRIBE_ROOM", roomId);
      await waitFor(live, (f) => f.action === "INITIAL_ROSTER", n);
    }
    const joinedScope = await call(member, "GET", `/chat/rooms?scope=joined`);
    check("scope=joined lists the room", joinedScope.json?.data?.some((r: any) => r.id === roomId && r.isMember), joinedScope.json);
  }

  console.log("\n# Messages");
  let memberMessageId = "";
  {
    let m = ownerLive.frames.length;
    send(memberLive, "TYPING", roomId);
    const typing = await waitFor(ownerLive, (f) => f.action === "TYPING", m);
    check("others see typing", typing?.data?.userId === ids.feadmmember && typing.data.username === "feadmmember", typing);
    const mm = memberLive.frames.length;
    check("the typer doesn't get their own typing", await noFrame(memberLive, (f) => f.action === "TYPING", mm, 300));
    m = ownerLive.frames.length;
    send(memberLive, "TYPING", roomId);
    check("typing relayed at most every 2 s", await noFrame(ownerLive, (f) => f.action === "TYPING", m, 400));

    m = ownerLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "  Hello seeds  " });
    const msg = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.type === "TEXT", m);
    check("message delivered, trimmed", msg?.data?.content === "Hello seeds" && msg.data.sender?.username === "feadmmember", msg);
    memberMessageId = msg?.data?.id ?? "";

    m = ownerLive.frames.length;
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "Welcome!", replyToId: memberMessageId });
    const reply = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.content === "Welcome!", m);
    check("reply carries the quoted message", reply?.data?.replyTo?.id === memberMessageId && reply.data.replyTo.sender.username === "feadmmember", reply);

    m = ownerLive.frames.length;
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "x".repeat(2001) });
    const tooLong = await waitFor(ownerLive, (f) => f.action === "ERROR", m);
    check("over 2000 characters -> ERROR", tooLong?.data?.message?.includes("2000"), tooLong);

    m = memberLive.frames.length;
    send(memberLive, "EDIT_MESSAGE", roomId, { messageId: memberMessageId, newContent: "Hello seed people" });
    const edited = await waitFor(memberLive, (f) => f.action === "MESSAGE_EDITED", m);
    check("edit own message", edited?.data?.content === "Hello seed people" && edited.data.messageId === memberMessageId, edited);
    m = ownerLive.frames.length;
    send(ownerLive, "EDIT_MESSAGE", roomId, { messageId: memberMessageId, newContent: "hacked" });
    const notMine = await waitFor(ownerLive, (f) => f.action === "ERROR", m);
    check("can't edit someone else's message", notMine?.data?.message === "You can only edit your own messages.", notMine);

    m = ownerLive.frames.length;
    send(ownerLive, "ADD_REACTION", roomId, { messageId: memberMessageId, emoji: "👍" });
    const reacted = await waitFor(ownerLive, (f) => f.action === "REACTION_UPDATED", m);
    check("reaction added", reacted?.data?.reactions?.length === 1 && reacted.data.reactions[0].emoji === "👍", reacted);
    m = ownerLive.frames.length;
    send(ownerLive, "ADD_REACTION", roomId, { messageId: memberMessageId, emoji: "👍🏽" });
    const skin = await waitFor(ownerLive, (f) => f.action === "REACTION_UPDATED", m);
    check("emoji with a skin tone accepted", skin?.data?.reactions?.length === 2, skin);
    m = ownerLive.frames.length;
    send(ownerLive, "ADD_REACTION", roomId, { messageId: memberMessageId, emoji: "👍" });
    const removed = await waitFor(ownerLive, (f) => f.action === "REACTION_UPDATED", m);
    check("same reaction again removes it", removed?.data?.reactions?.length === 1, removed);
    m = ownerLive.frames.length;
    send(ownerLive, "ADD_REACTION", roomId, { messageId: memberMessageId, emoji: "lol" });
    const notEmoji = await waitFor(ownerLive, (f) => f.action === "ERROR", m);
    check("text as a reaction -> ERROR", notEmoji?.data?.message === "React with an emoji.", notEmoji);

    const outsiderLive = await connect(outsider.cookie);
    lives.push(outsiderLive);
    const o = outsiderLive.frames.length;
    send(outsiderLive, "SEND_MESSAGE", roomId, { content: "sneaky" });
    const sneaky = await waitFor(outsiderLive, (f) => f.action === "ERROR", o);
    check("non-member can't send", sneaky?.data?.message === "Join the room first.", sneaky);
    const outsiderRead = await call(outsider, "GET", `/chat/rooms/${roomId}/messages`);
    check("non-member can't read messages (403)", outsiderRead.status === 403, outsiderRead.json);

    for (let i = 1; i <= 3; i++) send(ownerLive, "SEND_MESSAGE", roomId, { content: `Batch ${i}` });
    await sleep(600);
    const page1 = await call(member, "GET", `/chat/rooms/${roomId}/messages?limit=2`);
    check("history: newest first, page of 2", page1.status === 200 && page1.json?.data?.[0]?.content === "Batch 3" && page1.json.data.length === 2 && page1.json.nextCursor, page1.json);
    const page2 = await call(member, "GET", `/chat/rooms/${roomId}/messages?limit=2&before=${page1.json?.nextCursor}`);
    check("history: older page continues", page2.status === 200 && page2.json?.data?.[0]?.content === "Batch 1", page2.json);
    const search = await call(member, "GET", `/chat/rooms/${roomId}/messages?q=seed%20people`);
    check("search finds the edited text", search.status === 200 && search.json?.data?.length === 1 && search.json.meta?.totalFound === 1, search.json);
    const shortQ = await call(member, "GET", `/chat/rooms/${roomId}/messages?q=a`);
    check("one-letter search -> 400", shortQ.status === 400, shortQ.json);
    const members = await call(member, "GET", `/chat/rooms/${roomId}/members/search?q=feadmm`);
    check("member search (@ mentions)", members.status === 200 && members.json?.data?.map((u: any) => u.username).join(",") === "feadmmember,feadmmember2,feadmmod", members.json);
  }

  console.log("\n# Slow mode");
  {
    const notOwner = await call(mod, "PATCH", `/chat/rooms/${roomId}/slow-mode`, { seconds: 10 });
    check("only the owner sets slow mode (403)", notOwner.status === 403, notOwner.json);
    const badValue = await call(owner, "PATCH", `/chat/rooms/${roomId}/slow-mode`, { seconds: 7 });
    check("7 seconds isn't an option (400)", badValue.status === 400, badValue.json);
    let m = memberLive.frames.length;
    const on = await call(owner, "PATCH", `/chat/rooms/${roomId}/slow-mode`, { seconds: 10 });
    check("slow mode on -> 200", on.status === 200 && on.json?.data?.slowModeDelay === 10, on.json);
    const updated = await waitFor(memberLive, (f) => f.action === "ROOM_UPDATED", m);
    check("room hears ROOM_UPDATED", updated?.data?.slowModeDelay === 10, updated);
    const alert = await waitFor(memberLive, (f) => f.action === "SYSTEM_ALERT" && f.data?.content?.startsWith("Slow mode is on"), m);
    check("room sees the announcement", alert !== null, alert);

    m = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "one" });
    await waitFor(memberLive, (f) => f.action === "NEW_MESSAGE" && f.data?.content === "one", m);
    m = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "two" });
    const wait = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("second message within 10 s -> ERROR", wait?.data?.message?.startsWith("Slow mode is on: wait"), wait);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "dice", args: "" });
    const waitDice = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("/dice also respects slow mode", waitDice?.data?.message?.startsWith("Slow mode is on: wait"), waitDice);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "poll", args: "Fast? | Yes | No" });
    const waitPoll = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("/poll also respects slow mode", waitPoll?.data?.message?.startsWith("Slow mode is on: wait"), waitPoll);
    m = ownerLive.frames.length;
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "owner 1" });
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "owner 2" });
    const ownerTwo = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.content === "owner 2", m);
    check("moderators aren't limited", ownerTwo !== null);

    m = ownerLive.frames.length;
    send(ownerLive, "SLASH_COMMAND", roomId, { command: "slowmode", args: "7s" });
    const badCmd = await waitFor(ownerLive, (f) => f.action === "ERROR", m);
    check("/slowmode 7s -> usage hint", badCmd?.data?.message === "Use /slowmode off, 5s, 10s, 30s, 1m or 5m.", badCmd);
    m = ownerLive.frames.length;
    send(ownerLive, "SLASH_COMMAND", roomId, { command: "slowmode", args: "off" });
    const off = await waitFor(ownerLive, (f) => f.action === "ROOM_UPDATED", m);
    check("/slowmode off", off?.data?.slowModeDelay === 0, off);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "slowmode", args: "5s" });
    const memberCmd = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("/slowmode by a member -> ERROR", memberCmd?.data?.message === "Only the room's owner can change slow mode.", memberCmd);
  }

  console.log("\n# Permissions");
  {
    const notRed = await call(member, "PATCH", `/chat/rooms/${roomId}/members/${ids.feadmmember2}/permissions`, { permissions: ["KICK"] });
    check("a member can't give permissions (403)", notRed.status === 403, notRed.json);
    const m = memberLive.frames.length;
    const give = await call(owner, "PATCH", `/chat/rooms/${roomId}/members/${ids.feadmmod}/permissions`, { permissions: ["TIMEOUT", "KICK"] });
    check("owner gives TIMEOUT + KICK", give.status === 200 && give.json?.data?.role === "YELLOW_MOD", give.json);
    const rosterUpdate = await waitFor(memberLive, (f) => f.action === "ROSTER_UPDATED" && f.data?.userId === ids.feadmmod, m);
    check("room hears ROSTER_UPDATED with permissions", rosterUpdate?.data?.permissions?.includes("KICK") && rosterUpdate.data.role === "YELLOW_MOD", rosterUpdate);
    const onOwner = await call(owner, "PATCH", `/chat/rooms/${roomId}/members/${ids.feadmowner}/permissions`, { permissions: [] });
    check("owner can't strip themselves", onOwner.status === 403, onOwner.json);
    const unknown = await call(owner, "PATCH", `/chat/rooms/${roomId}/members/${ids.feadmmod}/permissions`, { permissions: ["NUKE"] });
    check("unknown permission -> 400", unknown.status === 400, unknown.json);
  }

  console.log("\n# Moderation");
  {
    let m = memberLive.frames.length;
    send(modLive, "SLASH_COMMAND", roomId, { command: "timeout", args: '@feadmmember 5 "too many links"' });
    const muted = await waitFor(memberLive, (f) => f.action === "USER_MUTED", m);
    check("/timeout mutes (USER_MUTED)", muted?.data?.userId === ids.feadmmember && typeof muted.data.isMutedUntil === "string", muted);
    const ann = await waitFor(memberLive, (f) => f.action === "SYSTEM_ALERT" && f.data?.content?.includes("timed out"), m);
    check("timeout announced with the reason", ann?.data?.content?.includes('"too many links"'), ann);
    m = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "can I talk?" });
    const quiet = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("timed-out member can't send", quiet?.data?.message === "You're timed out for a bit.", quiet);
    m = memberLive.frames.length;
    send(memberLive, "EDIT_MESSAGE", roomId, { messageId: memberMessageId, newContent: "sneaky edit" });
    const quietEdit = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("timed-out member can't edit", quietEdit?.data?.message === "You're timed out for a bit.", quietEdit);
    m = memberLive.frames.length;
    send(memberLive, "DELETE_MESSAGE", roomId, { messageId: memberMessageId });
    const quietDel = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("timed-out member can't delete", quietDel?.data?.message === "You're timed out for a bit.", quietDel);
    m = memberLive.frames.length;
    send(memberLive, "ADD_REACTION", roomId, { messageId: memberMessageId, emoji: "🔥" });
    const quietReact = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("timed-out member can't react", quietReact?.data?.message === "You're timed out for a bit.", quietReact);
    const sanctions = await call(mod, "GET", `/chat/rooms/${roomId}/sanctions`);
    check("Active tab lists the timeout", sanctions.status === 200 && sanctions.json?.data?.[0]?.type === "TIMEOUT" && sanctions.json.data[0].targetUser.id === ids.feadmmember, sanctions.json);
    const memberSanctions = await call(member2, "GET", `/chat/rooms/${roomId}/sanctions`);
    check("a member can't see sanctions (403)", memberSanctions.status === 403, memberSanctions.json);

    let mo = modLive.frames.length;
    send(modLive, "SLASH_COMMAND", roomId, { command: "timeout", args: "feadmmember2 spam" });
    const noQuotes = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("reason without quotes -> hint", noQuotes?.data?.message?.startsWith("Put the reason in double quotes"), noQuotes);
    mo = modLive.frames.length;
    send(modLive, "SLASH_COMMAND", roomId, { command: "ban", args: 'feadmmember2 "being rude"' });
    const noBan = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("yellow mod without BAN can't ban", noBan?.data?.message === "Your role in this room can't do that.", noBan);
    mo = modLive.frames.length;
    send(modLive, "SLASH_COMMAND", roomId, { command: "kick", args: 'feadmowner "just testing"' });
    const noOwner = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("can't kick the owner", noOwner?.data?.message?.includes("owns this room") || noOwner?.data?.message?.startsWith("You can't moderate"), noOwner);
    mo = modLive.frames.length;
    send(modLive, "MOD_ACTION", roomId, { targetUserId: ids.feadmmember2, actionType: "TIMEOUT", reason: "x", durationMinutes: 5 });
    const shortReason = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("MOD_ACTION reason too short -> ERROR", shortReason?.data?.message?.includes("at least 5"), shortReason);
    mo = modLive.frames.length;
    send(modLive, "MOD_ACTION", roomId, { targetUserId: ids.feadmmember2, actionType: "TIMEOUT", reason: "long timeout", durationMinutes: 50000 });
    const tooLong = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("timeout over 30 days -> ERROR", tooLong?.data?.message?.includes("30 days"), tooLong);

    m = memberLive.frames.length;
    send(modLive, "UNTIMEOUT_USER", roomId, { targetUserId: ids.feadmmember, actionType: "UNTIMEOUT" });
    const unmuted = await waitFor(memberLive, (f) => f.action === "USER_MUTED" && f.data?.isMutedUntil === null, m);
    check("untimeout lifts it", unmuted !== null, unmuted);
    mo = modLive.frames.length;
    send(modLive, "UNTIMEOUT_USER", roomId, { targetUserId: ids.feadmmember });
    const notMuted = await waitFor(modLive, (f) => f.action === "ERROR", mo);
    check("untimeout again -> isn't timed out", notMuted?.data?.message === "feadmmember isn't timed out.", notMuted);

    m = memberLive.frames.length;
    let o = ownerLive.frames.length;
    send(modLive, "MOD_ACTION", roomId, { targetUserId: ids.feadmmember, actionType: "KICK", reason: "cool off please" });
    const kicked = await waitFor(memberLive, (f) => f.action === "USER_KICKED", m);
    check("kicked member's tab hears USER_KICKED", kicked?.data?.roomId === roomId && kicked.data.reason === "cool off please", kicked);
    const left = await waitFor(ownerLive, (f) => f.action === "USER_LEFT" && f.data?.user?.id === ids.feadmmember, o);
    check("room sees them go", left !== null, left);
    m = memberLive.frames.length;
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "after the kick" });
    check("kicked tab stops getting the room's messages", await noFrame(memberLive, (f) => f.data?.content === "after the kick", m));
    const afterKick = await call(member, "GET", `/chat/rooms/${roomId}/messages`);
    check("kicked member can't read (403)", afterKick.status === 403, afterKick.json);
    const rejoin = await call(member, "POST", `/chat/rooms/${roomId}/join`, {});
    check("kicked member can join again", rejoin.status === 200, rejoin.json);

    m = memberLive.frames.length;
    send(ownerLive, "SLASH_COMMAND", roomId, { command: "ban", args: '@feadmmember "repeated spam"' });
    const banned = await waitFor(memberLive, (f) => f.action === "USER_BANNED", m);
    check("ban -> USER_BANNED", banned?.data?.roomId === roomId, banned);
    const joinBanned = await call(member, "POST", `/chat/rooms/${roomId}/join`, {});
    check("banned member can't join (403)", joinBanned.status === 403 && joinBanned.json?.error?.code === "BANNED_FROM_ROOM", joinBanned.json);
    const activeBan = await call(owner, "GET", `/chat/rooms/${roomId}/sanctions`);
    check("Active tab lists the ban", activeBan.json?.data?.some((s: any) => s.type === "BAN" && s.targetUser.id === ids.feadmmember), activeBan.json);
    o = ownerLive.frames.length;
    send(ownerLive, "SLASH_COMMAND", roomId, { command: "unban", args: "feadmmember" });
    const unbanAnn = await waitFor(ownerLive, (f) => f.action === "SYSTEM_ALERT" && f.data?.content?.includes("ban was removed"), o);
    check("/unban", unbanAnn !== null, unbanAnn);
    const joinAfter = await call(member, "POST", `/chat/rooms/${roomId}/join`, {});
    check("unbanned member joins again", joinAfter.status === 200, joinAfter.json);
    m = memberLive.frames.length;
    send(memberLive, "SUBSCRIBE_ROOM", roomId);
    await waitFor(memberLive, (f) => f.action === "INITIAL_ROSTER", m);
  }

  console.log("\n# Reports");
  let reportId = "";
  {
    let m = ownerLive.frames.length;
    const own = await call(member, "POST", `/chat/rooms/${roomId}/reports`, { messageId: memberMessageId, reason: "reporting myself here" });
    check("can't report own message (400)", own.status === 400, own.json);
    const short = await call(member2, "POST", `/chat/rooms/${roomId}/reports`, { messageId: memberMessageId, reason: "bad" });
    check("reason under 10 characters -> 400", short.status === 400, short.json);
    const rep = await call(member2, "POST", `/chat/rooms/${roomId}/reports`, {
      messageId: memberMessageId,
      offenderId: ids.feadmowner,
      reason: "This message is spam honestly",
    });
    check("report -> 201, offender is the real author", rep.status === 201 && rep.json?.data?.offender?.id === ids.feadmmember, rep.json);
    reportId = rep.json?.data?.id ?? "";
    const told = await waitFor(ownerLive, (f) => f.action === "NEW_REPORT", m);
    check("room moderators hear NEW_REPORT", told?.data?.reportId === reportId, told);
    const dup = await call(member2, "POST", `/chat/rooms/${roomId}/reports`, { messageId: memberMessageId, reason: "This message is spam again" });
    check("same report twice -> 409", dup.status === 409, dup.json);
    const memberList = await call(member2, "GET", `/chat/rooms/${roomId}/reports`);
    check("a member can't list reports (403)", memberList.status === 403, memberList.json);
    const list = await call(mod, "GET", `/chat/rooms/${roomId}/reports`);
    check("moderator lists reports, PENDING", list.status === 200 && list.json?.data?.[0]?.status === "PENDING" && list.json.meta.totalFound === 1, list.json);
    m = ownerLive.frames.length;
    const close = await call(mod, "PATCH", `/chat/rooms/${roomId}/reports/${reportId}/status`, { status: "REVIEWED", adminNotes: "Warned them" });
    check("close report -> REVIEWED", close.status === 200 && close.json?.data?.status === "REVIEWED" && close.json.data.reviewer?.id === ids.feadmmod, close.json);
    const again = await call(owner, "PATCH", `/chat/rooms/${roomId}/reports/${reportId}/status`, { status: "DISMISSED" });
    check("closing twice -> 409", again.status === 409, again.json);
  }

  console.log("\n# Deleting");
  {
    let m = memberLive.frames.length;
    send(ownerLive, "DELETE_MESSAGE", roomId, { messageId: memberMessageId });
    const del = await waitFor(memberLive, (f) => f.action === "MESSAGE_DELETED", m);
    check("moderator deletes a message", del?.data?.messageId === memberMessageId, del);
    const page = await call(member, "GET", `/chat/rooms/${roomId}/messages?limit=50`);
    const gone = page.json?.data?.find((x: any) => x.id === memberMessageId);
    check("deleted message is wiped (no text, no reactions)", gone?.isDeleted === true && gone.content === "" && gone.reactions.length === 0, gone);
    m = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "mine to delete" });
    const mine = await waitFor(memberLive, (f) => f.action === "NEW_MESSAGE" && f.data?.content === "mine to delete", m);
    m = member2Live.frames.length;
    send(member2Live, "DELETE_MESSAGE", roomId, { messageId: mine?.data?.id });
    const noDel = await waitFor(member2Live, (f) => f.action === "ERROR", m);
    check("a member can't delete others' messages", noDel?.data?.message === "You can't delete that message.", noDel);
    m = memberLive.frames.length;
    send(memberLive, "DELETE_MESSAGE", roomId, { messageId: mine?.data?.id });
    const selfDel = await waitFor(memberLive, (f) => f.action === "MESSAGE_DELETED", m);
    check("author deletes own message", selfDel !== null, selfDel);
  }

  console.log("\n# Activity log");
  {
    const all = await call(owner, "GET", `/chat/rooms/${roomId}/activity?limit=50`);
    const kinds = new Set((all.json?.data ?? []).map((e: any) => e.kind));
    check(
      "log has joins, slow mode, permissions, timeouts, kick, ban, unban, report, deletion",
      ["JOIN", "SLOW_MODE", "PERMISSIONS", "TIMEOUT", "UNTIMEOUT", "KICK", "BAN", "UNBAN", "REPORT_HANDLED", "MESSAGE_DELETED"].every((k) => kinds.has(k)),
      [...kinds],
    );
    const deletion = all.json?.data?.find((e: any) => e.kind === "MESSAGE_DELETED");
    check("a moderator's deletion keeps the text", deletion?.messageText === "Hello seed people" && deletion.target?.id === ids.feadmmember, deletion);
    const selfDeletes = all.json?.data?.filter((e: any) => e.kind === "MESSAGE_DELETED").length;
    check("deleting your own message isn't logged", selfDeletes === 1, selfDeletes);
    const mod1 = await call(owner, "GET", `/chat/rooms/${roomId}/activity?group=MODERATION&limit=50`);
    check("MODERATION filter", mod1.status === 200 && mod1.json.data.length > 0 && mod1.json.data.every((e: any) => ["KICK", "BAN", "UNBAN", "TIMEOUT", "UNTIMEOUT", "REPORT_HANDLED", "REPORT_DISMISSED", "PERMISSIONS"].includes(e.kind)), mod1.json?.data?.map((e: any) => e.kind));
    const who = await call(owner, "GET", `/chat/rooms/${roomId}/activity?q=feadmmember2&limit=50`);
    check("search by username", who.status === 200 && who.json.data.length > 0 && who.json.data.every((e: any) => e.actor?.username === "feadmmember2" || e.target?.username === "feadmmember2"), who.json?.data);
    const p1 = await call(owner, "GET", `/chat/rooms/${roomId}/activity?limit=2`);
    const p2 = await call(owner, "GET", `/chat/rooms/${roomId}/activity?limit=2&cursor=${p1.json?.nextCursor}`);
    check("activity paging", p1.json?.data?.length === 2 && p2.json?.data?.length === 2 && p2.json.data[0].id !== p1.json.data[0].id, [p1.json?.nextCursor, p2.json?.data?.length]);
    const noMod = await call(member2, "GET", `/chat/rooms/${roomId}/activity`);
    check("a member can't read the log (403)", noMod.status === 403, noMod.json);
  }

  console.log("\n# Polls and dice");
  {
    let m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "poll", args: "Best seed? | Tomato | Basil" });
    const poll = await waitFor(memberLive, (f) => f.action === "NEW_MESSAGE" && f.data?.type === "POLL", m);
    const pollId = poll?.data?.content ?? "";
    check("/poll posts a poll", typeof pollId === "string" && pollId.length === 36, poll);
    const got = await call(member2, "GET", `/chat/polls/${pollId}`);
    check("read the poll", got.status === 200 && got.json?.data?.options?.length === 2, got.json);
    const beforeVote = ownerLive.frames.length;
    const vote = await call(member2, "POST", `/chat/polls/${pollId}/vote`, { optionIndex: 1 });
    check("vote", vote.status === 200 && vote.json?.data?.hasVoted === true && vote.json.data.totalVotes === 1, vote.json);
    const pollUpdated = await waitFor(ownerLive, (f) => f.action === "POLL_UPDATED", beforeVote);
    check("room hears POLL_UPDATED", pollUpdated?.data?.pollId === pollId, pollUpdated);
    const twice = await call(member2, "POST", `/chat/polls/${pollId}/vote`, { optionIndex: 0 });
    check("vote twice -> 409", twice.status === 409, twice.json);
    const bad = await call(owner, "POST", `/chat/polls/${pollId}/vote`, { optionIndex: 5 });
    check("missing option -> 400", bad.status === 400, bad.json);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "poll", args: "Only a question" });
    const usage = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("/poll without options -> usage", usage?.data?.message === "Use /poll Question | Option 1 | Option 2", usage);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "dice" });
    const dice = await waitFor(memberLive, (f) => f.action === "SYSTEM_ALERT" && /rolled a [1-6]/.test(f.data?.content ?? ""), m);
    check("/dice rolls 1-6 on the server", dice !== null, dice);
    m = memberLive.frames.length;
    send(memberLive, "SLASH_COMMAND", roomId, { command: "nope" });
    const unknown = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("unknown command", unknown?.data?.message === 'Command "/nope" not found.', unknown);
  }

  console.log("\n# Files");
  {
    const up = await call(member, "POST", `/chat/rooms/${roomId}/attachments`, fileForm("red dot.png", PNG, "image/png"));
    check("upload an image -> 201", up.status === 201 && up.json?.data?.url?.startsWith("https://") && up.json.data.mimeType === "image/png", up.json);
    const txt = await call(member, "POST", `/chat/rooms/${roomId}/attachments`, fileForm("notes.txt", "seed list", "text/plain"));
    check("upload a text file -> 201", txt.status === 201 && txt.json?.data?.name === "notes.txt", txt.json);
    const outsiderUp = await call(outsider, "POST", `/chat/rooms/${roomId}/attachments`, fileForm("x.png", PNG, "image/png"));
    check("non-member can't upload (403)", outsiderUp.status === 403, outsiderUp.json);
    const big = await call(member, "POST", `/chat/rooms/${roomId}/attachments`, fileForm("big.bin", Buffer.alloc(10 * 1024 * 1024 + 1), "application/octet-stream"));
    check("over 10 MB -> 413", big.status === 413, big.json);
    const empty = await call(member, "POST", `/chat/rooms/${roomId}/attachments`, new FormData());
    check("no file -> 400", empty.status === 400, empty.json);

    let m = ownerLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "", attachments: [up.json?.data, txt.json?.data] });
    const withFiles = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.attachments?.length === 2, m);
    check("message with two files", withFiles !== null, withFiles);
    m = member2Live.frames.length;
    send(member2Live, "SEND_MESSAGE", roomId, { content: "stolen", attachments: [up.json?.data] });
    const stolen = await waitFor(member2Live, (f) => f.action === "ERROR", m);
    check("someone else's file can't be attached", stolen?.data?.message === "Some files couldn't be attached. Upload them again.", stolen);

    m = memberLive.frames.length;
    send(memberLive, "DELETE_MESSAGE", roomId, { messageId: withFiles?.data?.id });
    await waitFor(memberLive, (f) => f.action === "MESSAGE_DELETED", m);
    await sleep(1500);
    const rowsLeft = await pool.query(`SELECT count(*)::int AS n FROM chat_attachments WHERE id = ANY($1::uuid[])`, [[up.json?.data?.id, txt.json?.data?.id]]);
    check("deleting the message removes its files", rowsLeft.rows[0].n === 0, rowsLeft.rows[0]);

    // An unsent upload older than a day is cleaned up.
    const stale = await call(member, "POST", `/chat/rooms/${roomId}/attachments`, fileForm("stale.png", PNG, "image/png"));
    await pool.query(`UPDATE chat_attachments SET created_at = now() - interval '25 hours' WHERE id = $1`, [stale.json?.data?.id]);
    const { runChatCleanup } = await import(`${ROOT}/src/features/chat/chat.cleanup.ts`);
    await runChatCleanup();
    const staleLeft = await pool.query(`SELECT count(*)::int AS n FROM chat_attachments WHERE id = $1`, [stale.json?.data?.id]);
    check("cleanup removes unsent files after 24 h", staleLeft.rows[0].n === 0, staleLeft.rows[0]);
  }

  console.log("\n# Voice messages");
  {
    const voicePath = `/chat/rooms/${roomId}/voice-messages`;
    const up = await call(member, "POST", voicePath, voiceForm(wav(2), "audio/wav", 2100));
    const voice = up.json?.data;
    check(
      "upload a recording -> 201, an MP3 copy, its measured length",
      up.status === 201 && voice?.mimeType === "audio/mpeg" && /\.mp3$/.test(voice?.url ?? "") &&
        voice.voiceDurationMs >= 1900 && voice.voiceDurationMs <= 2100,
      up.json,
    );
    const mp3 = await fetch(voice?.url ?? "https://invalid.example");
    check("the MP3 copy plays (served as audio)", mp3.status === 200 && (mp3.headers.get("content-type") ?? "").startsWith("audio/"), mp3.status);
    const picture = await call(member, "POST", voicePath, voiceForm(PNG, "image/png", 2000));
    check("a picture isn't a voice message (400)", picture.status === 400 && picture.json?.error?.code === "NOT_AUDIO", picture.json);
    const noLength = await call(member, "POST", voicePath, voiceForm(wav(1), "audio/wav"));
    check("no length -> 400", noLength.status === 400 && noLength.json?.error?.code === "INVALID_DURATION", noLength.json);
    const tooLong = await call(member, "POST", voicePath, voiceForm(wav(302), "audio/wav", 290000));
    check("over 5 minutes, measured by Cloudinary -> 400", tooLong.status === 400 && tooLong.json?.error?.code === "TOO_LONG", tooLong.json);
    const outsiderUp = await call(outsider, "POST", voicePath, voiceForm(wav(1), "audio/wav", 1000));
    check("non-member can't send one (403)", outsiderUp.status === 403, outsiderUp.json);

    let m = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "with words", attachments: [voice] });
    const notAlone = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("a voice message goes without text", notAlone?.data?.message === "A voice message is sent on its own, without text or other files.", notAlone);

    m = ownerLive.frames.length;
    const o = ownerLive.frames.length;
    send(memberLive, "SEND_MESSAGE", roomId, { content: "", attachments: [voice] });
    const sent = await waitFor(ownerLive, (f) => f.action === "NEW_MESSAGE" && f.data?.attachments?.[0]?.id === voice?.id, m);
    check("sent on its own: the room gets it with its length", sent?.data?.attachments?.[0]?.voiceDurationMs === voice?.voiceDurationMs, sent);
    const activity = await waitFor(ownerLive, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.messageId === sent?.data?.id, o);
    check("chat lists show \"Voice message\"", activity?.data?.preview === "Voice message" && activity.data.isVoice === true, activity);
    const history = await call(owner, "GET", `/chat/rooms/${roomId}/messages`);
    const inHistory = history.json?.data?.find((x: any) => x.id === sent?.data?.id);
    check("history keeps the length", inHistory?.attachments?.[0]?.voiceDurationMs === voice?.voiceDurationMs, inHistory);

    m = memberLive.frames.length;
    send(memberLive, "EDIT_MESSAGE", roomId, { messageId: sent?.data?.id, newContent: "now with text" });
    const editRefused = await waitFor(memberLive, (f) => f.action === "ERROR", m);
    check("a voice message can't be edited", editRefused !== null, editRefused);

    m = memberLive.frames.length;
    send(ownerLive, "SEND_MESSAGE", roomId, { content: "nice voice", replyToId: sent?.data?.id });
    const reply = await waitFor(memberLive, (f) => f.action === "NEW_MESSAGE" && f.data?.content === "nice voice", m);
    check("a reply knows it answers a voice message", reply?.data?.replyTo?.isVoice === true, reply?.data?.replyTo);

    m = memberLive.frames.length;
    send(memberLive, "DELETE_MESSAGE", roomId, { messageId: sent?.data?.id });
    await waitFor(memberLive, (f) => f.action === "MESSAGE_DELETED", m);
    await sleep(1500);
    const left = await pool.query(`SELECT count(*)::int AS n FROM chat_attachments WHERE id = $1`, [voice?.id]);
    check("deleting it removes the recording", left.rows[0].n === 0, left.rows[0]);
  }

  console.log("\n# Leaving");
  {
    const ownerLeave = await call(owner, "POST", `/chat/rooms/${roomId}/leave`);
    check("owner can't leave (400)", ownerLeave.status === 400 && ownerLeave.json?.error?.code === "OWNER_CANNOT_LEAVE", ownerLeave.json);
    const m = member2Live.frames.length;
    const o = ownerLive.frames.length;
    const leave = await call(member2, "POST", `/chat/rooms/${roomId}/leave`);
    check("member leaves", leave.status === 200, leave.json);
    const roomLeft = await waitFor(member2Live, (f) => f.action === "ROOM_LEFT", m);
    check("their tab hears ROOM_LEFT", roomLeft?.data?.roomId === roomId, roomLeft);
    const seen = await waitFor(ownerLive, (f) => f.action === "USER_LEFT" && f.data?.user?.id === ids.feadmmember2, o);
    check("room sees them leave", seen !== null, seen);
    const twice = await call(member2, "POST", `/chat/rooms/${roomId}/leave`);
    check("leaving twice -> 400", twice.status === 400, twice.json);
    const log = await call(owner, "GET", `/chat/rooms/${roomId}/activity?group=PEOPLE`);
    check("leave is logged", log.json?.data?.some((e: any) => e.kind === "LEAVE" && e.target?.id === ids.feadmmember2), log.json?.data);
  }

  console.log("\n# Presence on close");
  {
    const o = ownerLive.frames.length;
    modLive.ws.close();
    const off = await waitFor(ownerLive, (f) => f.action === "PRESENCE_UPDATE" && f.data?.user?.id === ids.feadmmod, o);
    check("closing the tab -> OFFLINE", off?.data?.status === "OFFLINE", off);
  }

  console.log("\n# Friends");
  {
    const self = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember });
    check("can't add yourself (400)", self.status === 400, self.json);
    let m = member2Live.frames.length;
    let mm = memberLive.frames.length;
    const req = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    check("send request -> 201", req.status === 201 && req.json?.data?.status === "PENDING", req.json);
    const requestId = req.json?.data?.id ?? "";
    const incoming = await waitFor(member2Live, (f) => f.action === "NEW_FRIEND_REQUEST", m);
    check("addressee hears NEW_FRIEND_REQUEST", incoming?.data?.addresseeId === ids.feadmmember2, incoming);
    const outgoing = await waitFor(memberLive, (f) => f.action === "NEW_FRIEND_REQUEST", mm);
    check("requester's tabs hear it too", outgoing?.data?.id === requestId, outgoing);
    const dup = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    check("request twice -> 409", dup.status === 409, dup.json);
    const reverse = await call(member2, "POST", "/friends/request", { targetUserId: ids.feadmmember });
    check("request the other way while one waits -> 409", reverse.status === 409, reverse.json);
    const pending = await call(member2, "GET", "/friends/pending");
    check("pending: incoming for the addressee", pending.json?.data?.incoming?.length === 1 && pending.json.data.outgoing.length === 0, pending.json);
    const received = await call(member2, "GET", "/friends/requests/received?q=feadmmem");
    check("received list (search)", received.json?.data?.length === 1 && received.json.data[0].requester.username === "feadmmember", received.json);
    const sent = await call(member, "GET", "/friends/requests/sent");
    check("sent list", sent.json?.data?.length === 1, sent.json);

    m = member2Live.frames.length;
    mm = memberLive.frames.length;
    const wrongSide = await call(member, "POST", `/friends/accept/${requestId}`);
    check("requester can't accept their own request (404)", wrongSide.status === 404, wrongSide.json);
    const accept = await call(member2, "POST", `/friends/accept/${requestId}`);
    check("accept -> ACCEPTED", accept.status === 200 && accept.json?.data?.status === "ACCEPTED", accept.json);
    const acc1 = await waitFor(memberLive, (f) => f.action === "FRIEND_REQUEST_ACCEPTED", mm);
    const acc2 = await waitFor(member2Live, (f) => f.action === "FRIEND_REQUEST_ACCEPTED", m);
    check("both hear FRIEND_REQUEST_ACCEPTED with the other person", acc1?.data?.friend?.id === ids.feadmmember2 && acc2?.data?.friend?.id === ids.feadmmember && acc1.data.dmRoomId, [acc1, acc2]);
    const dmRoomId = acc1?.data?.dmRoomId ?? "";
    const friends = await call(member, "GET", "/friends/list");
    check("friends list", friends.json?.data?.length === 1 && friends.json.data[0].friend.username === "feadmmember2" && friends.json.data[0].friend.presenceStatus === "ONLINE", friends.json);
    const all = await call(member2, "GET", "/friends");
    check("all friends", all.json?.data?.[0]?.dmRoomId === dmRoomId, all.json);

    const dm = await call(member, "POST", "/chat/rooms/dm", { targetUserId: ids.feadmmember2 });
    check("open the direct message room", dm.status === 200 && dm.json?.data?.id === dmRoomId && dm.json.data.isDirectMessage === true, dm.json);
    const ownerSees = await call(owner, "GET", `/chat/rooms/${dmRoomId}`);
    check("others can't see a direct message room (404)", ownerSees.status === 404, ownerSees.json);
    const notFriends = await call(owner, "POST", "/chat/rooms/dm", { targetUserId: ids.feadmmember });
    check("direct message with a non-friend -> 403", notFriends.status === 403, notFriends.json);
    const lobby = await call(member, "GET", "/chat/rooms?scope=joined");
    check("direct messages stay out of the lobby", !lobby.json?.data?.some((r: any) => r.id === dmRoomId), lobby.json);

    mm = memberLive.frames.length;
    send(memberLive, "SUBSCRIBE_ROOM", dmRoomId);
    await waitFor(memberLive, (f) => f.action === "INITIAL_ROSTER" && f.roomId === dmRoomId, mm);
    m = member2Live.frames.length;
    send(member2Live, "SUBSCRIBE_ROOM", dmRoomId);
    await waitFor(member2Live, (f) => f.action === "INITIAL_ROSTER" && f.roomId === dmRoomId, m);
    m = member2Live.frames.length;
    send(memberLive, "SEND_MESSAGE", dmRoomId, { content: "hi friend" });
    const dmMsg = await waitFor(member2Live, (f) => f.action === "NEW_MESSAGE" && f.roomId === dmRoomId, m);
    check("direct message delivered", dmMsg?.data?.content === "hi friend", dmMsg);
    const dmLeave = await call(member, "POST", `/chat/rooms/${dmRoomId}/leave`);
    check("can't leave a direct message room", dmLeave.status === 400, dmLeave.json);

    m = member2Live.frames.length;
    const unfriend = await call(member, "DELETE", `/friends/${ids.feadmmember2}`);
    check("remove friend", unfriend.status === 200, unfriend.json);
    const removedEvt = await waitFor(member2Live, (f) => f.action === "FRIEND_REMOVED", m);
    check("the other hears FRIEND_REMOVED", removedEvt?.data?.removedByUserId === ids.feadmmember, removedEvt);
    mm = memberLive.frames.length;
    send(memberLive, "SEND_MESSAGE", dmRoomId, { content: "still there?" });
    const blockedDm = await waitFor(memberLive, (f) => f.action === "ERROR", mm);
    check("no direct messages after unfriending", blockedDm?.data?.message === "You can only send direct messages to friends.", blockedDm);
    const history = await call(member2, "GET", `/chat/rooms/${dmRoomId}/messages`);
    check("the conversation history is kept", history.json?.data?.some((x: any) => x.content === "hi friend"), history.json);

    const again = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    m = memberLive.frames.length;
    const reject = await call(member2, "POST", `/friends/reject/${again.json?.data?.id}`);
    check("refuse a request", reject.status === 200, reject.json);
    const rejectedEvt = await waitFor(memberLive, (f) => f.action === "FRIEND_REQUEST_REJECTED", m);
    check("requester hears FRIEND_REQUEST_REJECTED", rejectedEvt?.data?.requestId === again.json?.data?.id, rejectedEvt);
    const third = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    check("can ask again after a refusal", third.status === 201, third.json);
    const cancelOther = await call(member2, "DELETE", `/friends/requests/${third.json?.data?.id}`);
    check("only the requester can cancel (404)", cancelOther.status === 404, cancelOther.json);
    const cancel = await call(member, "DELETE", `/friends/requests/${third.json?.data?.id}`);
    check("cancel own request", cancel.status === 200, cancel.json);

    await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    const block = await call(member2, "POST", "/friends/block", { targetUserId: ids.feadmmember });
    check("block", block.status === 200, block.json);
    const pendingGone = await call(member, "GET", "/friends/pending");
    check("blocking drops the waiting request", pendingGone.json?.data?.outgoing?.length === 0, pendingGone.json);
    const blockedReq = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    check("blocked person can't send a request (403, no mention of the block)", blockedReq.status === 403 && blockedReq.json?.error?.code === "CANNOT_ADD", blockedReq.json);
    const blockerReq = await call(member2, "POST", "/friends/request", { targetUserId: ids.feadmmember });
    check("the blocker can't either", blockerReq.status === 403, blockerReq.json);
    const blockedList = await call(member2, "GET", "/friends/blocked");
    check("blocked list", blockedList.json?.data?.[0]?.id === ids.feadmmember, blockedList.json);
    const unblock = await call(member2, "DELETE", `/friends/block/${ids.feadmmember}`);
    check("unblock", unblock.status === 200, unblock.json);
    const afterUnblock = await call(member, "POST", "/friends/request", { targetUserId: ids.feadmmember2 });
    check("requests work again after unblocking", afterUnblock.status === 201, afterUnblock.json);
    const unknownUser = await call(member, "POST", "/friends/request", { targetUserId: "0190a000-0000-7000-8000-000000000000" });
    check("unknown person -> 404", unknownUser.status === 404, unknownUser.json);
    const unv = await call(unverified, "POST", "/friends/request", { targetUserId: ids.feadmmember });
    check("unverified can't send requests (403)", unv.status === 403, unv.json);
  }

  console.log("\n# Unread counts, mentions and mute");
  const uOwner = await connect(owner.cookie);
  const uMember = await connect(member.cookie);
  const uMember2 = await connect(member2.cookie);
  lives.push(uOwner, uMember, uMember2);
  let unreadRoomId = "";
  {
    const created = await call(owner, "POST", "/chat/rooms", { name: "[e2e] Unread", category: "general" });
    unreadRoomId = created.json?.data?.id;
    // Joining while connected: ROOM_JOINED makes the open connection follow the room.
    let mm = uMember.frames.length;
    await call(member, "POST", `/chat/rooms/${unreadRoomId}/join`, {});
    const joinedEvt = await waitFor(uMember, (f) => f.action === "ROOM_JOINED" && f.roomId === unreadRoomId, mm);
    check("joining sends ROOM_JOINED to the person", joinedEvt?.data?.isDirectMessage === false, joinedEvt);
    await call(member2, "POST", `/chat/rooms/${unreadRoomId}/join`, {});
    await sleep(200);
    send(uOwner, "SUBSCRIBE_ROOM", unreadRoomId);
    await waitFor(uOwner, (f) => f.action === "INITIAL_ROSTER" && f.roomId === unreadRoomId, 0);

    mm = uMember.frames.length;
    send(uOwner, "SEND_MESSAGE", unreadRoomId, { content: "hello room" });
    const activity = await waitFor(uMember, (f) => f.action === "UNREAD_ACTIVITY" && f.roomId === unreadRoomId, mm);
    check("members get UNREAD_ACTIVITY without having the room open", activity?.data?.preview === "hello room" && activity.data.senderId === ids.feadmowner && activity.data.isDirectMessage === false, activity);
    // The sender's tabs get it too (their DM list shows the latest message); the
    // website never counts your own messages (checked with GET /chat/unread below).
    const ownFrame = await waitFor(uOwner, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview === "hello room", 0);
    check("the creator's open tab follows the new room (ROOM_JOINED on create)", ownFrame?.data?.senderId === ids.feadmowner, ownFrame);
    const outsiderLive = await connect(outsider.cookie);
    lives.push(outsiderLive);

    let unread = await call(member, "GET", "/chat/unread");
    let row = unread.json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("GET /chat/unread counts the new message", row?.unreadCount === 1 && row.mentionCount === 0 && row.mutedUntil === null, unread.json);
    const ownerUnread = await call(owner, "GET", "/chat/unread");
    check("your own messages don't count", ownerUnread.json?.data?.find((x: any) => x.roomId === unreadRoomId)?.unreadCount === 0, ownerUnread.json);

    mm = uMember.frames.length;
    send(uOwner, "SEND_MESSAGE", unreadRoomId, { content: "@feadmmember look at this, and @nobodyhere" });
    const mentionEvt = await waitFor(uMember, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview?.startsWith("@feadmmember"), mm);
    check("an @mention names the person in the event", mentionEvt?.data?.mentionedUserIds?.includes(ids.feadmmember) && mentionEvt.data.mentionedUserIds.length === 1, mentionEvt);

    send(uMember2, "SEND_MESSAGE", unreadRoomId, { content: "@everyone from a plain member" });
    const plainEveryone = await waitFor(uMember, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview === "@everyone from a plain member", mm);
    check("@everyone from a plain member is just text", plainEveryone?.data?.mentionsEveryone === false, plainEveryone);
    send(uOwner, "SEND_MESSAGE", unreadRoomId, { content: "@everyone meeting now" });
    const everyoneEvt = await waitFor(uMember, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview === "@everyone meeting now", mm);
    check("@everyone from the owner reaches everyone", everyoneEvt?.data?.mentionsEveryone === true, everyoneEvt);
    await sleep(200);

    unread = await call(member, "GET", "/chat/unread");
    row = unread.json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("counts: 4 new, 2 for you (mention + @everyone)", row?.unreadCount === 4 && row.mentionCount === 2, row);
    const m2 = (await call(member2, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("the other member: @everyone counts for them too", m2?.mentionCount === 1, m2);

    const history = await call(member, "GET", `/chat/rooms/${unreadRoomId}/messages`);
    const mentionMsg = history.json?.data?.find((x: any) => x.content?.startsWith("@feadmmember"));
    const everyoneMsg = history.json?.data?.find((x: any) => x.content === "@everyone meeting now");
    check("messages carry who they mention", mentionMsg?.mentionedUserIds?.[0] === ids.feadmmember && everyoneMsg?.mentionsEveryone === true, history.json?.data?.slice(0, 3));

    // Writing in a room means you've read it.
    send(uMember, "SEND_MESSAGE", unreadRoomId, { content: "my own words" });
    await sleep(400);
    row = (await call(member, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("sending resets your own counts", row?.unreadCount === 0 && row.mentionCount === 0, row);
    const mine = (await call(member, "GET", `/chat/rooms/${unreadRoomId}/messages`)).json?.data?.find((x: any) => x.content === "my own words");
    mm = uMember.frames.length;
    send(uMember2, "SEND_MESSAGE", unreadRoomId, { content: "replying to you", replyToId: mine?.id });
    const replyEvt = await waitFor(uMember, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview === "replying to you", mm);
    check("a reply counts as being for the author", replyEvt?.data?.mentionedUserIds?.includes(ids.feadmmember), replyEvt);
    await sleep(200);
    row = (await call(member, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("reply: 1 new, 1 for you", row?.unreadCount === 1 && row.mentionCount === 1, row);

    const mOther = await connect(member.cookie);
    lives.push(mOther);
    mm = mOther.frames.length;
    const read = await call(member, "POST", `/chat/rooms/${unreadRoomId}/read`);
    check("mark read -> 200", read.status === 200 && typeof read.json?.data?.lastReadAt === "string", read.json);
    const readEvt = await waitFor(mOther, (f) => f.action === "ROOM_READ" && f.roomId === unreadRoomId, mm);
    check("other tabs hear ROOM_READ", readEvt?.data?.lastReadAt === read.json?.data?.lastReadAt, readEvt);
    row = (await call(member, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("counts back to 0 after reading", row?.unreadCount === 0 && row.mentionCount === 0, row);
    const readOutsider = await call(outsider, "POST", `/chat/rooms/${unreadRoomId}/read`);
    check("non-member can't mark read (403)", readOutsider.status === 403, readOutsider.json);
    const noLeak = await noFrame(outsiderLive, (f) => f.roomId === unreadRoomId, 0, 200);
    check("non-members get nothing about the room", noLeak);

    mm = mOther.frames.length;
    const mute8 = await call(member, "PUT", `/chat/rooms/${unreadRoomId}/mute`, { duration: "8h" });
    const until = Date.parse(mute8.json?.data?.mutedUntil ?? "");
    check("mute 8 hours", mute8.status === 200 && Math.abs(until - Date.now() - 8 * 3600_000) < 60_000, mute8.json);
    const muteEvt = await waitFor(mOther, (f) => f.action === "ROOM_MUTED" && f.roomId === unreadRoomId, mm);
    check("other tabs hear ROOM_MUTED", muteEvt?.data?.mutedUntil === mute8.json?.data?.mutedUntil, muteEvt);
    const muteForever = await call(member, "PUT", `/chat/rooms/${unreadRoomId}/mute`, { duration: "forever" });
    check("mute until I unmute", muteForever.json?.data?.mutedUntil === "forever", muteForever.json);
    row = (await call(member, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === unreadRoomId);
    check("unread shows the mute", row?.mutedUntil === "forever", row);
    const unmute = await call(member, "PUT", `/chat/rooms/${unreadRoomId}/mute`, { duration: null });
    check("unmute", unmute.status === 200 && unmute.json?.data?.mutedUntil === null, unmute.json);
    const badMute = await call(member, "PUT", `/chat/rooms/${unreadRoomId}/mute`, { duration: "3d" });
    check("unknown mute length -> 400", badMute.status === 400, badMute.json);
    const outsiderMute = await call(outsider, "PUT", `/chat/rooms/${unreadRoomId}/mute`, { duration: "8h" });
    check("non-member can't mute (403)", outsiderMute.status === 403, outsiderMute.json);
  }

  console.log("\n# Owner tools");
  {
    const other = await call(owner, "POST", "/chat/rooms", { name: "[e2e] Taken name", category: "general" });
    const notOwnerEdit = await call(member, "PATCH", `/chat/rooms/${unreadRoomId}`, { name: "[e2e] Hijack", category: "general" });
    check("only the owner edits (403)", notOwnerEdit.status === 403, notOwnerEdit.json);
    let mm = uMember.frames.length;
    const edit = await call(owner, "PATCH", `/chat/rooms/${unreadRoomId}`, { name: "[e2e] Unread renamed", description: "New words", category: "backend" });
    check("owner edits the room", edit.status === 200 && edit.json?.data?.name === "[e2e] Unread renamed" && edit.json.data.description === "New words" && edit.json.data.category === "backend", edit.json);
    const updatedEvt = await waitFor(uMember, (f) => f.action === "ROOM_UPDATED" && f.roomId === unreadRoomId, mm);
    check("members hear ROOM_UPDATED", updatedEvt !== null, updatedEvt);
    const taken = await call(owner, "PATCH", `/chat/rooms/${unreadRoomId}`, { name: "[e2e] Taken name", category: "general" });
    check("a taken name -> 409", taken.status === 409 && taken.json?.error?.code === "ROOM_NAME_TAKEN", taken.json);
    const badEdit = await call(owner, "PATCH", `/chat/rooms/${unreadRoomId}`, { name: "x", category: "general" });
    check("a too-short name -> 400", badEdit.status === 400 && badEdit.json?.error?.fields?.name, badEdit.json);
    const log = await call(owner, "GET", `/chat/rooms/${unreadRoomId}/activity?group=SETTINGS`);
    check("the edit is in the activity log", log.json?.data?.some((x: any) => x.kind === "ROOM_EDITED" && x.detail?.includes("Unread renamed")), log.json);

    const leaveOwner = await call(owner, "POST", `/chat/rooms/${unreadRoomId}/leave`);
    check("the owner can't leave before handing over", leaveOwner.status === 400 && leaveOwner.json?.error?.message?.includes("Hand it"), leaveOwner.json);
    const toOutsider = await call(owner, "POST", `/chat/rooms/${unreadRoomId}/transfer`, { userId: ids.feadmoutsider });
    check("can't hand it to a non-member (404)", toOutsider.status === 404, toOutsider.json);
    const notOwnerTransfer = await call(member, "POST", `/chat/rooms/${unreadRoomId}/transfer`, { userId: ids.feadmmember });
    check("only the owner hands over (403)", notOwnerTransfer.status === 403, notOwnerTransfer.json);
    mm = uMember.frames.length;
    const transfer = await call(owner, "POST", `/chat/rooms/${unreadRoomId}/transfer`, { userId: ids.feadmmember });
    check("hand the room to a member", transfer.status === 200 && transfer.json?.data?.ownerId === ids.feadmmember, transfer.json);
    const roomNow = await call(member, "GET", `/chat/rooms/${unreadRoomId}`);
    check("the room has its new owner", roomNow.json?.data?.ownerId === ids.feadmmember, roomNow.json);
    const perms = await pool.query(`SELECT permissions FROM chat_members WHERE room_id = $1 AND user_id = $2`, [unreadRoomId, ids.feadmmember]);
    check("the new owner is a red moderator", perms.rows[0]?.permissions?.length === 3, perms.rows[0]);
    const handLog = await call(member, "GET", `/chat/rooms/${unreadRoomId}/activity?group=SETTINGS`);
    check("the handover is in the activity log", handLog.json?.data?.some((x: any) => x.kind === "OWNERSHIP_TRANSFERRED"), handLog.json);
    const announce = await call(member, "GET", `/chat/rooms/${unreadRoomId}/messages`);
    check("the room is told who owns it now", announce.json?.data?.some((x: any) => x.type === "SYSTEM" && x.content === "feadmmember is now the owner of this room."), announce.json?.data?.slice(0, 2));

    const oldOwnerDelete = await call(owner, "DELETE", `/chat/rooms/${unreadRoomId}`);
    check("the old owner can't delete it any more (403)", oldOwnerDelete.status === 403, oldOwnerDelete.json);
    const leaveNow = await call(owner, "POST", `/chat/rooms/${unreadRoomId}/leave`);
    check("after handing over, the old owner can leave", leaveNow.status === 200, leaveNow.json);

    mm = uMember2.frames.length;
    const del = await call(member, "DELETE", `/chat/rooms/${unreadRoomId}`);
    check("the owner deletes the room (204)", del.status === 204, del.json);
    const deletedEvt = await waitFor(uMember2, (f) => f.action === "ROOM_DELETED" && f.roomId === unreadRoomId, mm);
    check("members hear ROOM_DELETED", deletedEvt?.data?.name === "[e2e] Unread renamed", deletedEvt);
    const gone = await call(member2, "GET", `/chat/rooms/${unreadRoomId}`);
    check("the room is gone (404)", gone.status === 404, gone.json);
    const goneUnread = await call(member2, "GET", "/chat/unread");
    check("...and out of the unread list", !goneUnread.json?.data?.some((x: any) => x.roomId === unreadRoomId), goneUnread.json);
    const delMissing = await call(member, "DELETE", `/chat/rooms/${unreadRoomId}`);
    check("deleting again -> 404", delMissing.status === 404, delMissing.json);
    await call(owner, "DELETE", `/chat/rooms/${other.json?.data?.id}`);

    // An owner's account deleted for good: the room passes to its red moderator.
    const pass = await call(member2, "POST", "/chat/rooms", { name: "[e2e] Passing on", category: "general" });
    const passId = pass.json?.data?.id;
    await call(owner, "POST", `/chat/rooms/${passId}/join`, {});
    await call(outsider, "POST", `/chat/rooms/${passId}/join`, {});
    await call(member2, "PATCH", `/chat/rooms/${passId}/members/${ids.feadmowner}/permissions`, { permissions: ["TIMEOUT", "KICK", "BAN"] });
    await call(member2, "PATCH", `/chat/rooms/${passId}/members/${ids.feadmoutsider}/permissions`, { permissions: ["TIMEOUT"] });
    const throwaway = await pool.query(`SELECT owner_id FROM chat_rooms WHERE id = $1`, [passId]);
    check("(setup) member2 owns the room", throwaway.rows[0]?.owner_id === ids.feadmmember2, throwaway.rows[0]);
    await pool.query("BEGIN");
    await pool.query(`DELETE FROM users WHERE id = $1`, [ids.feadmmember2]);
    const passed2 = await pool.query(`SELECT owner_id FROM chat_rooms WHERE id = $1`, [passId]);
    await pool.query("ROLLBACK");
    check("deleting the owner's account passes the room to the red moderator", passed2.rows[0]?.owner_id === ids.feadmowner, passed2.rows[0]);
  }

  console.log("\n# Direct message list");
  {
    const pending = await call(member2, "GET", "/friends/pending");
    const requestId = pending.json?.data?.incoming?.[0]?.id;
    let mm = uMember2.frames.length;
    const accept = await call(member2, "POST", `/friends/accept/${requestId}`);
    check("(setup) friends again", accept.status === 200, accept.json);
    const dmJoined = await waitFor(uMember2, (f) => f.action === "ROOM_JOINED" && f.data?.isDirectMessage === true, mm);
    check("accepting sends ROOM_JOINED for the conversation", dmJoined !== null, dmJoined);
    const dmRoomId = dmJoined?.roomId;
    mm = uMember2.frames.length;
    send(uMember, "SEND_MESSAGE", dmRoomId, { content: "hey there friend" });
    const dmEvt = await waitFor(uMember2, (f) => f.action === "UNREAD_ACTIVITY" && f.roomId === dmRoomId, mm);
    check("a direct message reaches the friend's other screens", dmEvt?.data?.isDirectMessage === true && dmEvt.data.preview === "hey there friend", dmEvt);
    await sleep(200);
    const convos = await call(member2, "GET", "/chat/conversations");
    const first = convos.json?.data?.[0];
    // 2: "hi friend" from the friends section is still unread too.
    check("conversations: latest first, with preview and count", first?.roomId === dmRoomId && first.friend?.username === "feadmmember" && first.lastMessage?.preview === "hey there friend" && first.unreadCount === 2, convos.json);
    const senderConvos = await call(member, "GET", "/chat/conversations");
    check("the sender's list shows 0 unread", senderConvos.json?.data?.find((x: any) => x.roomId === dmRoomId)?.unreadCount === 0, senderConvos.json);
    const dmUnread = (await call(member2, "GET", "/chat/unread")).json?.data?.find((x: any) => x.roomId === dmRoomId);
    check("the DM is in the unread list as a direct message", dmUnread?.isDirectMessage === true && dmUnread.unreadCount === 2, dmUnread);
    const muteDm = await call(member2, "PUT", `/chat/rooms/${dmRoomId}/mute`, { duration: "1w" });
    check("mute a conversation for a week", muteDm.status === 200 && Date.parse(muteDm.json?.data?.mutedUntil) - Date.now() > 6.9 * 86400_000, muteDm.json);
    const mutedConvo = (await call(member2, "GET", "/chat/conversations")).json?.data?.[0];
    check("the list shows the mute", mutedConvo?.mutedUntil === muteDm.json?.data?.mutedUntil, mutedConvo);
    const everyoneDm = await call(member, "GET", `/chat/rooms/${dmRoomId}/messages`);
    check("no @everyone in direct messages", everyoneDm.status === 200, everyoneDm.json);
    send(uMember, "SEND_MESSAGE", dmRoomId, { content: "@everyone hi" });
    const dmEveryone = await waitFor(uMember2, (f) => f.action === "UNREAD_ACTIVITY" && f.data?.preview === "@everyone hi", mm);
    check("@everyone in a DM is just text", dmEveryone?.data?.mentionsEveryone === false, dmEveryone);
  }
} catch (err) {
  failed++;
  failures.push("crashed");
  console.error("CRASHED", err);
} finally {
  for (const live of lives) {
    try { live.ws.close(); } catch { /* already closed */ }
  }
  await sleep(500);
  await cleanupData();
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM chat_rooms WHERE name LIKE '[e2e]%') AS rooms,
            (SELECT count(*) FROM users WHERE username LIKE 'feadm%') AS users,
            (SELECT count(*) FROM chat_attachments a LEFT JOIN chat_rooms r ON r.id = a.room_id WHERE r.id IS NULL) AS orphan_files`,
  );
  console.log("left over:", JSON.stringify(left.rows[0]));
  redis.disconnect();
  await pool.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) console.log("Failed:", failures.join(" | "));
process.exit(failed > 0 ? 1 : 0);
