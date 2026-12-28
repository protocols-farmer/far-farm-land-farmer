// Browser test for Learn's AI tutor (phase 2), on the member's own keys: with no key
// the tutor asks for one; Learn settings (a refused key shows the AI's reason, saving
// keys, only the last 4 characters shown, default AI and model, removing a key); the
// tutor beside a PDF (start a chat, ask about the page, answer streamed and shown as
// Markdown with the pages it read), a chat's model dropdown, asking about selected text
// and a picture of the page, stopping an answer, a second chat, the documents a chat
// reads, renaming, the "Ask AI" page, and the tutor as a sheet on a phone.
// Client on :3055 (dev, NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1), API on :5055
// with NODE_ENV=test (the built-in test AI answers; test keys starting "test-wrong" are
// refused). Run from server/.
const ROOT = `${import.meta.dirname}/../..`;
const { chromium } = await import("playwright-core");
const { readFileSync } = await import("node:fs");
const argon2 = (await import(`${ROOT}/node_modules/argon2/argon2.cjs`)).default;
const { pool } = await import(`${ROOT}/src/db/psql.ts`);
const { ARGON2_OPTIONS } = await import(`${ROOT}/src/features/auth/auth.types.ts`);
const { runLearnCleanup } = await import(`${ROOT}/src/features/learn/learn.cleanup.ts`);

const WEB = "http://localhost:3055";
const API = "http://localhost:5055/api/v1";
const PASSWORD = "Fe-admin-test-2026!x";
const NAME = "feadmlearnaix";
const FIXTURES = `${import.meta.dirname}/fixtures`;
let passed = 0;
let failed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info?: unknown) => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 600)); }
};
const shows = (locator: any, timeout = 20000): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);

const cleanup = async () => {
  await pool.query(`DELETE FROM users WHERE username = $1`, [NAME]);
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
  await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at)
     VALUES ($1, $2, 'Fe AI', $3, now(), now())`,
    [`${NAME}@example.com`, NAME, hash],
  );
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const login = await ctx.request.post(`${API}/auth/login`, { data: { identifier: NAME, password: PASSWORD } });
  if (login.status() !== 200) throw new Error(`login: ${login.status()}`);
  const shelf = (await (await ctx.request.post(`${API}/learn/shelves`, { data: { name: "Soil course" } })).json()).data.shelf;
  const pdf = (await (await ctx.request.post(`${API}/learn/shelves/${shelf.id}/documents`, {
    multipart: { file: { name: "soil-and-light.pdf", mimeType: "application/pdf", buffer: readFileSync(`${FIXTURES}/soil-and-light.pdf`) } },
  })).json()).data.document;
  await ctx.request.post(`${API}/learn/shelves/${shelf.id}/documents`, {
    multipart: { file: { name: "market-notes.txt", mimeType: "text/plain", buffer: readFileSync(`${FIXTURES}/market-notes.txt`) } },
  });

  const p = await ctx.newPage();
  watch(p, "desktop");

  console.log("\n1. No key yet, then Learn settings");
  await p.goto(`${WEB}/learn/doc/${pdf.id}`, { waitUntil: "load", timeout: 900000 });
  const tutor = p.getByRole("complementary", { name: "AI tutor" });
  check("the AI tutor is open beside the document", await shows(tutor, 120000));
  check("with no key it asks for one", await shows(tutor.getByText("Add your AI key")) && (await tutor.getByRole("button", { name: "Start a chat" }).count()) === 0);
  await tutor.getByRole("link", { name: "Add a key" }).click();
  check("Learn settings opens", await shows(p.getByRole("heading", { level: 1, name: "Learn settings" }), 300000));
  check("the top bar marks Settings", (await p.getByRole("link", { name: "Learn settings" }).getAttribute("class"))?.includes("text-primary") === true);
  const geminiRow = p.getByRole("region", { name: "Gemini key" });
  const claudeRow = p.getByRole("region", { name: "Claude key" });
  check("no keys yet", await shows(p.getByTestId("gemini-key-status").getByText("No key yet")) && await shows(p.getByTestId("claude-key-status").getByText("No key yet")));
  check("links to get a key", (await geminiRow.getByRole("link", { name: /Get a Gemini key/ }).getAttribute("href"))?.startsWith("https://aistudio.google.com") === true);
  check("no default AI without a key", (await p.getByRole("radio", { name: "Gemini", exact: true }).isDisabled()) && await shows(p.getByText("Add a key above to pick an AI.")));
  check(
    "no hardcoded model or voice dropdowns appear before keys are added",
    (await p.getByRole("combobox", { name: "Default Gemini model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "Default Claude model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "Default OpenAI model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "Gemini TTS model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "OpenAI TTS model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "Gemini transcription model" }).count()) === 0 &&
      (await p.getByRole("combobox", { name: "OpenAI transcription model" }).count()) === 0,
  );
  await geminiRow.getByLabel("Your Gemini API key").fill("test-wrong-0000");
  await geminiRow.getByRole("button", { name: "Save key" }).click();
  check("a refused key shows the AI's reason", await shows(geminiRow.getByRole("alert").getByText(/isn't valid/)));
  check(
    "the key box hides what's typed without triggering password managers",
    ((await geminiRow.getByLabel("Your Gemini API key").getAttribute("class")) ?? "").includes("mask-secret") &&
      (await geminiRow.getByLabel("Your Gemini API key").getAttribute("data-lpignore")) === "true",
  );
  await geminiRow.getByLabel("Your Gemini API key").fill("test-gemini-key-G7h8");
  await geminiRow.getByRole("button", { name: "Save key" }).click();
  check("a good key is saved; only its last 4 characters show", await shows(p.getByTestId("gemini-key-status").getByText(/Key saved: …G7h8/)) && (await p.getByText("test-gemini-key-G7h8").count()) === 0);
  check("with one key, Gemini is the default AI", (await p.getByRole("radio", { name: "Gemini", exact: true }).getAttribute("aria-checked")) === "true");
  await claudeRow.getByLabel("Your Claude API key").fill("test-claude-key-K9m0");
  await claudeRow.getByRole("button", { name: "Save key" }).click();
  check("a Claude key too", await shows(p.getByTestId("claude-key-status").getByText(/Key saved: …K9m0/)));
  await p.getByRole("radio", { name: "Claude" }).click();
  check("pick Claude as the default AI", await shows(p.getByText("Saved.", { exact: true })) && (await p.getByRole("radio", { name: "Claude" }).getAttribute("aria-checked")) === "true");
  check("the default models are the cheap ones", await shows(p.getByRole("combobox", { name: "Default Gemini model" }).getByText("Gemini 3.5 Flash Lite")) && await shows(p.getByRole("combobox", { name: "Default Claude model" }).getByText("Claude Haiku 5.5")));
  await p.getByRole("combobox", { name: "Default Gemini model" }).click();
  check("every model is listed, the default marked", (await p.getByRole("option").count()) > 5 && await shows(p.getByRole("option", { name: /Gemini 3\.5 Flash Lite\s*Default/ })));
  await p.getByRole("option", { name: "Gemini 3.6 Flash", exact: true }).click();
  check("pick another default model", await shows(p.getByRole("combobox", { name: "Default Gemini model" }).getByText("Gemini 3.6 Flash")));
  await p.goBack();

  console.log("\n2. The tutor beside a PDF");
  check("the tutor now offers a chat", await shows(tutor.getByText(/The AI reads the page you're on/), 60000));
  await tutor.getByRole("button", { name: "Start a chat" }).click();
  const box = tutor.getByRole("textbox", { name: "Your question" });
  check("a chat starts, with a question box", await shows(box));
  check("on the default AI and model (Claude Haiku)", await shows(tutor.getByRole("combobox", { name: "Model" }).getByText("Claude Haiku 5.5")));
  await p.locator(".react-pdf__Page__canvas").first().waitFor({ timeout: 120000 });
  check("the question shows the strict page context picker", await shows(tutor.getByTestId("page-context-trigger").getByText(/Page 1 of \d+/)));

  console.log("\n3. Asking");
  await box.fill("What is this page about?");
  await box.press("Enter");
  const answer = tutor.getByTestId("ai-answer").last();
  check("the question shows at once", await shows(tutor.getByTestId("ai-messages").getByText("What is this page about?", { exact: true })));
  check("the answer arrives", await shows(answer.getByText(/Test answer/), 30000));
  const answerText = (await answer.textContent()) ?? "";
  check("from Claude Haiku on the member's key, having strictly read only page 1", /from claude \(claude-haiku-5-5\), key …K9m0/.test(answerText) && /Pages read: soil-and-light p1\./.test(answerText), answerText);
  check("shown as Markdown (bold, list)", (await answer.locator("strong", { hasText: "Test answer" }).count()) === 1 && (await answer.locator("li").count()) === 2);
  check("with links to the page it read", (await answer.getByRole("link", { name: "p1" }).getAttribute("href")) === `/learn/doc/${pdf.id}?page=1`);
  check("the chat is named after the question", await shows(tutor.getByRole("combobox", { name: "Chat" }).getByText("What is this page about?")));

  await tutor.getByRole("combobox", { name: "Model" }).click();
  check("the chat's model list has both AIs, defaults marked", await shows(p.getByRole("group").filter({ hasText: "Gemini" }).first()) && (await p.getByRole("option", { name: /Default/ }).count()) === 2);
  await p.getByRole("option", { name: "Gemini 3.6 Flash", exact: true }).click();
  check("switch this chat's model", await shows(tutor.getByRole("combobox", { name: "Model" }).getByText("Gemini 3.6 Flash")));
  await box.fill("And now?");
  await box.press("Enter");
  const switchedAnswer = tutor.getByTestId("ai-answer").nth(1);
  check("the next answer comes from it", await shows(switchedAnswer.getByText(/from gemini \(gemini-3\.6-flash\), key …G7h8/), 30000), await switchedAnswer.textContent().catch(() => ""));

  console.log("\n4. Selected text and a picture of the page");
  const textLayer = p.locator(".react-pdf__Page__textContent").first();
  await textLayer.waitFor({ timeout: 30000 });
  const span = textLayer.locator("span", { hasText: "Healthy soil holds water" }).first();
  await span.dblclick();
  await span.evaluate((element: Element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const picked = window.getSelection()!;
    picked.removeAllRanges();
    picked.addRange(range);
  });
  await span.dispatchEvent("mouseup");
  check("selected text is kept for the AI", await shows(tutor.getByText(/Selected: “Healthy soil holds water/)));
  check("the AI tutor button shows there's a selection", (await p.getByRole("button", { name: "AI tutor" }).locator("span[aria-hidden]").count()) === 1);
  await tutor.getByRole("button", { name: "Add a picture" }).click();
  await p.getByRole("menuitem", { name: "Picture of page 1" }).click();
  check("a picture of the page is added", await shows(tutor.getByRole("img", { name: "The picture to send" })));
  await box.fill("Explain the selected sentence");
  await tutor.getByRole("button", { name: "Send" }).click();
  check("the question shows the passage and the picture", await shows(tutor.getByRole("blockquote").filter({ hasText: "Healthy soil holds water" }).first()));
  const second = tutor.getByTestId("ai-answer").nth(2);
  check("the AI got the selection", await shows(second.getByText(/Selection: Healthy soil holds water/), 30000), await second.textContent().catch(() => ""));
  check("and the picture (a JPEG of the page)", /Picture: yes \(image\/jpeg\)/.test((await second.textContent()) ?? ""));
  check("they are cleared after sending", (await tutor.getByText(/Selected: “/).count()) === 0 && (await tutor.getByRole("img", { name: "The picture to send" }).count()) === 0);

  console.log("\n5. Stopping an answer");
  await box.fill("Write a long answer [slow]");
  await box.press("Enter");
  await tutor.getByTestId("ai-pending").getByText(/Test/).waitFor({ timeout: 20000 });
  await tutor.getByRole("button", { name: "Stop" }).click();
  check("stopped: what arrived is kept, and says so", await shows(tutor.getByText("You stopped this answer."), 20000));
  check("the box is ready again", await shows(tutor.getByRole("button", { name: "Send" })));

  console.log("\n6. More chats, and the documents a chat reads");
  await tutor.getByRole("button", { name: "New chat" }).click();
  check("a new chat is empty", await shows(tutor.getByText(/Ask anything about this document/)));
  await tutor.getByRole("button", { name: "Chat options" }).click();
  await p.getByRole("menuitem", { name: "Documents it reads" }).click();
  const docsDialog = p.getByRole("dialog", { name: "Documents this chat reads" });
  check("the documents dialog lists the library (not this document)", await shows(docsDialog.getByText("market-notes")) && (await docsDialog.getByText("soil-and-light", { exact: true }).count()) === 0);
  await docsDialog.getByText("market-notes").click();
  check("up to 5", await shows(docsDialog.getByText("1 of 5 chosen")));
  await docsDialog.getByRole("button", { name: "Save" }).click();
  check("the chat now reads 1 other document", await shows(tutor.getByRole("button", { name: /1\/5/ })));
  await tutor.getByRole("button", { name: "Chat options" }).click();
  await p.getByRole("menuitem", { name: "Rename chat" }).click();
  const renameDialog = p.getByRole("dialog", { name: "Rename chat" });
  await renameDialog.getByLabel("Chat name").fill("Market questions");
  await renameDialog.getByRole("button", { name: "Save" }).click();
  check("renamed", await shows(tutor.getByRole("combobox", { name: "Chat" }).getByText("Market questions")));
  await tutor.getByRole("combobox", { name: "Chat" }).click();
  check("both chats are in the list", (await p.getByRole("option").count()) === 2);
  await p.getByRole("option", { name: "What is this page about?" }).click();
  check("the first chat opens again with its messages", await shows(tutor.getByText("Explain the selected sentence", { exact: true })));
  await tutor.getByRole("button", { name: "Close the AI tutor" }).click();
  check("the tutor can be closed", (await p.getByRole("complementary", { name: "AI tutor" }).count()) === 0);
  await p.getByRole("button", { name: "AI tutor" }).click();
  check("and opened again", await shows(p.getByRole("complementary", { name: "AI tutor" })));

  console.log("\n7. The Ask AI page");
  await p.getByRole("link", { name: "Ask AI" }).click();
  check("Ask AI opens", await shows(p.getByRole("heading", { name: "Ask the AI anything" }), 120000));
  await p.getByRole("main").getByRole("button", { name: "Start a chat" }).click();
  const pageBox = p.getByRole("textbox", { name: "Your question" });
  await pageBox.waitFor({ timeout: 20000 });
  check("a general chat has no page context chip", (await p.getByTestId("page-context-trigger").count()) === 0);
  await pageBox.fill("How should I store maize?");
  await pageBox.press("Enter");
  check("it answers", await shows(p.getByTestId("ai-answer").getByText(/You asked: How should I store maize\?/), 30000));
  check("the chat is listed, named after the question", await shows(p.getByRole("navigation", { name: "Chats" }).getByText("How should I store maize?")));
  check("the address points at the chat", /\/learn\/ai\?chat=/.test(p.url()));
  check("the open chat's header shows its new name", await shows(p.getByRole("heading", { level: 2, name: "How should I store maize?" })));
  check("the box fits a general chat", (await pageBox.getAttribute("placeholder")) === "Ask a question...");
  await p.getByRole("button", { name: "Chat options" }).click();
  await p.getByRole("menuitem", { name: "Delete chat" }).click();
  await p.getByRole("alertdialog").getByRole("button", { name: "Delete chat" }).click();
  check("a chat can be deleted", await shows(p.getByRole("heading", { name: "Ask the AI anything" })) && (await p.getByRole("navigation", { name: "Chats" }).getByText("How should I store maize?").count()) === 0);

  console.log("\n8. On a phone");
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.request.post(`${API}/auth/login`, { data: { identifier: NAME, password: PASSWORD } });
  const m = await phone.newPage();
  watch(m, "phone");
  await m.goto(`${WEB}/learn/doc/${pdf.id}`, { waitUntil: "load" });
  await m.getByRole("heading", { level: 1, name: "soil-and-light" }).waitFor({ timeout: 60000 });
  check("the tutor isn't squeezed beside the page", (await m.getByRole("complementary", { name: "AI tutor" }).isVisible().catch(() => false)) === false);
  await m.getByRole("button", { name: "AI tutor" }).click();
  const sheet = m.getByRole("dialog", { name: "AI tutor" });
  check("it opens as a sheet", await shows(sheet) && await shows(sheet.getByRole("textbox", { name: "Your question" })));
  check("with the newest chat open", await shows(sheet.getByRole("combobox", { name: "Chat" }).getByText("Market questions")));
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check("nothing runs off the side", !overflow);
  await phone.close();

  console.log("\n9. Removing a key");
  await p.getByRole("link", { name: "Learn settings" }).click();
  await p.getByRole("heading", { level: 1, name: "Learn settings" }).waitFor({ timeout: 60000 });
  await claudeRow.getByRole("button", { name: "Remove the Claude key" }).click();
  await p.getByRole("alertdialog").getByRole("button", { name: "Remove key" }).click();
  check("the key is removed", await shows(p.getByTestId("claude-key-status").getByText("No key yet")));
  check("Gemini becomes the default AI", (await p.getByRole("radio", { name: "Gemini", exact: true }).getAttribute("aria-checked")) === "true");

  // The 422 is the wrong key refused on purpose in part 1.
  const relevant = errors.filter((e) => !/Download the React DevTools|\[Fast Refresh\]|favicon|status of 422/.test(e));
  check("no errors in the browser console", relevant.length === 0, relevant);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await browser.close();
  await cleanup();
  await runLearnCleanup();
  const left = await pool.query(`SELECT count(*)::int AS n FROM users WHERE username = $1`, [NAME]);
  console.log(`left over: ${JSON.stringify({ users: left.rows[0].n })}`);
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
