// Browser test for Learn AI Grading (phase 5), clicking through end-to-end:
// owner sees BYOK prompt before saving a key, saves a Gemini key, opens Answer sheet tab,
// attaches a class shelf doc, uploads a private grading reference file, clicks AI suggest
// answer sheet, toggles "Show model answers to students after grading", saves answer sheet,
// runs "AI grade all submitted" across a clean PDF submission (Bob) and an unreadable PDF
// submission (Carol -> flagged Needs review), manually reviews & approves Carol, batch
// approves Bob via "Approve all AI drafts", verifies Bob sees the revealed Model answer
// (and never private grading files/criteria), and checks 390px phone layout with 0 errors.
// Client on :3055, API on :5055 (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055).
const ROOT = `${import.meta.dirname}/../..`;
const { readFileSync } = await import("node:fs");
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const FIXTURES = `${import.meta.dirname}/fixtures`;
const PASSWORD = "Fe-admin-test-2026!x";
const OWNER = "feadmaigba";
const BOB = "feadmaigbb";
const CAROL = "feadmaigbc";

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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500));
  }
};
const shows = (locator: any, timeout = 25000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

const EMPTY_PDF = Buffer.from("%PDF-1.4\n%%EOF\n", "latin1");

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username IN ($1, $2, $3)`, [OWNER, BOB, CAROL]);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (m: any) => {
    if (m.type() === "error") errors.push(`${label}: ${m.text()}`);
  });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const [name, display] of [
    [OWNER, "Owner Agronomist"],
    [BOB, "Bob Farmer"],
    [CAROL, "Carol Grower"],
  ] as const) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now())`,
      [`${name}@example.com`, name, display, hash],
    );
  }

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const carolCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const [ctx, name] of [
    [ownerCtx, OWNER],
    [bobCtx, BOB],
    [carolCtx, CAROL],
  ] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }

  // Create class, join students, upload a class shelf PDF, create & publish homework
  const clsRes = await ownerCtx.request.post(`${API}/learn/classes`, {
    data: { name: "AI Grading Field Class", description: "Phase 5 browser test" },
  });
  const clsJson = await clsRes.json();
  const classId = clsJson.data.class.id as string;
  await bobCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);
  await carolCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);

  await ownerCtx.request.post(`${API}/learn/classes/${classId}/documents`, {
    multipart: {
      file: {
        name: "soil-and-light.pdf",
        mimeType: "application/pdf",
        buffer: readFileSync(`${FIXTURES}/soil-and-light.pdf`),
      },
    },
  });

  const hwRes = await ownerCtx.request.post(`${API}/learn/classes/${classId}/homeworks`, {
    data: {
      title: "Soil Fertility Assessment",
      instructions: "Complete all questions.",
      questions: [
        {
          kind: "mcq",
          prompt: "Which adds organic matter?",
          points: 2,
          options: ["Compost", "Gravel"],
          allowMultiple: false,
          correctOptionIndices: [0],
        },
        { kind: "short", prompt: "What does humus hold in soil?", points: 3 },
        { kind: "long", prompt: "Explain cover cropping benefits.", points: 4 },
        { kind: "file", prompt: "Upload your soil report PDF.", points: 5 },
      ],
    },
  });
  const hwJson = await hwRes.json();
  const homeworkId = hwJson.data.homework.id as string;
  const qs = hwJson.data.homework.questions as any[];
  await ownerCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/publish`);

  // Bob submits readable PDF (clean) and Carol submits empty PDF (needsReview)
  await bobCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/start`);
  await bobCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[0].id}`, {
    data: { selectedOptionIndices: [0] },
  });
  await bobCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[1].id}`, {
    data: { answerText: "Moisture and nutrients." },
  });
  await bobCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[2].id}`, {
    data: { answerText: "Cover crops stop erosion and enrich nitrogen." },
  });
  await bobCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[3].id}/file`, {
    multipart: {
      file: {
        name: "bob-soil.pdf",
        mimeType: "application/pdf",
        buffer: readFileSync(`${FIXTURES}/soil-and-light.pdf`),
      },
    },
  });
  await bobCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/submit`);

  await carolCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/start`);
  await carolCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[0].id}`, {
    data: { selectedOptionIndices: [0] },
  });
  await carolCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[1].id}`, {
    data: { answerText: "Water and minerals." },
  });
  await carolCtx.request.put(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[2].id}`, {
    data: { answerText: "Cover crops protect topsoil between harvests." },
  });
  await carolCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/answers/${qs[3].id}/file`, {
    multipart: {
      file: {
        name: "carol-scan.pdf",
        mimeType: "application/pdf",
        buffer: EMPTY_PDF,
      },
    },
  });
  await carolCtx.request.post(`${API}/learn/classes/${classId}/homeworks/${homeworkId}/submit`);

  const o = await ownerCtx.newPage();
  const b = await bobCtx.newPage();
  watch(o, "owner");
  watch(b, "bob");

  const hwUrl = `${WEB}/learn/classes/${classId}/homework/${homeworkId}`;

  // -------------------------------------------------------------------------
  // 1. No AI key prompt -> save key -> Answer sheet setup & AI suggestion
  // -------------------------------------------------------------------------
  console.log("\n1. Answer sheet, private grading doc & AI suggestion");
  await o.goto(hwUrl, { waitUntil: "load", timeout: 900000 });
  check("Homework page loads for owner", await shows(o.getByRole("heading", { level: 1, name: "Soil Fertility Assessment" }), 180000));
  check("No AI key notice shown before adding key", await shows(o.getByText("No AI key saved.")));

  // Save owner's Gemini key via API, then reload
  await ownerCtx.request.put(`${API}/learn/ai/keys/gemini`, { data: { key: "test-gemini-ui-key-9999" } });
  await o.reload({ waitUntil: "load" });
  check("AI grading model picker appears after key saved", await shows(o.getByRole("combobox", { name: "AI grading model" })));

  // Open Answer sheet tab
  await o.getByRole("tab", { name: "Answer sheet" }).click();
  check("Answer sheet panel renders", await shows(o.getByText("Teacher answer sheet & grading guide")));

  // Attach class shelf doc & upload private teacher reference file
  await o.getByLabel("soil-and-light").click();
  await o.locator("#hw-ref-file-upload").setInputFiles(`${FIXTURES}/market-notes.txt`);
  check("Private grading reference doc uploaded & text ready", await shows(o.getByText("market-notes.txt")));
  check("Extracted text status shown", await shows(o.getByText(/Text ready for AI/)));

  // AI suggest answer sheet
  await o.getByRole("button", { name: "AI suggest answer sheet" }).click();
  check(
    "AI suggest fills per-question model answer",
    await shows(o.getByText(/AI suggested an answer sheet/)),
  );
  const q2ModelVal = await o.locator(`#rubric-ans-${qs[1].id}`).inputValue();
  check("Q2 model answer populated from AI suggestion", q2ModelVal.includes("Suggested model answer"), q2ModelVal);

  // Toggle "Show model answers to students after grading" ON & Save
  await o.getByRole("switch", { name: "Show model answers to students after grading" }).click();
  await o.getByRole("button", { name: "Save answer sheet" }).first().click();
  check("Answer sheet saved toast appears", await shows(o.getByText("Answer sheet saved.")));

  // -------------------------------------------------------------------------
  // 2. Batch AI Grade All -> review Carol (needs review) -> Approve All (Bob)
  // -------------------------------------------------------------------------
  console.log("\n2. Batch AI Grade All, manual review for flagged file & Approve All");
  await o.getByRole("tab", { name: /Submissions/ }).click();
  await o.getByRole("button", { name: /AI grade all submitted \(2\)/ }).click();
  check("Batch AI grade toast confirms 2 drafts", await shows(o.getByText("AI drafted grades for 2 submissions.")));
  check("Bob row shows clean AI draft 14/14", await shows(o.getByText("AI draft: 14/14")));
  check("Carol row shows AI draft Needs review badge", await shows(o.getByText("AI draft · Needs review")));
  check("Approve all button counts only clean draft (1)", await shows(o.getByRole("button", { name: "Approve all AI drafts (1)" })));

  // Review Carol manually
  const carolRow = o.locator("div.flex.flex-wrap", { hasText: "Carol Grower" }).first();
  await carolRow.getByRole("button", { name: "Review AI draft" }).click();
  check("Carol grading panel shows Needs manual review banner", await shows(o.getByText("AI draft needs manual review")));
  await o.locator(`#grade-pts-${qs[3].id}`).fill("4");
  await o.getByRole("button", { name: /Approve & publish grade \(13\/14\)/ }).click();
  check("Carol grade approved toast", await shows(o.getByText("Grade saved and student notified.")));

  // Back to submissions & Approve all AI drafts for Bob
  await o.getByRole("button", { name: "Back to submissions" }).click();
  await o.getByRole("button", { name: "Approve all AI drafts (1)" }).click();
  check("Approve all publishes Bob's grade", await shows(o.getByText("Published 1 grade and notified students.")));
  check("Bob row shows Graded · 14/14", await shows(o.getByText("Graded · 14/14")));

  // -------------------------------------------------------------------------
  // 3. Student sees revealed Model answer (and never private grading docs)
  // -------------------------------------------------------------------------
  console.log("\n3. Student sees revealed model answer & zero private grading leaks");
  await b.goto(hwUrl, { waitUntil: "load", timeout: 900000 });
  check("Bob sees Score: 14 / 14", await shows(b.getByText("Score: 14 / 14"), 120000));
  check("Bob sees revealed Model answer callout", await shows(b.getByText("Model answer").first()));
  check(
    "Bob never sees private grading doc filename or criteria label",
    (await b.getByText("market-notes.txt").count()) === 0 &&
      (await b.getByText("Grading criteria").count()) === 0,
  );

  // -------------------------------------------------------------------------
  // 4. Phone viewport (390px) layout check
  // -------------------------------------------------------------------------
  console.log("\n4. Phone viewport check");
  await o.setViewportSize({ width: 390, height: 844 });
  await o.getByRole("tab", { name: "Answer sheet" }).click();
  await shows(o.getByText("Teacher answer sheet & grading guide"));
  const overflow = await o.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("Answer sheet fits 390px viewport without horizontal overflow", overflow <= 2, { overflow });

  check("Zero browser console or page errors", errors.length === 0, errors);

  console.log(`\nResult: ${passed}/${passed + failed} passed${failed > 0 ? ` (FAILED: ${failures.join(", ")})` : ""}`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await browser.close();
  await cleanup();
  try {
    await runLearnCleanup();
  } catch {
    // ignore
  }
  await pool.end();
}
