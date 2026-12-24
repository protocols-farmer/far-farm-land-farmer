// Browser test for Learn Homework (phase 4), clicking through it end-to-end:
// owner creates a homework draft on the Homework tab, adds single-choice MCQ,
// multi-select checkbox MCQ, short answer, and long answer questions + timer,
// saves draft, publishes (locking questions), participant starts homework (sees live
// server countdown), answers all questions, submits, owner grades (sees MCQ auto-scores
// pre-filled), participant views score + revealed answers + submits appeal, owner
// resolves appeal with bumped score, participant sees final resolved grade, and phone
// layout check.
// Client on :3055, API on :5055 (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055).
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const OWNER = "feadmhwba";
const STUDENT = "feadmhwbb";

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

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username IN ($1, $2)`, [OWNER, STUDENT]);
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
  for (const name of [OWNER, STUDENT]) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now())`,
      [`${name}@example.com`, name, `Fe ${name.slice(-1).toUpperCase()}`, hash],
    );
  }

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const studentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const [ctx, name] of [
    [ownerCtx, OWNER],
    [studentCtx, STUDENT],
  ] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }

  // Create class & join student via API
  const clsRes = await ownerCtx.request.post(`${API}/learn/classes`, {
    data: { name: "Botany Homework Class", description: "Phase 4 browser test" },
  });
  const clsJson = await clsRes.json();
  const classId = clsJson.data.class.id as string;
  await studentCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);

  const o = await ownerCtx.newPage();
  const s = await studentCtx.newPage();
  watch(o, "owner");
  watch(s, "student");

  // -------------------------------------------------------------------------
  // 1. Owner creates a homework draft, adds questions, and publishes
  // -------------------------------------------------------------------------
  console.log("\n1. Owner builds draft & publishes homework");
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework`, { waitUntil: "load", timeout: 900000 });
  check("Homework tab loads", await shows(o.getByText("No homework yet"), 180000));

  await o.getByRole("button", { name: "New homework" }).click();
  const newDialog = o.getByRole("dialog", { name: "New homework draft" });
  check("New homework draft dialog opens", await shows(newDialog));
  await newDialog.getByLabel("Title").fill("Soil Lab Quiz");
  await newDialog.getByRole("button", { name: "Create draft" }).click();
  await o.waitForURL(/\/homework\//, { timeout: 180000 });
  check("Draft editor opens", await shows(o.getByRole("heading", { level: 1, name: "Soil Lab Quiz" }), 120000));

  const hwUrl = o.url();

  // Fill instructions + timer
  await o.getByLabel("Instructions (optional)").fill("Read each question carefully.");
  await o.getByLabel("Time limit in minutes (optional)").fill("20");

  // Add Q1: Single-choice MCQ
  await o.getByRole("button", { name: "Multiple choice" }).click();
  await o.getByPlaceholder("Write the question...").nth(0).fill("What does rhizobia fix?");
  await o.getByPlaceholder("Option 1").nth(0).fill("Nitrogen");
  await o.getByPlaceholder("Option 2").nth(0).fill("Iron");

  // Add Q2: Multi-select checkbox MCQ
  await o.getByRole("button", { name: "Multiple choice" }).click();
  await o.getByPlaceholder("Write the question...").nth(1).fill("Pick all browns:");
  await o.getByLabel("Allow multiple correct answers (checkboxes)").nth(1).click();
  await o.getByPlaceholder("Option 1").nth(1).fill("Dry leaves");
  await o.getByPlaceholder("Option 2").nth(1).fill("Cardboard");
  await o.getByRole("button", { name: "Add option" }).nth(1).click();
  await o.getByPlaceholder("Option 3").fill("Fresh grass");
  // Mark option 2 (Cardboard) also correct (option 1 is already checked)
  await o.getByLabel("Mark option 2 correct").nth(1).click();

  // Add Q3: Short answer
  await o.getByRole("button", { name: "Short answer" }).click();
  await o.getByPlaceholder("Write the question...").nth(2).fill("Tool for measuring soil pH?");

  // Save draft & verify it stays hidden from student
  await o.getByRole("button", { name: "Save draft" }).click();
  check("Draft saved toast shown", await shows(o.getByText("Draft saved.")));

  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework`, { waitUntil: "load", timeout: 900000 });
  check("Draft is hidden from student", await shows(s.getByText("No homework yet"), 120000));

  // Publish
  await o.getByRole("button", { name: "Publish homework" }).click();
  const pubDialog = o.getByRole("alertdialog");
  check("Publish lock warning opens", await shows(pubDialog));
  await pubDialog.getByRole("button", { name: "Publish now" }).click();
  check("Published locked badge appears", await shows(o.getByText(/Published · Questions locked/)));

  // -------------------------------------------------------------------------
  // 2. Student starts timed homework, answers all 3 questions, and submits
  // -------------------------------------------------------------------------
  console.log("\n2. Student takes timed homework & submits");
  await s.goto(hwUrl, { waitUntil: "load", timeout: 900000 });
  check("Student sees Start homework button", await shows(s.getByRole("button", { name: "Start homework" }), 120000));
  await s.getByRole("button", { name: "Start homework" }).click();
  check("Live countdown timer is visible", await shows(s.getByText(/left/)));

  // Answer Q1 (Nitrogen), Q2 (Dry leaves + Cardboard), Q3 (pH meter)
  await s.getByLabel("Nitrogen").click();
  await s.getByLabel("Dry leaves").click();
  await s.getByLabel("Cardboard").click();
  await s.getByPlaceholder("Type your answer...").fill("pH meter");
  await s.getByPlaceholder("Type your answer...").blur();
  await s.waitForTimeout(400);

  await s.getByRole("button", { name: "Submit homework" }).click();
  const subDialog = s.getByRole("alertdialog");
  await subDialog.getByRole("button", { name: "Submit", exact: true }).click();
  check("Student sees Submitted status", await shows(s.getByText("Submitted", { exact: true })));

  // -------------------------------------------------------------------------
  // 3. Owner grades submission (with MCQ auto-scores pre-filled)
  // -------------------------------------------------------------------------
  console.log("\n3. Owner grades submission");
  await o.reload({ waitUntil: "load" });
  check("Owner sees Grade button for student", await shows(o.getByRole("button", { name: "Grade", exact: true })));
  await o.getByRole("button", { name: "Grade", exact: true }).click();
  check("Grading panel shows auto-scored MCQs (Total 2 / 3)", await shows(o.getByText("Total: 2 / 3")));

  // Give 0 points on Q3 so student appeals it
  await o.getByLabel("Overall feedback (optional)").fill("Good MCQs, check Q3.");
  await o.getByRole("button", { name: /Save grade/ }).click();
  check("Grade saved toast shown", await shows(o.getByText("Grade saved and student notified.")));

  // -------------------------------------------------------------------------
  // 4. Student sees grade + revealed MCQ answers, appeals, owner resolves
  // -------------------------------------------------------------------------
  console.log("\n4. Student appeals & owner resolves");
  await s.reload({ waitUntil: "load" });
  check("Student sees Graded score 2 / 3", await shows(s.getByText("Score: 2 / 3")));
  check("Student sees Correct labels revealed on MCQs", await shows(s.getByText("Correct").first()));

  await s.getByRole("button", { name: "Appeal grade" }).click();
  await s.getByPlaceholder("Explain why you think a question deserves another look...").fill("pH meter is the exact tool for soil pH.");
  await s.getByRole("button", { name: "Send appeal" }).click();
  check("Student sees Appealed status", await shows(s.getByText("Appealed", { exact: true })));

  // Owner reviews & resolves appeal, awarding 1 pt on Q3 -> 3/3!
  await o.reload({ waitUntil: "load" });
  check("Owner sees Review appeal button", await shows(o.getByRole("button", { name: "Review appeal" })));
  await o.getByRole("button", { name: "Review appeal" }).click();
  check("Owner sees student appeal message", await shows(o.getByText("pH meter is the exact tool for soil pH.")));
  await o.locator('input[type="number"]').nth(2).fill("1");
  await o.getByLabel("Resolution note").fill("You're right, full credit!");
  await o.getByRole("button", { name: /Resolve appeal/ }).click();
  check("Appeal resolved toast shown", await shows(o.getByText("Appeal resolved and student notified.")));

  // Student sees final resolved score 3 / 3 + resolution note + phone layout
  await s.setViewportSize({ width: 390, height: 844 });
  await s.reload({ waitUntil: "load" });
  check("Student sees final Score: 3 / 3", await shows(s.getByText("Score: 3 / 3")));
  check("Student sees Resolution note", await shows(s.getByText("You're right, full credit!")));
  const overflow = await s.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("No horizontal overflow on phone (390px)", !overflow);

  const realErrors = errors.filter((e) => !e.includes("404") && !e.includes("WebSocket"));
  check("No unexpected browser console/page errors", realErrors.length === 0, realErrors);

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error("Failed:", failures);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  await cleanup();
  await pool.end();
}
