// Browser test for the forms and pages outside chat that read live form values or sync
// from saved data: profile (character counters), change password (strength meter),
// comments (write, edit), guides (step from the URL, sidebar, step and section forms
// with the saved picture), the project journey form, and the post edit page's pictures (saved ones and a new cropped one, not uploaded).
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
const USER = "feadmforms";
// A picture the web app serves itself (client/public), so the test needs no internet.
const PICTURE = (_id: number) => "/open.png";
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 500)); }
};
// Waits up to `timeout` for the element to show (isVisible() would look only once).
const shows = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

// A real 16x16 green PNG, for the cropper.
const { deflateSync, crc32 } = await import("node:zlib");
const pngChunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData) >>> 0);
  return Buffer.concat([length, typeAndData, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(16, 0);
ihdr.writeUInt32BE(16, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const pixelRows = [];
for (let y = 0; y < 16; y++) {
  pixelRows.push(Buffer.from([0]));
  for (let x = 0; x < 16; x++) pixelRows.push(Buffer.from([0, 160, 0]));
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(Buffer.concat(pixelRows))),
  pngChunk("IEND", Buffer.alloc(0)),
]);

const cleanup = async () => {
  // Posts outlive their author ("Deleted user"), so they go first, on their own.
  await pool.query(`DELETE FROM posts WHERE title LIKE '[e2e]%'`);
  await pool.query(`DELETE FROM users WHERE username = $1`, [USER]);
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];

try {
  await cleanup();
  const hash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  const user = await pool.query<{ id: string }>(
    `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
     VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
    [`${USER}@example.com`, USER, "Forms Tester", hash],
  );
  const userId = user.rows[0]!.id;

  // Three posts by the test user: a blog (comments, carousel), a guide and a project.
  const newPost = async (category: string, title: string) => {
    const post = await pool.query<{ id: string }>(
      `INSERT INTO posts (author_id, category, title, description, content, created_at, updated_at, published_at)
       VALUES ($1, $2, $3, 'A test post for the forms suite.', 'Some content for the forms suite.', now(), now(), now())
       RETURNING id`,
      [userId, category, title],
    );
    const postId = post.rows[0]!.id;
    await pool.query(`INSERT INTO post_stats (post_id, views_count, shares_count) VALUES ($1, 0, 0)`, [postId]);
    for (const [position, pictureId] of [1301856, 2132250].entries()) {
      await pool.query(
        `INSERT INTO post_images (post_id, url, public_id, width, height, position) VALUES ($1, $2, $3, 1200, 800, $4)`,
        [postId, PICTURE(pictureId), `e2e-forms-${postId}-${position}`, position],
      );
    }
    return postId;
  };
  const blogId = await newPost("BLOG", "[e2e] Forms blog");
  const guideId = await newPost("GUIDE", "[e2e] Forms guide");
  const projectId = await newPost("PROJECT", "[e2e] Forms project");
  const stepIds: string[] = [];
  const sectionIds: string[] = [];
  for (const position of [1, 2]) {
    const step = await pool.query<{ id: string }>(
      `INSERT INTO guide_steps (post_id, title, description, position) VALUES ($1, $2, 'What this step is about.', $3) RETURNING id`,
      [guideId, `Step number ${position}`, position],
    );
    stepIds.push(step.rows[0]!.id);
    const section = await pool.query<{ id: string }>(
      `INSERT INTO guide_sections (step_id, title, content, image_url, image_public_id, image_width, image_height, position)
       VALUES ($1, $2, 'Section text.', $3, $4, 1200, 800, 1) RETURNING id`,
      [step.rows[0]!.id, `Section of step ${position}`, PICTURE(1301856), `e2e-forms-section-${position}`],
    );
    sectionIds.push(section.rows[0]!.id);
  }
  await pool.query(
    `INSERT INTO project_journey_entries (post_id, version, entry_date, title, description, category)
     VALUES ($1, 'v0.1.0', current_date, 'First prototype', 'It works on the bench.', 'FEATURE')`,
    [projectId],
  );

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const login = await ctx.request.post(`${API}/auth/login`, { data: { identifier: USER, password: PASSWORD } });
  if (login.status() !== 200) throw new Error(`login: ${login.status()}`);
  const p = await ctx.newPage();
  p.on("console", (m: any) => { if (m.type() === "error") errors.push(m.text()); });
  p.on("pageerror", (e: any) => errors.push(`pageerror: ${e.message}`));

  console.log("\n1. Profile: counters follow the typing");
  await p.goto(`${WEB}/profile`, { waitUntil: "load", timeout: 900000 });
  await p.getByRole("button", { name: /Edit profile/ }).first().click({ timeout: 300000 });
  const displayName = p.locator("#displayName");
  await displayName.fill("Forms Tester Two");
  check("display name counter counts 16", await shows(p.getByText(/^16 \/ \d+$/)));
  await p.locator("#bio").fill("Hello");
  check("bio counter counts 5", await shows(p.getByText(/^5 \/ \d+$/)));
  await p.getByRole("button", { name: "Save changes" }).click();
  let saved = false;
  for (let i = 0; i < 40 && !saved; i++) {
    const row = await pool.query(`SELECT display_name FROM users WHERE id = $1`, [userId]);
    saved = row.rows[0]?.display_name === "Forms Tester Two";
    if (!saved) await p.waitForTimeout(250);
  }
  check("the new name is saved", saved);

  console.log("\n2. Change password: the strength meter follows the typing");
  await p.goto(`${WEB}/profile`, { waitUntil: "load", timeout: 900000 });
  const newPassword = p.locator("#newPassword");
  await newPassword.waitFor({ timeout: 300000 });
  await newPassword.fill("abc");
  check("short password: Too short", await shows(p.getByText("Strength: Too short")));
  await newPassword.fill("Much-longer-Passw0rd!");
  check("long mixed password: Strong", await shows(p.getByText("Strength: Strong")));

  console.log("\n3. Comments: write, then edit (the form starts from the saved text)");
  await p.goto(`${WEB}/posts/${blogId}`, { waitUntil: "load", timeout: 900000 });
  const commentBox = p.getByPlaceholder("Add a comment... (use @username to mention someone)");
  await commentBox.fill("A first comment from the forms suite.", { timeout: 300000 });
  await p.getByRole("button", { name: "Post", exact: true }).click();
  check("the comment shows", await shows(p.getByText("A first comment from the forms suite.")));
  await p.getByRole("button", { name: "Comment options" }).first().click();
  await p.getByRole("menuitem", { name: "Edit" }).click();
  const editBox = p.locator("textarea").filter({ hasText: "A first comment from the forms suite." });
  check("the edit form starts from the saved text", await shows(editBox));
  await editBox.fill("An edited comment from the forms suite.");
  await p.locator('button[type="submit"]', { hasText: "Save" }).click();
  // The saved comment's paragraph (while editing, the box's highlight layer holds the text too).
  check("the edit shows", await shows(p.locator("p", { hasText: "An edited comment from the forms suite." })));

  console.log("\n4. Guide: the step from the URL, and the sidebar");
  await p.goto(`${WEB}/posts/${guideId}?activeStepId=${stepIds[1]}`, { waitUntil: "load", timeout: 900000 });
  check("the URL's step opens", await shows(p.getByRole("heading", { name: "Step number 2" }).first(), 300000));
  check("its sections are listed in the sidebar", await shows(p.getByText("Section of step 2").first()));
  await p.getByText("Step number 1", { exact: true }).first().click();
  check("another step opens from the sidebar", await shows(p.getByRole("heading", { name: "Step number 1" }).first()));

  console.log("\n5. Guide forms");
  await p.goto(`${WEB}/posts/${guideId}/steps/${stepIds[0]}/sections/${sectionIds[0]}/edit`, { waitUntil: "load", timeout: 900000 });
  check("section form: the saved picture shows", await shows(p.getByAltText("Image preview"), 300000));
  check("section form: counter starts from the saved title", await shows(p.getByText(`${"Section of step 1".length} / 150`)));
  await p.locator('input[name="title"]').fill("Section, renamed");
  check("section form: counter follows the typing", await shows(p.getByText(`${"Section, renamed".length} / 150`)));
  await p.goto(`${WEB}/posts/${guideId}/steps/create`, { waitUntil: "load", timeout: 900000 });
  await p.locator('input[name="title"]').fill("A brand new step", { timeout: 300000 });
  check("step form: counter follows the typing", await shows(p.getByText(`${"A brand new step".length} / 150`)));

  console.log("\n6. Project journey: edit an entry");
  await p.goto(`${WEB}/posts/${projectId}`, { waitUntil: "load", timeout: 900000 });
  await p.getByRole("tab", { name: /Journey/ }).click({ timeout: 300000 });
  await p.getByRole("button", { name: "Entry options" }).first().click({ timeout: 60000 });
  await p.getByRole("menuitem", { name: "Edit" }).click();
  check("the form starts from the entry (title counter)", await shows(p.getByText(`${"First prototype".length} / 255`)));
  await p.getByRole("dialog").locator('input[name="title"]').fill("First prototype, revised");
  check("the counter follows the typing", await shows(p.getByText(`${"First prototype, revised".length} / 255`)));
  await p.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  let journeySaved = false;
  for (let i = 0; i < 40 && !journeySaved; i++) {
    const row = await pool.query(`SELECT title FROM project_journey_entries WHERE post_id = $1`, [projectId]);
    journeySaved = row.rows[0]?.title === "First prototype, revised";
    if (!journeySaved) await p.waitForTimeout(250);
  }
  check("the change is saved", journeySaved);

  console.log("\n7. Post edit: saved pictures, and a new cropped one");
  await p.goto(`${WEB}/posts/${blogId}/update`, { waitUntil: "load", timeout: 900000 });
  const existing = p.getByAltText("Existing image");
  await existing.first().waitFor({ timeout: 300000 });
  check("both saved pictures show", (await existing.count()) === 2);
  await p.locator('input[type="file"]').first().setInputFiles({ name: "green.png", mimeType: "image/png", buffer: PNG });
  await p.getByRole("button", { name: "Crop & save" }).click({ timeout: 30000 });
  check("the cropped picture shows as a preview", await shows(p.getByAltText("Preview 1")));

  check("no errors in the browser console", errors.length === 0, errors);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await cleanup();
  const leftPosts = await pool.query(`SELECT count(*) AS n FROM posts WHERE title LIKE '[e2e]%'`);
  const leftUsers = await pool.query(`SELECT count(*) AS n FROM users WHERE username = $1`, [USER]);
  console.log(`left over: ${JSON.stringify({ posts: leftPosts.rows[0].n, users: leftUsers.rows[0].n })}`);
  await browser.close();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
