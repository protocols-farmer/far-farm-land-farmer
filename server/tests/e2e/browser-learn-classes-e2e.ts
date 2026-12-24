// Browser test for Learn Classes (phase 3), clicking through it like real members:
// creating a class, uploading files, adding from personal library, creating a class note,
// reading class docs as a participant (read-only + AI tutor), opening the private class
// chat (with "Class" back button, visible under Joined rooms with "Class · Private" badge,
// hidden from All rooms), instant join link, approval-gated join request + owner approval,
// in-app invite by username + accept, leave, remove member, phone layout, and delete class.
// Client on :3055 (dev, NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
// (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const OWNER = "feadmclsba";
const BOB = "feadmclsbb";
const CAROL = "feadmclsbc";
const DAVE = "feadmclsbd";
const USERS = [OWNER, BOB, CAROL, DAVE];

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
const gone = (locator: any, timeout = 25000): Promise<boolean> =>
  locator.waitFor({ state: "detached", timeout }).then(() => true, () => false);

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username = ANY($1::text[])`, [USERS]);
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
  for (const name of USERS) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now())`,
      [`${name}@example.com`, name, `Fe ${name.slice(-1).toUpperCase()}`, hash],
    );
  }

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const carolCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const daveCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const [ctx, name] of [
    [ownerCtx, OWNER],
    [bobCtx, BOB],
    [carolCtx, CAROL],
    [daveCtx, DAVE],
  ] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }

  // Give Owner one personal shelf + personal note so we can test "Add from my library"
  const shelfRes = await ownerCtx.request.post(`${API}/learn/shelves`, {
    data: { name: "Personal Notes", description: "My private shelf" },
  });
  const shelfJson = await shelfRes.json();
  await ownerCtx.request.post(`${API}/learn/shelves/${shelfJson.data.shelf.id}/notes`, {
    data: { title: "Vermicompost Checklist", html: "<p>Keep bedding moist and aerated for red wigglers.</p>" },
  });

  const o = await ownerCtx.newPage();
  const b = await bobCtx.newPage();
  const c = await carolCtx.newPage();
  const d = await daveCtx.newPage();
  watch(o, "owner");
  watch(b, "bob");
  watch(c, "carol");
  watch(d, "dave");

  // -------------------------------------------------------------------------
  // 1. Classes page & create class
  // -------------------------------------------------------------------------
  console.log("\n1. Classes page & creating a class");
  await o.goto(`${WEB}/learn/classes`, { waitUntil: "load", timeout: 900000 });
  check("Classes heading is visible", await shows(o.getByRole("heading", { level: 1, name: "Classes" }), 180000));
  check("Top bar shows Classes link", await shows(o.getByRole("link", { name: /^Classes/ })));
  check("Empty state invites creating first class", await shows(o.getByRole("heading", { name: "No classes yet" })));

  await o.getByRole("button", { name: "Create your first class" }).click();
  const createDialog = o.getByRole("dialog", { name: "New class" });
  check("New class dialog opens", await shows(createDialog));
  await createDialog.getByLabel("Name").fill("Compost Lab");
  await createDialog.getByLabel("Description (optional)").fill("Weekly soil study group");
  await createDialog.getByRole("button", { name: "Create class" }).click();

  check("Redirects to class detail page", await shows(o.getByRole("heading", { level: 1, name: "Compost Lab" }), 60000));
  check("Description is shown", await shows(o.getByText("Weekly soil study group")));
  check("Open class chat button is visible", await shows(o.getByRole("link", { name: /Open class chat/ })));

  const classUrl = o.url();
  const classId = classUrl.split("/learn/classes/")[1]!.split("?")[0]!;

  // -------------------------------------------------------------------------
  // 2. Class shelf: upload, copy from personal library, and search
  // -------------------------------------------------------------------------
  console.log("\n2. Class materials (upload + copy from personal library)");
  await o.getByRole("button", { name: "Add files" }).first().click();
  const uploadDialog = o.getByRole("dialog", { name: "Add files to class" });
  check("Upload dialog opens", await shows(uploadDialog));
  await uploadDialog.locator('input[type="file"]').setInputFiles({
    name: "rhizobia-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Rhizobia bacteria form nodules on legume roots to fix atmospheric nitrogen."),
  });
  await uploadDialog.getByRole("button", { name: "Upload", exact: true }).click();
  check("Uploaded file appears on class shelf", await shows(o.getByRole("link", { name: "rhizobia-notes" })));

  await o.getByRole("button", { name: "Add from my library" }).first().click();
  const copyDialog = o.getByRole("dialog", { name: "Add from my library" });
  check("Copy from library dialog lists personal note", await shows(copyDialog.getByText("Vermicompost Checklist")));
  await copyDialog.getByRole("button", { name: "Add", exact: true }).click();
  check("Copy button changes to Added", await shows(copyDialog.getByRole("button", { name: "Added" })));
  await copyDialog.getByRole("button", { name: "Done" }).click();
  check("Copied note appears on class shelf", await shows(o.getByRole("link", { name: "Vermicompost Checklist" })));

  // Get join link from dialog
  await o.getByRole("button", { name: "Join link" }).click();
  const linkDialog = o.getByRole("dialog", { name: "Join link" });
  check("Join link dialog opens", await shows(linkDialog));
  const joinUrl = await linkDialog.locator("#class-join-url").inputValue();
  check("Join link points to /learn/classes/join/", joinUrl.includes("/learn/classes/join/"), joinUrl);
  await linkDialog.getByRole("button", { name: "Done" }).click();

  // -------------------------------------------------------------------------
  // 3. Instant join link + participant read-only reader + private class chat
  // -------------------------------------------------------------------------
  console.log("\n3. Instant join link, participant read-only reader & private class chat");
  await b.goto(joinUrl, { waitUntil: "load", timeout: 900000 });
  check("Bob sees class invite preview", await shows(b.getByRole("heading", { level: 1, name: "Compost Lab" }), 180000));
  await b.getByRole("button", { name: "Join class" }).click();
  check("Bob lands on class page after joining", await shows(b.getByRole("heading", { level: 1, name: "Compost Lab" }), 60000));
  check("Bob sees Member badge", await shows(b.getByText("Member", { exact: true }).first()));
  check("Bob does NOT see Add files button", !(await b.getByRole("button", { name: "Add files" }).isVisible()));

  // Search class materials as Bob and open the doc in DocumentReader
  await b.getByLabel("Search class materials").fill("rhizobia");
  check("Search highlights match for Bob", await shows(b.locator("mark", { hasText: /rhizobia/i })));
  await b.getByRole("link", { name: "rhizobia-notes" }).click();
  check("Class doc opens in DocumentReader", await shows(b.getByRole("heading", { level: 1, name: "rhizobia-notes" }), 120000));
  check("Reader shows Read only for participant", await shows(b.getByText(/Read only/)));
  check("Reader keeps AI tutor button for participant", await shows(b.getByRole("button", { name: "AI tutor", exact: true })));
  check("Reader hides Edit/Delete options for participant", !(await b.getByRole("button", { name: "Document options" }).isVisible()));

  // Back to class and open class chat
  await b.getByRole("link", { name: "Compost Lab" }).first().click();
  check("Back to class link works from reader", await shows(b.getByRole("link", { name: /Open class chat/ })));
  await b.getByRole("link", { name: /Open class chat/ }).click();
  await b.waitForURL(/\/chat\//, { timeout: 180000 });
  check("Class chat opens in Chat", await shows(b.getByRole("heading", { level: 1, name: "Compost Lab" }), 180000));
  check("Class chat header shows Class back link", await shows(b.getByRole("link", { name: "Class", exact: true }), 60000));

  // Check Chat Lobby: hidden from All rooms, visible in Joined with Class · Private
  await b.goto(`${WEB}/chat?tab=JOINED`, { waitUntil: "load", timeout: 900000 });
  check("Class room appears under Chat -> Joined", await shows(b.getByRole("heading", { level: 2, name: "Compost Lab" }), 120000));
  check("Class room card shows Class · Private label", await shows(b.getByText("· Private")));
  await b.getByRole("button", { name: "All rooms" }).click();
  await b.waitForTimeout(800);
  check("Class room is hidden from Chat -> All rooms", !(await b.getByRole("heading", { level: 2, name: "Compost Lab" }).isVisible()));

  // -------------------------------------------------------------------------
  // 4. Approval-gated join link + in-app invite by username
  // -------------------------------------------------------------------------
  console.log("\n4. Approval-gated join link & in-app invite");
  await o.getByRole("button", { name: "Join link" }).click();
  const linkDialog2 = o.getByRole("dialog", { name: "Join link" });
  await linkDialog2.getByLabel("Require my approval").click();
  await o.waitForTimeout(500);
  await linkDialog2.getByRole("button", { name: "Done" }).click();

  await c.goto(joinUrl, { waitUntil: "load", timeout: 900000 });
  check("Carol sees Request to join button", await shows(c.getByRole("button", { name: "Request to join" }), 120000));
  await c.getByRole("button", { name: "Request to join" }).click();
  check("Carol sees pending confirmation", await shows(c.getByText(/Waiting for the owner to approve/)));

  // Owner approves Carol on Members tab
  await o.getByRole("tab", { name: /Members/ }).click();
  await o.reload({ waitUntil: "load" });
  await o.getByRole("tab", { name: /Members/ }).click();
  check("Owner sees Carol in Join requests", await shows(o.getByText(`@${CAROL}`)));
  await o.getByRole("button", { name: "Approve" }).click();
  check("Approve toast shown & Carol joins members", await shows(o.getByText(/joined the class/)));

  // Owner invites Dave by username
  await o.getByLabel("Username to invite").fill(DAVE);
  await o.getByRole("button", { name: "Invite", exact: true }).click();
  check("Owner sees Dave in Pending invites", await shows(o.getByText(`@${DAVE}`)));

  // Dave accepts invite on /learn/classes
  await d.goto(`${WEB}/learn/classes`, { waitUntil: "load", timeout: 900000 });
  check("Dave sees incoming invite card", await shows(d.getByRole("button", { name: "Accept" }), 120000));
  await d.getByRole("button", { name: "Accept" }).click();
  check("Dave lands on Compost Lab after accepting", await shows(d.getByRole("heading", { level: 1, name: "Compost Lab" }), 60000));

  // -------------------------------------------------------------------------
  // 5. Leave, remove member, phone layout & delete class
  // -------------------------------------------------------------------------
  console.log("\n5. Leave, remove member, phone layout & delete class");
  await d.getByRole("button", { name: "Leave class" }).click();
  const leaveDialog = d.getByRole("alertdialog");
  check("Leave confirmation opens", await shows(leaveDialog));
  await leaveDialog.getByRole("button", { name: "Leave class" }).click();
  check("Dave returns to /learn/classes with empty state", await shows(d.getByRole("heading", { name: "No classes yet" })));

  // Owner removes Bob
  await o.reload({ waitUntil: "load" });
  await o.getByRole("tab", { name: /Members/ }).click();
  await o.getByRole("button", { name: `Remove ${BOB}` }).click();
  const removeDialog = o.getByRole("alertdialog");
  await removeDialog.getByRole("button", { name: "Remove" }).click();
  check("Bob removed from member roster", await gone(o.getByRole("button", { name: `Remove ${BOB}` })));

  // Phone layout check (390x844)
  await o.setViewportSize({ width: 390, height: 844 });
  await o.goto(`${WEB}/learn/classes/${classId}`, { waitUntil: "load" });
  check("Phone class page renders cleanly", await shows(o.getByRole("heading", { level: 1, name: "Compost Lab" })));
  const overflow = await o.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("No horizontal overflow on phone (390px)", !overflow);
  const topBarHeight = await o.locator("header").first().evaluate((el: HTMLElement) => el.getBoundingClientRect().height);
  check("Learn top bar stays compact on phone (<= 56px)", topBarHeight <= 56, { topBarHeight });

  // Delete class
  await o.setViewportSize({ width: 1280, height: 800 });
  await o.getByRole("button", { name: "Class options" }).click();
  await o.getByRole("menuitem", { name: "Delete class" }).click();
  const delDialog = o.getByRole("alertdialog");
  await delDialog.getByRole("button", { name: "Delete class" }).click();
  check("Owner returns to empty /learn/classes after delete", await shows(o.getByRole("heading", { name: "No classes yet" })));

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
