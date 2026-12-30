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
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmaig%' AND username <> 'feadmaigowner'`);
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
        maxFiles: 2,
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
  check(
    "grade-all without marking scheme -> 422 NO_MARKING_SCHEME",
    noKeyBatch.status === 422 && noKeyBatch.json?.error?.code === "NO_MARKING_SCHEME",
    noKeyBatch.json,
  );

  // Save owner's Gemini and Claude test keys
  const saveGem = await call(owner, "PUT", "/learn/ai/keys/gemini", { key: "test-gemini-key-1234" });
  const saveCla = await call(owner, "PUT", "/learn/ai/keys/claude", { key: "test-claude-key-5678" });
  check("owner saves Gemini & Claude keys", saveGem.status === 200 && saveCla.status === 200);

  // Even WITH AI keys saved, AI grade-all MUST refuse when there is no marking scheme!
  const noSchemeBatch = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/grade-all`, {});
  check(
    "grade-all WITH AI key but NO marking scheme -> 422 NO_MARKING_SCHEME",
    noSchemeBatch.status === 422 && noSchemeBatch.json?.error?.code === "NO_MARKING_SCHEME",
    noSchemeBatch.json,
  );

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

  // Deprecated homework contextDocumentIds is rejected by strict schema (only marking scheme files are used)
  const badCtx = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    contextDocumentIds: [classDocId],
  });
  check("deprecated contextDocumentIds rejected -> 400", badCtx.status === 400);

  // Saving gradingCriteria on MCQ is silently stripped to "" (MCQs are auto-graded)
  const mcqRubricSave = await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${homeworkId}/answer-sheet`, {
    rubrics: [{ questionId: qMcq, modelAnswer: "Why options 1 & 3 are right", gradingCriteria: "Should be ignored" }],
  });
  check(
    "MCQ gradingCriteria is always stripped on backend save",
    mcqRubricSave.status === 200 &&
      mcqRubricSave.json.data.homework.questions[0].modelAnswer === "Why options 1 & 3 are right" &&
      mcqRubricSave.json.data.homework.questions[0].gradingCriteria === "",
    mcqRubricSave.json?.data?.homework?.questions?.[0],
  );

  // -------------------------------------------------------------------------
  // 2b. AI Extract Questions from uploaded PDF (draft-only, BYOK, scanned guard)
  // -------------------------------------------------------------------------
  console.log("\n2b. AI Extract Questions from file (draft-only)");
  const bobExtractForm = new FormData();
  bobExtractForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "exam.pdf");
  const bobExtract = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`, bobExtractForm);
  check("participant extract-questions -> 403", bobExtract.status === 403);

  const pngExtractForm = new FormData();
  pngExtractForm.append("file", new Blob([TINY_PNG], { type: "image/png" }), "pic.png");
  const pngExtract = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`, pngExtractForm);
  check("unsupported PNG to extract-questions -> 415", pngExtract.status === 415);

  const emptyPdfExtractForm = new FormData();
  emptyPdfExtractForm.append("file", new Blob([EMPTY_PDF], { type: "application/pdf" }), "scanned.pdf");
  const emptyPdfExtract = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`, emptyPdfExtractForm);
  check(
    "scanned/empty PDF to extract-questions -> 422 UNREADABLE_FILE",
    emptyPdfExtract.status === 422 && emptyPdfExtract.json?.error?.code === "UNREADABLE_FILE",
    emptyPdfExtract.json,
  );

  const noQsForm = new FormData();
  noQsForm.append("file", new Blob([Buffer.from("[empty_questions] Just a cover sheet.", "utf8")], { type: "text/plain" }), "cover.txt");
  const noQsRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`, noQsForm);
  check(
    "document with no questions -> 422 NO_QUESTIONS_FOUND",
    noQsRes.status === 422 && noQsRes.json?.error?.code === "NO_QUESTIONS_FOUND",
    noQsRes.json,
  );

  const pdfExtractForm = new FormData();
  pdfExtractForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "js-ts-exam.pdf");
  pdfExtractForm.append("provider", "gemini");
  const pdfExtract = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`, pdfExtractForm);
  const extracted = pdfExtract.json?.data?.extracted;
  check(
    "owner extracts structured questions (mcq single/multi, short, long, file maxFiles=2) + HTML instructions + timeLimitMinutes from PDF -> 200",
    pdfExtract.status === 200 &&
      extracted?.provider === "gemini" &&
      typeof extracted?.instructions === "string" &&
      extracted.instructions.includes("<p>") &&
      extracted?.timeLimitMinutes === 90 &&
      extracted?.questions?.length === 5 &&
      extracted.questions[0]?.kind === "mcq" &&
      extracted.questions[0]?.allowMultiple === false &&
      extracted.questions[1]?.kind === "mcq" &&
      extracted.questions[1]?.allowMultiple === true &&
      extracted.questions[4]?.kind === "file" &&
      extracted.questions[4]?.maxFiles === 2,
    pdfExtract.json,
  );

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
    "owner AI suggest (Gemini) returns rubrics for all 4 questions using marking scheme file (not class shelf docs)",
    suggestGem.status === 200 &&
      suggestGem.json.data.suggestion.provider === "gemini" &&
      suggestGem.json.data.suggestion.rubrics.length === 4 &&
      suggestGem.json.data.suggestion.gradingNotes.includes("marking-scheme.txt") &&
      !suggestGem.json.data.suggestion.gradingNotes.includes("soil-and-light"),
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

  const extractAfterPublishForm = new FormData();
  extractAfterPublishForm.append("file", new Blob([readFileSync(`${FIXTURES}/soil-and-light.pdf`)], { type: "application/pdf" }), "late.pdf");
  const extractAfterPublish = await call(
    owner,
    "POST",
    `/learn/classes/${classId}/homeworks/${homeworkId}/ai/extract-questions`,
    extractAfterPublishForm,
  );
  check(
    "extract-questions on published homework -> 409 HOMEWORK_QUESTIONS_LOCKED",
    extractAfterPublish.status === 409 && extractAfterPublish.json?.error?.code === "HOMEWORK_QUESTIONS_LOCKED",
    extractAfterPublish.json,
  );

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
    "participant homework detail hides gradingNotes, referenceFiles, modelAnswer, gradingCriteria",
    bobHwBefore.status === 200 &&
      bobHwBefore.json.data.homework.gradingNotes === "" &&
      bobHwBefore.json.data.homework.referenceFiles.length === 0 &&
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
  const bobCodeForm = new FormData();
  bobCodeForm.append("file", new Blob([Buffer.from("export function fixNitrogen(n: number) { return n * 2; }\n", "utf8")], { type: "text/plain" }), "solution.ts");
  const bobFileRes2 = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, bobCodeForm);
  check(
    "Bob uploads 2 readable files (PDF + .ts code) -> 200 with files.length === 2",
    bobFileRes.status === 200 && bobFileRes2.status === 200 && bobFileRes2.json.data.answer.files?.length === 2,
    bobFileRes2.json,
  );
  const bobOverLimitForm = new FormData();
  bobOverLimitForm.append("file", new Blob([Buffer.from("console.log('3rd');\n", "utf8")], { type: "text/plain" }), "third.js");
  const bobFileRes3 = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, bobOverLimitForm);
  check(
    "Bob uploading 3rd file on maxFiles=2 question -> 409 ANSWER_FILE_LIMIT",
    bobFileRes3.status === 409 && bobFileRes3.json?.error?.code === "ANSWER_FILE_LIMIT",
    bobFileRes3.json,
  );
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
  const davePyForm = new FormData();
  davePyForm.append("file", new Blob([Buffer.from("def rotate_crops(crops):\n    return crops[1:] + crops[:1]\n", "utf8")], { type: "text/plain" }), "helper.py");
  const daveFileRes2 = await call(dave, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qFile}/file`, davePyForm);
  check(
    "Dave uploads mixed image + .py code files -> 200 with files.length === 2",
    daveFileRes.status === 200 && daveFileRes2.status === 200 && daveFileRes2.json.data.answer.files?.length === 2,
    daveFileRes2.json,
  );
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

  // Approve All AI Drafts -> moves Bob & Dave to private `graded` (2), skips Carol (1 needsReview)!
  const approveAll = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/ai/approve-all`);
  check(
    "approve-all moves Bob & Dave (2) to private graded and skips Carol needing review (1)",
    approveAll.status === 200 &&
      approveAll.json.data.approvedCount === 2 &&
      approveAll.json.data.skippedNeedsReviewCount === 1,
    approveAll.json,
  );

  const bobAfterApprove = await call(owner, "GET", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}`);
  check(
    "Bob is now privately graded (12/14) and aiDraft is cleared",
    bobAfterApprove.status === 200 &&
      bobAfterApprove.json.data.submission.status === "graded" &&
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

  // Before release: Bob still has NO LEARN_HOMEWORK_GRADED notice
  const bobNoticesBefore = await call(bob, "GET", "/notifications");
  check(
    "Bob has NO LEARN_HOMEWORK_GRADED notice while privately graded",
    !bobNoticesBefore.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"),
  );

  // Release All graded -> releases Bob & Dave (2) and notifies them (not Carol!)
  const releaseAllRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/release-all`, {
    canAppeal: true,
  });
  check(
    "release-all releases Bob & Dave (2) to students",
    releaseAllRes.status === 200 && releaseAllRes.json.data.releasedCount === 2,
    releaseAllRes.json,
  );

  // Bell notifications sent to Bob & Dave (not Carol)
  const bobNotices = await call(bob, "GET", "/notifications");
  const carolNotices = await call(carol, "GET", "/notifications");
  check(
    "Bob got LEARN_HOMEWORK_GRADED bell notice on release; Carol did not yet",
    bobNotices.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED") &&
      !carolNotices.json.data.some((n: any) => n.type === "LEARN_HOMEWORK_GRADED"),
  );

  // Owner manually grades Carol (overriding file score to 4) -> private graded -> release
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
    "manual grade on Carol clears aiDraft & moves to private graded (11/14)",
    manualCarol.status === 200 &&
      manualCarol.json.data.submission.status === "graded" &&
      manualCarol.json.data.submission.totalScore === 11 &&
      manualCarol.json.data.submission.aiDraft === null,
  );
  const releaseCarol = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${carolSubId}/release`, {
    canAppeal: true,
  });
  check("owner releases Carol's grade -> released", releaseCarol.status === 200 && releaseCarol.json.data.submission.status === "released");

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

  const approveAppeal = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/appeal-decision`, {
    decision: "approved",
    teacherComment: "Added 1 point for mentioning rotation cycle.",
  });
  const regradeBob = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/grade`, {
    grades: [
      { questionId: qMcq, pointsAwarded: 2, feedback: "" },
      { questionId: qShort, pointsAwarded: 3, feedback: "" },
      { questionId: qLong, pointsAwarded: 3, feedback: "Bumped from 2 to 3." },
      { questionId: qFile, pointsAwarded: 5, feedback: "" },
    ],
    overallFeedback: "Re-graded after appeal.",
  });
  const releaseBobAfterAppeal = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${homeworkId}/submissions/${bobSubId}/release`, {
    canAppeal: false,
  });
  check(
    "owner approves appeal, re-grades manually & releases -> 200 (13/14)",
    approveAppeal.status === 200 &&
      regradeBob.status === 200 &&
      releaseBobAfterAppeal.status === 200 &&
      releaseBobAfterAppeal.json.data.submission.totalScore === 13,
    releaseBobAfterAppeal.json,
  );

  // -------------------------------------------------------------------------
  // 8b. Decimal scores (up to 2 decimal places) & partial-credit AI grading
  // -------------------------------------------------------------------------
  console.log("\n8b. Decimal scores (numeric(7,2)) & partial-credit AI grading");
  const badDecHw = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Bad 3-decimal points",
    questions: [{ kind: "short", prompt: "Test?", points: 1.234 }],
  });
  check("creating question with 3 decimal places (1.234) -> 400", badDecHw.status === 400, badDecHw.json);

  const decHwRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks`, {
    title: "Decimal Partial Credit Quiz",
    questions: [
      { kind: "short", prompt: "Explain let vs const.", points: 1.5 },
      { kind: "long", prompt: "Explain async/await.", points: 3.5 },
    ],
  });
  check(
    "create homework with decimal points (1.5 + 3.5 = 5 pts) -> 201",
    decHwRes.status === 201 && decHwRes.json.data.homework.maxScore === 5,
    decHwRes.json,
  );
  const decHwId = decHwRes.json.data.homework.id as string;
  const decQ1 = decHwRes.json.data.homework.questions[0].id as string;
  const decQ2 = decHwRes.json.data.homework.questions[1].id as string;

  await call(owner, "PUT", `/learn/classes/${classId}/homeworks/${decHwId}/answer-sheet`, {
    gradingNotes: "Award partial credit in 0.5 or 0.25 steps.",
  });
  await call(owner, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/publish`, {});
  await call(bob, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/start`, {});
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${decHwId}/answers/${decQ1}`, {
    answerText: "Brief answer [partial_half]",
  });
  await call(bob, "PUT", `/learn/classes/${classId}/homeworks/${decHwId}/answers/${decQ2}`, {
    answerText: "Minimal answer [partial_quarter]",
  });
  const decSubRes = await call(bob, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/submit`, {});
  const decSubId = decSubRes.json.data.submission.id as string;

  const decAiRes = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/submissions/${decSubId}/ai-grade`, {
    provider: "gemini",
  });
  const decAiSub = decAiRes.json?.data?.submission;
  check(
    "AI grades partial answers with 2-decimal precision (0.75 + 0.88 = 1.63 / 5)",
    decAiRes.status === 200 &&
      decAiSub?.aiDraft?.totalScore === 1.63 &&
      decAiSub?.answers?.find((a: any) => a.questionId === decQ1)?.aiDraft?.pointsAwarded === 0.75 &&
      decAiSub?.answers?.find((a: any) => a.questionId === decQ2)?.aiDraft?.pointsAwarded === 0.88,
    decAiRes.json,
  );

  const badDecGrade = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/submissions/${decSubId}/grade`, {
    grades: [
      { questionId: decQ1, pointsAwarded: 0.555, feedback: "" },
      { questionId: decQ2, pointsAwarded: 3.25, feedback: "" },
    ],
    overallFeedback: "",
  });
  check("grading with 3 decimal places (0.555) -> 400", badDecGrade.status === 400, badDecGrade.json);

  const manualDecGrade = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/submissions/${decSubId}/grade`, {
    grades: [
      { questionId: decQ1, pointsAwarded: 0.5, feedback: "Half credit." },
      { questionId: decQ2, pointsAwarded: 3.25, feedback: "Strong with tiny omission." },
    ],
    overallFeedback: "Good partial credit work.",
  });
  const releaseDec = await call(owner, "POST", `/learn/classes/${classId}/homeworks/${decHwId}/submissions/${decSubId}/release`, {
    canAppeal: true,
  });
  const bobDecView = await call(bob, "GET", `/learn/classes/${classId}/homeworks/${decHwId}`);
  check(
    "manual 2-decimal grade (0.5 + 3.25 = 3.75 / 5) saves, releases, and renders cleanly for student",
    manualDecGrade.status === 200 &&
      manualDecGrade.json.data.submission.totalScore === 3.75 &&
      releaseDec.status === 200 &&
      bobDecView.json.data.homework.mySubmissionDetail.totalScore === 3.75 &&
      bobDecView.json.data.homework.mySubmissionDetail.maxScore === 5,
    { manual: manualDecGrade.json, bob: bobDecView.json?.data?.homework?.mySubmissionDetail },
  );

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
