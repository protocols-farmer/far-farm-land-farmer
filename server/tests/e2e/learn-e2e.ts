// Learn library end-to-end (phase 1): shelves, uploads (PDF, Word, text, Markdown),
// what is refused, the reader's data, the original file, search, notes, editable
// copies, moving, sharing links, deleting, and the cleanup of deleted files.
// API on :5055, NODE_ENV=test. Uses Cloudinary (PDF and Word files are stored there).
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
    console.log(`  FAIL ${name}`, info === undefined ? "" : JSON.stringify(info).slice(0, 700));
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
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json, headers: res.headers };
};
const login = async (username: string): Promise<Session> => {
  const res = await fetch(API + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: username, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${await res.text()}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
};
const fileForm = (name: string, bytes: Uint8Array | string, type = "application/octet-stream", title?: string) => {
  const form = new FormData();
  if (title !== undefined) form.append("title", title);
  form.append("file", new Blob([bytes], { type }), name);
  return form;
};

const NAMES = ["feadmlearna", "feadmlearnb", "feadmlearnc"];
const redis = new Redis(REDIS_URL);
const ids: Record<string, string> = {};

const cleanupData = async () => {
  const users = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE 'feadmlearn%'`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'feadmlearn%'`);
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
    // C never verified their email.
    const verified = name === "feadmlearnc" ? null : new Date();
    const r = await pool.query(
      `INSERT INTO users (email, username, display_name, password_hash, password_changed_at, email_verified_at, role)
       VALUES ($1, $2, $3, $4, now(), $5, 'user') RETURNING id`,
      [`${name}@example.com`, name, `Fe ${name.slice(10)}`, hash, verified],
    );
    ids[name] = r.rows[0].id;
  }
  const a = await login("feadmlearna");
  const b = await login("feadmlearnb");
  const c = await login("feadmlearnc");

  console.log("\n# Shelves");
  check("logged out: 401", (await call(null, "GET", "/learn/shelves")).status === 401);
  const empty = await call(a, "GET", "/learn/shelves");
  check("a new library is empty, with its limits", empty.status === 200 && empty.json?.data?.shelves?.length === 0 && empty.json.data.usage.usedBytes === 0 && empty.json.data.usage.maxBytes > 0, empty.json);
  const unverified = await call(c, "POST", "/learn/shelves", { name: "Mine" });
  check("an unverified email can't create shelves", unverified.status === 403, unverified.json);
  const blankName = await call(a, "POST", "/learn/shelves", { name: "   " });
  check("a shelf needs a name", blankName.status === 400 && !!blankName.json?.error?.fields?.name, blankName.json);
  const course = await call(a, "POST", "/learn/shelves", { name: "  Soil   course ", description: "Term 1" });
  const courseId = course.json?.data?.shelf?.id;
  check("create a shelf (spaces tidied)", course.status === 201 && course.json.data.shelf.name === "Soil course" && course.json.data.shelf.documentCount === 0, course.json);
  const dup = await call(a, "POST", "/learn/shelves", { name: "SOIL COURSE" });
  check("no two shelves with the same name (any case)", dup.status === 409 && dup.json?.error?.code === "SHELF_NAME_TAKEN", dup.json);
  const other = await call(a, "POST", "/learn/shelves", { name: "Reading" });
  const otherId = other.json?.data?.shelf?.id;
  const renamed = await call(a, "PATCH", `/learn/shelves/${otherId}`, { name: "Reading list", description: "Later" });
  check("rename a shelf", renamed.status === 200 && renamed.json.data.shelf.name === "Reading list" && renamed.json.data.shelf.description === "Later", renamed.json);
  const renameClash = await call(a, "PATCH", `/learn/shelves/${otherId}`, { name: "soil course" });
  check("renaming to a taken name: 409", renameClash.status === 409, renameClash.json);
  const bShelf = await call(b, "POST", "/learn/shelves", { name: "B's shelf" });
  const bShelfId = bShelf.json?.data?.shelf?.id;
  check("someone else's shelf can't be renamed (404)", (await call(b, "PATCH", `/learn/shelves/${courseId}`, { name: "Mine now" })).status === 404);

  console.log("\n# Uploads");
  const pdfBytes = readFileSync(`${FIXTURES}/soil-and-light.pdf`);
  const pdf = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("soil-and-light.pdf", pdfBytes, "application/pdf"));
  const pdfDoc = pdf.json?.data?.document;
  check("upload a PDF: its pages are read", pdf.status === 201 && pdfDoc?.kind === "pdf" && pdfDoc.pageCount === 2 && pdfDoc.title === "soil-and-light" && pdfDoc.sizeBytes === pdfBytes.length, pdf.json);
  const docx = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("irrigation-plan.docx", readFileSync(`${FIXTURES}/irrigation-plan.docx`), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Irrigation plan"));
  const docxDoc = docx.json?.data?.document;
  check("upload a Word file, with a title", docx.status === 201 && docxDoc?.kind === "docx" && docxDoc.title === "Irrigation plan" && docxDoc.pageCount === 1, docx.json);
  const txt = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("market-notes.txt", readFileSync(`${FIXTURES}/market-notes.txt`), "text/plain"));
  const txtDoc = txt.json?.data?.document;
  check("upload a text file", txt.status === 201 && txtDoc?.kind === "text" && txtDoc.sizeBytes === 0, txt.json);
  const md = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("crop-rotation.md", readFileSync(`${FIXTURES}/crop-rotation.md`), "text/markdown"));
  const mdDoc = md.json?.data?.document;
  check("upload a Markdown file", md.status === 201 && mdDoc?.kind === "markdown", md.json);

  const fakePdf = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("virus.pdf", "MZ this is not a pdf", "application/pdf"));
  check("a file named .pdf that isn't a PDF: refused", fakePdf.status === 415 && fakePdf.json?.error?.code === "UNSUPPORTED_FILE", fakePdf.json);
  const png = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), "image/png"));
  check("a picture: refused", png.status === 415, png.json);
  const notUtf8 = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("bad.txt", new Uint8Array([0xff, 0xfe, 0x41, 0xc3]), "text/plain"));
  check("a text file that isn't UTF-8: refused", notUtf8.status === 422 && notUtf8.json?.error?.code === "UNREADABLE_FILE", notUtf8.json);
  const broken = await call(a, "POST", `/learn/shelves/${courseId}/documents`, fileForm("broken.pdf", "%PDF-1.4 nothing else", "application/pdf"));
  check("a damaged PDF: refused", broken.status === 422, broken.json);
  const noFile = await call(a, "POST", `/learn/shelves/${courseId}/documents`, new FormData());
  check("no file: 400", noFile.status === 400 && noFile.json?.error?.code === "NO_FILE", noFile.json);
  const intoB = await call(a, "POST", `/learn/shelves/${bShelfId}/documents`, fileForm("x.txt", "hello", "text/plain"));
  check("uploading to someone else's shelf: 404", intoB.status === 404, intoB.json);
  const brokenRows = await pool.query(`SELECT count(*)::int AS n FROM learn_documents WHERE owner_id = $1`, [ids.feadmlearna]);
  check("nothing saved for refused files", brokenRows.rows[0].n === 4, brokenRows.rows[0]);

  console.log("\n# Reading");
  const readPdf = await call(a, "GET", `/learn/documents/${pdfDoc?.id}`);
  check("open the PDF: shelf name, a file to show", readPdf.status === 200 && readPdf.json.data.document.shelfName === "Soil course" && readPdf.json.data.document.hasFile === true && readPdf.json.data.document.lastOpenedAt !== null, readPdf.json);
  const readDocx = await call(a, "GET", `/learn/documents/${docxDoc?.id}`);
  check("the Word file is shown as HTML (bold kept)", readDocx.json?.data?.document?.bodyHtml?.includes("<strong>Irrigation plan</strong>"), readDocx.json);
  const readMd = await call(a, "GET", `/learn/documents/${mdDoc?.id}`);
  const mdHtml: string = readMd.json?.data?.document?.bodyHtml ?? "";
  check("Markdown is rendered, scripts removed", mdHtml.includes("<h1>Crop rotation</h1>") && mdHtml.includes("<strong>beans</strong>") && !mdHtml.includes("<script"), mdHtml);
  const readTxt = await call(a, "GET", `/learn/documents/${txtDoc?.id}`);
  check("a text file comes as text", readTxt.json?.data?.document?.bodyText?.startsWith("Market day is Saturday."), readTxt.json);
  check("someone else's document: 404", (await call(b, "GET", `/learn/documents/${pdfDoc?.id}`)).status === 404);

  const file = await fetch(`${API}/learn/documents/${pdfDoc?.id}/file`, { headers: { cookie: a.cookie } });
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  check("the original PDF comes back, byte for byte", file.status === 200 && file.headers.get("content-type") === "application/pdf" && fileBytes.length === pdfBytes.length && Buffer.from(fileBytes).equals(pdfBytes), { status: file.status, type: file.headers.get("content-type"), length: fileBytes.length });
  check("shown inline, never cached", (file.headers.get("content-disposition") ?? "").startsWith("inline") && (file.headers.get("cache-control") ?? "").includes("no-store"), [file.headers.get("content-disposition"), file.headers.get("cache-control")]);
  const wordFile = await fetch(`${API}/learn/documents/${docxDoc?.id}/file`, { headers: { cookie: a.cookie } });
  await wordFile.arrayBuffer();
  check("a Word file downloads", wordFile.status === 200 && (wordFile.headers.get("content-disposition") ?? "").startsWith("attachment"), wordFile.headers.get("content-disposition"));
  const otherFile = await fetch(`${API}/learn/documents/${pdfDoc?.id}/file`, { headers: { cookie: b.cookie } });
  check("someone else can't fetch the file", otherFile.status === 404);
  const noFileDoc = await fetch(`${API}/learn/documents/${txtDoc?.id}/file`, { headers: { cookie: a.cookie } });
  check("a text document has no file to fetch", noFileDoc.status === 404);

  console.log("\n# Listing and search");
  const list = await call(a, "GET", `/learn/documents?shelfId=${courseId}`);
  check("the shelf lists its 4 documents", list.status === 200 && list.json.data.documents.length === 4, list.json?.data?.documents?.length);
  const shelves = await call(a, "GET", "/learn/shelves");
  const courseRow = shelves.json?.data?.shelves?.find((s: any) => s.id === courseId);
  check("shelves are counted, and the stored size adds up", courseRow?.documentCount === 4 && shelves.json.data.usage.documentCount === 4 && shelves.json.data.usage.usedBytes === pdfDoc.sizeBytes + docxDoc.sizeBytes, shelves.json?.data);
  const photo = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("photosynthesis")}`);
  const photoHit = photo.json?.data?.documents?.[0];
  check("search finds the PDF by its text, on page 2, words marked", photo.status === 200 && photoHit?.id === pdfDoc?.id && photoHit.match?.pageNumber === 2 && /<mark>Photosynthesis<\/mark>/i.test(photoHit.match.snippet), photo.json);
  const stem = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("watering")}`);
  check("search understands word forms (watering -> water)", stem.json?.data?.documents?.some((d: any) => d.id === docxDoc?.id), stem.json?.data?.documents?.map((d: any) => d.title));
  const byTitle = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("irrigation")}`);
  check("search by title", byTitle.json?.data?.documents?.[0]?.id === docxDoc?.id, byTitle.json?.data?.documents);
  const noMatch = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("zzzqqq")}`);
  check("no match: an empty list", noMatch.json?.data?.documents?.length === 0, noMatch.json);
  const theirs = await call(b, "GET", `/learn/documents?q=${encodeURIComponent("photosynthesis")}`);
  check("search never shows other people's documents", theirs.json?.data?.documents?.length === 0, theirs.json);
  const odd = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("50% \"soil -sand")}`);
  check("odd search text doesn't break anything", odd.status === 200, odd.json);

  console.log("\n# Notes");
  const note = await call(a, "POST", `/learn/shelves/${courseId}/notes`, {
    title: "My notes",
    html: "<h2>Week 1</h2><p>Mulch keeps <strong>moisture</strong> in.</p><script>alert(1)</script><img src=\"javascript:alert(1)\">",
  });
  const noteDoc = note.json?.data?.document;
  check("write a note", note.status === 201 && noteDoc?.kind === "note" && noteDoc.pageCount === 1, note.json);
  const readNote = await call(a, "GET", `/learn/documents/${noteDoc?.id}`);
  const noteHtml: string = readNote.json?.data?.document?.bodyHtml ?? "";
  check("its HTML is cleaned", noteHtml.includes("<strong>moisture</strong>") && !noteHtml.includes("script") && !noteHtml.includes("javascript"), noteHtml);
  check("search finds the note's text", (await call(a, "GET", "/learn/documents?q=mulch")).json?.data?.documents?.[0]?.id === noteDoc?.id);
  const edited = await call(a, "PATCH", `/learn/documents/${noteDoc?.id}`, { html: "<p>Cover crops protect the soil in winter.</p>" });
  check("edit the note", edited.status === 200, edited.json);
  const afterEdit = await call(a, "GET", "/learn/documents?q=mulch");
  const coverCrops = await call(a, "GET", `/learn/documents?q=${encodeURIComponent("cover crops")}`);
  check("search follows the edit (old words gone, new ones found)", afterEdit.json?.data?.documents?.length === 0 && coverCrops.json?.data?.documents?.[0]?.id === noteDoc?.id, [afterEdit.json?.data, coverCrops.json?.data]);
  const editPdf = await call(a, "PATCH", `/learn/documents/${pdfDoc?.id}`, { html: "<p>x</p>" });
  check("a PDF's content can't be edited (409)", editPdf.status === 409 && editPdf.json?.error?.code === "NOT_EDITABLE", editPdf.json);
  const retitle = await call(a, "PATCH", `/learn/documents/${pdfDoc?.id}`, { title: "Soil and light" });
  check("but any document can be renamed", retitle.status === 200 && retitle.json.data.document.title === "Soil and light", retitle.json);
  const emptyPatch = await call(a, "PATCH", `/learn/documents/${pdfDoc?.id}`, {});
  check("an empty change: 400", emptyPatch.status === 400, emptyPatch.json);

  console.log("\n# Editable copies");
  const copy = await call(a, "POST", `/learn/documents/${pdfDoc?.id}/editable-copy`);
  const copyDoc = copy.json?.data?.document;
  check("an editable copy of the PDF is a note on the same shelf", copy.status === 201 && copyDoc?.kind === "note" && copyDoc.shelfId === courseId && copyDoc.title === "Soil and light (editable)" && copyDoc.pageCount === 2, copy.json);
  const copyRead = await call(a, "GET", `/learn/documents/${copyDoc?.id}`);
  const copyHtml: string = copyRead.json?.data?.document?.bodyHtml ?? "";
  check(
    "its pages have page-marker dividers and the text is there",
    copyHtml.includes('data-type="page-marker"') &&
      copyHtml.includes('data-page="1"') &&
      copyHtml.includes('data-page="2"') &&
      copyHtml.includes("Photosynthesis turns sunlight into sugar."),
    copyHtml,
  );
  const editedCopy = await call(a, "PATCH", `/learn/documents/${copyDoc?.id}`, {
    html: '<div data-type="page-marker" data-page="1"></div><p>Updated page one.</p><div data-type="page-marker" data-page="9"></div><p></p><div data-type="page-marker" data-page="4"></div><p>Updated page three.</p>',
  });
  check(
    "editing a note with page markers preserves exact page count (including blank pages) and renumbers sequentially",
    editedCopy.status === 200 && editedCopy.json?.data?.document?.pageCount === 3,
    editedCopy.json,
  );
  const docxCopy = await call(a, "POST", `/learn/documents/${docxDoc?.id}/editable-copy`);
  const docxCopyRead = await call(a, "GET", `/learn/documents/${docxCopy.json?.data?.document?.id}`);
  check("a Word copy keeps its formatting", docxCopyRead.json?.data?.document?.bodyHtml?.includes("<strong>Irrigation plan</strong>"), docxCopyRead.json);
  check("nobody copies someone else's document", (await call(b, "POST", `/learn/documents/${pdfDoc?.id}/editable-copy`)).status === 404);

  console.log("\n# Moving");
  const moved = await call(a, "PATCH", `/learn/documents/${txtDoc?.id}`, { shelfId: otherId });
  check("move a document to another shelf", moved.status === 200 && moved.json.data.document.shelfId === otherId, moved.json);
  const movedToB = await call(a, "PATCH", `/learn/documents/${txtDoc?.id}`, { shelfId: bShelfId });
  check("not onto someone else's shelf (404)", movedToB.status === 404 && movedToB.json?.error?.code === "SHELF_NOT_FOUND", movedToB.json);
  check("the reading list now has it", (await call(a, "GET", `/learn/documents?shelfId=${otherId}`)).json?.data?.documents?.length === 1);
  check("listing someone else's shelf: 404", (await call(a, "GET", `/learn/documents?shelfId=${bShelfId}`)).status === 404);

  console.log("\n# Sharing");
  const shared = await call(a, "POST", `/learn/shelves/${courseId}/share`, { enabled: true });
  const shelfToken = shared.json?.data?.shelf?.shareToken;
  check("share a shelf: a secret link", shared.status === 200 && typeof shelfToken === "string" && shelfToken.length === 32, shared.json);
  const again = await call(a, "POST", `/learn/shelves/${courseId}/share`, { enabled: true });
  check("sharing again keeps the same link", again.json?.data?.shelf?.shareToken === shelfToken);
  const seen = await call(b, "GET", `/learn/shared/${shelfToken}`);
  const seenData = seen.json?.data?.shared;
  check("another member opens it: the shelf, its documents, who shared it", seen.status === 200 && seenData?.kind === "shelf" && seenData.shelf.name === "Soil course" && seenData.documents.length === 6 && seenData.owner.username === "feadmlearna", seen.json);
  check("without the owner's other links or reading times", seenData?.documents?.every((d: any) => d.shareToken === null && d.lastOpenedAt === null));
  const seenDoc = await call(b, "GET", `/learn/shared/${shelfToken}/documents/${docxDoc?.id}`);
  check("they open a document on it", seenDoc.status === 200 && seenDoc.json.data.document.bodyHtml.includes("Drip irrigation"), seenDoc.json);
  const seenFile = await fetch(`${API}/learn/shared/${shelfToken}/documents/${pdfDoc?.id}/file`, { headers: { cookie: b.cookie } });
  const seenBytes = Buffer.from(await seenFile.arrayBuffer());
  check("and its PDF", seenFile.status === 200 && seenBytes.equals(pdfBytes), seenFile.status);
  const wrongShelf = await call(b, "GET", `/learn/shared/${shelfToken}/documents/${txtDoc?.id}`);
  check("a document moved off the shelf isn't reachable through it", wrongShelf.status === 404, wrongShelf.json);
  check("the share link still needs a login", (await call(null, "GET", `/learn/shared/${shelfToken}`)).status === 401);
  check("a made-up link: 404", (await call(b, "GET", `/learn/shared/${"x".repeat(32)}`)).status === 404);
  check("the visitor can't edit or delete through it", (await call(b, "DELETE", `/learn/documents/${pdfDoc?.id}`)).status === 404);
  await call(a, "POST", `/learn/shelves/${courseId}/share`, { enabled: false });
  check("turned off: the link stops working", (await call(b, "GET", `/learn/shared/${shelfToken}`)).status === 404);
  const sharedAgain = await call(a, "POST", `/learn/shelves/${courseId}/share`, { enabled: true });
  check("turned on again: a new link", typeof sharedAgain.json?.data?.shelf?.shareToken === "string" && sharedAgain.json.data.shelf.shareToken !== shelfToken);
  await call(a, "POST", `/learn/shelves/${courseId}/share`, { enabled: false });

  const docShare = await call(a, "POST", `/learn/documents/${txtDoc?.id}/share`, { enabled: true });
  const docToken = docShare.json?.data?.document?.shareToken;
  const seenOne = await call(b, "GET", `/learn/shared/${docToken}`);
  check("share one document", seenOne.status === 200 && seenOne.json.data.shared.kind === "document" && seenOne.json.data.shared.document.bodyText.startsWith("Market day"), seenOne.json);
  check("only that document is reachable with its link", (await call(b, "GET", `/learn/shared/${docToken}/documents/${pdfDoc?.id}`)).status === 404);
  await pool.query(`UPDATE users SET status = 'banned', banned_until = NULL WHERE id = $1`, [ids.feadmlearna]);
  check("a banned owner's links stop working", (await call(b, "GET", `/learn/shared/${docToken}`)).status === 404);
  await pool.query(`UPDATE users SET status = 'active', banned_until = NULL WHERE id = $1`, [ids.feadmlearna]);

  console.log("\n# Deleting");
  const pdfPublicId = (await pool.query(`SELECT file_public_id FROM learn_documents WHERE id = $1`, [pdfDoc?.id])).rows[0]?.file_public_id;
  check("someone else can't delete it", (await call(b, "DELETE", `/learn/documents/${pdfDoc?.id}`)).status === 404);
  const deleted = await call(a, "DELETE", `/learn/documents/${pdfDoc?.id}`);
  check("delete a document", deleted.status === 200 && (await call(a, "GET", `/learn/documents/${pdfDoc?.id}`)).status === 404, deleted.json);
  const trash = await pool.query(`SELECT 1 FROM learn_file_trash WHERE public_id = $1`, [pdfPublicId]);
  check("its file waits for the cleanup", trash.rowCount === 1);
  const pages = await pool.query(`SELECT count(*)::int AS n FROM learn_document_pages WHERE document_id = $1`, [pdfDoc?.id]);
  check("its pages are gone", pages.rows[0].n === 0);
  const docxPublicId = (await pool.query(`SELECT file_public_id FROM learn_documents WHERE id = $1`, [docxDoc?.id])).rows[0]?.file_public_id;
  const shelfDeleted = await call(a, "DELETE", `/learn/shelves/${courseId}`);
  check("delete a shelf: its documents go too", shelfDeleted.status === 200 && shelfDeleted.json.data.documentCount === 5, shelfDeleted.json);
  check("its Word file is trashed too", (await pool.query(`SELECT 1 FROM learn_file_trash WHERE public_id = $1`, [docxPublicId])).rowCount === 1);
  await runLearnCleanup();
  const leftInTrash = await pool.query(`SELECT count(*)::int AS n FROM learn_file_trash WHERE public_id = ANY($1::text[])`, [[pdfPublicId, docxPublicId]]);
  check("the cleanup removes the files from storage", leftInTrash.rows[0].n === 0, leftInTrash.rows[0]);
  check("the other shelf is untouched", (await call(a, "GET", `/learn/documents?shelfId=${otherId}`)).json?.data?.documents?.length === 1);
} catch (error) {
  check("crashed", false, String(error));
  console.log(error);
} finally {
  await cleanupData();
  // Anything the deleted accounts left in storage.
  await runLearnCleanup();
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM users WHERE username LIKE 'feadmlearn%') AS users,
            (SELECT count(*) FROM learn_file_trash) AS trash`,
  );
  console.log(`left over: ${JSON.stringify(left.rows[0])}`);
  await redis.quit();
  await pool.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Failed: ${failures.join(" | ")}`);
}
