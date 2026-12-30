// Browser test for Learn AI Grading v2 (strict Marking Scheme gate, zero Class Shelf picker),
// clicking through end-to-end in real Chrome:
// - Without a marking scheme, Submissions shows "Manual grading active" + "Add marking scheme" (AI locked)
// - Marking scheme tab has NO Class Shelf picker; uploading a marking scheme file unlocks AI grading
// - AI draft rubric populates model answers; "Show model answers to students after release" toggle works
// - Batch "AI grade all submitted" drafts Bob (14/14 clean) and flags Carol (unreadable PDF -> Needs review)
// - Manual review & Save to Graded + Release mark on Carol; "Back to submissions" clears ?sub=
// - "Move AI drafts to Graded (1)" moves Bob privately -> "Release all (1)" releases to Bob
// - Bob sees 14/14 + revealed Model answer with zero leaks of marking scheme file or grading criteria
// - 390px phone viewport check + zero browser console/page errors.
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
  await pool.query(`DELETE FROM users WHERE username IN ($1, $2)`, [BOB, CAROL]);
  await pool.query(`DELETE FROM users WHERE username = $1`, [OWNER]);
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

  // Create class, join students, create & publish homework (NO marking scheme yet!)
  const clsRes = await ownerCtx.request.post(`${API}/learn/classes`, {
    data: { name: "AI Grading Field Class", description: "Homework v2 AI browser test" },
  });
  const clsJson = await clsRes.json();
  const classId = clsJson.data.class.id as string;
  await bobCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);
  await carolCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);

  const hwRes = await ownerCtx.request.post(`${API}/learn/classes/${classId}/homeworks`, {
    data: {
      title: "Soil Fertility Assessment",
      instructions: "<p>Complete all questions carefully.</p>",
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
  // 1. Strict Marking Scheme gate -> Upload Marking Scheme -> AI draft rubric
  // -------------------------------------------------------------------------
  console.log("\n1. Strict Marking Scheme gate & upload (zero Class Shelf picker)");
  await o.goto(hwUrl, { waitUntil: "load", timeout: 900000 });
  check("Homework page loads for owner", await shows(o.getByRole("heading", { level: 1, name: "Soil Fertility Assessment" }), 180000));
  check("Manual grading active banner shown before adding marking scheme", await shows(o.getByText("Manual grading active")));

  // Save owner's Gemini key via API, then test two-tab AI Question Import on a new draft!
  await ownerCtx.request.put(`${API}/learn/ai/keys/gemini`, { data: { key: "test-gemini-ui-key-9999" } });

  console.log("\n0. Two-tab Draft Builder: Build manually vs Import from file (AI)");
  const draftRes = await ownerCtx.request.post(`${API}/learn/classes/${classId}/homeworks`, {
    data: { title: "AI Imported Exam Draft", instructions: "" },
  });
  const draftHwId = (await draftRes.json()).data.homework.id as string;
  await o.goto(`${WEB}/learn/classes/${classId}/homework/${draftHwId}`, { waitUntil: "load", timeout: 900000 });
  check("Draft editor shows Build manually & Import from file (AI) tabs", (await shows(o.getByRole("tab", { name: "Build manually" }))) && (await shows(o.getByRole("tab", { name: "Import from file (AI)" }))));
  await o.getByRole("tab", { name: "Import from file (AI)" }).click();
  check("AI import panel mounts while Settings (Instructions & Time limit) stay visible", (await shows(o.getByTestId("hw-ai-import-panel"))) && (await o.getByLabel("Time limit in minutes (optional)").isVisible()));
  await o.locator("#hw-ai-import-file").setInputFiles(`${FIXTURES}/soil-and-light.pdf`);
  check("Selected PDF shown in AI import panel", await shows(o.getByText("soil-and-light.pdf")));
  await o.getByRole("button", { name: "Extract questions with AI" }).click();
  check("AI extraction switches back to Build manually with review notice", await shows(o.getByTestId("hw-ai-import-notice")));
  check("Extracted instructions & timeLimitMinutes (90) auto-fill Settings card", (await o.getByLabel("Time limit in minutes (optional)").inputValue()) === "90" && (await shows(o.getByText(/Answer all questions carefully/))));
  check("Extracted 5 questions & Total: 13 pts populated in editor", (await shows(o.getByText("Questions (5)"))) && (await shows(o.getByText("Total: 13 pts").first())));
  check("Extracted multi-file question (Q5) has Allow multiple files ON with max 2", (await o.getByLabel("Allow multiple files").isChecked()) && (await o.getByLabel("Max files allowed").inputValue()) === "2");
  // Edit extracted Q1 prompt & save draft
  await o.getByPlaceholder(/Write the question/).first().fill("Edited Q1: Which keyword declares a constant?");
  await o.getByRole("button", { name: "Save draft" }).first().click();
  check("Edited AI-imported draft saves cleanly", await shows(o.getByText("Draft saved.")));
  await ownerCtx.request.delete(`${API}/learn/classes/${classId}/homeworks/${draftHwId}`);

  // Return to main published homework & open Marking scheme tab
  await o.goto(hwUrl, { waitUntil: "load", timeout: 900000 });

  await o.getByRole("button", { name: "Add marking scheme" }).click();
  check("Marking scheme panel opens with no-scheme banner", await shows(o.getByText("No marking scheme yet (manual grading only)")));
  check("Zero Class Shelf document picker in Marking scheme", (await o.getByText(/Class shelf/i).count()) === 0);

  // Upload marking scheme file
  await o.locator("#hw-ref-file-upload").setInputFiles(`${FIXTURES}/market-notes.txt`);
  check("Marking scheme file uploaded", await shows(o.getByText("market-notes.txt")));
  check("Status flips to Marking scheme ready (AI grading enabled)", await shows(o.getByText("Marking scheme ready (AI grading enabled)")));
  check("Text ready for AI grading badge shown", await shows(o.getByText(/Text ready for AI grading/)));

  // AI draft written rubric (empty -> immediate; second click -> overwrite safeguard!)
  await o.getByRole("button", { name: "AI draft rubric" }).click();
  check("AI draft rubric toast shown", await shows(o.getByText(/AI drafted written criteria/)));
  const q2ModelVal = await o.locator(`#rubric-ans-${qs[1].id}`).inputValue();
  check("Q2 model answer populated from AI draft", q2ModelVal.includes("Suggested model answer"), q2ModelVal);
  await o.getByRole("button", { name: "AI draft rubric" }).click();
  const rubricConfirm = o.getByRole("alertdialog");
  check("Second AI draft rubric click shows overwrite confirmation dialog", await shows(rubricConfirm));
  await rubricConfirm.getByRole("button", { name: "Cancel" }).click();

  // Toggle "Show model answers to students after release" ON & Save
  await o.getByRole("switch", { name: "Show model answers to students after release" }).click();
  await o.getByRole("button", { name: "Save marking scheme" }).first().click();
  check("Marking scheme saved toast appears", await shows(o.getByText("Marking scheme saved.")));

  // -------------------------------------------------------------------------
  // 2. Batch AI Grade All -> review Carol (needs review) -> Move drafts to Graded -> Release all
  // -------------------------------------------------------------------------
  console.log("\n2. Batch AI Grade All, Carol manual review, Move to Graded & Release All");
  await o.getByRole("tab", { name: /Submissions/ }).click();
  check("AI grading model picker is visible once marking scheme exists", await shows(o.getByRole("combobox", { name: "AI grading model" })));
  await o.getByRole("button", { name: /AI grade all submitted \(2\)/ }).click();
  check("Batch AI grade toast confirms 2 drafts", await shows(o.getByText("AI drafted grades for 2 submissions.")));
  check("Bob row shows clean AI draft 14/14", await shows(o.getByText("AI draft: 14/14")));
  check("Carol row shows AI draft Needs review badge", await shows(o.getByText("AI draft · Needs review")));
  check("Move AI drafts to Graded button counts only clean draft (1)", await shows(o.getByRole("button", { name: "Move AI drafts to Graded (1)" })));

  // Review Carol manually -> Save to Graded -> check overwrite safeguard on Re-run AI grade
  const carolRow = o.locator("div.flex.flex-wrap", { hasText: "Carol Grower" }).first();
  await carolRow.getByRole("button", { name: "Review AI draft" }).click();
  check("Carol grading panel shows Needs manual review banner", await shows(o.getByText("AI draft needs manual review")));
  check(
    "Carol grading panel shows uploaded marking scheme file",
    await shows(o.getByTestId("hw-grading-marking-scheme").getByText("market-notes.txt", { exact: true })),
  );
  // Validate 3-decimal rejection, then save decimal partial-credit scores (Q2=2.25, Q4=3.5 -> 11.75/14)
  await o.locator(`#grade-pts-${qs[3].id}`).fill("1.234");
  await o.getByRole("button", { name: /Save to Graded/ }).click();
  check("3-decimal score (1.234) shows inline 2-decimal validation error", await shows(o.getByText(/at most 2 decimal places/)));
  await o.locator(`#grade-pts-${qs[1].id}`).fill("2.25");
  await o.locator(`#grade-pts-${qs[3].id}`).fill("3.5");
  await o.getByRole("button", { name: /Save to Graded \(11\.75\/14\)/ }).click();
  check("Carol saved privately to Graded with decimal score (11.75/14)", await shows(o.getByText(/Saved to Graded/)));
  check("No Release mark button on grading panel", (await o.getByRole("button", { name: "Release mark" }).count()) === 0);
  await o.getByRole("button", { name: "AI grade", exact: true }).click();
  const overwriteDialog = o.getByRole("alertdialog");
  check("AI grade on already-graded submission prompts overwrite confirmation", await shows(overwriteDialog));
  await overwriteDialog.getByRole("button", { name: "Cancel" }).click();

  // Back to submissions -> Move Bob's AI draft to Graded -> Go to Graded tab -> Release all (2)
  await o.getByRole("button", { name: "Back to submissions" }).click();
  check("Back to submissions clears ?sub= from URL", !o.url().includes("?sub="));
  await o.getByRole("button", { name: "Move AI drafts to Graded (1)" }).click();
  check("Bob moved to private Graded toast", await shows(o.getByText(/Moved 1 AI draft to Graded/)));
  check("Ready banner points teacher to Graded tab", await shows(o.getByText("2 graded marks ready in Graded")));
  await o.getByRole("link", { name: "Go to Graded tab" }).click();
  await o.waitForURL(/hwTab=graded/, { timeout: 120000 });
  await o.getByRole("button", { name: "Release all (2)" }).click();
  check("Release all toast shown", await shows(o.getByText("2 grades released to students.")));

  // -------------------------------------------------------------------------
  // 3. Student sees revealed Model answer (and never private marking scheme)
  // -------------------------------------------------------------------------
  console.log("\n3. Student sees revealed model answer & zero marking scheme leaks");
  await b.goto(hwUrl, { waitUntil: "load", timeout: 900000 });
  check("Bob sees Score: 14 / 14", await shows(b.getByText("Score: 14 / 14"), 120000));
  check("Bob sees revealed Model answer callout", await shows(b.getByText("Model answer").first()));
  check(
    "Bob never sees marking scheme filename or grading criteria label",
    (await b.getByText("market-notes.txt").count()) === 0 &&
      (await b.getByText("Grading criteria").count()) === 0,
  );

  // -------------------------------------------------------------------------
  // 4. Phone viewport (390px) layout check
  // -------------------------------------------------------------------------
  console.log("\n4. Phone viewport check");
  await o.setViewportSize({ width: 390, height: 844 });
  await o.goto(hwUrl, { waitUntil: "load" });
  await o.getByRole("tab", { name: /Marking scheme/ }).click();
  await shows(o.getByText("Marking scheme ready (AI grading enabled)"));
  const overflow = await o.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("Marking scheme fits 390px viewport without horizontal overflow", overflow <= 2, { overflow });

  const realErrors = errors.filter((e) => !e.includes("404") && !e.includes("WebSocket"));
  check("Zero browser console or page errors", realErrors.length === 0, realErrors);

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
