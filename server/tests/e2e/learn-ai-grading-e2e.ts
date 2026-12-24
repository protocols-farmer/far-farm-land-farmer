// Learn AI Grading end-to-end (phase 5): BYOK guard, class shelf context docs + private
// teacher-only reference files, AI Suggest Answer Sheet (Gemini + Claude, works on draft
// and published without touching immutable questions), AI Grade single submission (MCQ lock,
// short/long, readable PDF, PNG image, unreadable scanned PDF -> needsReview), batch
// AI Grade All, Approve All AI Drafts (auto-skipping needsReview + sending bell notices),
// showModelAnswersAfterGrading privacy toggle, and manual-only appeals.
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

// Valid minimal 1x1 PNG image (67 bytes)
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
// PDF header with no extractable text (simulates a scanned/unreadable PDF)
const EMPTY_PDF = Buffer.from("%PDF-1.4\n%%EOF\n", "latin1");

const NAMES = ["feadmaigowner", "feadmaigbob", "feadmaigcarol", "feadmaigdave", "feadmaigeve"];
const redis = new Redis(REDIS_URL);

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmaig%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmaig%'`);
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
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), now(), 'user')`,
      [`${name}@example.com`, name, name, hash],
    );
  }

  const owner = await login("feadmaigowner");
  const bob = await login("feadmaigbob");
  const carol = await login("feadmaigcarol");
  const dave = await login("feadmaigdave");
  const eve = await login("feadmaigeve");

  // Setup class + students + personal doc + class shelf doc
  const clsRes = await call(owner, "POST", "/learn/classes", { name: "AI Grading Class" });
  const classId = clsRes.json.data.class.id as string;
  const joinToken = clsRes.json.data.class.joinToken as string;
  await call(bob, "POST", `/learn/classes/join/${joinToken}`);
  await call(carol, "POST", `/learn/classes/join/${joinToken}`);
  await call(dave, "POST", `/learn/classes/join/${joinToken}`);

  const shelfRes = await call(owner, "POST", "/learn/shelves", { name: "Personal Shelf" });
  const personalShelfId = shelfRes.json.data.shelf.id as string;
  const personalNoteRes = await call(owner, "POST", `/learn/shelves/${personalShelfId}/notes`, {
    title: "Private Personal Note",
    html: "<p>Only in personal shelf</p>",
  });
  const personalDocId = personalNoteRes.json.data.document.id as string;

  const classDocForm = new FormData();
  classDocForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "soil-and-light.pdf");
  const classDocRes = await call(owner, "POST", `/learn/classes/${classId}/documents`, classDocForm);
  const classDocId = classDocRes.json.data.document.id as string;

  // Create draft homework with all 4 question types
  const hwRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Compost & Soil Lab",
    instructions: "Answer carefully using the class materials.",
    questions: [
      {
        kind: "mcq",
        prompt: "Which practices enrich soil organic matter?",
        points: 2,
        options: ["Adding compost", "Removing topsoil", "Cover cropping"],
        allowMultiple: true,
        correctOptionIndices: [0, 2],
      },
      {
        kind: "short",
        prompt: "Define nitrogen fixation in one sentence.",
        points: 3,
      },
      {
        kind: "long",
        prompt: "Explain how crop rotation prevents pest buildup.",
        points: 4,
      },
      {
        kind: "file",
        prompt: "Upload your soil report (PDF or photo).",
        points: 5,
      },
    ],
  });
  check("create homework -> 201", hwRes.status === 201);
  const homeworkId = hwRes.json.data.homework.id as string;
  const questions = hwRes.json.data.homework.questions as any[];
  const qMcq = questions[0].id as string;
  const qShort = questions[1].id as string;
  const qLong = questions[2].id as string;
  const qFile = questions[3].id as string;

  // -------------------------------------------------------------------------
  // 1. BYOK key guard before saving keys
  // -------------------------------------------------------------------------
  console.log("\n1. BYOK key guard");
  const noKeySuggest = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/suggest-answer-sheet`, {});
  check("suggest without AI key -> 409 AI_NO_KEY", noKeySuggest.status === 409 && noKeySuggest.json?.error?.code === "AI_NO_KEY", noKeySuggest.json);
  const noKeyBatch = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/grade-all`, {});
  check("grade-all without AI key -> 409 AI_NO_KEY", noKeyBatch.status === 409 && noKeyBatch.json?.error?.code === "AI_NO_KEY");

  // Save owner's Gemini and Claude test keys
  const saveGem = await call(owner, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-key-1234" });
  const saveCla = await call(owner, "PUT", "/learn/ai/keys/claude", { key: "test-claude-key-5678" });
  check("owner saves Gemini & Claude keys", saveGem.status === 200 && saveCla.status === 200);

  // -------------------------------------------------------------------------
  // 2. Private reference files & class shelf context documents
  // -------------------------------------------------------------------------
  console.log("\n2. Private grading reference files & class shelf context docs");
  const refForm1 = new FormData();
  refForm1.append("file", new Blob([readFileSync(`${FIXTURES}/market-notes.txt`)], { type: "text/plain" }), "marking-scheme.txt");
  const bobRefAttempt = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files`, refForm1);
  check("participant upload reference file -> 403", bobRefAttempt.status === 403);

  const badRefForm = new FormData();
  badRefForm.append("file", new Blob([TINY_PNG], { type: "image/png" }), "photo.png");
  const badRefRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files`, badRefForm);
  check("unsupported PNG as reference file -> 415", badRefRes.status === 415);

  const refForm2 = new FormData();
  refForm2.append("file", new Blob([readFileSync(`${FIXTURES}/market-notes.txt`)], { type: "text/plain" }), "marking-scheme.txt");
  const refUp1 = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files`, refForm2);
  check("owner uploads TXT private reference file -> 201 with hasText", refUp1.status === 201 && refUp1.json.data.referenceFile.hasText === true, refUp1.json);
  const refFileId1 = refUp1.json.data.referenceFile.id as string;

  const refForm3 = new FormData();
  refForm3.append("file", new Blob([readFileSync(`${FIXTURES}/irrigation-plan.docx`)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "rubric-guide.docx");
  const refUp2 = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files`, refForm3);
  check("owner uploads DOCX private reference file -> 201 with hasText", refUp2.status === 201 && refUp2.json.data.referenceFile.hasText === true);
  const refFileId2 = refUp2.json.data.referenceFile.id as string;

  const ownerDl = await fetch(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId1}/file`, {
    headers: { cookie: owner.cookie },
  });
  check("owner downloads private reference file -> 200", ownerDl.status === 200);
  const bobDl = await fetch(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId1}/file`, {
    headers: { cookie: bob.cookie },
  });
  check("participant downloading private reference file -> 404", bobDl.status === 404);
  const eveDl = await fetch(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId1}/file`, {
    headers: { cookie: eve.cookie },
  });
  check("non-member downloading private reference file -> 404", eveDl.status === 404);

  // Reject attaching personal doc outside class shelf
  const badCtx = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    contextDocumentIds: [personalDocId],
  });
  check("attaching personal doc (not on class shelf) -> 400", badCtx.status === 400 && badCtx.json?.error?.code === "INVALID_REFERENCE_DOC");

  // Attach class shelf doc
  const goodCtx = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    contextDocumentIds: [classDocId],
  });
  check("attaching class shelf doc -> 200", goodCtx.status === 200 && goodCtx.json.data.homework.contextDocuments.length === 1);

  // -------------------------------------------------------------------------
  // 3. AI Suggest Answer Sheet (draft & published)
  // -------------------------------------------------------------------------
  console.log("\n3. AI Suggest Answer Sheet");
  const bobSuggest = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/suggest-answer-sheet`, {});
  check("participant suggest answer sheet -> 403", bobSuggest.status === 403);

  const suggestGem = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/suggest-answer-sheet`, {
    provider: "gemini",
  });
  check(
    "owner AI suggest (Gemini) returns rubrics for all 4 questions using private & class docs",
    suggestGem.status === 200 &&
      suggestGem.json.data.suggestion.provider === "gemini" &&
      suggestGem.json.data.suggestion.rubrics.length === 4 &&
      suggestGem.json.data.suggestion.gradingNotes.includes("marking-scheme.txt") &&
      suggestGem.json.data.suggestion.gradingNotes.includes("soil-and-light"),
    suggestGem.json,
  );

  const suggestClaude = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/suggest-answer-sheet`, {
    provider: "claude",
  });
  check(
    "owner AI suggest (Claude) returns rubrics with Claude provider",
    suggestClaude.status === 200 && suggestClaude.json.data.suggestion.provider === "claude",
  );

  // Publish homework FIRST, then verify saving answer sheet still works even though questions are immutable!
  const pubRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/publish`);
  check("publish homework -> 200", pubRes.status === 200);

  const saveSheetAfterPublish = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    showModelAnswersAfterGrading: false,
    gradingNotes: suggestGem.json.data.suggestion.gradingNotes,
    rubrics: suggestGem.json.data.suggestion.rubrics,
  });
  check(
    "saving answer sheet AFTER publish works (questions stay immutable)",
    saveSheetAfterPublish.status === 200 &&
      saveSheetAfterPublish.json.data.homework.questions[1].modelAnswer.includes("Suggested model answer"),
  );

  // Verify student cannot see private reference files, grading criteria, grading notes, or model answers before grading
  const bobHwBefore = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}`);
  check(
    "participant homework detail hides gradingNotes, referenceFiles, contextDocuments, modelAnswer, gradingCriteria",
    bobHwBefore.status === 200 &&
      bobHwBefore.json.data.homework.gradingNotes === "" &&
      bobHwBefore.json.data.homework.referenceFiles.length === 0 &&
      bobHwBefore.json.data.homework.contextDocuments.length === 0 &&
      bobHwBefore.json.data.homework.questions[1].modelAnswer === null &&
      bobHwBefore.json.data.homework.questions[1].gradingCriteria === null,
    bobHwBefore.json?.data?.homework,
  );

  // -------------------------------------------------------------------------
  // 4. Students submit (readable PDF, unreadable empty PDF, PNG image)
  // -------------------------------------------------------------------------
  console.log("\n4. Student submissions (PDF text, unreadable PDF, PNG image)");
  // Bob: correct MCQ (2/2), full short (3/3), partial long (2/4), readable PDF (5/5) -> expected AI draft 12/14
  const bobStart = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/start`);
  const bobSubId = bobStart.json.data.submission.id as string;
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qMcq}`, { selectedOptionIndices: [0, 2] });
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qShort}`, {
    answerText: "Bacteria convert atmospheric nitrogen into plant-usable ammonia.",
  });
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qLong}`, {
    answerText: "This is a partial explanation about rotating crops yearly.",
  });
  const bobPdfForm = new FormData();
  bobPdfForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "bob-report.pdf");
  const bobFileRes = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, bobPdfForm);
  check("Bob uploads readable PDF answer -> 200", bobFileRes.status === 200);
  await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submit`);

  // Carol: wrong MCQ (0/2), short (3/3), long (4/4), unreadable empty PDF (0/5, needsReview=true) -> expected 7/14, needsReview=true
  const carolStart = await call(carol, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/start`);
  const carolSubId = carolStart.json.data.submission.id as string;
  await call(carol, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qMcq}`, { selectedOptionIndices: [1] });
  await call(carol, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qShort}`, {
    answerText: "Nitrogen fixation turns N2 gas into usable soil compounds.",
  });
  await call(carol, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qLong}`, {
    answerText: "Changing crop families breaks host-specific pest life cycles.",
  });
  const carolPdfForm = new FormData();
  carolPdfForm.append("file", new Blob([EMPTY_PDF], { type: "application/pdf" }), "scanned-empty.pdf");
  const carolFileRes = await call(carol, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, carolPdfForm);
  check("Carol uploads empty/scanned PDF answer -> 200", carolFileRes.status === 200);
  await call(carol, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submit`);

  // Dave: correct MCQ (2/2), short (3/3), long (4/4), PNG image (5/5) -> expected 14/14, needsReview=false
  const daveStart = await call(dave, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/start`);
  const daveSubId = daveStart.json.data.submission.id as string;
  await call(dave, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qMcq}`, { selectedOptionIndices: [0, 2] });
  await call(dave, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qShort}`, {
    answerText: "Root nodule microbes fix nitrogen for legumes.",
  });
  await call(dave, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qLong}`, {
    answerText: "Rotating crops starves specialist pests and balances nutrients.",
  });
  const davePngForm = new FormData();
  davePngForm.append("file", new Blob([TINY_PNG], { type: "image/png" }), "handwritten.png");
  const daveFileRes = await call(dave, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, davePngForm);
  check("Dave uploads PNG image answer -> 200", daveFileRes.status === 200);
  await call(dave, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submit`);

  // -------------------------------------------------------------------------
  // 5. AI Grade single submission (drafts, not published; MCQ locked; image + unreadable PDF)
  // -------------------------------------------------------------------------
  console.log("\n5. AI Grade single submissions (review drafts)");
  const bobAiAttempt = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/ai-grade`, {});
  check("participant calling ai-grade -> 403", bobAiAttempt.status === 403);

  const gradeBob = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/ai-grade`, {
    provider: "gemini",
  });
  check(
    "AI grades Bob as draft (stays status=submitted, totalScore=12, needsReview=false)",
    gradeBob.status === 200 &&
      gradeBob.json.data.submission.status === "submitted" &&
      gradeBob.json.data.submission.aiDraft?.totalScore === 12 &&
      gradeBob.json.data.submission.aiDraft?.needsReview === false &&
      gradeBob.json.data.submission.aiDraft?.provider === "gemini",
    gradeBob.json?.data?.submission,
  );

  // Verify Bob cannot see aiDraft while still submitted
  const bobOwnSub = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}`);
  check(
    "student cannot see aiDraft or score before teacher approves",
    bobOwnSub.status === 200 &&
      bobOwnSub.json.data.submission.aiDraft === null &&
      bobOwnSub.json.data.submission.totalScore === null &&
      bobOwnSub.json.data.submission.answers.every((a: any) => a.aiDraft === null && a.pointsAwarded === null),
  );

  const gradeCarol = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${carolSubId}/ai-grade`, {
    provider: "claude",
  });
  const carolFileAns = gradeCarol.json?.data?.submission?.answers?.find((a: any) => a.questionId === qFile);
  const carolMcqAns = gradeCarol.json?.data?.submission?.answers?.find((a: any) => a.questionId === qMcq);
  check(
    "AI flags Carol's unreadable PDF with needsReview=true (0 pts) & locks wrong MCQ to 0",
    gradeCarol.status === 200 &&
      gradeCarol.json.data.submission.aiDraft?.needsReview === true &&
      gradeCarol.json.data.submission.aiDraft?.totalScore === 7 &&
      carolFileAns?.aiDraft?.needsReview === true &&
      carolFileAns?.aiDraft?.pointsAwarded === 0 &&
      carolMcqAns?.aiDraft?.pointsAwarded === 0,
    gradeCarol.json?.data?.submission,
  );

  // -------------------------------------------------------------------------
  // 6. Batch AI Grade All + Approve All AI Drafts
  // -------------------------------------------------------------------------
  console.log("\n6. Batch AI Grade All & Approve All AI Drafts");
  const batchNewOnly = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/grade-all`, {
    onlyWithoutDraft: true,
  });
  check(
    "grade-all (onlyWithoutDraft=true) grades Dave (1) and skips Bob & Carol (2)",
    batchNewOnly.status === 200 &&
      batchNewOnly.json.data.batch.gradedCount === 1 &&
      batchNewOnly.json.data.batch.skippedCount === 2 &&
      batchNewOnly.json.data.batch.failedCount === 0,
    batchNewOnly.json,
  );

  // Verify Dave's PNG image was actually passed to the AI
  const daveSub = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${daveSubId}`);
  const daveFileAns = daveSub.json.data.submission.answers.find((a: any) => a.questionId === qFile);
  check(
    "Dave's PNG image submission graded via image attachment (14/14, needsReview=false)",
    daveSub.json.data.submission.aiDraft?.totalScore === 14 &&
      daveSub.json.data.submission.aiDraft?.needsReview === false &&
      daveFileAns?.aiDraft?.feedback?.includes("1 image(s) sent"),
    daveSub.json?.data?.submission,
  );

  // Approve All AI Drafts -> should approve Bob & Dave (2), skip Carol (1 needsReview)!
  const approveAll = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/approve-all`);
  check(
    "approve-all publishes Bob & Dave (2) and skips Carol needing review (1)",
    approveAll.status === 200 &&
      approveAll.json.data.approvedCount === 2 &&
      approveAll.json.data.skippedNeedsReviewCount === 1,
    approveAll.json,
  );

  const bobAfterApprove = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}`);
  check(
    "Bob is now corrected (12/14) and aiDraft is cleared",
    bobAfterApprove.status === 200 &&
      bobAfterApprove.json.data.submission.status === "corrected" &&
      bobAfterApprove.json.data.submission.totalScore === 12 &&
      bobAfterApprove.json.data.submission.aiDraft === null,
  );

  const carolAfterApprove = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${carolSubId}`);
  check(
    "Carol stays submitted with aiDraft intact for manual review",
    carolAfterApprove.status === 200 &&
      carolAfterApprove.json.data.submission.status === "submitted" &&
      carolAfterApprove.json.data.submission.aiDraft?.needsReview === true,
  );

  // Bell notifications sent to Bob & Dave (not Carol)
  const bobNotices = await call(bob, "GET", "/notifications");
  const carolNotices = await call(carol, "GET", "/notifications");
  check(
    "Bob got LEARN_HOMEWORK_GRADED bell notice; Carol did not yet",
    bobNotices.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED") &&
      !carolNotices.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"),
  );

  // Owner manually grades Carol (overriding file score to 4) -> clears aiDraft & notifies Carol
  const manualCarol = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${carolSubId}/grade`, {
    grades: [
      { questionId: qMcq, pointsAwarded: 0, feedback: "Missed both correct choices." },
      { questionId: qShort, pointsAwarded: 3, feedback: "Good definition." },
      { questionId: qLong, pointsAwarded: 4, feedback: "Great explanation." },
      { questionId: qFile, pointsAwarded: 4, feedback: "Reviewed scanned PDF manually." },
    ],
    overallFeedback: "Solid work once scanned report was checked.",
  });
  check(
    "manual grade on Carol clears aiDraft & moves to corrected (11/14)",
    manualCarol.status === 200 &&
      manualCarol.json.data.submission.status === "corrected" &&
      manualCarol.json.data.submission.totalScore === 11 &&
      manualCarol.json.data.submission.aiDraft === null,
  );

  // -------------------------------------------------------------------------
  // 7. showModelAnswersAfterGrading toggle
  // -------------------------------------------------------------------------
  console.log("\n7. Model answer visibility toggle");
  const bobHidden = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}`);
  check(
    "with toggle OFF, graded Bob still sees modelAnswer=null",
    bobHidden.status === 200 && bobHidden.json.data.homework.questions[1].modelAnswer === null,
  );

  const toggleOn = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    showModelAnswersAfterGrading: true,
  });
  check("owner enables showModelAnswersAfterGrading -> 200", toggleOn.status === 200);

  const bobShown = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}`);
  check(
    "with toggle ON, graded Bob sees modelAnswer, but NEVER gradingCriteria or referenceFiles",
    bobShown.status === 200 &&
      typeof bobShown.json.data.homework.questions[1].modelAnswer === "string" &&
      bobShown.json.data.homework.questions[1].modelAnswer.includes("Suggested model answer") &&
      bobShown.json.data.homework.questions[1].gradingCriteria === null &&
      bobShown.json.data.homework.referenceFiles.length === 0,
  );

  // -------------------------------------------------------------------------
  // 8. Appeals stay 100% manual
  // -------------------------------------------------------------------------
  console.log("\n8. Appeals stay 100% human");
  const bobAppeal = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/appeal`, {
    message: "Could you re-check my long answer on crop rotation?",
  });
  check("Bob submits grade appeal -> 200", bobAppeal.status === 200);

  const aiOnAppeal = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/ai-grade`, {});
  check(
    "AI grading an appealed submission -> 409 NOT_GRADABLE",
    aiOnAppeal.status === 409 && aiOnAppeal.json?.error?.code === "NOT_GRADABLE",
  );

  const resolveAppeal = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/resolve-appeal`, {
    resolutionNote: "Added 1 point for mentioning rotation cycle.",
    grades: [{ questionId: qLong, pointsAwarded: 3, feedback: "Bumped from 2 to 3." }],
  });
  check("owner resolves appeal manually -> 200 (13/14)", resolveAppeal.status === 200 && resolveAppeal.json.data.submission.totalScore === 13);

  // -------------------------------------------------------------------------
  // 9. Reference file deletion & Cloudinary trash trigger
  // -------------------------------------------------------------------------
  console.log("\n9. Reference file deletion & cleanup");
  const bobDelRef = await call(bob, "DELETE", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId1}`);
  check("participant deleting reference file -> 403", bobDelRef.status === 403);

  const ownerDelRef = await call(owner, "DELETE", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId1}`);
  check("owner deletes reference file -> 200", ownerDelRef.status === 200);
  const delRef2 = await call(owner, "DELETE", `/learn/classes/${classId}/homeworks/${homeworkId}/reference-files/${refFileId2}`);
  check("owner deletes second reference file -> 200", delRef2.status === 200);

  const trashCheck = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM learn_file_trash`);
  check("reference file deletion queued Cloudinary trash", (trashCheck.rows[0]?.count ?? 0) >= 2);
  await runLearnCleanup();
  const afterCleanup = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM learn_file_trash`);
  check("runLearnCleanup empties learn_file_trash", (afterCleanup.rows[0]?.count ?? 0) === 0);

  console.log(`\nResult: ${passed}/${passed + failed} passed${failed > 0 ? ` (FAILED: ${failures.join(", ")})` : ""}`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await cleanupData();
  try {
    await runLearnCleanup();
  } catch {
    // ignore cleanup error on teardown
  }
  await redis.quit();
  await pool.end();
}
