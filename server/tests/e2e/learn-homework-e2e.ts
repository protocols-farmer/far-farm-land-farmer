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
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username = ANY($1::text[])`, [NAMES]);
  await pool.query(`DELETE FROM users WHERE username = ANY($1::text[])`, [NAMES.slice(1)]);
  await pool.query(`DELETE FROM users WHERE username = $1`, [NAMES[0]]);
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
    instructions: "<p>Answer <strong>carefully</strong>.</p><script>alert(1)</script>",
    timeLimitMinutes: 30,
    dueAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
    closesAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
    questions: [],
  });
  check(
    "owner creates empty draft -> 201 with sanitized TipTap instructions",
    emptyDraft.status === 201 &&
      emptyDraft.json.data.homework.status === "draft" &&
      emptyDraft.json.data.homework.instructions.includes("<strong>carefully</strong>") &&
      !emptyDraft.json.data.homework.instructions.includes("<script>"),
    emptyDraft.json,
  );
  const hwId = emptyDraft.json.data.homework.id as string;

  // Empty TipTap HTML normalizes to ""
  const clearInst = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    instructions: "<p></p>",
  });
  check("empty TipTap <p></p> normalizes to empty string", clearInst.status === 200 && clearInst.json.data.homework.instructions === "");
  await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    instructions: "<p>Answer <strong>carefully</strong>.</p>",
  });

  // Draft hidden from participants, cannot be published with 0 questions
  const bobListDraft = await call(bob, "GET", `/learn/classes/${classId}/homeworks`);
  check("draft hidden from participant list", bobListDraft.status === 200 && bobListDraft.json.data.homeworks.length === 0);
  check("draft hidden from participant detail -> 404", (await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`)).status === 404);
  const pubEmpty = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/publish`);
  check("publishing 0-question draft refused -> 400 NO_QUESTIONS", pubEmpty.status === 400 && pubEmpty.json?.error?.code === "NO_QUESTIONS");

  // Validate per-question maxFiles schema rules & default=1
  const badNonFileMax = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    questions: [{ kind: "short", prompt: "Bad maxFiles", points: 1, maxFiles: 2 }],
  });
  check("maxFiles > 1 on non-file question rejected -> 400", badNonFileMax.status === 400);
  const badOver5Max = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    questions: [{ kind: "file", prompt: "Too many maxFiles", points: 1, maxFiles: 6 }],
  });
  check("maxFiles > 5 on file question rejected -> 400", badOver5Max.status === 400);
  const defaultSingleFile = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/${hwId}`, {
    questions: [{ kind: "file", prompt: "Default single file", points: 1 }],
  });
  check(
    "omitting maxFiles on file question defaults to maxFiles === 1",
    defaultSingleFile.status === 200 && defaultSingleFile.json.data.homework.questions[0]?.maxFiles === 1,
    defaultSingleFile.json,
  );

  // Edit draft to add all 4 question types (including BOTH single-choice and multi-select MCQ, plus maxFiles=5 file!)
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
        maxFiles: 5,
      },
    ],
  });
  check(
    "owner edits draft to add all 4 question kinds (single & multi MCQ, short, long, file maxFiles=5) -> maxScore 30",
    editedDraft.status === 200 &&
      editedDraft.json.data.homework.questions.length === 5 &&
      editedDraft.json.data.homework.questions[4]?.maxFiles === 5 &&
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

  // Upload multiple files (up to 5: PDF + code/markdown files) to Cloudinary private raw storage,
  // enforce 5-file cap, stream each by fileId, delete 1 (verifying trash trigger), & verify post-submit lock!
  const pdfBytes = readFileSync(`${FIXTURES}/soil-and-light.pdf`);
  const tsBytes = Buffer.from("export const calcPh = (h: number): number => -Math.log10(h);\n", "utf8");
  const pyBytes = Buffer.from("def nitrogen_fix(n2: float) -> float:\n    return n2 * 2.0\n", "utf8");
  const mdBytes = Buffer.from("# Lab Notes\n- Measured soil pH at 6.5\n", "utf8");
  const jsonBytes = Buffer.from('{"sample":"plot-a","ph":6.5}\n', "utf8");

  const uploadOne = async (bytes: Buffer, mime: string, name: string) => {
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type: mime }), name);
    return call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qFile}/file`, fd);
  };

  const up1 = await uploadOne(pdfBytes, "application/pdf", "my-diagram.pdf");
  check(
    "upload 1st file (PDF) -> 200 with files.length === 1",
    up1.status === 200 && up1.json.data.answer.files?.length === 1 && up1.json.data.answer.files[0].fileName === "my-diagram.pdf",
    up1.json,
  );
  const up2 = await uploadOne(tsBytes, "text/plain", "solution.ts");
  const up3 = await uploadOne(pyBytes, "text/plain", "helper.py");
  const up4 = await uploadOne(mdBytes, "text/markdown", "notes.md");
  const up5 = await uploadOne(jsonBytes, "application/json", "config.json");
  check(
    "upload up to 5 files (PDF + .ts + .py + .md + .json) -> 200 with files.length === 5",
    up2.status === 200 && up3.status === 200 && up4.status === 200 && up5.status === 200 && up5.json.data.answer.files?.length === 5,
    up5.json,
  );
  const up6 = await uploadOne(Buffer.from("console.log('too many');\n", "utf8"), "text/plain", "sixth.js");
  check(
    "uploading 6th file on same question -> 409 ANSWER_FILE_LIMIT",
    up6.status === 409 && up6.json?.error?.code === "ANSWER_FILE_LIMIT",
    up6.json,
  );

  const file1Id = up5.json.data.answer.files[0].id as string;
  const file2Id = up5.json.data.answer.files[1].id as string;
  const file5Id = up5.json.data.answer.files[4].id as string;

  // Stream PDF and .ts code file back by fileId as owner; refuse carol (another participant!)
  const pdfFilePath = `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/answers/${qFile}/files/${file1Id}`;
  const tsFilePath = `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/answers/${qFile}/files/${file2Id}`;
  const ownerFetchPdf = await fetch(API + pdfFilePath, { headers: { cookie: owner.cookie } });
  const ownerPdfBuf = Buffer.from(await ownerFetchPdf.arrayBuffer());
  check("owner streams Bob's 1st file (PDF) by fileId byte-for-byte", ownerFetchPdf.status === 200 && ownerPdfBuf.equals(pdfBytes));

  const ownerFetchTs = await fetch(API + tsFilePath, { headers: { cookie: owner.cookie } });
  const ownerTsBuf = Buffer.from(await ownerFetchTs.arrayBuffer());
  check(
    "owner streams Bob's 2nd file (.ts) with attachment + nosniff",
    ownerFetchTs.status === 200 &&
      ownerTsBuf.equals(tsBytes) &&
      (ownerFetchTs.headers.get("content-disposition") ?? "").includes("attachment") &&
      ownerFetchTs.headers.get("x-content-type-options") === "nosniff",
  );

  const carolFetchFile = await fetch(API + pdfFilePath, { headers: { cookie: carol.cookie } });
  check("another participant cannot fetch Bob's answer file -> 404", carolFetchFile.status === 404);

  // Delete 5th file (config.json) -> 4 files left, Cloudinary trash trigger enqueues its public_id
  const pubIdBeforeDel = await pool.query<{ file_public_id: string }>(
    `SELECT file_public_id FROM learn_homework_answer_files WHERE id = $1`,
    [file5Id],
  );
  const deletedPublicId = pubIdBeforeDel.rows[0]?.file_public_id ?? "";
  const delFileRes = await call(bob, "DELETE", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qFile}/files/${file5Id}`);
  const trashRes = await pool.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM learn_file_trash WHERE public_id = $1`,
    [deletedPublicId],
  );
  check(
    "delete 1 attached file -> 200 (4 files left) & Cloudinary trash queued",
    delFileRes.status === 200 &&
      delFileRes.json.data.answer.files?.length === 4 &&
      deletedPublicId !== "" &&
      Number(trashRes.rows[0]?.cnt ?? "0") >= 1,
    { del: delFileRes.json, trashCnt: trashRes.rows[0]?.cnt },
  );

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
    "Bob cannot edit answers or delete files after submit -> 409",
    (await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qShort}`, { answerText: "changed" })).status === 409 &&
      (await call(bob, "DELETE", `/learn/classes/${classId}/homeworks/${hwId}/answers/${qFile}/files/${file1Id}`)).status === 409,
  );

  // Owner sees pre-calculated MCQ scores (5 + 6) AND all 4 uploaded files on submitted work
  const ownerViewSub = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}`);
  const singleAns = ownerViewSub.json?.data?.submission?.answers?.find((a: any) => a.questionId === qSingle);
  const multiAns = ownerViewSub.json?.data?.submission?.answers?.find((a: any) => a.questionId === qMulti);
  const fileAns = ownerViewSub.json?.data?.submission?.answers?.find((a: any) => a.questionId === qFile);
  check(
    "owner sees auto-scored single & multi MCQ points (5 and 6) plus 4 attached files",
    ownerViewSub.status === 200 && singleAns?.pointsAwarded === 5 && multiAns?.pointsAwarded === 6 && fileAns?.files?.length === 4,
    { singleAns, multiAns, fileAns },
  );

  // -------------------------------------------------------------------------
  // 3. Manual grading (private staged `graded`), explicit release, 6/5-tab workspace & multi-round appeals
  // -------------------------------------------------------------------------
  console.log("\n3. Manual grading (private), release, workspace tabs & multi-round appeals");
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
    "owner grades submission -> private status=graded, totalScore 27/30",
    gradedRes.status === 200 &&
      gradedRes.json.data.submission.status === "graded" &&
      gradedRes.json.data.submission.totalScore === 27 &&
      gradedRes.json.data.submission.maxScore === 30,
    gradedRes.json,
  );

  // Strict privacy BEFORE release: Bob sees submitted, null score, hidden answers, zero LEARN_HOMEWORK_GRADED notice
  const bobNotifsBeforeRelease = await call(bob, "GET", "/notifications");
  check(
    "Bob gets NO LEARN_HOMEWORK_GRADED notice before release",
    !bobNotifsBeforeRelease.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"),
  );
  const bobBeforeRelease = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`);
  check(
    "before release, Bob sees masked status=submitted, null totalScore, hidden correctOptionIndices",
    bobBeforeRelease.status === 200 &&
      bobBeforeRelease.json.data.homework.mySubmissionDetail.status === "submitted" &&
      bobBeforeRelease.json.data.homework.mySubmissionDetail.totalScore === null &&
      bobBeforeRelease.json.data.homework.questions[0].correctOptionIndices === null,
    bobBeforeRelease.json?.data?.homework?.mySubmissionDetail,
  );

  // Workspace tabs check BEFORE release
  const ownerWsPre = await call(owner, "GET", `/learn/classes/${classId}/homeworks/workspace`);
  const bobWsPre = await call(bob, "GET", `/learn/classes/${classId}/homeworks/workspace`);
  check(
    "Teacher workspace puts Bob in graded; Student workspace masks Bob in submitted",
    ownerWsPre.status === 200 &&
      ownerWsPre.json.data.workspace.role === "owner" &&
      ownerWsPre.json.data.workspace.graded.some((s: any) => s.id === bobSubId) &&
      bobWsPre.status === 200 &&
      bobWsPre.json.data.workspace.role === "participant" &&
      bobWsPre.json.data.workspace.submitted.some((s: any) => s.id === bobSubId) &&
      bobWsPre.json.data.workspace.graded.length === 0,
  );

  // Teacher releases Bob's grade WITHOUT specifying canAppeal -> defaults to canAppeal=false (final)
  const releaseRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/release`, {});
  check(
    "owner releases grade with default canAppeal -> status=released, canAppeal=false",
    releaseRes.status === 200 &&
      releaseRes.json.data.submission.status === "released" &&
      releaseRes.json.data.submission.canAppeal === false,
    releaseRes.json,
  );
  check(
    "default-released grade rejects appeal until teacher enables it -> 409 APPEALS_CLOSED",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, { message: "Early appeal" })).json?.error?.code === "APPEALS_CLOSED",
  );
  check(
    "participant cannot bulk-toggle appeal access -> 403",
    (await call(bob, "PATCH", `/learn/classes/${classId}/homeworks/appeal-access`, { canAppeal: true })).status === 403,
  );
  const bulkOpenClass = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/appeal-access`, { canAppeal: true });
  const bulkOpenIdempotent = await call(owner, "PATCH", `/learn/classes/${classId}/homeworks/appeal-access`, { canAppeal: true });
  check(
    "owner bulk-opens appeals across class -> updatedCount=1, idempotent repeat=0",
    bulkOpenClass.status === 200 &&
      bulkOpenClass.json.data.updatedCount === 1 &&
      bulkOpenIdempotent.status === 200 &&
      bulkOpenIdempotent.json.data.updatedCount === 0,
    { bulkOpenClass: bulkOpenClass.json, bulkOpenIdempotent: bulkOpenIdempotent.json },
  );
  const bobNotifsGraded = await call(bob, "GET", "/notifications");
  check("Bob received LEARN_HOMEWORK_GRADED notice on release", bobNotifsGraded.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"));

  const bobAfterRelease = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${hwId}`);
  check(
    "after release, Bob sees correctOptionIndices & totalScore 27",
    bobAfterRelease.status === 200 &&
      bobAfterRelease.json.data.homework.questions[0].correctOptionIndices?.[0] === 0 &&
      bobAfterRelease.json.data.homework.mySubmissionDetail.totalScore === 27,
  );

  // Appeal Round 1 -> approve -> returns to Ungraded (teacher) & Submitted (student, removed from Graded & Appeals!)
  const appealRes = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, {
    message: "Please review Q4 — I mentioned nitrogen restoration which covers legumes.",
  });
  check("Bob appeals released grade -> status appealed", appealRes.status === 200 && appealRes.json.data.submission.status === "appealed");
  const bobWsPending = await call(bob, "GET", `/learn/classes/${classId}/homeworks/workspace`);
  check("pending appeal appears in Student Appeals tab", bobWsPending.json.data.workspace.appeals.length === 1);
  check(
    "second appeal while open -> 409 ALREADY_APPEALED",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, { message: "Another appeal" })).json?.error?.code === "ALREADY_APPEALED",
  );
  const ownerNotifsAppeal = await call(owner, "GET", "/notifications");
  check("owner received LEARN_HOMEWORK_APPEALED notice", ownerNotifsAppeal.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_APPEALED"));

  const approveAppealRes = await call(
    owner,
    "POST",
    `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/appeal-decision`,
    {
      decision: "approved",
      teacherComment: "Fair point, sending back to re-grade Q4.",
    },
  );
  check(
    "owner approves appeal -> moves to submitted with appealRegradePending=true",
    approveAppealRes.status === 200 &&
      approveAppealRes.json.data.submission.status === "submitted" &&
      approveAppealRes.json.data.submission.appealRegradePending === true,
    approveAppealRes.json,
  );

  const bobWsApproved = await call(bob, "GET", `/learn/classes/${classId}/homeworks/workspace`);
  const ownerWsApproved = await call(owner, "GET", `/learn/classes/${classId}/homeworks/workspace`);
  check(
    "approved appeal appears in Teacher Ungraded & Student Submitted with appealRegradePending (empty Appeals & Graded)",
    ownerWsApproved.json.data.workspace.ungraded.some((s: any) => s.id === bobSubId && s.appealRegradePending === true) &&
      bobWsApproved.json.data.workspace.submitted.some((s: any) => s.id === bobSubId && s.appealRegradePending === true) &&
      bobWsApproved.json.data.workspace.appeals.length === 0 &&
      bobWsApproved.json.data.workspace.graded.length === 0,
  );

  // Re-grade (+1 on Q4 -> 28/30) and re-release with canAppeal=true so Round 2 re-appeal can be tested
  await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/grade`, {
    grades: [
      { questionId: qSingle, pointsAwarded: 5, feedback: "Spot on." },
      { questionId: qMulti, pointsAwarded: 6, feedback: "Both right." },
      { questionId: qShort, pointsAwarded: 4, feedback: "Correct." },
      { questionId: qLong, pointsAwarded: 9, feedback: "Good point on nitrogen." },
      { questionId: qFile, pointsAwarded: 4, feedback: "Clear diagram." },
    ],
    overallFeedback: "Updated after appeal.",
  });
  const reReleaseRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/release`, {
    canAppeal: true,
  });
  check(
    "re-release after appeal -> status=released, totalScore=28, appeal history records 27 -> 28",
    reReleaseRes.status === 200 &&
      reReleaseRes.json.data.submission.status === "released" &&
      reReleaseRes.json.data.submission.totalScore === 28 &&
      reReleaseRes.json.data.submission.appeals[0]?.previousScore === 27 &&
      reReleaseRes.json.data.submission.appeals[0]?.newScore === 28,
    reReleaseRes.json,
  );

  // Appeal Round 2 -> reject & permanently close appeals
  const reAppealRes = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, {
    message: "Can I get 10/10 on Q4 too?",
  });
  check("Bob submits Round 2 re-appeal -> 200 appealed", reAppealRes.status === 200 && reAppealRes.json.data.submission.status === "appealed");

  const rejectAppealRes = await call(
    owner,
    "POST",
    `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/appeal-decision`,
    {
      decision: "rejected",
      teacherComment: "9/10 is final; legumes still needed explicit mention.",
      allowReappeal: false,
    },
  );
  check(
    "owner rejects Round 2 with allowReappeal=false -> released, canAppeal=false",
    rejectAppealRes.status === 200 &&
      rejectAppealRes.json.data.submission.status === "released" &&
      rejectAppealRes.json.data.submission.canAppeal === false &&
      rejectAppealRes.json.data.submission.appeals.length === 2,
    rejectAppealRes.json,
  );
  const bobNotifsResolved = await call(bob, "GET", "/notifications");
  check("Bob received LEARN_HOMEWORK_APPEAL_RESOLVED notice", bobNotifsResolved.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_APPEAL_RESOLVED"));
  check(
    "cannot appeal again once closed -> 409 APPEALS_CLOSED",
    (await call(bob, "POST", `/learn/classes/${classId}/homeworks/${hwId}/appeal`, { message: "Try again" })).json?.error?.code === "APPEALS_CLOSED",
  );

  // Live appeal-access toggle on Released tab (single + per-homework bulk + class-wide bulk)
  const reopenAccess = await call(
    owner,
    "PATCH",
    `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/appeal-access`,
    { canAppeal: true },
  );
  const closeAccess = await call(
    owner,
    "PATCH",
    `/learn/classes/${classId}/homeworks/${hwId}/submissions/${bobSubId}/appeal-access`,
    { canAppeal: false },
  );
  const bulkOpenHw = await call(
    owner,
    "PATCH",
    `/learn/classes/${classId}/homeworks/${hwId}/appeal-access`,
    { canAppeal: true },
  );
  const bulkCloseClass = await call(
    owner,
    "PATCH",
    `/learn/classes/${classId}/homeworks/appeal-access`,
    { canAppeal: false },
  );
  check(
    "owner can live-toggle appeal access (single, per-homework bulk, and class-wide bulk)",
    reopenAccess.status === 200 &&
      reopenAccess.json.data.submission.canAppeal === true &&
      closeAccess.status === 200 &&
      closeAccess.json.data.submission.canAppeal === false &&
      bulkOpenHw.status === 200 &&
      bulkOpenHw.json.data.updatedCount === 1 &&
      bulkCloseClass.status === 200 &&
      bulkCloseClass.json.data.updatedCount === 1,
    { bulkOpenHw: bulkOpenHw.json, bulkCloseClass: bulkCloseClass.json },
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
