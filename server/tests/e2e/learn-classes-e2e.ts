// Learn Classes end-to-end (phase 3): creating/editing/deleting classes, private class
// chat room sync (hidden from lobby, visible in Joined rooms, blocked from manual
// join/leave/edit/delete/transfer), instant & approval-gated join links, in-app invites
// (accept/decline/cancel/block), class shelf uploads/notes/search, copying from personal
// library with ref-counted Cloudinary trash trigger & distinct storage usage, private
// BYOK AI tutor chats on class docs, and immediate access revocation on leave/removal.
// Run against API on :5055 with NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { moderate } = await import(`${ROOT}/src/features/chat/chat.messages.service.ts`);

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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 900));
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
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
};

const login = async (username: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return {
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  };
};

type AskEvent = { event: string; data: any };
const parseEvents = (text: string): AskEvent[] =>
  text
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? "";
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? "null";
      return { event, data: JSON.parse(data) };
    });

const askAi = async (s: Session, chatId: string, text: string) => {
  const form = new FormData();
  form.append("text", text);
  const res = await fetch(`${API}/learn/ai/chats/${chatId}/messages`, {
    method: "POST",
    headers: { cookie: s.cookie },
    body: form,
  });
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("text/event-stream")) {
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json, events: [] as AskEvent[], answer: "" };
  }
  const events = parseEvents(await res.text());
  const answer = events
    .filter((e) => e.event === "delta")
    .map((e) => e.data.text)
    .join("");
  return { status: res.status, json: null, events, answer };
};

const NAMES = [
  "feadmclsowner",
  "feadmclsbob",
  "feadmclscarol",
  "feadmclsdave",
  "feadmclseve",
  "feadmclsunver",
];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};
const syntheticPublicId = "far-farm-land/learn/test-refcount-phase3-fake.pdf";

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmcls%'`);
  await pool.query(`DELETE FROM learn_file_trash WHERE public_id = $1`, [syntheticPublicId]);
  await pool.query(`DELETE FROM chat_rooms WHERE lower(name) = 'soil lab 101'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmcls%'`);
  for (const row of users.rows) {
    for (const k of await redis.keys(`${REDIS_KEY_PREFIX}rl:*:account:${row.id}`)) await redis.del(k);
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
    const email = `${name}@example.com`;
    const verifiedAt = name === "feadmclsunver" ? null : new Date();
    const row = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), $5, 'user') RETURNING id`,
      [email, name, name, hash, verifiedAt],
    );
    ids[name] = row.rows[0]!.id;
  }

  const owner = await login("feadmclsowner");
  const bob = await login("feadmclsbob");
  const carol = await login("feadmclscarol");
  const dave = await login("feadmclsdave");
  const eve = await login("feadmclseve");
  const unverified = await login("feadmclsunver");

  // -------------------------------------------------------------------------
  // 1. Auth & validation
  // -------------------------------------------------------------------------
  console.log("\n1. Auth & validation");
  check("anon GET /learn/classes -> 401", (await call(null, "GET", "/learn/classes")).status === 401);
  check("anon GET /learn/classes/invites -> 401", (await call(null, "GET", "/learn/classes/invites")).status === 401);
  check(
    "unverified POST /learn/classes -> 403",
    (await call(unverified, "POST", "/learn/classes", { name: "Test" })).status === 403,
  );
  const badCreate = await call(owner, "POST", "/learn/classes", { name: "   " });
  check("empty class name -> 400", badCreate.status === 400 && badCreate.json?.error?.code === "VALIDATION_FAILED");

  // -------------------------------------------------------------------------
  // 2. Class creation, personal shelf isolation & private chat room sync
  // -------------------------------------------------------------------------
  console.log("\n2. Class creation, personal shelf isolation & private chat room sync");
  // Pre-create a personal shelf AND a public chat room with the SAME name to prove zero collision.
  const personalShelfRes = await call(owner, "POST", "/learn/shelves", { name: "Soil Lab 101", description: "My notes" });
  check("personal shelf created", personalShelfRes.status === 201);
  const personalShelfId = personalShelfRes.json.data.shelf.id as string;

  const publicRoomRes = await call(owner, "POST", "/chat/rooms", {
    name: "Soil Lab 101",
    description: "Public room with same name",
    category: "general",
  });
  check("public chat room created with same name", publicRoomRes.status === 201);

  const createdRes = await call(owner, "POST", "/learn/classes", {
    name: "Soil Lab 101",
    description: "Composting and cover crops",
  });
  check("POST /learn/classes -> 201", createdRes.status === 201, createdRes.json);
  const cls = createdRes.json.data.class;
  const classId = cls.id as string;
  const chatRoomId = cls.chatRoomId as string;
  const classShelfId = cls.shelfId as string;
  let joinToken = cls.joinToken as string;
  check("class has owner role, 1 member, joinToken, shelfId, chatRoomId",
    cls.role === "owner" && cls.memberCount === 1 && typeof joinToken === "string" && joinToken.length === 32 &&
    typeof classShelfId === "string" && typeof chatRoomId === "string");

  // Class shelf must not leak into personal library shelves
  const myShelves = await call(owner, "GET", "/learn/shelves");
  check(
    "class shelf hidden from GET /learn/shelves",
    myShelves.status === 200 && myShelves.json.data.shelves.every((s: any) => s.id !== classShelfId),
  );
  // Owner can't touch class shelf via personal shelf routes
  check(
    "PATCH /learn/shelves/:classShelfId -> 404",
    (await call(owner, "PATCH", `/learn/shelves/${classShelfId}`, { name: "Hack" })).status === 404,
  );
  check(
    "DELETE /learn/shelves/:classShelfId -> 404",
    (await call(owner, "DELETE", `/learn/shelves/${classShelfId}`)).status === 404,
  );

  // Class chat room hidden from public lobby (scope=all) and visible in owner's scope=joined
  const lobbyAll = await call(owner, "GET", "/chat/rooms?scope=all&q=Soil+Lab+101");
  check(
    "class chat room hidden from GET /chat/rooms?scope=all",
    lobbyAll.status === 200 && lobbyAll.json.data.every((r: any) => r.id !== chatRoomId),
  );
  const ownerJoined = await call(owner, "GET", "/chat/rooms?scope=joined");
  const classRoomInJoined = ownerJoined.json?.data?.find((r: any) => r.id === chatRoomId);
  check(
    "class chat room visible in owner's scope=joined with isPrivate=true, isPublic=false, learnClassId",
    classRoomInJoined !== undefined &&
      classRoomInJoined.isPrivate === true &&
      classRoomInJoined.isPublic === false &&
      classRoomInJoined.learnClassId === classId,
    classRoomInJoined,
  );

  // Non-member (Bob) cannot see or join class or class chat room
  check("non-member GET /learn/classes/:id -> 404", (await call(bob, "GET", `/learn/classes/${classId}`)).status === 404);
  check("non-member GET /chat/rooms/:chatRoomId -> 404", (await call(bob, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);
  check("non-member POST /chat/rooms/:chatRoomId/join -> 404", (await call(bob, "POST", `/chat/rooms/${chatRoomId}/join`, {})).status === 404);
  check("non-member POST /chat/rooms/:chatRoomId/leave -> 404", (await call(bob, "POST", `/chat/rooms/${chatRoomId}/leave`)).status === 404);
  check("non-member PATCH /chat/rooms/:chatRoomId -> 404", (await call(bob, "PATCH", `/chat/rooms/${chatRoomId}`, { name: "Nope", category: "general" })).status === 404);

  // Owner cannot edit/delete/transfer/leave class chat room directly via Chat
  const editChatRes = await call(owner, "PATCH", `/chat/rooms/${chatRoomId}`, { name: "Direct Edit", category: "general" });
  check("owner PATCH /chat/rooms/:classRoom -> 400 CLASS_ROOM_MANAGED", editChatRes.status === 400 && editChatRes.json?.error?.code === "CLASS_ROOM_MANAGED");
  const delChatRes = await call(owner, "DELETE", `/chat/rooms/${chatRoomId}`);
  check("owner DELETE /chat/rooms/:classRoom -> 400 CLASS_ROOM_MANAGED", delChatRes.status === 400 && delChatRes.json?.error?.code === "CLASS_ROOM_MANAGED");
  const leaveChatOwner = await call(owner, "POST", `/chat/rooms/${chatRoomId}/leave`);
  check("owner POST /chat/rooms/:classRoom/leave -> 400 CANNOT_LEAVE_CLASS_ROOM", leaveChatOwner.status === 400 && leaveChatOwner.json?.error?.code === "CANNOT_LEAVE_CLASS_ROOM");

  // Editing class syncs chat room name & description
  const renamedRes = await call(owner, "PATCH", `/learn/classes/${classId}`, {
    name: "Soil Lab 102",
    description: "Advanced composting",
  });
  check("PATCH /learn/classes/:id -> 200", renamedRes.status === 200 && renamedRes.json.data.class.name === "Soil Lab 102");
  const syncedRoom = await call(owner, "GET", `/chat/rooms/${chatRoomId}`);
  check(
    "class chat room name & description synced on class update",
    syncedRoom.status === 200 && syncedRoom.json.data.name === "Soil Lab 102" && syncedRoom.json.data.description === "Advanced composting",
  );

  // -------------------------------------------------------------------------
  // 3. Instant join link + participant boundaries + chat moderation sync
  // -------------------------------------------------------------------------
  console.log("\n3. Instant join link & participant boundaries");
  const previewBob = await call(bob, "GET", `/learn/classes/join/${joinToken}`);
  check(
    "GET /learn/classes/join/:token previews class",
    previewBob.status === 200 &&
      previewBob.json.data.preview.name === "Soil Lab 102" &&
      previewBob.json.data.preview.requiresApproval === false &&
      previewBob.json.data.preview.alreadyMember === false,
  );
  const joinBob = await call(bob, "POST", `/learn/classes/join/${joinToken}`);
  check(
    "Bob instant joins via link -> 200 joined",
    joinBob.status === 200 && joinBob.json.data.status === "joined" && joinBob.json.data.class.role === "participant",
    joinBob.json,
  );
  const rejoinBob = await call(bob, "POST", `/learn/classes/join/${joinToken}`);
  check("re-joining returns already_member", rejoinBob.status === 200 && rejoinBob.json.data.status === "already_member");

  // Bob is now in class chat room and can read messages, but cannot leave via Chat
  const bobChatRoom = await call(bob, "GET", `/chat/rooms/${chatRoomId}`);
  check("Bob can access class chat room after joining class", bobChatRoom.status === 200 && bobChatRoom.json.data.isMember === true);
  const bobLeaveChat = await call(bob, "POST", `/chat/rooms/${chatRoomId}/leave`);
  check("Bob cannot leave class chat directly -> 400 CANNOT_LEAVE_CLASS_ROOM", bobLeaveChat.status === 400 && bobLeaveChat.json?.error?.code === "CANNOT_LEAVE_CLASS_ROOM");

  // Chat moderation: owner cannot KICK/BAN Bob in class chat, CAN TIMEOUT/UNTIMEOUT
  const kickInChat = await moderate({
    actorId: ids["feadmclsowner"]!,
    roomId: chatRoomId,
    targetId: ids["feadmclsbob"]!,
    targetUsername: null,
    type: "KICK",
    reason: "testing kick block",
    minutes: 0,
  });
  check("Chat KICK blocked on class room -> is_class_room", kickInChat.outcome === "is_class_room");
  const timeoutInChat = await moderate({
    actorId: ids["feadmclsowner"]!,
    roomId: chatRoomId,
    targetId: ids["feadmclsbob"]!,
    targetUsername: null,
    type: "TIMEOUT",
    reason: "testing timeout allowed",
    minutes: 5,
  });
  check("Chat TIMEOUT allowed on class room", timeoutInChat.outcome === "done");
  const untimeoutInChat = await moderate({
    actorId: ids["feadmclsowner"]!,
    roomId: chatRoomId,
    targetId: ids["feadmclsbob"]!,
    targetUsername: null,
    type: "UNTIMEOUT",
    reason: "",
    minutes: 0,
  });
  check("Chat UNTIMEOUT allowed on class room", untimeoutInChat.outcome === "done");

  // Bob sees participant view (no joinToken, no pending invites/requests) and gets 403 on owner actions
  const bobClassDetail = await call(bob, "GET", `/learn/classes/${classId}`);
  check(
    "participant class detail hides joinToken and pending queues",
    bobClassDetail.status === 200 &&
      bobClassDetail.json.data.class.joinToken === null &&
      bobClassDetail.json.data.class.pendingInvites.length === 0 &&
      bobClassDetail.json.data.class.pendingRequests.length === 0 &&
      bobClassDetail.json.data.class.members.length === 2,
  );
  check("participant PATCH class -> 403", (await call(bob, "PATCH", `/learn/classes/${classId}`, { name: "No" })).status === 403);
  check("participant DELETE class -> 403", (await call(bob, "DELETE", `/learn/classes/${classId}`)).status === 403);
  check("participant POST join-link -> 403", (await call(bob, "POST", `/learn/classes/${classId}/join-link`, { regenerate: true })).status === 403);
  check("participant POST invite -> 403", (await call(bob, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclseve" })).status === 403);

  // -------------------------------------------------------------------------
  // 4. Join link regenerate, approval gate, approve/decline & bell notices
  // -------------------------------------------------------------------------
  console.log("\n4. Join link regenerate & approval-gated requests");
  const oldToken = joinToken;
  const regenRes = await call(owner, "POST", `/learn/classes/${classId}/join-link`, {
    regenerate: true,
    requiresApproval: true,
  });
  check(
    "owner regenerates link & turns on approval gate",
    regenRes.status === 200 && regenRes.json.data.joinToken !== oldToken && regenRes.json.data.joinLinkRequiresApproval === true,
  );
  joinToken = regenRes.json.data.joinToken as string;
  check("old join token returns 404", (await call(carol, "GET", `/learn/classes/join/${oldToken}`)).status === 404);

  const reqCarol = await call(carol, "POST", `/learn/classes/join/${joinToken}`);
  check("Carol requests to join -> 202 requested", reqCarol.status === 202 && reqCarol.json.data.status === "requested", reqCarol.json);
  const firstReqId = reqCarol.json.data.requestId as string;
  check("re-requesting -> 200 already_requested", (await call(carol, "POST", `/learn/classes/join/${joinToken}`)).json?.data?.status === "already_requested");
  check("Carol still not in class -> 404", (await call(carol, "GET", `/learn/classes/${classId}`)).status === 404);
  check("Carol still not in class chat -> 404", (await call(carol, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);

  // Owner gets bell notification and sees pending request
  const ownerNotifs = await call(owner, "GET", "/notifications");
  check(
    "owner received LEARN_CLASS_JOIN_REQUEST notification",
    ownerNotifs.status === 200 && ownerNotifs.json.data.some((n: any) => n.type === "LEARN_CLASS_JOIN_REQUEST"),
  );
  const ownerDetail = await call(owner, "GET", `/learn/classes/${classId}`);
  check(
    "owner sees Carol in pendingRequests",
    ownerDetail.status === 200 &&
      ownerDetail.json.data.class.pendingRequestCount === 1 &&
      ownerDetail.json.data.class.pendingRequests.some((r: any) => r.id === firstReqId),
  );
  const carolPending = await call(carol, "GET", "/learn/classes/invites");
  check(
    "Carol sees outgoing request in GET /learn/classes/invites",
    carolPending.status === 200 && carolPending.json.data.requests.some((r: any) => r.id === firstReqId),
  );

  // Owner declines Carol, then Carol re-requests and Owner approves
  const decReq = await call(owner, "POST", `/learn/classes/${classId}/requests/${firstReqId}/decline`);
  check("owner declines Carol's request -> 200", decReq.status === 200);
  const carolNotifs1 = await call(carol, "GET", "/notifications");
  check(
    "Carol received LEARN_CLASS_REQUEST_DECLINED notice",
    carolNotifs1.status === 200 && carolNotifs1.json.data.some((n: any) => n.type === "LEARN_CLASS_REQUEST_DECLINED"),
  );

  const reqCarol2 = await call(carol, "POST", `/learn/classes/join/${joinToken}`);
  check("Carol can re-request after decline -> 202", reqCarol2.status === 202);
  const secondReqId = reqCarol2.json.data.requestId as string;
  const appReq = await call(owner, "POST", `/learn/classes/${classId}/requests/${secondReqId}/approve`);
  check("owner approves Carol -> 200", appReq.status === 200 && appReq.json.data.member.user.username === "feadmclscarol");
  check("Carol now in class & class chat", (await call(carol, "GET", `/learn/classes/${classId}`)).status === 200 && (await call(carol, "GET", `/chat/rooms/${chatRoomId}`)).status === 200);
  const carolNotifs2 = await call(carol, "GET", "/notifications");
  check(
    "Carol received LEARN_CLASS_REQUEST_APPROVED notice",
    carolNotifs2.status === 200 && carolNotifs2.json.data.some((n: any) => n.type === "LEARN_CLASS_REQUEST_APPROVED"),
  );

  // Turning off join link invalidates it
  const offLink = await call(owner, "POST", `/learn/classes/${classId}/join-link`, { enabled: false });
  check("owner disables join link -> joinToken null", offLink.status === 200 && offLink.json.data.joinToken === null);
  check("disabled join token returns 404", (await call(dave, "GET", `/learn/classes/join/${joinToken}`)).status === 404);

  // -------------------------------------------------------------------------
  // 5. In-app invites by username (cancel, decline, accept, blocks)
  // -------------------------------------------------------------------------
  console.log("\n5. In-app invites by username");
  const invDave1 = await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "@feadmclsdave" });
  check("owner invites Dave -> 201", invDave1.status === 201 && invDave1.json.data.status === "invited", invDave1.json);
  const invDave1Id = invDave1.json.data.invite.id as string;
  check("duplicate invite -> 409", (await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclsdave" })).status === 409);
  check("invite existing member -> 409", (await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclsbob" })).status === 409);
  check("invite missing user -> 404", (await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclsnoone" })).status === 404);

  const daveNotifs = await call(dave, "GET", "/notifications");
  check("Dave received LEARN_CLASS_INVITE bell notice", daveNotifs.status === 200 && daveNotifs.json.data.some((n: any) => n.type === "LEARN_CLASS_INVITE"));
  const daveInvites = await call(dave, "GET", "/learn/classes/invites");
  check("Dave sees invite in GET /learn/classes/invites", daveInvites.status === 200 && daveInvites.json.data.invites.some((i: any) => i.id === invDave1Id));

  // Cancel, re-invite & decline, re-invite & accept
  check("owner cancels Dave's invite -> 200", (await call(owner, "DELETE", `/learn/classes/${classId}/invites/${invDave1Id}`)).status === 200);
  check("cancelled invite can't be accepted -> 404", (await call(dave, "POST", `/learn/classes/invites/${invDave1Id}/accept`)).status === 404);

  const invDave2 = await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclsdave" });
  check("Dave declines re-invite -> 200", (await call(dave, "POST", `/learn/classes/invites/${invDave2.json.data.invite.id}/decline`)).status === 200);

  const invDave3 = await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclsdave" });
  const accDave = await call(dave, "POST", `/learn/classes/invites/${invDave3.json.data.invite.id}/accept`);
  check("Dave accepts invite -> 200 & joins class + chat", accDave.status === 200 && (await call(dave, "GET", `/chat/rooms/${chatRoomId}`)).status === 200);

  // Blocked user cannot be invited
  await pool.query(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [ids["feadmclseve"], ids["feadmclsowner"]]);
  const blockedInv = await call(owner, "POST", `/learn/classes/${classId}/invites`, { username: "feadmclseve" });
  check("blocked user invite refused -> 403 CANNOT_INVITE_USER", blockedInv.status === 403 && blockedInv.json?.error?.code === "CANNOT_INVITE_USER");
  await pool.query(`DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2`, [ids["feadmclseve"], ids["feadmclsowner"]]);

  // -------------------------------------------------------------------------
  // 6. Class shelf: upload, note, search, copy from library & ref-counted file trash
  // -------------------------------------------------------------------------
  console.log("\n6. Class shelf documents, copy from library & ref-counted trash trigger");
  // Upload .txt to class shelf as owner
  const txtForm = new FormData();
  txtForm.append(
    "file",
    new Blob(["Nitrogen fixation happens when rhizobia bacteria live in legume root nodules."], { type: "text/plain" }),
    "nitrogen.txt",
  );
  const uploadClassDoc = await call(owner, "POST", `/learn/classes/${classId}/documents`, txtForm);
  check("owner uploads .txt to class shelf -> 201", uploadClassDoc.status === 201, uploadClassDoc.json);
  const classTxtId = uploadClassDoc.json.data.document.id as string;

  // Participant cannot upload or create note
  const bobForm = new FormData();
  bobForm.append("file", new Blob(["nope"], { type: "text/plain" }), "nope.txt");
  check("participant upload -> 403", (await call(bob, "POST", `/learn/classes/${classId}/documents`, bobForm)).status === 403);
  check("participant create note -> 403", (await call(bob, "POST", `/learn/classes/${classId}/notes`, { title: "Nope", html: "<p>no</p>" })).status === 403);

  // Owner creates a note in class shelf, edits it
  const classNoteRes = await call(owner, "POST", `/learn/classes/${classId}/notes`, {
    title: "Week 1 Lab Notes",
    html: "<p>Measure soil pH before adding lime.</p>",
  });
  check("owner creates class note -> 201", classNoteRes.status === 201);
  const classNoteId = classNoteRes.json.data.document.id as string;
  const editNoteRes = await call(owner, "PATCH", `/learn/classes/${classId}/documents/${classNoteId}`, {
    title: "Week 1 Lab Notes (Updated)",
    html: "<p>Measure soil pH and organic matter before adding dolomitic lime.</p>",
  });
  check("owner edits class note -> 200", editNoteRes.status === 200 && editNoteRes.json.data.document.title === "Week 1 Lab Notes (Updated)");
  check("participant edits class note -> 403", (await call(bob, "PATCH", `/learn/classes/${classId}/documents/${classNoteId}`, { title: "Hack" })).status === 403);

  // Class doc is hidden from owner's personal library GET /learn/documents, cannot be public-shared or moved to personal shelf
  const personalDocs = await call(owner, "GET", "/learn/documents");
  check(
    "class docs excluded from personal GET /learn/documents",
    personalDocs.status === 200 && personalDocs.json.data.documents.every((d: any) => d.id !== classTxtId && d.id !== classNoteId),
  );
  check("class doc cannot be public-shared -> 404", (await call(owner, "POST", `/learn/documents/${classTxtId}/share`, { enabled: true })).status === 404);
  check("class doc cannot be moved to personal shelf -> 404", (await call(owner, "PATCH", `/learn/documents/${classTxtId}`, { shelfId: personalShelfId })).status === 404);

  // Search class shelf as participant (Bob)
  const searchBob = await call(bob, "GET", `/learn/classes/${classId}/documents?q=rhizobia`);
  check(
    "participant searches class shelf -> finds match with <mark>",
    searchBob.status === 200 &&
      searchBob.json.data.documents.length === 1 &&
      searchBob.json.data.documents[0].id === classTxtId &&
      searchBob.json.data.documents[0].match?.snippet?.includes("<mark>"),
    searchBob.json,
  );
  const readViaClass = await call(bob, "GET", `/learn/classes/${classId}/documents/${classTxtId}`);
  check(
    "participant reads class doc via class route (canEdit=false, classId set)",
    readViaClass.status === 200 &&
      readViaClass.json.data.document.canEdit === false &&
      readViaClass.json.data.document.classId === classId &&
      readViaClass.json.data.document.lastOpenedAt === null,
  );
  const readViaGeneral = await call(bob, "GET", `/learn/documents/${classTxtId}`);
  check(
    "participant reads class doc via GET /learn/documents/:id too",
    readViaGeneral.status === 200 && readViaGeneral.json.data.document.canEdit === false && readViaGeneral.json.data.document.classId === classId,
  );
  check("non-member (Eve) GET /learn/documents/:classDocId -> 404", (await call(eve, "GET", `/learn/documents/${classTxtId}`)).status === 404);

  // Copy from personal library + test ref-counted learn_documents_trash_file trigger & distinct usedBytes!
  const fakePdfSize = 123456;
  const insertedPersonalPdf = await pool.query<{ id: string }>(
    `INSERT INTO learn_documents (owner_id, shelf_id, kind, title, file_public_id, file_name, file_size_bytes, mime_type, page_count)
     VALUES ($1, $2, 'pdf', 'My Compost Manual', $3, 'compost.pdf', $4, 'application/pdf', 1)
     RETURNING id`,
    [ids["feadmclsowner"], personalShelfId, syntheticPublicId, fakePdfSize],
  );
  const personalPdfId = insertedPersonalPdf.rows[0]!.id;
  await pool.query(
    `INSERT INTO learn_document_pages (document_id, page_number, content) VALUES ($1, 1, 'Vermicompost requires carbon and nitrogen balance.')`,
    [personalPdfId],
  );

  const copyRes = await call(owner, "POST", `/learn/classes/${classId}/documents/copy`, { documentId: personalPdfId });
  check("owner copies personal PDF to class -> 201", copyRes.status === 201 && copyRes.json.data.document.title === "My Compost Manual", copyRes.json);
  const copiedClassPdfId = copyRes.json.data.document.id as string;

  // Storage usage must count shared file_public_id ONCE, not twice
  const shelvesAfterCopy = await call(owner, "GET", "/learn/shelves");
  check(
    "distinct storage usage doesn't double-count copied Cloudinary blob",
    shelvesAfterCopy.status === 200 && shelvesAfterCopy.json.data.usage.usedBytes === fakePdfSize,
    shelvesAfterCopy.json?.data?.usage,
  );
  // Copied pages are searchable in class
  const searchCopied = await call(bob, "GET", `/learn/classes/${classId}/documents?q=vermicompost`);
  check("copied doc pages are searchable in class", searchCopied.status === 200 && searchCopied.json.data.documents.some((d: any) => d.id === copiedClassPdfId));

  // Ref-counted delete trigger: deleting personal copy leaves class copy intact and does NOT trash file_public_id
  check("owner deletes personal PDF copy -> 200", (await call(owner, "DELETE", `/learn/documents/${personalPdfId}`)).status === 200);
  const trash1 = await pool.query(`SELECT 1 FROM learn_file_trash WHERE public_id = $1`, [syntheticPublicId]);
  check("deleting personal copy does NOT trash shared file_public_id", trash1.rows.length === 0);

  // Deleting the class copy (last reference) DOES trash file_public_id
  check("owner deletes class PDF copy -> 200", (await call(owner, "DELETE", `/learn/classes/${classId}/documents/${copiedClassPdfId}`)).status === 200);
  const trash2 = await pool.query(`SELECT 1 FROM learn_file_trash WHERE public_id = $1`, [syntheticPublicId]);
  check("deleting last reference inserts file_public_id into learn_file_trash", trash2.rows.length === 1);
  await pool.query(`DELETE FROM learn_file_trash WHERE public_id = $1`, [syntheticPublicId]);

  // -------------------------------------------------------------------------
  // 7. Private BYOK AI tutor on class documents
  // -------------------------------------------------------------------------
  console.log("\n7. Private BYOK AI tutor on class documents");
  check("Bob saves his own test Gemini key -> 200", (await call(bob, "PUT", "/learn/ai/keys/gemini", { key: "test-bob-gemini-1234" })).status === 200);
  check("Eve (non-member) cannot open AI chat on class doc -> 404", (await call(eve, "POST", "/learn/ai/chats", { documentId: classTxtId })).status === 404);

  const bobDocChatRes = await call(bob, "POST", "/learn/ai/chats", { documentId: classTxtId });
  check("Bob creates private AI chat on class doc -> 201", bobDocChatRes.status === 201, bobDocChatRes.json);
  const bobDocChatId = bobDocChatRes.json.data.chat.id as string;

  // Owner cannot read Bob's private AI chat
  check("owner cannot read Bob's private AI chat -> 404", (await call(owner, "GET", `/learn/ai/chats/${bobDocChatId}`)).status === 404);

  const bobAsk = await askAi(bob, bobDocChatId, "How does nitrogen fixation work with rhizobia?");
  check(
    "Bob's AI chat answers using class document pages",
    bobAsk.status === 200 &&
      bobAsk.answer.length > 0 &&
      bobAsk.events.some((e) => e.event === "done" && e.data.message.sources.some((s: any) => s.documentId === classTxtId)),
    { status: bobAsk.status, answer: bobAsk.answer.slice(0, 120) },
  );

  // Bob attaches class doc as contextDocumentIds on a general chat
  const bobGenChatRes = await call(bob, "POST", "/learn/ai/chats", {});
  const bobGenChatId = bobGenChatRes.json.data.chat.id as string;
  const attachRes = await call(bob, "PATCH", `/learn/ai/chats/${bobGenChatId}`, { contextDocumentIds: [classTxtId] });
  check("Bob attaches class doc as context doc on general AI chat -> 200", attachRes.status === 200 && attachRes.json.data.chat.contextDocuments.length === 1);

  // -------------------------------------------------------------------------
  // 8. Leave class, remove member & delete class (cleanup & revocation)
  // -------------------------------------------------------------------------
  console.log("\n8. Leave, remove member & delete class");
  check("owner cannot leave own class -> 400 OWNER_CANNOT_LEAVE", (await call(owner, "POST", `/learn/classes/${classId}/leave`)).json?.error?.code === "OWNER_CANNOT_LEAVE");
  check("owner cannot remove self -> 400 CANNOT_REMOVE_OWNER", (await call(owner, "DELETE", `/learn/classes/${classId}/members/${ids["feadmclsowner"]}`)).json?.error?.code === "CANNOT_REMOVE_OWNER");

  // Dave leaves class -> loses access to class AND class chat
  check("Dave leaves class -> 200", (await call(dave, "POST", `/learn/classes/${classId}/leave`)).status === 200);
  check("Dave loses class access -> 404", (await call(dave, "GET", `/learn/classes/${classId}`)).status === 404);
  check("Dave loses class chat access -> 404", (await call(dave, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);

  // Owner removes Bob -> Bob loses class, chat, doc, and AI chat access + context doc stripped
  check("owner removes Bob -> 200", (await call(owner, "DELETE", `/learn/classes/${classId}/members/${ids["feadmclsbob"]}`)).status === 200);
  check("Bob loses class access -> 404", (await call(bob, "GET", `/learn/classes/${classId}`)).status === 404);
  check("Bob loses class chat access -> 404", (await call(bob, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);
  check("Bob loses class doc access -> 404", (await call(bob, "GET", `/learn/documents/${classTxtId}`)).status === 404);
  check("Bob's class-doc AI chat is hidden -> 404", (await call(bob, "GET", `/learn/ai/chats/${bobDocChatId}`)).status === 404);
  const bobAskAfterRemoval = await askAi(bob, bobDocChatId, "Can I still ask?");
  check("Bob cannot ask removed class-doc AI chat -> 404", bobAskAfterRemoval.status === 404);
  const bobGenAfterRemoval = await call(bob, "GET", `/learn/ai/chats/${bobGenChatId}`);
  check(
    "class doc stripped from Bob's general AI chat contextDocuments",
    bobGenAfterRemoval.status === 200 && bobGenAfterRemoval.json.data.chat.contextDocuments.length === 0,
  );

  // Owner deletes class -> class, shelf, docs, and class chat room all cascade-deleted
  const delClassRes = await call(owner, "DELETE", `/learn/classes/${classId}`);
  check("owner deletes class -> 200", delClassRes.status === 200 && delClassRes.json.data.deleted === true);
  check("deleted class -> 404 for owner", (await call(owner, "GET", `/learn/classes/${classId}`)).status === 404);
  check("deleted class -> 404 for Carol", (await call(carol, "GET", `/learn/classes/${classId}`)).status === 404);
  check("deleted class chat room -> 404 for owner", (await call(owner, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);
  check("deleted class chat room -> 404 for Carol", (await call(carol, "GET", `/chat/rooms/${chatRoomId}`)).status === 404);
  check("deleted class doc -> 404", (await call(owner, "GET", `/learn/documents/${classTxtId}`)).status === 404);

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error("Failed:", failures);
    process.exitCode = 1;
  }
} finally {
  await cleanupData();
  await redis.quit();
  await pool.end();
}
