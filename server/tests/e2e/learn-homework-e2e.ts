// Learn Homework end-to-end (phase 4): draft -> edit -> publish (immutable questions at
// API & DB trigger level), 4 question types (single-choice MCQ, multi-select checkbox
// MCQ, short, long, file upload), server-side timer & auto-submit, late submissions with
// lateSeconds & hard cutoff (closesAt), manual grading with MCQ auto-scoring, one-per-
// submission appeals & resolution, bell notices, and private file streaming + trash trigger.
// Run against API on :5055 with NODE_ENV=test.
const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const { readFileSync } = await import("node:fs");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const FIXTURES = `${import.meta.dirname}/fixtures`;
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

const NAMES = ["feadmhwowner", "feadmhwbob", "feadmhwcarol", "feadmhweve"];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmhw%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmhw%'`);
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
    const row = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), 'user') RETURNING id`,
      [`${name}@example.com`, name, name, hash],
    );
    ids[name] = row.rows[0]!.id;
  }

  const owner = await login("feadmhwowner");
  const bob = await login("feadmhwbob");
  const carol = await login("feadmhwcarol");
  const eve = await login("feadmhweve");

  // Setup class with owner, bob, carol (eve is non-member)
  const clsRes = await call(owner, "POST", "/learn/classes", { name: "Soil Homework Class" });
  const classId = clsRes.json.data.class.id as string;
  const joinToken = clsRes.json.data.class.joinToken as string;
  await call(bob, "POST", `/learn/classes/join/${joinToken}`);
  await call(carol, "POST", `/learn/classes/join/${joinToken}`);

  // -------------------------------------------------------------------------
  // 1. Drafts, validation, editing & publishing
  // -------------------------------------------------------------------------
  console.log("\n1. Draft creation, validation, editing & publishing");
  check("non-member GET homeworks -> 404", (await call(eve, "GET", `/learn/classes/${classId}/homeworks`)).status === 404);
  check(
    "participant POST homework -> 403",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks`, { title: "Nope" })).status === 403,
  );
  const badDates = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Bad dates",
    dueAt: new Date(Date.now() + 3600_000).toISOString(),
    closesAt: new Date(Date.now() + 1800_000).toISOString(),
  });
  check("closesAt before dueAt -> 400", badDates.status === 400);

  const emptyDraft = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Week 1 Quiz",
    instructions: "Answer carefully.",
    timeLimitMinutes: 30,
    dueAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
    closesAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
    questions: [],
  });
  check("owner creates empty draft -> 201", emptyDraft.status === 201 && emptyDraft.json.data.homework.status === "draft", emptyDraft.json);
  const hwId = emptyDraft.json.data.homework.id as string;

  // Draft hidden from participants, cannot be published with 0 questions
  const bobListDraft = await call(bob, "GET", `/learn/classes/${classId}/homeworks`);
  check("draft hidden from participant list", bobListDraft.status === 200 && bobListDraft.json.data.homeworks.length === 0);
  check("draft hidden from participant detail -> 404", (await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`)).status === 404);
  const pubEmpty = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/publish`);
  check("publishing 0-question draft refused -> 400 NO_QUESTIONS", pubEmpty.status === 400 && pubEmpty.json?.error?.code === "NO_QUESTIONS");

  // Edit draft to add all 4 question types (including BOTH single-choice and multi-select MCQ!)
  const editedDraft = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    questions: [
      {
        kind: "mcq",
        prompt: "Which nutrient is fixed by rhizobia?",
        points: 5,
        options: ["Nitrogen", "Calcium", "Potassium"],
        allowMultiple: false,
        correctOptionIndices: [0],
      },
      {
        kind: "mcq",
        prompt: "Select all compost browns:",
        points: 6,
        options: ["Dry leaves", "Coffee grounds", "Cardboard", "Grass clippings"],
        allowMultiple: true,
        correctOptionIndices: [0, 2],
      },
      {
        kind: "short",
        prompt: "What instrument measures soil pH?",
        points: 4,
      },
      {
        kind: "long",
        prompt: "Explain why crop rotation helps soil health.",
        points: 10,
      },
      {
        kind: "file",
        prompt: "Upload your soil diagram PDF.",
        points: 5,
      },
    ],
  });
  check(
    "owner edits draft to add all 4 question kinds (single & multi MCQ, short, long, file) -> maxScore 30",
    editedDraft.status === 200 &&
      editedDraft.json.data.homework.questions.length === 5 &&
      editedDraft.json.data.homework.maxScore === 30,
    editedDraft.json,
  );
  const questions = editedDraft.json.data.homework.questions as any[];
  const qSingle = questions[0].id as string;
  const qMulti = questions[1].id as string;
  const qShort = questions[2].id as string;
  const qLong = questions[3].id as string;
  const qFile = questions[4].id as string;

  // Publish homework
  const pubRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/publish`);
  check("owner publishes homework -> 200 published", pubRes.status === 200 && pubRes.json.data.homework.status === "published");
  const bobNotifsPub = await call(bob, "GET", "/notifications");
  check(
    "Bob received LEARN_HOMEWORK_PUBLISHED bell notice",
    bobNotifsPub.status === 200 && bobNotifsPub.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_PUBLISHED"),
  );

  // Immutability checks (API + Postgres DB trigger!)
  const lockedPatch = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    questions: [{ kind: "short", prompt: "Changed", points: 1 }],
  });
  check(
    "PATCH questions on published homework -> 409 HOMEWORK_QUESTIONS_LOCKED",
    lockedPatch.status === 409 && lockedPatch.json?.error?.code === "HOMEWORK_QUESTIONS_LOCKED",
  );
  let dbTriggerBlocked = false;
  try {
    await pool.query(`UPDATE learn_homework_questions SET prompt = 'hack' WHERE id = $1`, [qShort]);
  } catch {
    dbTriggerBlocked = true;
  }
  check("DB trigger blocks direct SQL edit on published homework questions", dbTriggerBlocked);

  // Extending closesAt on published homework IS allowed
  const extendClose = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    closesAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
  });
  check("owner can still update closesAt on published homework", extendClose.status === 200);

  // -------------------------------------------------------------------------
  // 2. Taking homework, answer hiding, file upload & manual submit
  // -------------------------------------------------------------------------
  console.log("\n2. Taking homework, file upload, MCQ auto-score & manual submit");
  check("owner cannot start own homework -> 400", (await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/start`)).status === 400);

  const bobPreview = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`);
  check(
    "participant sees published homework with correctOptionIndices hidden",
    bobPreview.status === 200 && bobPreview.json.data.homework.questions.every((q: any) => q.correctOptionIndices === null),
  );

  const startBob = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/start`);
  check(
    "Bob starts homework -> pending with server-set expiresAt",
    startBob.status === 200 &&
      startBob.json.data.submission.status === "pending" &&
      startBob.json.data.submission.expiresAt !== null,
    startBob.json,
  );
  const bobSubId = startBob.json.data.submission.id as string;

  // Save answers for all 5 questions (get single MCQ right = 5, multi MCQ right = 6!)
  check(
    "single-choice rejects >1 option -> 400",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qSingle}`, { selectedOptionIndices: [0, 1] })).status === 400,
  );
  check(
    "save single-choice MCQ answer -> 200",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qSingle}`, { selectedOptionIndices: [0] })).status === 200,
  );
  check(
    "save multi-select checkbox MCQ answer -> 200",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qMulti}`, { selectedOptionIndices: [2, 0] })).status === 200,
  );
  check(
    "save short answer -> 200",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qShort}`, { answerText: "pH meter" })).status === 200,
  );
  check(
    "save long answer -> 200",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qLong}`, { answerText: "Prevents pest cycles and restores nitrogen." })).status === 200,
  );

  // Upload PDF file answer to Cloudinary private raw storage & stream back!
  const pdfBytes = readFileSync(`${FIXTURES}/soil-and-light.pdf`);
  const fileForm = new FormData();
  fileForm.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "my-diagram.pdf");
  const uploadAns = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qFile}/file`, fileForm);
  check("upload PDF file answer -> 200", uploadAns.status === 200 && uploadAns.json.data.answer.hasFile === true, uploadAns.json);

  // Stream file back as owner and bob, refuse eve (non-member) and carol (another participant!)
  const filePath = `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/answers/${qFile}/file`;
  const ownerFetchFile = await fetch(API + filePath, { headers: { cookie: owner.cookie } });
  const ownerFileBuf = Buffer.from(await ownerFetchFile.arrayBuffer());
  check("owner streams Bob's answer PDF byte-for-byte", ownerFetchFile.status === 200 && ownerFileBuf.equals(pdfBytes));
  const carolFetchFile = await fetch(API + filePath, { headers: { cookie: carol.cookie } });
  check("another participant cannot fetch Bob's answer file -> 404", carolFetchFile.status === 404);

  // Submit homework
  const submitBob = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submit`);
  check(
    "Bob submits homework -> status submitted, not late",
    submitBob.status === 200 &&
      submitBob.json.data.submission.status === "submitted" &&
      submitBob.json.data.submission.isLate === false &&
      submitBob.json.data.submission.autoSubmitted === false,
  );
  check(
    "Bob cannot edit answers after submit -> 409",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qShort}`, { answerText: "changed" })).status === 409,
  );

  // Owner sees pre-calculated MCQ scores (5 + 6) immediately on submitted work
  const ownerViewSub = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}`);
  const singleAns = ownerViewSub.json?.data?.submission?.answers?.find((a: any) => a.questionId === qSingle);
  const multiAns = ownerViewSub.json?.data?.submission?.answers?.find((a: any) => a.questionId === qMulti);
  check(
    "owner sees auto-scored single & multi MCQ points (5 and 6)",
    ownerViewSub.status === 200 && singleAns?.pointsAwarded === 5 && multiAns?.pointsAwarded === 6,
    { singleAns, multiAns },
  );

  // -------------------------------------------------------------------------
  // 3. Manual grading, grade reveal & one-per-submission appeal + resolve
  // -------------------------------------------------------------------------
  console.log("\n3. Manual grading & grade appeals");
  const overMax = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/grade`, {
    grades: [{ questionId: qShort, pointsAwarded: 99, feedback: "" }],
    overallFeedback: "",
  });
  check("points above question max -> 400 INVALID_GRADE", overMax.status === 400 && overMax.json?.error?.code === "INVALID_GRADE");

  const gradedRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/grade`, {
    grades: [
      { questionId: qSingle, pointsAwarded: 5, feedback: "Spot on." },
      { questionId: qMulti, pointsAwarded: 6, feedback: "Both right." },
      { questionId: qShort, pointsAwarded: 4, feedback: "Correct." },
      { questionId: qLong, pointsAwarded: 8, feedback: "Good, mention legumes too." },
      { questionId: qFile, pointsAwarded: 4, feedback: "Clear diagram." },
    ],
    overallFeedback: "Great work overall!",
  });
  check(
    "owner grades submission -> corrected, totalScore 27/30",
    gradedRes.status === 200 &&
      gradedRes.json.data.submission.status === "corrected" &&
      gradedRes.json.data.submission.totalScore === 27 &&
      gradedRes.json.data.submission.maxScore === 30,
    gradedRes.json,
  );
  const bobNotifsGraded = await call(bob, "GET", "/notifications");
  check("Bob received LEARN_HOMEWORK_GRADED notice", bobNotifsGraded.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"));

  const bobAfterGrade = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`);
  check(
    "after grading, Bob sees correctOptionIndices & totalScore 27",
    bobAfterGrade.status === 200 &&
      bobAfterGrade.json.data.homework.questions[0].correctOptionIndices?.[0] === 0 &&
      bobAfterGrade.json.data.homework.mySubmissionDetail.totalScore === 27,
  );

  // Appeal once -> owner resolves with score bump -> cannot appeal again
  const appealRes = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, {
    message: "Please review Q4 — I mentioned nitrogen restoration which covers legumes.",
  });
  check("Bob appeals corrected grade -> status appealed", appealRes.status === 200 && appealRes.json.data.submission.status === "appealed");
  check(
    "second appeal while open -> 409 ALREADY_APPEALED",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, { message: "Another appeal" })).json?.error?.code === "ALREADY_APPEALED",
  );
  const ownerNotifsAppeal = await call(owner, "GET", "/notifications");
  check("owner received LEARN_HOMEWORK_APPEALED notice", ownerNotifsAppeal.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_APPEALED"));

  const resolveRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/resolve-appeal`, {
    resolutionNote: "Fair point, added +1 on Q4.",
    grades: [{ questionId: qLong, pointsAwarded: 9, feedback: "Good point on nitrogen." }],
  });
  check(
    "owner resolves appeal -> status resolved, totalScore updated to 28",
    resolveRes.status === 200 &&
      resolveRes.json.data.submission.status === "resolved" &&
      resolveRes.json.data.submission.totalScore === 28 &&
      resolveRes.json.data.submission.resolutionNote === "Fair point, added +1 on Q4.",
    resolveRes.json,
  );
  const bobNotifsResolved = await call(bob, "GET", "/notifications");
  check("Bob received LEARN_HOMEWORK_APPEAL_RESOLVED notice", bobNotifsResolved.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_APPEAL_RESOLVED"));
  check(
    "cannot appeal again after resolution -> 409 ALREADY_APPEALED",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, { message: "Try again" })).json?.error?.code === "ALREADY_APPEALED",
  );

  // -------------------------------------------------------------------------
  // 4. Late submission window, hard close & server-side timer auto-submit
  // -------------------------------------------------------------------------
  console.log("\n4. Late submissions, hard close & timer auto-submit");
  const lateHwRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Late Window Test",
    dueAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    closesAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
    timeLimitMinutes: 15,
    questions: [
      { kind: "mcq", prompt: "2 + 2?", points: 2, options: ["3", "4"], allowMultiple: false, correctOptionIndices: [1] },
    ],
  });
  const lateHwId = lateHwRes.json.data.homework.id as string;
  const lateQId = lateHwRes.json.data.homework.questions[0].id as string;
  await call(owner, "POST", `/learn/classes/${classId}/homeworks/${lateHwId}/publish`);

  // Carol submits in the late window -> tagged isLate=true with ~3h lateSeconds
  await call(carol, "POST", `/learn/classes/${classId}/homeworks/${lateHwId}/start`);
  await call(carol, "PUT", `/learn/classes/${classId}/homeworks/${lateHwId}/answers/${lateQId}`, { selectedOptionIndices: [1] });
  const lateSubmit = await call(carol, "POST", `/learn/classes/${classId}/homeworks/${lateHwId}/submit`);
  check(
    "submission between dueAt and closesAt is tagged late (~3 hours)",
    lateSubmit.status === 200 &&
      lateSubmit.json.data.submission.isLate === true &&
      lateSubmit.json.data.submission.lateSeconds >= 10700,
    lateSubmit.json?.data?.submission,
  );

  // Bob starts timed homework, saves answer, then timer expires -> auto-submitted!
  const bobLateStart = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${lateHwId}/start`);
  const bobLateSubId = bobLateStart.json.data.submission.id as string;
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${lateHwId}/answers/${lateQId}`, { selectedOptionIndices: [1] });
  await pool.query(
    `UPDATE learn_homework_submissions SET expires_at = now() - interval '5 seconds' WHERE id = $1`,
    [bobLateSubId],
  );
  const saveAfterExpiry = await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${lateHwId}/answers/${lateQId}`, {
    selectedOptionIndices: [0],
  });
  check(
    "saving after timer expiry triggers auto-submit -> 409 HOMEWORK_AUTO_SUBMITTED",
    saveAfterExpiry.status === 409 && saveAfterExpiry.json?.error?.code === "HOMEWORK_AUTO_SUBMITTED",
  );
  const bobAutoSub = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${lateHwId}/submissions/${bobLateSubId}`);
  check(
    "expired submission was auto-submitted with preserved answer & MCQ auto-score",
    bobAutoSub.status === 200 &&
      bobAutoSub.json.data.submission.status === "submitted" &&
      bobAutoSub.json.data.submission.autoSubmitted === true &&
      bobAutoSub.json.data.submission.answers[0]?.pointsAwarded === 2,
    bobAutoSub.json?.data?.submission,
  );

  // Hard close: past closesAt refuses new starts
  const closedHwRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Closed Homework",
    dueAt: new Date(Date.now() - 4 * 3600_000).toISOString(),
    closesAt: new Date(Date.now() - 1 * 3600_000).toISOString(),
    questions: [{ kind: "short", prompt: "Too late?", points: 1 }],
  });
  const closedHwId = closedHwRes.json.data.homework.id as string;
  await call(owner, "POST", `/learn/classes/${classId}/homeworks/${closedHwId}/publish`);
  const startClosed = await call(carol, "POST", `/learn/classes/${classId}/homeworks/${closedHwId}/start`);
  check("starting past closesAt -> 409 HOMEWORK_CLOSED", startClosed.status === 409 && startClosed.json?.error?.code === "HOMEWORK_CLOSED");

  // -------------------------------------------------------------------------
  // 5. Deleting a published homework cascades cleanly & trashes answer files
  // -------------------------------------------------------------------------
  console.log("\n5. Deleting published homework & file cleanup");
  const delPublished = await call(owner, "DELETE", `/learn/classes/${classId}/homeworks/${hwId}`);
  check("owner deletes published homework (cascade works past immutability trigger)", delPublished.status === 200);
  const trashCount = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM learn_file_trash`);
  check("deleted submission PDF was queued in learn_file_trash", (trashCount.rows[0]?.count ?? 0) >= 1);
  await runLearnCleanup();
  const trashAfter = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM learn_file_trash`);
  check("learn cleanup removed trashed homework file from Cloudinary", (trashAfter.rows[0]?.count ?? 0) === 0);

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
