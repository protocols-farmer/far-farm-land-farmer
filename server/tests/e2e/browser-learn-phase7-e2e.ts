// Browser test for Learn Phase 7 (Extras):
//  1. Personal Library: create shelf with Mahogany wood + Cobweb & hanging spider,
//     switch Grid -> Bookshelf view, customize book cover (Ornate Gilded + Forest Green),
//     reorder book slot (Move right) and verify persistence across reload
//  2. Shared shelf (/learn/shared/:token): automatically renders decorated wooden bookshelf
//  3. Class Shelf (/learn/classes/:id): toggle Bookshelf view, decorate class shelf
//     (Ebony + Brass corner filigree), customize class book cover (Linen Cloth + Navy Blue)
//  4. Whole-App AI (/learn/ai): click "Ask about Far Farm Land", verify Whole-app mode
//     switch is ON, click a starter prompt, verify answer includes "App context: yes",
//     toggle Whole-app mode OFF and verify persistence
//  5. 390px phone viewport check + zero console/page errors.
// Client on :3055, API on :5055 (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055).
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const USER = "feadmp7ba";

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
  await pool.query(`DELETE FROM users WHERE username = $1`, [USER]);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [`${USER}@example.com`, USER, "Phase 7 Tester", hash],
  );

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const loginRes = await ctx.request.post(`${API}/auth/login`, {
    data: { identifier: USER, password: PASSWORD },
  });
  if (loginRes.status() !== 200) throw new Error(`login failed: ${loginRes.status()}`);

  const page = await ctx.newPage();
  page.on("pageerror", (err: Error) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg: any) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  // =========================================================================
  // 1. Personal Library: wooden shelf creation, Bookshelf view, cover & reorder
  // =========================================================================
  console.log("\n1. Personal Library: decorated bookshelf, book cover & slot reorder");
  await page.goto(`${WEB}/learn`, { waitUntil: "domcontentloaded" });
  await shows(page.getByRole("button", { name: /Create your first shelf/i }));
  await page.getByRole("button", { name: /Create your first shelf/i }).click();

  await page.getByLabel("Name").fill("Heirloom Seeds");
  await page.getByLabel("Description (optional)").fill("Saved varieties & seed charts");
  await page.getByRole("radio", { name: "Mahogany" }).click();
  await page.getByRole("combobox", { name: "Shelf decoration" }).click();
  await page.getByRole("option", { name: "Cobweb & hanging spider" }).click();
  await page.getByRole("button", { name: "Create shelf" }).click();
  check("shelf created with Mahogany + Cobweb & hanging spider", await shows(page.getByText("Shelf created.")));

  // Fetch shelf ID & seed 2 notes via authenticated context request
  const shelvesRes = await ctx.request.get(`${API}/learn/shelves`);
  const shelvesJson = await shelvesRes.json();
  const shelf = shelvesJson.data.shelves[0];
  check(
    "shelf API stored woodTone=mahogany & decoration=cobweb_spider",
    shelf?.woodTone === "mahogany" && shelf?.decoration === "cobweb_spider",
    shelf,
  );

  const n1Res = await ctx.request.post(`${API}/learn/shelves/${shelf.id}/notes`, {
    data: { title: "Seed Saving", html: "<p>Dry heirloom seeds in cool shade.</p>" },
  });
  const n1 = (await n1Res.json()).data.document;
  const n2Res = await ctx.request.post(`${API}/learn/shelves/${shelf.id}/notes`, {
    data: { title: "Grafting Basics", html: "<p>Match cambium layers firmly.</p>" },
  });
  const n2 = (await n2Res.json()).data.document;

  await page.goto(`${WEB}/learn?shelf=${shelf.id}`, { waitUntil: "domcontentloaded" });
  await shows(page.getByRole("button", { name: "Bookshelf" }));
  await page.getByRole("button", { name: "Bookshelf" }).click();

  const shelfEl = page.getByTestId(`bookshelf-${shelf.id}`);
  check(
    "Bookshelf view renders wooden bookcase with Mahogany + cobweb_spider",
    (await shows(shelfEl)) &&
      (await shelfEl.getAttribute("data-wood")) === "mahogany" &&
      (await shelfEl.getAttribute("data-decoration")) === "cobweb_spider",
  );

  const book1El = page.getByTestId(`bookshelf-book-${n1.id}`);
  const book2El = page.getByTestId(`bookshelf-book-${n2.id}`);
  check(
    "both books appear on wooden shelf in slots 0 and 1",
    (await shows(book1El)) &&
      (await shows(book2El)) &&
      (await book1El.getAttribute("data-shelf-order")) === "0" &&
      (await book2El.getAttribute("data-shelf-order")) === "1",
  );

  // Customize Seed Saving cover -> Ornate Gilded + Forest Green
  await book1El.hover();
  await book1El.getByRole("button", { name: "Options for Seed Saving" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Customize cover" }).click();
  await page.getByRole("radio", { name: "Ornate Gilded" }).click();
  await page.getByRole("radio", { name: "Forest Green" }).click();
  await page.getByRole("button", { name: "Save cover" }).click();
  check("Customize cover dialog saves", await shows(page.getByText("Book cover saved.")));

  await page.reload({ waitUntil: "domcontentloaded" });
  const book1Reloaded = page.getByTestId(`bookshelf-book-${n1.id}`);
  check(
    "custom cover (artistic + forest) persists after reload in Bookshelf view",
    (await shows(book1Reloaded)) &&
      (await book1Reloaded.getAttribute("data-cover-style")) === "artistic" &&
      (await book1Reloaded.getAttribute("data-cover-color")) === "forest",
  );

  // Reorder Seed Saving via Move right -> swaps slot 0 <-> slot 1
  await book1Reloaded.hover();
  await book1Reloaded.getByRole("button", { name: "Options for Seed Saving" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Move right" }).click();
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: "domcontentloaded" });
  const b1Order = await page.getByTestId(`bookshelf-book-${n1.id}`).getAttribute("data-shelf-order");
  const b2Order = await page.getByTestId(`bookshelf-book-${n2.id}`).getAttribute("data-shelf-order");
  check("Move right swaps slots and persists after reload", b1Order === "1" && b2Order === "0", { b1Order, b2Order });

  // Real HTML5 drag-and-drop swap back (n1 slot 1 -> drag onto n2 slot 0)
  await page.getByTestId(`bookshelf-book-${n1.id}`).dragTo(page.getByTestId(`bookshelf-book-${n2.id}`));
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: "domcontentloaded" });
  const b1AfterDrag = await page.getByTestId(`bookshelf-book-${n1.id}`).getAttribute("data-shelf-order");
  const b2AfterDrag = await page.getByTestId(`bookshelf-book-${n2.id}`).getAttribute("data-shelf-order");
  check("HTML5 dragTo swaps slots on same shelf and persists", b1AfterDrag === "0" && b2AfterDrag === "1", {
    b1AfterDrag,
    b2AfterDrag,
  });

  // Second shelf (Oak + Ornate) + cross-shelf HTML5 drag-and-drop in "All documents" view
  const shelf2Res = await ctx.request.post(`${API}/learn/shelves`, {
    data: { name: "Field Notes", description: "Seasonal observations", woodTone: "oak", decoration: "ornate" },
  });
  const shelf2 = (await shelf2Res.json()).data.shelf;
  const n3Res = await ctx.request.post(`${API}/learn/shelves/${shelf2.id}/notes`, {
    data: { title: "Rainwater Harvesting", html: "<p>Capture roof runoff into cisterns.</p>" },
  });
  const n3 = (await n3Res.json()).data.document;
  await ctx.request.patch(`${API}/learn/documents/${n3.id}`, {
    data: { coverStyle: "minimal", coverColor: "amber" },
  });

  await page.goto(`${WEB}/learn`, { waitUntil: "domcontentloaded" });
  await shows(page.getByTestId(`bookshelf-${shelf.id}`));
  await shows(page.getByTestId(`bookshelf-${shelf2.id}`));

  const shotsDir = process.env.SHOTS_DIR;
  if (shotsDir) {
    await page.screenshot({ path: `${shotsDir}/p7-bookshelf-desktop.png`, fullPage: false });
  }

  // Drag n2 from Heirloom Seeds onto Field Notes wooden shelf
  await page.getByTestId(`bookshelf-book-${n2.id}`).dragTo(page.getByTestId(`bookshelf-${shelf2.id}`));
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: "domcontentloaded" });
  await shows(page.getByTestId(`bookshelf-${shelf2.id}`));
  const movedInsideShelf2 = await page
    .getByTestId(`bookshelf-${shelf2.id}`)
    .getByTestId(`bookshelf-book-${n2.id}`)
    .isVisible();
  check("HTML5 dragTo moves book across wooden shelves and persists", movedInsideShelf2);

  // Move n2 back to shelf1 via API so the shared shelf check has both books
  await ctx.request.put(`${API}/learn/documents/${n2.id}/position`, {
    data: { shelfId: shelf.id, shelfOrder: 1 },
  });

  // =========================================================================
  // 2. Shared shelf automatically renders decorated wooden bookshelf
  // =========================================================================
  console.log("\n2. Shared shelf decorated wooden bookshelf");
  const shareRes = await ctx.request.post(`${API}/learn/shelves/${shelf.id}/share`, { data: { enabled: true } });
  const shareToken = (await shareRes.json()).data.shelf.shareToken;
  await page.goto(`${WEB}/learn/shared/${shareToken}`, { waitUntil: "domcontentloaded" });
  const sharedShelfEl = page.getByTestId(`bookshelf-${shelf.id}`);
  check(
    "shared shelf renders decorated wooden bookshelf (mahogany + cobweb_spider)",
    (await shows(sharedShelfEl)) &&
      (await sharedShelfEl.getAttribute("data-wood")) === "mahogany" &&
      (await sharedShelfEl.getAttribute("data-decoration")) === "cobweb_spider",
  );
  check(
    "shared shelf shows customized artistic + forest book cover",
    (await page.getByTestId(`bookshelf-book-${n1.id}`).getAttribute("data-cover-style")) === "artistic" &&
      (await page.getByTestId(`bookshelf-book-${n1.id}`).getAttribute("data-cover-color")) === "forest",
  );

  // =========================================================================
  // 3. Class shelf decoration & book cover customization
  // =========================================================================
  console.log("\n3. Class shelf decoration & book cover");
  const clsRes = await ctx.request.post(`${API}/learn/classes`, {
    data: { name: "Orchard Guild", description: "Pruning & grafting workshop" },
  });
  const cls = (await clsRes.json()).data.class;
  const cnRes = await ctx.request.post(`${API}/learn/classes/${cls.id}/notes`, {
    data: { title: "Winter Pruning", html: "<p>Prune apple trees while dormant.</p>" },
  });
  const cn = (await cnRes.json()).data.document;

  await page.goto(`${WEB}/learn/classes/${cls.id}`, { waitUntil: "domcontentloaded" });
  await shows(page.getByRole("button", { name: "Bookshelf" }));
  await page.getByRole("button", { name: "Bookshelf" }).click();
  const classShelfEl = page.getByTestId(`bookshelf-${cls.shelfId}`);
  check("class Materials tab shows wooden Bookshelf view", await shows(classShelfEl));

  // Decorate class shelf -> Ebony + Brass corner filigree
  await page.getByRole("button", { name: "Decorate" }).click();
  await page.getByRole("radio", { name: "Ebony" }).click();
  await page.getByRole("combobox", { name: "Shelf decoration" }).click();
  await page.getByRole("option", { name: "Brass corner filigree" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  check("class decoration saved", await shows(page.getByText("Class saved.")));

  await page.waitForTimeout(400);
  check(
    "class bookshelf updates to ebony + ornate",
    (await classShelfEl.getAttribute("data-wood")) === "ebony" &&
      (await classShelfEl.getAttribute("data-decoration")) === "ornate",
  );

  // Customize class book cover -> Linen Cloth + Navy Blue
  const classBookEl = page.getByTestId(`bookshelf-book-${cn.id}`);
  await classBookEl.hover();
  await classBookEl.getByRole("button", { name: "Options for Winter Pruning" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Customize cover" }).click();
  await page.getByRole("radio", { name: "Linen Cloth" }).click();
  await page.getByRole("radio", { name: "Navy Blue" }).click();
  await page.getByRole("button", { name: "Save cover" }).click();
  check("class book cover saved", await shows(page.getByText("Book cover saved.")));
  await page.waitForTimeout(400);
  check(
    "class book cover updates to minimal + navy",
    (await classBookEl.getAttribute("data-cover-style")) === "minimal" &&
      (await classBookEl.getAttribute("data-cover-color")) === "navy",
  );

  // =========================================================================
  // 4. Whole-App AI Assistant (/learn/ai)
  // =========================================================================
  console.log("\n4. Whole-App AI Assistant (/learn/ai)");
  await ctx.request.put(`${API}/learn/ai/keys/gemini`, { data: { key: "test-gemini-p7-browser-5678" } });
  await page.goto(`${WEB}/learn/ai`, { waitUntil: "domcontentloaded" });
  const wholeAppBtn = page.getByRole("button", { name: "Ask about Far Farm Land" });
  check("Ask AI shows 'Ask about Far Farm Land' button", await shows(wholeAppBtn));
  await wholeAppBtn.click();

  const wholeAppSwitch = page.getByRole("switch", { name: "Whole-app mode" });
  check(
    "Whole-app mode switch is ON for new Whole-App chat",
    (await shows(wholeAppSwitch)) && (await wholeAppSwitch.getAttribute("aria-checked")) === "true",
  );

  const starterBtn = page.getByRole("button", { name: "Summarize my shelves and classes" });
  check("starter prompt buttons render for Whole-App chat", await shows(starterBtn));
  await starterBtn.click();

  const answerBlock = page.getByTestId("ai-answer").first();
  await shows(answerBlock, 25000);
  const answerText = (await answerBlock.textContent()) ?? "";
  check(
    "Whole-App AI answer confirms App context: yes with shelves=2 & classes=1",
    answerText.includes("App context: yes (guide=true, shelves=2, classes=1,"),
    answerText.slice(0, 300),
  );
  if (shotsDir) {
    await page.screenshot({ path: `${shotsDir}/p7-whole-app-ai.png`, fullPage: false });
  }

  // Toggle Whole-app mode OFF and verify persistence across reload
  await wholeAppSwitch.click();
  check("Whole-app mode turned off toast", await shows(page.getByText("Whole-app mode turned off.")));
  await page.reload({ waitUntil: "domcontentloaded" });
  const switchAfterReload = page.getByRole("switch", { name: "Whole-app mode" });
  check(
    "Whole-app mode OFF persists after reload",
    (await shows(switchAfterReload)) && (await switchAfterReload.getAttribute("aria-checked")) === "false",
  );

  // =========================================================================
  // 5. 390px phone viewport check + zero console/page errors
  // =========================================================================
  console.log("\n5. Phone viewport (390px) & zero errors");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${WEB}/learn?shelf=${shelf.id}`, { waitUntil: "domcontentloaded" });
  await shows(page.getByTestId(`bookshelf-${shelf.id}`));
  const libOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("Bookshelf view has no horizontal overflow on 390px phone", !libOverflow);
  if (shotsDir) {
    await page.screenshot({ path: `${shotsDir}/p7-bookshelf-phone.png`, fullPage: false });
  }

  await page.goto(`${WEB}/learn/ai`, { waitUntil: "domcontentloaded" });
  await shows(page.getByRole("heading", { name: "Ask AI" }));
  const aiOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check("Ask AI has no horizontal overflow on 390px phone", !aiOverflow);

  check("zero console/page errors throughout run", errors.length === 0, errors);
} catch (err) {
  failed++;
  failures.push(`UNCAUGHT: ${String(err)}`);
  console.error(err);
} finally {
  await browser.close();
  await cleanup();
  await pool.end();
  console.log(`\nPhase 7 Browser E2E: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    console.log("Failures:", failures);
    process.exit(1);
  }
}
