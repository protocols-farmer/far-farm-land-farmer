// Browser test for Learn's library (phase 1), clicking through it like a member:
// the login gate, the first shelf, adding a PDF, a Word file and a Markdown file, the
// PDF drawn with selectable text, the Word file as text, search (and opening the page
// it found), a note written and saved, an editable copy of the PDF, sharing a shelf
// with another member (and turning the link off), deleting, and the phone layout.
// Client on :3055 (dev, NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
// (NODE_ENV=test, ALLOWED_ORIGINS=http://localhost:3055). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const OWNER = "feadmlearnx";
const VISITOR = "feadmlearny";
const FIXTURES = `${import.meta.dirname}/fixtures`;
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
const shows = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);
const gone = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "detached", timeout }).then(() => true, () => false);

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username IN ($1, $2)`, [OWNER, VISITOR]);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const watch = (page: any, label: string) => {
  page.on("console", (m: any) => { if (m.type() === "error") errors.push(`${label}: ${m.text()}`); });
  page.on("pageerror", (e: any) => errors.push(`${label} pageerror: ${e.message}`));
};

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  for (const name of [OWNER, VISITOR]) {
    await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
       VALUES ($1, $2, $3, $4, now(), now())`,
      [`${name}@example.com`, name, `Fe ${name.slice(-1)}`, hash],
    );
  }

  console.log("\n1. Logged out");
  const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const anon = await anonCtx.newPage();
  watch(anon, "anon");
  await anon.goto(`${WEB}/learn`, { waitUntil: "load", timeout: 900000 });
  check("a visitor is asked to log in", await shows(anon.getByRole("heading", { name: "Learn on Far Farm Land" }), 300000));
  check("its login link comes back to Learn", await shows(anon.locator('a[href="/login?callbackUrl=%2Flearn"]', { hasText: "Log in" })));
  await anonCtx.close();

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const visitorCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const [ctx, name] of [[ownerCtx, OWNER], [visitorCtx, VISITOR]] as const) {
    const res = await ctx.request.post(`${API}/auth/login`, { data: { identifier: name, password: PASSWORD } });
    if (res.status() !== 200) throw new Error(`login ${name}: ${res.status()}`);
  }
  const o = await ownerCtx.newPage();
  watch(o, "owner");

  console.log("\n2. The first shelf");
  await o.goto(`${WEB}/learn`, { waitUntil: "load", timeout: 900000 });
  check("an empty library invites a first shelf", await shows(o.getByRole("heading", { name: "Start with a shelf" }), 120000));
  check("the site's sidebar isn't there (Learn is full screen), the top bar is", await o.getByRole("link", { name: "Learn", exact: true }).isVisible() && await o.getByTitle("Back to Far Farm Land").isVisible());
  await o.getByRole("button", { name: "Create your first shelf" }).click();
  const shelfDialog = o.getByRole("dialog", { name: "New shelf" });
  check("the shelf dialog opens", await shows(shelfDialog));
  await shelfDialog.getByLabel("Name").fill("Soil course");
  await shelfDialog.getByLabel("Description (optional)").fill("Term one reading");
  await shelfDialog.getByRole("button", { name: "Create shelf" }).click();
  check("the new shelf opens", await shows(o.getByRole("heading", { level: 1, name: "Soil course" })) && await shows(o.getByText("Term one reading")));
  check("it's listed on the left", await shows(o.getByRole("navigation", { name: "Your shelves" }).getByRole("button", { name: /^Soil course/ })));

  console.log("\n3. Adding files");
  await o.getByRole("button", { name: "Add files" }).first().click();
  const upload = o.getByRole("dialog", { name: "Add files" });
  await upload.getByLabel("Choose files").setInputFiles([
    `${FIXTURES}/soil-and-light.pdf`,
    `${FIXTURES}/irrigation-plan.docx`,
    `${FIXTURES}/crop-rotation.md`,
  ]);
  check("three files wait in the list", await upload.getByRole("list", { name: "Files to add" }).getByRole("listitem").count() === 3);
  await upload.getByRole("button", { name: "Add 3 files" }).click();
  check("each one is added", await shows(upload.getByLabel("Added").nth(2), 60000));
  await upload.getByRole("button", { name: "Done" }).click();
  check("the three appear on the shelf", await shows(o.getByRole("link", { name: "soil-and-light" })) && await shows(o.getByRole("link", { name: "irrigation-plan" })) && await shows(o.getByRole("link", { name: "crop-rotation" })));
  check("with their kind and pages", await shows(o.getByText(/^PDF · 2 pages/)));

  console.log("\n4. Reading a PDF");
  await o.getByRole("link", { name: "soil-and-light" }).click();
  check("the reader opens with the title", await shows(o.getByRole("heading", { level: 1, name: "soil-and-light" }), 120000));
  check("the PDF is drawn", await shows(o.locator(".react-pdf__Page__canvas").first(), 120000));
  check("page 1 of 2", await shows(o.getByText("Page 1 of 2")));
  const textLayer = o.locator(".react-pdf__Page__textContent").first();
  check("its text can be selected (text layer)", await shows(textLayer, 30000) && /Healthy soil holds water/.test((await textLayer.textContent()) ?? ""), await textLayer.textContent().catch(() => ""));
  check("the shelf's books are on the left", await shows(o.getByRole("navigation", { name: "Books on this shelf" }).getByRole("link", { name: "irrigation-plan" })));
  await o.getByRole("button", { name: "Zoom in" }).click();
  check("zoom works", await shows(o.getByText("125%")));

  console.log("\n5. A Word file");
  await o.getByRole("navigation", { name: "Books on this shelf" }).getByRole("link", { name: "irrigation-plan" }).click();
  check("the Word file shows as text", await shows(o.getByText("Drip irrigation saves water on maize fields."), 60000));
  check("with a way to download the original", await shows(o.getByRole("link", { name: "Download the original" })));

  console.log("\n6. Search");
  await o.goto(`${WEB}/learn`, { waitUntil: "load" });
  await o.getByLabel("Search your library").fill("photosynthesis");
  const hit = o.getByText(/Page 2: …/);
  check("search finds the words inside the PDF, on page 2", await shows(hit, 30000) && /Photosynthesis/.test((await hit.textContent()) ?? ""));
  check("the address keeps the search", await o.waitForURL(/q=photosynthesis/, { timeout: 10000 }).then(() => true, () => false));
  await o.getByRole("link", { name: "soil-and-light" }).click();
  check("the result opens on its page", await shows(o.getByText("Page 2 of 2"), 120000));

  console.log("\n7. A note");
  await o.goto(`${WEB}/learn`, { waitUntil: "load" });
  await o.getByRole("button", { name: "New note" }).click();
  const noteDialog = o.getByRole("dialog", { name: "New note" });
  await noteDialog.getByLabel("Title").fill("Week 1 notes");
  await noteDialog.getByRole("button", { name: "Create note" }).click();
  const editor = o.locator(".ProseMirror").first();
  check("the editor opens on the new note", await shows(editor, 120000));
  await editor.click();
  await o.keyboard.type("Mulch keeps moisture in the soil.");
  await o.getByRole("button", { name: "Save" }).click();
  check("saved", await shows(o.getByText("Note saved.")));
  check("the note shows what was written", await shows(o.getByText("Mulch keeps moisture in the soil.")) && !(await o.locator(".ProseMirror[contenteditable=true]").count()));
  await o.getByRole("button", { name: "Edit" }).click();
  check("and can be edited again", await shows(o.locator(".ProseMirror[contenteditable=true]")));
  await o.getByRole("button", { name: "Cancel" }).click();

  console.log("\n8. An editable copy");
  await o.getByRole("navigation", { name: "Books on this shelf" }).getByRole("link", { name: "soil-and-light" }).click();
  await o.getByRole("heading", { level: 1, name: "soil-and-light" }).waitFor({ timeout: 60000 });
  await o.getByRole("button", { name: "Make editable" }).click();
  check("a copy opens, ready to edit", await shows(o.getByRole("heading", { level: 1, name: "soil-and-light (editable)" }), 60000) && await shows(o.locator(".ProseMirror[contenteditable=true]")));
  check("with the PDF's text, page by page", await shows(o.getByRole("heading", { name: "Page 2" })) && await shows(o.getByText("Photosynthesis turns sunlight into sugar.")));
  await o.getByRole("button", { name: "Cancel" }).click();

  console.log("\n9. Sharing a shelf");
  await o.goto(`${WEB}/learn`, { waitUntil: "load" });
  await o.getByRole("button", { name: "Options for shelf Soil course" }).click();
  await o.getByRole("menuitem", { name: "Share shelf" }).click();
  const share = o.getByRole("dialog", { name: "Share shelf" });
  await share.getByRole("switch", { name: "Share with a link" }).click();
  const linkBox = share.getByLabel("Share link");
  check("turning it on gives a link", await shows(linkBox));
  const link = await linkBox.inputValue();
  check("a Learn share link", /\/learn\/shared\/[A-Za-z0-9_-]{32}$/.test(link), link);
  await share.getByRole("button", { name: "Done" }).click();
  check("the shelf shows it's shared", await shows(o.getByRole("navigation", { name: "Your shelves" }).getByLabel("Shared")));

  const v = await visitorCtx.newPage();
  watch(v, "visitor");
  await v.goto(link, { waitUntil: "load", timeout: 900000 });
  check("another member opens the shelf, read only", await shows(v.getByRole("heading", { level: 1, name: "Soil course" }), 120000) && await shows(v.getByText("Shared shelf · Read only")));
  check("and sees who shared it", await shows(v.getByText(/Shared by/)));
  check("with its documents", await shows(v.getByRole("link", { name: "Week 1 notes" })) && await shows(v.getByRole("link", { name: "soil-and-light", exact: true })));
  await v.getByRole("link", { name: "soil-and-light", exact: true }).click();
  check("they can read the PDF", await shows(v.locator(".react-pdf__Page__canvas").first(), 120000));
  check("without edit or delete buttons", (await v.getByRole("button", { name: "Document options" }).count()) === 0 && (await v.getByRole("button", { name: "Edit" }).count()) === 0);

  await o.getByRole("button", { name: "Options for shelf Soil course" }).click();
  await o.getByRole("menuitem", { name: "Share shelf" }).click();
  await o.getByRole("dialog", { name: "Share shelf" }).getByRole("switch", { name: "Share with a link" }).click();
  await o.getByText("Link turned off. It doesn't work anymore.").waitFor({ timeout: 20000 });
  await o.getByRole("dialog", { name: "Share shelf" }).getByRole("button", { name: "Done" }).click();
  await v.goto(link, { waitUntil: "load" });
  check("once turned off, the link stops working", await shows(v.getByRole("heading", { name: "This link doesn't work" }), 60000));

  console.log("\n10. Deleting");
  await o.getByRole("button", { name: "Options for crop-rotation" }).click();
  await o.getByRole("menuitem", { name: "Delete" }).click();
  await o.getByRole("alertdialog", { name: "Delete this document?" }).getByRole("button", { name: "Delete" }).click();
  check("a deleted document leaves the shelf", await gone(o.getByRole("link", { name: "crop-rotation" })));

  console.log("\n11. On a phone");
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phoneCtx.request.post(`${API}/auth/login`, { data: { identifier: OWNER, password: PASSWORD } });
  const p = await phoneCtx.newPage();
  watch(p, "phone");
  await p.goto(`${WEB}/learn`, { waitUntil: "load" });
  check("shelves become a menu", await shows(p.getByRole("combobox", { name: "Shelf" }), 60000) && !(await p.getByRole("navigation", { name: "Your shelves" }).isVisible()));
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check("nothing runs off the side", !overflow);
  await phoneCtx.close();

  // Expected answers the browser reports anyway: who-am-I while logged out (401), and
  // the link that was turned off (404).
  const relevant = errors.filter(
    (e) =>
      !/Download the React DevTools|\[Fast Refresh\]|favicon/.test(e) &&
      !(e.startsWith("anon:") && e.includes("status of 401")) &&
      !(e.startsWith("visitor:") && e.includes("status of 404")),
  );
  check("no errors in the browser console", relevant.length === 0, relevant);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await browser.close();
  await cleanup();
  await runLearnCleanup();
  const left = await pool.query(`SELECT count(*) AS n FROM users WHERE username IN ($1, $2)`, [OWNER, VISITOR]);
  console.log(`left over: ${JSON.stringify({ users: left.rows[0].n })}`);
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
