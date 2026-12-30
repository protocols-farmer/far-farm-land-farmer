// Browser test for Learn Homework v2, clicking through every tab and flow in real Chrome:
// - Teacher 6-tab workspace (Drafts, Published, Ungraded, Graded, Released, Appeals)
// - Student 4-tab workspace (Pending, Submitted, Graded, Appeals)
// - TipTap rich-text instructions, Markdown + monochrome code blocks + KaTeX LaTeX questions & answers
// - Live total points badge, publish lock, timed taking + Preview toggle
// - Manual grading (strictly no AI without marking scheme) -> private Graded -> explicit Release
// - Multi-round appeals: Round 1 approve -> back to Ungraded & Student Submitted with indicator (empty Appeals & Graded)
//   -> re-grade & re-release (returns to Graded with Re-graded badge) -> Round 2 reject & permanently close appeals
// - Live Allow appeal switch on Released tab + 390px mobile overflow checks + zero console errors.
// Client on :3055, API on :5055 (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055).
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = process.env.WEB_URL ?? "http://localhost:3055";
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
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
  await pool.query(`DELETE FROM users WHERE username = $1`, [STUDENT]);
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
    data: { name: "Botany Homework Class", description: "Homework v2 browser test" },
  });
  const clsJson = await clsRes.json();
  const classId = clsJson.data.class.id as string;
  await studentCtx.request.post(`${API}/learn/classes/join/${clsJson.data.class.joinToken}`);

  const o = await ownerCtx.newPage();
  const s = await studentCtx.newPage();
  watch(o, "owner");
  watch(s, "student");

  // -------------------------------------------------------------------------
  // 1. Teacher 6-tab workspace & Draft Builder (TipTap + Markdown/Code/Math)
  // -------------------------------------------------------------------------
  console.log("\n1. Teacher 6-tab workspace, TipTap instructions & Markdown/Math questions");
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework`, { waitUntil: "load", timeout: 900000 });
  check("Teacher sees Published tab empty state", await shows(o.getByText("No published homework yet"), 180000));
  for (const label of ["Drafts", "Published", "Ungraded", "Graded", "Released", "Appeals"]) {
    check(`Teacher tab "${label}" visible`, await shows(o.getByRole("tab", { name: new RegExp(`^${label}`) }), 5000));
  }

  await o.getByRole("button", { name: "New homework" }).click();
  const newDialog = o.getByRole("dialog", { name: "New homework" });
  check("New homework dialog opens", await shows(newDialog));
  await newDialog.getByLabel("Title").fill("Soil Lab Quiz");
  await newDialog.getByRole("button", { name: "Create draft" }).click();
  await o.waitForURL(/\/homework\//, { timeout: 180000 });
  check("Draft editor opens", await shows(o.getByRole("heading", { level: 1, name: "Soil Lab Quiz" }), 120000));

  const hwUrl = o.url();

  // Type TipTap instructions inside ProseMirror
  const tiptap = o.locator(".ProseMirror").first();
  check("TipTap instructions editor mounts", await shows(tiptap));
  await tiptap.click();
  await o.keyboard.type("Read each question carefully.");

  // Set timer
  await o.getByLabel("Time limit in minutes (optional)").fill("20");

  // Add Q1: Single-choice MCQ with inline code
  await o.getByRole("button", { name: "Multiple choice" }).click();
  await o.getByPlaceholder(/Write the question/).nth(0).fill("What does `rhizobia` fix?");
  await o.getByPlaceholder("Option 1").nth(0).fill("Nitrogen");
  await o.getByPlaceholder("Option 2").nth(0).fill("Iron");

  // Add Q2: Multi-select checkbox MCQ
  await o.getByRole("button", { name: "Multiple choice" }).click();
  await o.getByPlaceholder(/Write the question/).nth(1).fill("Pick all browns:");
  await o.getByLabel("Allow multiple correct answers (checkboxes)").nth(1).click();
  await o.getByPlaceholder("Option 1").nth(1).fill("Dry leaves");
  await o.getByPlaceholder("Option 2").nth(1).fill("Cardboard");
  await o.getByRole("button", { name: "Add option" }).nth(1).click();
  await o.getByPlaceholder("Option 3").fill("Fresh grass");
  await o.getByLabel("Mark option 2 correct").nth(1).click();

  // Add Q3: Short answer with LaTeX math
  await o.getByRole("button", { name: "Short answer" }).click();
  await o.getByPlaceholder(/Write the question/).nth(2).fill("Tool for measuring soil $pH = -\\log[H^+]$?");

  // Add Q4: Long answer with code block
  await o.getByRole("button", { name: "Long answer" }).click();
  await o.getByPlaceholder(/Write the question/).nth(3).fill("Explain this snippet:\n```js\nconst pH = 6.5;\n```");

  // Add Q5: File upload (toggle starts OFF = 1 file; turn ON -> default 2 -> set to 3)
  await o.getByRole("button", { name: "File upload" }).click();
  await o.getByPlaceholder(/Write the question/).nth(4).fill("Attach your lab code files.");
  const multiFilesSwitch = o.getByLabel("Allow multiple files");
  check("Allow multiple files toggle starts OFF (1 file default)", !(await multiFilesSwitch.isChecked()));
  await multiFilesSwitch.click();
  const maxFilesInput = o.getByLabel("Max files allowed");
  check("Turning Allow multiple files ON shows Max files input defaulting to 2", (await shows(maxFilesInput)) && (await maxFilesInput.inputValue()) === "2");
  await maxFilesInput.fill("3");
  await maxFilesInput.blur();

  // Live total badge check (1 + 1 + 1 + 5 + 1 = 9 pts), then set Q4=2 -> Total: 6 pts!
  check("Live Total: 9 pts badge shown (top & bottom)", (await shows(o.getByText("Total: 9 pts").first())) && (await shows(o.getByText("Total: 9 pts").last())));
  const q4Pts = o.locator('input[type="number"]').nth(4);
  await q4Pts.fill("");
  await q4Pts.fill("2");
  check("Live Total updates to 6 pts after editing points (top & bottom)", (await shows(o.getByText("Total: 6 pts").first())) && (await shows(o.getByText("Total: 6 pts").last())));

  // Save draft & verify hidden from student (and check Student 5 tabs!)
  await o.getByRole("button", { name: "Save draft" }).first().click();
  check("Draft saved toast shown", await shows(o.getByText("Draft saved.")));

  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework`, { waitUntil: "load", timeout: 900000 });
  check("Draft is hidden from student Pending tab", await shows(s.getByText("No pending homework"), 120000));
  for (const label of ["Pending", "Submitted", "Graded", "Appeals"]) {
    check(`Student tab "${label}" visible`, await shows(s.getByRole("tab", { name: new RegExp(`^${label}`) }), 5000));
  }

  // Publish
  await o.getByRole("button", { name: "Publish homework" }).click();
  const pubDialog = o.getByRole("alertdialog");
  check("Publish lock warning opens", await shows(pubDialog));
  await pubDialog.getByRole("button", { name: "Publish now" }).click();
  check("Published locked badge appears", await shows(o.getByText(/Published · Questions locked/)));

  // Verify Questions sub-tab renders TipTap instructions + KaTeX + code block
  await o.getByRole("tab", { name: /Questions/ }).click();
  check("Published Questions tab shows TipTap instructions", await shows(o.getByText("Read each question carefully.")));
  check("KaTeX math rendered in question prompt", (await o.locator(".katex").count()) >= 1);
  check("Code block rendered in question prompt", (await o.locator("pre code").count()) >= 1);
  check("Published Questions tab shows File upload · up to 3 files", await shows(o.getByText(/File upload · up to 3 files/)));

  // -------------------------------------------------------------------------
  // 2. Student starts from Homeworks tab, previews Markdown/Math, submits
  // -------------------------------------------------------------------------
  console.log("\n2. Student takes timed homework, previews Markdown/Math & submits");
  await s.reload({ waitUntil: "load" });
  check("Student sees Soil Lab Quiz in Homeworks tab", await shows(s.getByText("Soil Lab Quiz")));
  await s.getByRole("link", { name: "Start" }).click();
  await s.waitForURL(/\/homework\//, { timeout: 120000 });
  check("Student sees TipTap instructions before starting", await shows(s.getByText("Read each question carefully.")));
  await s.getByRole("button", { name: "Start homework" }).click();
  check("Live countdown timer is visible (top & bottom)", (await shows(s.getByText(/left/).first())) && (await s.getByText(/left/).count()) === 2);
  check("Unanswered questions (5) section shown at bottom before answering", await shows(s.getByText("Unanswered questions (5)")));
  check("Student sees rendered KaTeX and code block in questions", (await s.locator(".katex").count()) >= 1 && (await s.locator("pre code").count()) >= 1);

  // Answer Q1, Q2, Q3, Q4 (with Preview toggle check on Q4!)
  await s.getByLabel("Nitrogen").click();
  await s.getByLabel("Dry leaves").click();
  await s.getByLabel("Cardboard").click();
  await s.getByPlaceholder("Type your answer...").fill("pH meter");
  await s.getByPlaceholder("Type your answer...").blur();

  const longBox = s.getByPlaceholder(/Write your response/);
  await longBox.fill("Soil is slightly acidic at $pH = 6.5$:\n```js\nconsole.log(pH);\n```");
  await s.getByRole("button", { name: "Preview" }).click();
  check("Long answer Preview renders KaTeX & code block", (await s.locator("pre code").count()) >= 2);
  await s.getByRole("button", { name: "Edit" }).click();
  await longBox.blur();
  await s.waitForTimeout(400);

  // Q5: Multi-file upload (max 3 files: upload 3 at once -> hits 3/3 limit -> remove 1 -> 2/3 left!)
  check("Student Q5 shows Upload files (0/3)", await shows(s.getByText("Upload files (0/3)")));
  const fileInput = s.locator('input[type="file"]').first();
  await fileInput.setInputFiles([
    { name: "solution.ts", mimeType: "text/plain", buffer: Buffer.from("export const pH = 6.5;\n", "utf8") },
    { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Lab Notes\nSoil pH is 6.5\n", "utf8") },
    { name: "extra.py", mimeType: "text/plain", buffer: Buffer.from("print('extra')\n", "utf8") },
  ]);
  check(
    "Student multi-file upload shows all 3 files and 3/3 limit message",
    (await shows(s.getByText("solution.ts"))) &&
      (await shows(s.getByText("notes.md"))) &&
      (await shows(s.getByText("extra.py"))) &&
      (await shows(s.getByText(/3\/3 files attached/))),
  );
  await s.getByRole("button", { name: "Remove extra.py" }).click();
  const fileList = s.locator('[data-testid^="hw-answer-files-"]');
  check(
    "Student removes 1 file -> extra.py gone and counter updates to 2/3",
    (await shows(s.getByText("Add files (2/3)"))) && !(await fileList.getByText("extra.py", { exact: true }).isVisible()),
  );

  await s.getByRole("button", { name: "Submit homework" }).last().click();
  const subDialog = s.getByRole("alertdialog");
  await subDialog.getByRole("button", { name: "Submit", exact: true }).click();
  check("Student sees Submitted status", await shows(s.getByText("Submitted", { exact: true })));

  // Verify student workspace: Submitted (1), Graded (0)
  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=submitted`, { waitUntil: "load" });
  check("Student Submitted tab shows Awaiting grade release", await shows(s.getByText("Awaiting grade release")));

  // -------------------------------------------------------------------------
  // 3. Teacher grades privately (Manual only, no marking scheme) -> Graded -> Release
  // -------------------------------------------------------------------------
  console.log("\n3. Teacher Ungraded -> private Graded (masked from student) -> Release");
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=ungraded`, { waitUntil: "load" });
  check("Teacher Ungraded tab shows Manual grade only", await shows(o.getByText(/Manual grade only/)));
  await o.getByRole("link", { name: "Grade now" }).click();
  await o.waitForURL(/\?sub=/, { timeout: 120000 });
  check("Grading panel shows Manual grading · no marking scheme", await shows(o.getByText("Manual grading · no marking scheme")));
  check("Grading panel shows auto-scored MCQs (Total: 2 / 6)", await shows(o.getByText("Total: 2 / 6")));
  check(
    "Teacher sees both uploaded files (solution.ts & notes.md) on Q5",
    (await shows(o.getByText(/solution\.ts/))) && (await shows(o.getByText(/notes\.md/))),
  );

  // Give 0 on Q3, 2 on Q4, and 1 on Q5 -> Total 5 / 6, save to Graded
  await o.locator('input[type="number"]').nth(3).fill("2");
  await o.locator('input[type="number"]').nth(4).fill("1");
  await o.getByLabel("Overall feedback (optional)").fill("Good MCQs and code, check Q3.");
  await o.getByRole("button", { name: /Save to Graded \(5\/6\)/ }).click();
  check("Saved to Graded toast shown", await shows(o.getByText(/Saved to Graded/)));

  // Strict privacy BEFORE release: student STILL sees Submitted (not Graded!)
  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=graded`, { waitUntil: "load" });
  check("Student Graded tab is still empty before teacher releases", await shows(s.getByText("No graded marks yet")));

  // Teacher opens Graded tab -> sees 5 / 6 -> Allow appeal defaults UNCHECKED -> clicks Release
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=graded`, { waitUntil: "load" });
  check("Teacher Graded tab shows 5 / 6 ready to release", await shows(o.getByText("5 / 6")));
  check(
    "Allow appeal checkbox defaults unchecked on Graded tab",
    (await o.getByLabel("Allow appeal", { exact: true }).isChecked()) === false &&
      (await o.getByLabel("Allow appeals", { exact: true }).isChecked()) === false,
  );
  await o.getByRole("button", { name: "Release", exact: true }).click();
  check("Mark released toast shown (final, appeals closed by default)", await shows(o.getByText(/appeals closed/i)));

  // Teacher Released tab shows Final · appeals closed + bulk appeal bar; student sees Final · no appeals
  await o.getByRole("tab", { name: /^Released/ }).click();
  check("Teacher Released tab shows Final · appeals closed by default", await shows(o.getByText("Final · appeals closed")));
  check("Teacher Released tab has bulk bar (0 of 1) & Allow appeal switch", (await shows(o.getByText("Appeals open on 0 of 1 released mark"))) && (await shows(o.getByRole("switch", { name: "Allow appeal" }))));

  // Student sees 5 / 6 and Final · no appeals (via WS LEARN_SYNC, no reload needed)
  check(
    "Student Graded tab shows 5 / 6 and Final · no appeals by default",
    (await shows(s.getByText("5 / 6"))) && (await shows(s.getByText(/Final · no appeals/))),
  );

  // Teacher clicks bulk "Allow all appeals" -> flips to Appeals open & student updates live without reload!
  await o.getByRole("button", { name: "Allow all appeals" }).click();
  check("Bulk open appeals toast & bar update shown", (await shows(o.getByText(/Opened appeals on 1 released mark/))) && (await shows(o.getByText("Appeals open on 1 of 1 released mark"))));
  check("Teacher Released tab shows Appeals open after bulk toggle", await shows(o.getByText("Appeals open", { exact: true })));

  // -------------------------------------------------------------------------
  // 4. Student Graded tab -> Appeal Round 1 -> Approve -> Ungraded -> Re-grade -> Re-release -> Round 2 Reject & Close
  // -------------------------------------------------------------------------
  console.log("\n4. Multi-round Appeals (Approve -> Ungraded -> Re-release -> Reject & Close)");
  check("Student Graded tab live-updates to Appeal available via WS without reload", await shows(s.getByText("Appeal available")));
  await s.getByRole("link", { name: "View / Appeal" }).click();
  await s.waitForURL(/\/homework\//, { timeout: 120000 });
  check("Student sees Score: 5 / 6 & revealed Correct badges", await shows(s.getByText("Score: 5 / 6")) && await shows(s.getByText("Correct").first()));

  // Submit Round 1 appeal
  await s.getByRole("button", { name: "Appeal grade" }).click();
  await s.getByPlaceholder("Explain why you think a question deserves another look...").fill("pH meter is the exact tool for soil pH.");
  await s.getByRole("button", { name: "Send appeal" }).click();
  check("Student sees Appealed status", await shows(s.getByText("Appealed", { exact: true })));

  // Teacher Appeals tab -> Approve & move to Ungraded
  await o.getByRole("tab", { name: /^Appeals/ }).click();
  check("Teacher Appeals tab shows student appeal message", await shows(o.getByText("pH meter is the exact tool for soil pH.")));
  await o.getByPlaceholder("Explain your decision to the student...").fill("Fair point, re-grading Q3.");
  await o.getByRole("button", { name: "Approve & move to Ungraded" }).click();
  check("Appeal approved toast shown", await shows(o.getByText(/Appeal approved\. Moved to Ungraded/)));

  // Verify student Appeals & Graded tabs are empty while Submitted shows the Appeal approved indicator!
  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=appeals`, { waitUntil: "load" });
  check("Student Appeals tab is empty once teacher approves", await shows(s.getByText("No pending appeals")));
  await s.getByRole("tab", { name: /^Graded/ }).click();
  check("Approved appeal removed from Student Graded tab while re-grading", await shows(s.getByText("No graded marks yet")));
  await s.getByRole("tab", { name: /^Submitted/ }).click();
  check("Student Submitted tab shows Appeal approved · Re-grading indicator", await shows(s.getByText("Appeal approved · Re-grading")));

  // Teacher Ungraded tab -> Grade now -> bump Q3 to 1 (6/6) -> Save to Graded -> Go to Graded tab -> Allow re-appeal -> Release
  await o.getByRole("tab", { name: /^Ungraded/ }).click();
  check("Teacher Ungraded tab shows Approved appeal (re-grade)", await shows(o.getByText("Approved appeal (re-grade)")));
  await o.getByRole("link", { name: "Grade now" }).click();
  await o.waitForURL(/\?sub=/, { timeout: 120000 });
  await o.locator('input[type="number"]').nth(2).fill("1");
  await o.getByRole("button", { name: /Save to Graded \(6\/6\)/ }).click();
  check("Re-graded score saved to Graded", await shows(o.getByText(/Saved to Graded/)));
  check("Grading panel has no Release mark button (only Go to Graded tab)", (await o.getByRole("button", { name: "Release mark" }).count()) === 0);
  await o.getByRole("link", { name: "Go to Graded tab" }).click();
  await o.waitForURL(/hwTab=graded/, { timeout: 120000 });
  // Explicitly check "Allow re-appeal" on Graded tab to test Round 2!
  await o.getByLabel("Allow re-appeal").click();
  await o.getByRole("button", { name: "Release", exact: true }).click();
  check("Re-released mark toast shown", await shows(o.getByText(/Released .* mark/)));

  // Student sees 6/6 back in Graded with Re-graded indicator & submits Round 2 re-appeal
  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=graded`, { waitUntil: "load" });
  check(
    "Student Graded tab shows 6 / 6 with Re-graded & Re-appeal available indicators",
    (await shows(s.getByText("6 / 6"))) && (await shows(s.getByText("Re-graded"))) && (await shows(s.getByText("Re-appeal available"))),
  );
  await s.getByRole("link", { name: "View / Re-appeal" }).click();
  await s.waitForURL(/\/homework\//, { timeout: 120000 });
  await s.getByRole("button", { name: "Re-appeal grade" }).click();
  await s.getByPlaceholder("Explain why you think a question deserves another look...").fill("Checking if bonus points exist.");
  await s.getByRole("button", { name: "Send appeal" }).click();
  check("Round 2 re-appeal submitted", await shows(s.getByText("Appealed", { exact: true })));

  // Teacher Appeals tab -> Not approved (close appeals)
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=appeals`, { waitUntil: "load" });
  check("Teacher sees Round 2 appeal", await shows(o.getByText("Checking if bonus points exist.")));
  await o.getByPlaceholder("Explain your decision to the student...").fill("6/6 is already full marks; closing appeals.");
  await o.getByRole("button", { name: "Not approved (close appeals)" }).click();
  check("Appeals closed toast shown", await shows(o.getByText(/appeals closed/i)));

  // Student verifies Appeal not approved + Final · no appeals in Graded, empty Appeals tab, & mobile 390px layout
  await s.setViewportSize({ width: 390, height: 844 });
  await s.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=graded`, { waitUntil: "load" });
  check(
    "Student Graded tab shows Appeal not approved, Final · no appeals & teacher comment",
    (await shows(s.getByText("6 / 6"))) &&
      (await shows(s.getByText("Appeal not approved"))) &&
      (await shows(s.getByText(/Final · no appeals/))) &&
      (await shows(s.getByText(/6\/6 is already full marks/))),
  );
  const studentOverflow = await s.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("Student 4-tab workspace has zero horizontal overflow on 390px phone", !studentOverflow);

  await s.getByRole("tab", { name: /^Appeals/ }).click();
  check("Student Appeals tab is empty after Round 2 rejection", await shows(s.getByText("No pending appeals")));

  await o.setViewportSize({ width: 390, height: 844 });
  await o.goto(`${WEB}/learn/classes/${classId}?tab=homework&hwTab=released`, { waitUntil: "load" });
  check(
    "Teacher Released tab loads on phone with Appeal not approved & Final · appeals closed",
    (await shows(o.getByText("Appeal not approved", { exact: true }))) && (await shows(o.getByText("Final · appeals closed", { exact: true }))),
  );
  const ownerOverflow = await o.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("Teacher 6-tab workspace has zero horizontal overflow on 390px phone", !ownerOverflow);

  // Live LEARN_SYNC WebSocket nudge check: student sits on Graded tab (Final · no appeals),
  // teacher toggles Allow appeal ON -> student's tab updates automatically with ZERO reload!
  await s.getByRole("tab", { name: /^Graded/ }).click();
  check("Student Graded tab shows Final · no appeals before teacher toggle", await shows(s.getByText(/Final · no appeals/)));
  await o.getByRole("switch", { name: "Allow appeal" }).click();
  check("Student tab live-updates to Re-appeal available via LEARN_SYNC without reload", await shows(s.getByText("Re-appeal available"), 10000));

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
