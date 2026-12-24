// Learn Phase 7 Extras end-to-end:
//  1. Personal shelf woodTone & decoration (create, update, invalid enum rejected)
//  2. Document coverStyle, coverColor & sequential shelfOrder (update, invalid enum rejected)
//  3. Atomic slot swap & cross-shelf move via PUT /learn/documents/:id/position (plus access control)
//  4. Shared shelf & shared document include woodTone, decoration, coverStyle, coverColor, shelfOrder
//  5. Class shelf woodTone/decoration (PATCH /learn/classes/:id), class document coverStyle/coverColor,
//     and class document slot swap (PUT /learn/classes/:id/documents/:docId/position) with owner-only guard
//  6. Whole-App AI Assistant (appContext flag on create/update, SSE ask streaming with <app_context>,
//     direct context verification of personal shelves/classes/homework/docs + public posts/opportunities/updates,
//     and STRICT privacy check: drafts, removed posts, pending/rejected/held opportunities, and another user's
//     private shelves/classes/docs NEVER leak).
// Run against API on :5055 with NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { buildWholeAppContext } = await import(`${ROOT}/src/features/learn/learn.ai.appcontext.ts`);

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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 800));
  }
};

type Session = { cookie: string; userId: string };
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
  let text = "";
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  } else {
    text = await res.text();
  }
  return { status: res.status, json, text, headers: res.headers };
};

const login = async (username: string, userId: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return {
    userId,
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  };
};

const parseSseAnswer = (sseText: string): { deltas: string; doneMessage: any; error: any } => {
  let deltas = "";
  let doneMessage: any = null;
  let error: any = null;
  for (const block of sseText.split("\n\n")) {
    let eventName = "";
    let dataStr = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      if (line.startsWith("data:")) dataStr += line.slice(5).trim();
    }
    if (!eventName || !dataStr) continue;
    try {
      const parsed = JSON.parse(dataStr);
      if (eventName === "delta" && typeof parsed.text === "string") deltas += parsed.text;
      if (eventName === "done") doneMessage = parsed.message ?? parsed;
      if (eventName === "error") error = parsed;
    } catch {
      // ignore
    }
  }
  return { deltas, doneMessage, error };
};

const NAMES = ["feadmp7a", "feadmp7b"];
const redis = new Redis(REDIS_URL);
const createdPostIds: string[] = [];
const createdOppIds: string[] = [];
const createdUpdateIds: string[] = [];

const cleanupData = async () => {
  if (createdPostIds.length > 0) {
    await pool.query(`DELETE FROM posts WHERE id = ANY($1::uuid[])`, [createdPostIds]);
  }
  if (createdOppIds.length > 0) {
    await pool.query(`DELETE FROM opportunities WHERE id = ANY($1::uuid[])`, [createdOppIds]);
  }
  if (createdUpdateIds.length > 0) {
    await pool.query(`DELETE FROM app_updates WHERE id = ANY($1::uuid[])`, [createdUpdateIds]);
  }
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmp7%'`);
  await pool.query(`DELETE FROM posts WHERE author_id IN (SELECT id FROM users WHERE username LIKE 'feadmp7%')`);
  await pool.query(`DELETE FROM opportunities WHERE poster_id IN (SELECT id FROM users WHERE username LIKE 'feadmp7%')`);
  await pool.query(`DELETE FROM app_updates WHERE author_id IN (SELECT id FROM users WHERE username LIKE 'feadmp7%')`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmp7%'`);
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
  const userIds: Record<string, string> = {};
  for (const name of NAMES) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), 'user') RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    userIds[name] = r.rows[0]!.id;
  }

  const alice = await login("feadmp7a", userIds["feadmp7a"]!);
  const bob = await login("feadmp7b", userIds["feadmp7b"]!);

  // =========================================================================
  // 1. Personal shelf woodTone & decoration
  // =========================================================================
  console.log("\n1. Personal shelf woodTone & decoration");
  const sh1Res = await call(alice, "POST", "/learn/shelves", {
    name: "Soil Classics",
    description: "Vintage soil notes",
    woodTone: "mahogany",
    decoration: "cobweb_spider",
  });
  const sh1 = sh1Res.json?.data?.shelf;
  check(
    "create shelf persists woodTone & decoration",
    sh1Res.status === 201 && sh1?.woodTone === "mahogany" && sh1?.decoration === "cobweb_spider",
    sh1Res.json,
  );

  const sh2Res = await call(alice, "POST", "/learn/shelves", { name: "Default Wood Shelf" });
  const sh2 = sh2Res.json?.data?.shelf;
  check(
    "create shelf defaults to walnut + none",
    sh2Res.status === 201 && sh2?.woodTone === "walnut" && sh2?.decoration === "none",
    sh2Res.json,
  );

  const badWood = await call(alice, "POST", "/learn/shelves", {
    name: "Bad Wood",
    woodTone: "plastic",
  });
  check("invalid woodTone rejected with 400", badWood.status === 400, badWood.json);

  const patchSh2 = await call(alice, "PATCH", `/learn/shelves/${sh2.id}`, {
    woodTone: "oak",
    decoration: "ornate",
  });
  check(
    "PATCH shelf updates woodTone & decoration",
    patchSh2.status === 200 &&
      patchSh2.json?.data?.shelf?.woodTone === "oak" &&
      patchSh2.json?.data?.shelf?.decoration === "ornate",
    patchSh2.json,
  );

  // =========================================================================
  // 2. Document coverStyle, coverColor & sequential shelfOrder
  // =========================================================================
  console.log("\n2. Document coverStyle, coverColor & sequential shelfOrder");
  const n1Res = await call(alice, "POST", `/learn/shelves/${sh1.id}/notes`, {
    title: "Vermicompost Handbook",
    html: "<p>Red wigglers turn kitchen scraps into rich vermicompost castings for organic gardens.</p>",
  });
  const n1 = n1Res.json?.data?.document;
  const n2Res = await call(alice, "POST", `/learn/shelves/${sh1.id}/notes`, {
    title: "Drip Irrigation Guide",
    html: "<p>Pressure-compensating emitters conserve water across raised vegetable beds.</p>",
  });
  const n2 = n2Res.json?.data?.document;
  const n3Res = await call(alice, "POST", `/learn/shelves/${sh1.id}/notes`, {
    title: "Cover Crops Manual",
    html: "<p>Crimson clover fixes atmospheric nitrogen before spring planting.</p>",
  });
  const n3 = n3Res.json?.data?.document;

  check(
    "new notes default to realistic + burgundy and get sequential shelfOrder 0, 1, 2",
    n1?.coverStyle === "realistic" &&
      n1?.coverColor === "burgundy" &&
      n1?.shelfOrder === 0 &&
      n2?.shelfOrder === 1 &&
      n3?.shelfOrder === 2,
    { n1, n2, n3 },
  );

  const patchDoc = await call(alice, "PATCH", `/learn/documents/${n1.id}`, {
    coverStyle: "artistic",
    coverColor: "forest",
  });
  check(
    "PATCH document updates coverStyle & coverColor",
    patchDoc.status === 200 &&
      patchDoc.json?.data?.document?.coverStyle === "artistic" &&
      patchDoc.json?.data?.document?.coverColor === "forest",
    patchDoc.json,
  );

  const badCover = await call(alice, "PATCH", `/learn/documents/${n1.id}`, {
    coverStyle: "neon_glow",
  });
  check("invalid coverStyle rejected with 400", badCover.status === 400, badCover.json);

  // =========================================================================
  // 3. Atomic slot swap & cross-shelf reorder
  // =========================================================================
  console.log("\n3. Atomic slot swap & cross-shelf reorder");
  // Swap n1 (slot 0) with n3 (slot 2) on sh1
  const swapRes = await call(alice, "PUT", `/learn/documents/${n1.id}/position`, {
    shelfOrder: 2,
  });
  const afterSwapDocs = (await call(alice, "GET", `/learn/documents?shelfId=${sh1.id}`)).json?.data?.documents ?? [];
  const n3AfterSwap = afterSwapDocs.find((d: any) => d.id === n3.id);
  check(
    "PUT position swaps n1 to slot 2 and moves n3 to slot 0",
    swapRes.status === 200 &&
      swapRes.json?.data?.document?.shelfOrder === 2 &&
      n3AfterSwap?.shelfOrder === 0,
    { swap: swapRes.json, n3AfterSwap },
  );

  // Move n2 to open slot 4 on sh2
  const moveEmpty = await call(alice, "PUT", `/learn/documents/${n2.id}/position`, {
    shelfId: sh2.id,
    shelfOrder: 4,
  });
  check(
    "PUT position moves n2 across shelves to open slot 4",
    moveEmpty.status === 200 &&
      moveEmpty.json?.data?.document?.shelfId === sh2.id &&
      moveEmpty.json?.data?.document?.shelfOrder === 4,
    moveEmpty.json,
  );

  // Cross-shelf swap: move n3 (on sh1, slot 0) onto sh2 slot 4 (occupied by n2)
  const crossSwap = await call(alice, "PUT", `/learn/documents/${n3.id}/position`, {
    shelfId: sh2.id,
    shelfOrder: 4,
  });
  const sh1AfterCross = (await call(alice, "GET", `/learn/documents?shelfId=${sh1.id}`)).json?.data?.documents ?? [];
  const n2AfterCross = sh1AfterCross.find((d: any) => d.id === n2.id);
  check(
    "PUT position cross-shelf swaps n3 <-> n2 atomically",
    crossSwap.status === 200 &&
      crossSwap.json?.data?.document?.shelfId === sh2.id &&
      crossSwap.json?.data?.document?.shelfOrder === 4 &&
      n2AfterCross?.shelfId === sh1.id &&
      n2AfterCross?.shelfOrder === 0,
    { crossSwap: crossSwap.json, n2AfterCross },
  );

  // Bob cannot reorder Alice's doc
  const bobReorder = await call(bob, "PUT", `/learn/documents/${n1.id}/position`, { shelfOrder: 1 });
  check("non-owner cannot reorder another user's document (404)", bobReorder.status === 404, bobReorder.json);

  // =========================================================================
  // 4. Shared shelf & shared document include Phase 7 decoration fields
  // =========================================================================
  console.log("\n4. Shared shelf decoration fields");
  const shareSh1 = await call(alice, "POST", `/learn/shelves/${sh1.id}/share`, { enabled: true });
  const sh1Token = shareSh1.json?.data?.shelf?.shareToken;
  const readSh = await call(bob, "GET", `/learn/shared/${sh1Token}`);
  const sharedShelf = readSh.json?.data?.shared?.shelf;
  const sharedDocs = readSh.json?.data?.shared?.documents ?? [];
  const sharedN1 = sharedDocs.find((d: any) => d.id === n1.id);
  check(
    "GET /learn/shared/:token includes shelf woodTone/decoration & document coverStyle/coverColor/shelfOrder",
    readSh.status === 200 &&
      sharedShelf?.woodTone === "mahogany" &&
      sharedShelf?.decoration === "cobweb_spider" &&
      sharedN1?.coverStyle === "artistic" &&
      sharedN1?.coverColor === "forest" &&
      sharedN1?.shelfOrder === 2,
    readSh.json,
  );

  // =========================================================================
  // 5. Class shelf decoration, class doc covers & class slot swap
  // =========================================================================
  console.log("\n5. Class shelf decoration, class doc covers & slot swap");
  const clsRes = await call(alice, "POST", "/learn/classes", {
    name: "Agroforestry Lab",
    description: "Tree alleys and pasture systems",
  });
  const cls = clsRes.json?.data?.class;
  check(
    "new class has default shelfWoodTone=walnut & shelfDecoration=none",
    clsRes.status === 201 && cls?.shelfWoodTone === "walnut" && cls?.shelfDecoration === "none",
    clsRes.json,
  );

  const patchCls = await call(alice, "PATCH", `/learn/classes/${cls.id}`, {
    shelfWoodTone: "ebony",
    shelfDecoration: "perched_spider",
  });
  check(
    "owner PATCH /learn/classes/:id updates shelfWoodTone & shelfDecoration",
    patchCls.status === 200 &&
      patchCls.json?.data?.class?.shelfWoodTone === "ebony" &&
      patchCls.json?.data?.class?.shelfDecoration === "perched_spider",
    patchCls.json,
  );

  // Invite Bob and have Bob join as participant
  const invRes = await call(alice, "POST", `/learn/classes/${cls.id}/invites`, { username: "feadmp7b" });
  const invId = invRes.json?.data?.invite?.id;
  const accRes = await call(bob, "POST", `/learn/classes/invites/${invId}/accept`);
  check("Bob joins class as participant", accRes.status === 200, accRes.json);

  // Owner creates 2 class notes
  const cn1Res = await call(alice, "POST", `/learn/classes/${cls.id}/notes`, {
    title: "Silvopasture Rotation",
    html: "<p>Rotational grazing beneath chestnut trees boosts forage shade tolerance.</p>",
  });
  const cn1 = cn1Res.json?.data?.document;
  const cn2Res = await call(alice, "POST", `/learn/classes/${cls.id}/notes`, {
    title: "Windbreak Species",
    html: "<p>Multi-row shelterbelts reduce topsoil erosion during winter gales.</p>",
  });
  const cn2 = cn2Res.json?.data?.document;

  check(
    "class notes get sequential shelfOrder 0 and 1",
    cn1?.shelfOrder === 0 && cn2?.shelfOrder === 1,
    { cn1, cn2 },
  );

  // Owner updates class doc cover & swaps slots
  const patchCn1 = await call(alice, "PATCH", `/learn/classes/${cls.id}/documents/${cn1.id}`, {
    coverStyle: "minimal",
    coverColor: "navy",
  });
  check(
    "owner updates class document coverStyle & coverColor",
    patchCn1.status === 200 &&
      patchCn1.json?.data?.document?.coverStyle === "minimal" &&
      patchCn1.json?.data?.document?.coverColor === "navy",
    patchCn1.json,
  );

  const swapCn = await call(alice, "PUT", `/learn/classes/${cls.id}/documents/${cn1.id}/position`, {
    shelfOrder: 1,
  });
  const classDocsAfterSwap = (await call(alice, "GET", `/learn/classes/${cls.id}/documents`)).json?.data?.documents ?? [];
  const cn2AfterSwap = classDocsAfterSwap.find((d: any) => d.id === cn2.id);
  check(
    "owner swaps class document slots atomically",
    swapCn.status === 200 &&
      swapCn.json?.data?.document?.shelfOrder === 1 &&
      cn2AfterSwap?.shelfOrder === 0,
    { swapCn: swapCn.json, cn2AfterSwap },
  );

  // Participant cannot customize or reorder class shelf/docs
  const bobPatchCls = await call(bob, "PATCH", `/learn/classes/${cls.id}`, { shelfWoodTone: "oak" });
  const bobPatchDoc = await call(bob, "PATCH", `/learn/classes/${cls.id}/documents/${cn1.id}`, { coverColor: "amber" });
  const bobSwapDoc = await call(bob, "PUT", `/learn/classes/${cls.id}/documents/${cn1.id}/position`, { shelfOrder: 0 });
  check(
    "participant blocked (403) from customizing class shelf or reordering class docs",
    bobPatchCls.status === 403 && bobPatchDoc.status === 403 && bobSwapDoc.status === 403,
    { bobPatchCls: bobPatchCls.status, bobPatchDoc: bobPatchDoc.status, bobSwapDoc: bobSwapDoc.status },
  );

  // Cannot use personal /learn/documents/:id/position to reorder a class doc
  const personalReorderClassDoc = await call(alice, "PUT", `/learn/documents/${cn1.id}/position`, { shelfOrder: 0 });
  check(
    "personal document reorder rejects class document (404)",
    personalReorderClassDoc.status === 404,
    personalReorderClassDoc.json,
  );

  // =========================================================================
  // 6. Whole-App AI Assistant & strict privacy boundaries
  // =========================================================================
  console.log("\n6. Whole-App AI Assistant & strict privacy boundaries");
  // Save Alice's test Gemini key
  const keyRes = await call(alice, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-phase7-1234" });
  check("Alice saves test Gemini key", keyRes.status === 200, keyRes.json);

  // Create published homework in Alice's class so it shows in app_context
  const hwRes = await call(alice, "POST", `/learn/classes/${cls.id}/homeworks`, {
    title: "Agroforestry Quiz 1",
    questions: [{ kind: "short", prompt: "Name one windbreak tree.", points: 10 }],
  });
  const hwId = hwRes.json?.data?.homework?.id;
  await call(alice, "POST", `/learn/classes/${cls.id}/homeworks/${hwId}/publish`);

  // Create Bob's private shelf + private note + private class (MUST NEVER leak to Alice!)
  const bobShelfRes = await call(bob, "POST", "/learn/shelves", { name: "BobTopSecretShelfXyz" });
  await call(bob, "POST", `/learn/shelves/${bobShelfRes.json.data.shelf.id}/notes`, {
    title: "BobPrivateVermicompostSecret",
    html: "<p>Secret vermicompost formula belonging strictly to BobTopSecret999.</p>",
  });
  await call(bob, "POST", "/learn/classes", { name: "BobSecretClass888" });

  // Seed public vs private/unpublished Posts, Opportunities, and App Updates using unique token "xylem77"
  const pubPost = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'GUIDE', 'Public Xylem77 Composting Guide', 'Public guide on xylem77 vermicompost.', '<p>xylem77 guide</p>', now())
     RETURNING id`,
    [bob.userId],
  );
  createdPostIds.push(pubPost.rows[0]!.id);

  const draftPost = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at)
     VALUES ($1, 'GUIDE', 'SecretDraftXylem77Post', 'Unpublished draft xylem77.', '<p>draft</p>', NULL)
     RETURNING id`,
    [bob.userId],
  );
  createdPostIds.push(draftPost.rows[0]!.id);

  const removedPost = await pool.query<{ id: string }>(
    `INSERT INTO posts (author_id, category, title, description, content, published_at, removed_at, removal_reason)
     VALUES ($1, 'GUIDE', 'RemovedXylem77Post', 'Removed post xylem77.', '<p>removed</p>', now(), now(), 'spam')
     RETURNING id`,
    [bob.userId],
  );
  createdPostIds.push(removedPost.rows[0]!.id);

  const pubOpp = await pool.query<{ id: string }>(
    `INSERT INTO opportunities (poster_id, status, title, company_name, location, employment_type, work_mode, summary, description, apply_email, closes_at, published_at)
     VALUES ($1, 'published', 'Xylem77 Agronomist Role', 'GreenValley Co', 'Remote', 'FULL_TIME', 'REMOTE', 'Work on xylem77 soils.', '<p>xylem77</p>', 'jobs@example.com', now() + interval '14 days', now())
     RETURNING id`,
    [bob.userId],
  );
  createdOppIds.push(pubOpp.rows[0]!.id);

  const pendingOpp = await pool.query<{ id: string }>(
    `INSERT INTO opportunities (poster_id, status, title, company_name, location, employment_type, work_mode, summary, description, apply_email, closes_at)
     VALUES ($1, 'pending', 'PendingXylem77Role', 'HiddenCo', 'Remote', 'FULL_TIME', 'REMOTE', 'Pending xylem77 role.', '<p>pending</p>', 'jobs@example.com', now() + interval '14 days')
     RETURNING id`,
    [bob.userId],
  );
  createdOppIds.push(pendingOpp.rows[0]!.id);

  const heldOpp = await pool.query<{ id: string }>(
    `INSERT INTO opportunities (poster_id, status, title, company_name, location, employment_type, work_mode, summary, description, apply_email, closes_at, published_at, held_for_reports_at)
     VALUES ($1, 'published', 'HeldXylem77Role', 'ReportedCo', 'Remote', 'FULL_TIME', 'REMOTE', 'Held xylem77 role.', '<p>held</p>', 'jobs@example.com', now() + interval '14 days', now(), now())
     RETURNING id`,
    [bob.userId],
  );
  createdOppIds.push(heldOpp.rows[0]!.id);

  const pubUpdate = await pool.query<{ id: string }>(
    `INSERT INTO app_updates (author_id, title, content, category, version, published_at)
     VALUES ($1, 'PublicXylem77Release', '<p>New bookshelf view!</p>', 'APP_UPDATE', 'v7.0.0', now())
     RETURNING id`,
    [bob.userId],
  );
  createdUpdateIds.push(pubUpdate.rows[0]!.id);

  const removedUpdate = await pool.query<{ id: string }>(
    `INSERT INTO app_updates (author_id, title, content, category, version, published_at, removed_at, removed_by, removal_reason)
     VALUES ($1, 'RemovedXylem77Release', '<p>Hidden update</p>', 'APP_UPDATE', 'v6.9.0', now(), now(), $1, 'archived')
     RETURNING id`,
    [bob.userId],
  );
  createdUpdateIds.push(removedUpdate.rows[0]!.id);

  // Direct verification of buildWholeAppContext for Alice
  const ctx = await buildWholeAppContext(alice.userId, "xylem77 vermicompost");
  const allText = ctx.block + "\n" + ctx.docBlocks.join("\n");
  check(
    "buildWholeAppContext includes app guide, Alice's shelves/classes/homework/docs, and public posts/opps/updates",
    allText.includes("Far Farm Land features") &&
      allText.includes("Soil Classics") &&
      allText.includes("Agroforestry Lab") &&
      allText.includes("Agroforestry Quiz 1") &&
      allText.includes("Vermicompost Handbook") &&
      allText.includes("Public Xylem77 Composting Guide") &&
      allText.includes("Xylem77 Agronomist Role") &&
      allText.includes("PublicXylem77Release"),
    allText.slice(0, 1200),
  );

  check(
    "STRICT PRIVACY: drafts, removed posts, pending/held opps, removed updates, and Bob's private data NEVER leak",
    !allText.includes("SecretDraftXylem77Post") &&
      !allText.includes("RemovedXylem77Post") &&
      !allText.includes("PendingXylem77Role") &&
      !allText.includes("HeldXylem77Role") &&
      !allText.includes("RemovedXylem77Release") &&
      !allText.includes("BobTopSecretShelfXyz") &&
      !allText.includes("BobPrivateVermicompostSecret") &&
      !allText.includes("BobTopSecret999") &&
      !allText.includes("BobSecretClass888"),
    allText.slice(0, 1200),
  );

  // Create AI chat with appContext: true
  const chatRes = await call(alice, "POST", "/learn/ai/chats", {
    title: "Whole App Helper",
    appContext: true,
  });
  const chat = chatRes.json?.data?.chat;
  check("POST /learn/ai/chats persists appContext=true", chatRes.status === 201 && chat?.appContext === true, chatRes.json);

  // Ask a question via SSE and verify test AI confirms app_context + sources
  const fd = new FormData();
  fd.set("text", "Tell me about xylem77 vermicompost and my homework");
  const askRes = await call(alice, "POST", `/learn/ai/chats/${chat.id}/messages`, fd);
  const parsed = parseSseAnswer(askRes.text);
  check(
    "SSE ask with appContext=true injects <app_context> with shelves, classes, homework, posts, opportunities, updates",
    askRes.status === 200 &&
      parsed.error === null &&
      parsed.deltas.includes("App context: yes (guide=true,") &&
      parsed.deltas.includes("shelves=2,") &&
      parsed.deltas.includes("classes=1,") &&
      parsed.deltas.includes("homework=1,") &&
      parsed.deltas.includes("posts=1,") &&
      parsed.deltas.includes("opportunities=1,") &&
      parsed.deltas.includes("Vermicompost Handbook p1"),
    { status: askRes.status, deltas: parsed.deltas, error: parsed.error },
  );

  // Toggle appContext OFF via PATCH and verify next question omits <app_context>
  const toggleOff = await call(alice, "PATCH", `/learn/ai/chats/${chat.id}`, { appContext: false });
  check(
    "PATCH /learn/ai/chats/:id toggles appContext=false",
    toggleOff.status === 200 && toggleOff.json?.data?.chat?.appContext === false,
    toggleOff.json,
  );

  const fd2 = new FormData();
  fd2.set("text", "Tell me about xylem77 vermicompost again");
  const askOff = await call(alice, "POST", `/learn/ai/chats/${chat.id}/messages`, fd2);
  const parsedOff = parseSseAnswer(askOff.text);
  check(
    "SSE ask with appContext=false does NOT inject <app_context>",
    askOff.status === 200 && !parsedOff.deltas.includes("App context: yes"),
    parsedOff.deltas,
  );
} catch (err) {
  failed++;
  failures.push(`UNCAUGHT: ${String(err)}`);
  console.error(err);
} finally {
  await cleanupData();
  await redis.quit();
  await pool.end();
  console.log(`\nPhase 7 API E2E: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    console.log("Failures:", failures);
    process.exit(1);
  }
}
