// src/features/learn/learn.classes.documents.service.ts
//
// Learn, phase 3: the class shelf. Every class has one shelf (learn_shelves.class_id).
// Only the class owner can upload files, create/edit notes, copy documents from their
// own library, or delete documents. All class members (owner and participants) can list,
// search, read, download/stream files, and open private AI chats on class documents.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import type { UploadApiResponse } from "cloudinary";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/dist/cjs/linkify.js";
import sanitizeHtml from "sanitize-html";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_ENABLED, CLOUDINARY_FOLDER } from "../../config/env.ts";
import { CONTENT_SANITIZE_OPTIONS, TEXT_ONLY_OPTIONS } from "../posts/posts.sanitize.ts";
import {
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_DOCUMENTS_MAX_PER_USER,
  LEARN_FILE_NAME_MAX_LENGTH,
  LEARN_FILES_SUBFOLDER,
  LEARN_PAGE_CHARS,
  LEARN_PDF_MAX_PAGES,
  LEARN_SEARCH_RESULTS_LIMIT,
  LEARN_STORAGE_MAX_BYTES_PER_USER,
  LEARN_TEXT_FILE_MAX_BYTES,
} from "./learn.types.ts";
import type {
  LearnBookCoverColor,
  LearnBookCoverStyle,
  LearnClassRole,
  LearnDocumentKind,
  LearnDocumentSummary,
  LearnDocumentView,
  LearnSearchHit,
} from "./learn.types.ts";

const markdown = new Remarkable({ html: false, typographer: true }).use(linkify);

const DOCUMENT_SUMMARY_JSON = `json_build_object(
  'id', d.id, 'shelfId', d.shelf_id, 'kind', d.kind, 'title', d.title,
  'fileName', d.file_name, 'sizeBytes', d.file_size_bytes, 'pageCount', d.page_count,
  'coverStyle', d.cover_style, 'coverColor', d.cover_color, 'shelfOrder', d.shelf_order,
  'shareToken', d.share_token, 'sharesCount', d.shares_count, 'lastOpenedAt', d.last_opened_at,
  'createdAt', d.created_at, 'updatedAt', d.updated_at)`;

const LEARN_FILE_DESTROY_OPTIONS = {
  resource_type: "raw" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

// ===========================================================================
// GET /learn/classes/:classId/documents?q=
// ===========================================================================
export type ListClassDocumentsResult =
  | { outcome: "listed"; documents: LearnSearchHit[] }
  | { outcome: "not_found" };

export const listClassDocuments = async (
  userId: string,
  classId: string,
  query: string,
): Promise<ListClassDocumentsResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; shelf_id: string }>(
      `SELECT m.role, s.id AS shelf_id
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOCS] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  if (query === "") {
    let listed;
    try {
      listed = await pool.query<{ document: LearnDocumentSummary }>(
        `SELECT ${DOCUMENT_SUMMARY_JSON} AS document
           FROM learn_documents d
          WHERE d.shelf_id = $1
          ORDER BY d.updated_at DESC, d.id DESC`,
        [memberRow.shelf_id],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_DOCS] Listing documents of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const documents: LearnSearchHit[] = [];
    for (const row of listed.rows) {
      let summary = row.document;
      if (!isOwner) {
        summary = { ...summary, shareToken: null, lastOpenedAt: null };
      }
      documents.push({ ...summary, match: null });
    }
    return { outcome: "listed", documents: documents };
  }

  let found;
  try {
    found = await pool.query<{
      document: LearnDocumentSummary;
      page_number: number | null;
      snippet: string | null;
    }>(
      `WITH q AS (SELECT websearch_to_tsquery('english', $2) AS query),
       best_pages AS (
         SELECT DISTINCT ON (p.document_id) p.document_id, p.page_number, p.content,
                ts_rank(p.search, q.query) AS rank
           FROM learn_document_pages p
           JOIN learn_documents d ON d.id = p.document_id
           CROSS JOIN q
          WHERE d.shelf_id = $1 AND p.search @@ q.query
          ORDER BY p.document_id, ts_rank(p.search, q.query) DESC, p.page_number
       )
       SELECT ${DOCUMENT_SUMMARY_JSON} AS document,
              bp.page_number,
              CASE WHEN bp.content IS NULL THEN NULL
                   ELSE ts_headline('english', bp.content, q.query,
                          'StartSel=<mark>, StopSel=</mark>, MaxWords=30, MinWords=12, MaxFragments=1')
              END AS snippet
         FROM learn_documents d
         CROSS JOIN q
         LEFT JOIN best_pages bp ON bp.document_id = d.id
        WHERE d.shelf_id = $1
          AND (bp.document_id IS NOT NULL OR d.title ILIKE '%' || $3 || '%' OR word_similarity($2, d.title) > 0.4)
        ORDER BY (d.title ILIKE '%' || $3 || '%') DESC, coalesce(bp.rank, 0) DESC, d.updated_at DESC
        LIMIT $4`,
      [
        memberRow.shelf_id,
        query,
        query.replace(/[\\%_]/g, (character) => `\\${character}`),
        LEARN_SEARCH_RESULTS_LIMIT,
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOCS] Searching ${JSON.stringify(query)} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const hits: LearnSearchHit[] = [];
  for (const row of found.rows) {
    let summary = row.document;
    if (!isOwner) {
      summary = { ...summary, shareToken: null, lastOpenedAt: null };
    }
    let match: LearnSearchHit["match"] = null;
    if (row.page_number !== null && row.snippet !== null) {
      const snippet = sanitizeHtml(row.snippet, { allowedTags: ["mark"], allowedAttributes: {} });
      match = { pageNumber: row.page_number, snippet: snippet };
    }
    hits.push({ ...summary, match: match });
  }
  return { outcome: "listed", documents: hits };
};

// ===========================================================================
// POST /learn/classes/:classId/documents
// ===========================================================================
export type UploadClassDocumentResult =
  | { outcome: "created"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "unsupported" }
  | { outcome: "text_too_large" }
  | { outcome: "too_many_documents" }
  | { outcome: "storage_full" }
  | { outcome: "unreadable" }
  | { outcome: "too_many_pages" }
  | { outcome: "storage_unavailable" }
  | { outcome: "upload_failed" };

export const uploadClassDocument = async (
  userId: string,
  classId: string,
  file: {
    buffer: Buffer;
    originalName: string;
    title: string | null;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
  },
): Promise<UploadClassDocumentResult> => {
  let checks;
  try {
    checks = await pool.query<{
      role: LearnClassRole;
      shelf_id: string;
      used_bytes: string;
      document_count: number;
    }>(
      `SELECT m.role, s.id AS shelf_id,
              coalesce((SELECT sum(u.file_size_bytes)
                          FROM (SELECT DISTINCT ON (file_public_id) file_size_bytes
                                  FROM learn_documents
                                 WHERE owner_id = $2 AND file_public_id IS NOT NULL) u), 0)::bigint AS used_bytes,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UPLOAD] Checking class ${classId} and library size of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const checkRow = checks.rows[0];
  if (checkRow === undefined) {
    return { outcome: "not_found" };
  }
  if (checkRow.role !== "owner") {
    return { outcome: "not_owner" };
  }
  if (checkRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
    return { outcome: "too_many_documents" };
  }

  let displayName = file.originalName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (displayName === "") {
    displayName = "file";
  }
  displayName = displayName.slice(0, LEARN_FILE_NAME_MAX_LENGTH);
  const lowerName = displayName.toLowerCase();

  let kind: LearnDocumentKind | null = null;
  const startsAsPdf = file.buffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const startsAsZip =
    file.buffer.length > 4 &&
    file.buffer[0] === 0x50 &&
    file.buffer[1] === 0x4b &&
    file.buffer[2] === 0x03 &&
    file.buffer[3] === 0x04;
  if (startsAsPdf) {
    kind = "pdf";
  } else if (startsAsZip && lowerName.endsWith(".docx")) {
    kind = "docx";
  } else if (lowerName.endsWith(".txt")) {
    kind = "text";
  } else if (lowerName.endsWith(".md") || lowerName.endsWith(".markdown")) {
    kind = "markdown";
  }
  if (kind === null) {
    return { outcome: "unsupported" };
  }
  if ((kind === "pdf" || kind === "docx") && !CLOUDINARY_ENABLED) {
    return { outcome: "storage_unavailable" };
  }
  if (kind === "pdf" || kind === "docx") {
    if (Number(checkRow.used_bytes) + file.buffer.length > LEARN_STORAGE_MAX_BYTES_PER_USER) {
      return { outcome: "storage_full" };
    }
  }

  let title = file.title;
  if (title === null || title === "") {
    title = displayName.replace(/\.(pdf|docx|txt|md|markdown)$/i, "").replace(/[_]+/g, " ").trim();
    if (title === "") {
      title = "Untitled";
    }
  }
  title = title.slice(0, LEARN_DOCUMENT_TITLE_MAX_LENGTH);

  const pageTexts: string[] = [];
  let bodyHtml: string | null = null;
  let bodyText: string | null = null;

  if (kind === "pdf") {
    let pdfPages: string[];
    try {
      const pdf = await getDocumentProxy(new Uint8Array(file.buffer));
      if (pdf.numPages > LEARN_PDF_MAX_PAGES) {
        return { outcome: "too_many_pages" };
      }
      const extracted = await extractText(pdf, { mergePages: false });
      pdfPages = extracted.text;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_UPLOAD] Reading PDF ${JSON.stringify(displayName)} for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    for (const pageText of pdfPages) {
      pageTexts.push(pageText.replace(/\u0000/g, "").trim());
    }
  }

  if (kind === "docx") {
    let convertedHtml: string;
    let rawText: string;
    try {
      const converted = await mammoth.convertToHtml({ buffer: file.buffer });
      convertedHtml = converted.value;
      const raw = await mammoth.extractRawText({ buffer: file.buffer });
      rawText = raw.value;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_UPLOAD] Reading Word file ${JSON.stringify(displayName)} for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    bodyHtml = sanitizeHtml(convertedHtml.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
    const cleanText = rawText.replace(/\u0000/g, "").replace(/\r\n?/g, "\n");
    let current = "";
    for (const paragraph of cleanText.split(/\n{2,}/)) {
      const trimmed = paragraph.trim();
      if (trimmed === "") {
        continue;
      }
      if (current !== "" && current.length + trimmed.length + 2 > LEARN_PAGE_CHARS) {
        pageTexts.push(current);
        current = "";
      }
      if (trimmed.length > LEARN_PAGE_CHARS) {
        let rest = trimmed;
        while (rest.length > LEARN_PAGE_CHARS) {
          pageTexts.push(rest.slice(0, LEARN_PAGE_CHARS));
          rest = rest.slice(LEARN_PAGE_CHARS);
        }
        current = rest;
        continue;
      }
      if (current === "") {
        current = trimmed;
      } else {
        current = `${current}\n\n${trimmed}`;
      }
    }
    if (current !== "") {
      pageTexts.push(current);
    }
  }

  if (kind === "text" || kind === "markdown") {
    if (file.buffer.length > LEARN_TEXT_FILE_MAX_BYTES) {
      return { outcome: "text_too_large" };
    }
    let decoded: string;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(file.buffer);
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_UPLOAD] Text file ${JSON.stringify(displayName)} for class ${classId} isn't UTF-8: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    if (decoded.includes("\u0000")) {
      return { outcome: "unreadable" };
    }
    if (decoded.startsWith("\uFEFF")) {
      decoded = decoded.slice(1);
    }
    decoded = decoded.replace(/\r\n?/g, "\n");
    bodyText = decoded;
    if (kind === "markdown") {
      bodyHtml = sanitizeHtml(markdown.render(decoded), CONTENT_SANITIZE_OPTIONS);
    }
    let current = "";
    for (const paragraph of decoded.split(/\n{2,}/)) {
      const trimmed = paragraph.trim();
      if (trimmed === "") {
        continue;
      }
      if (current !== "" && current.length + trimmed.length + 2 > LEARN_PAGE_CHARS) {
        pageTexts.push(current);
        current = "";
      }
      if (trimmed.length > LEARN_PAGE_CHARS) {
        let rest = trimmed;
        while (rest.length > LEARN_PAGE_CHARS) {
          pageTexts.push(rest.slice(0, LEARN_PAGE_CHARS));
          rest = rest.slice(LEARN_PAGE_CHARS);
        }
        current = rest;
        continue;
      }
      if (current === "") {
        current = trimmed;
      } else {
        current = `${current}\n\n${trimmed}`;
      }
    }
    if (current !== "") {
      pageTexts.push(current);
    }
  }

  let uploaded: UploadApiResponse | null = null;
  let mimeType: string | null = null;
  if (kind === "pdf" || kind === "docx") {
    if (kind === "pdf") {
      mimeType = "application/pdf";
    } else {
      mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
    let addressName = displayName.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
    if (kind === "pdf" && !addressName.toLowerCase().endsWith(".pdf")) {
      addressName = `${addressName}.pdf`;
    }
    try {
      uploaded = await cloudinary.uploader.upload(`data:${mimeType};base64,${file.buffer.toString("base64")}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${LEARN_FILES_SUBFOLDER}`,
        resource_type: "raw",
        type: "private",
        use_filename: true,
        unique_filename: true,
        filename_override: addressName,
      });
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_UPLOAD] Cloudinary upload of ${JSON.stringify(displayName)} (${file.buffer.length} bytes) for class ${classId} failed: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "upload_failed" };
    }
  }

  let filePublicId: string | null = null;
  let fileName: string | null = null;
  let fileSizeBytes = 0;
  if (uploaded !== null) {
    filePublicId = uploaded.public_id;
    fileName = displayName;
    fileSizeBytes = file.buffer.length;
  }
  const pageNumbers: number[] = [];
  for (let index = 0; index < pageTexts.length; index++) {
    pageNumbers.push(index + 1);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UPLOAD] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    if (filePublicId !== null) {
      try {
        await cloudinary.uploader.destroy(filePublicId, LEARN_FILE_DESTROY_OPTIONS);
      } catch (destroyErr) {
        process.stderr.write(`[LEARN_CLASS_UPLOAD] Removing ${filePublicId} from Cloudinary failed: ${inspect(destroyErr, { depth: null })}\n`);
      }
    }
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  let abortOutcome: "not_found" | "too_many_documents" | "storage_full" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const recheck = await client.query<{ shelf_found: boolean; document_count: number; used_bytes: string }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND class_id = $2 AND owner_id = $3) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $3) AS document_count,
              coalesce((SELECT sum(u.file_size_bytes)
                          FROM (SELECT DISTINCT ON (file_public_id) file_size_bytes
                                  FROM learn_documents
                                 WHERE owner_id = $3 AND file_public_id IS NOT NULL) u), 0)::bigint AS used_bytes`,
      [checkRow.shelf_id, classId, userId],
    );
    const recheckRow = recheck.rows[0];
    if (recheckRow === undefined || !recheckRow.shelf_found) {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else if (recheckRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
      abortOutcome = "too_many_documents";
      await client.query("ROLLBACK");
    } else if (fileSizeBytes > 0 && Number(recheckRow.used_bytes) + fileSizeBytes > LEARN_STORAGE_MAX_BYTES_PER_USER) {
      abortOutcome = "storage_full";
      await client.query("ROLLBACK");
    } else {
      const inserted = await client.query<{ document: LearnDocumentSummary }>(
        `INSERT INTO learn_documents AS d
           (owner_id, shelf_id, kind, title, file_public_id, file_name, file_size_bytes, mime_type,
            page_count, body_html, body_text, cover_style, cover_color, shelf_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                 coalesce((SELECT max(shelf_order) + 1 FROM learn_documents WHERE shelf_id = $2), 0))
         RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
        [
          userId,
          checkRow.shelf_id,
          kind,
          title,
          filePublicId,
          fileName,
          fileSizeBytes,
          mimeType,
          pageTexts.length,
          bodyHtml,
          bodyText,
          file.coverStyle ?? "realistic",
          file.coverColor ?? "burgundy",
        ],
      );
      const insertedRow = inserted.rows[0];
      if (insertedRow === undefined) {
        throw new Error("INSERT ... RETURNING gave no row");
      }
      document = insertedRow.document;
      if (pageTexts.length > 0) {
        await client.query(
          `INSERT INTO learn_document_pages (document_id, page_number, content)
           SELECT $1, page.number, page.content
             FROM unnest($2::int[], $3::text[]) AS page(number, content)`,
          [document.id, pageNumbers, pageTexts],
        );
      }
      await client.query(`UPDATE learn_classes SET updated_at = now() WHERE id = $1`, [classId]);
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UPLOAD] Saving document ${JSON.stringify(title)} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_UPLOAD] Rolling back upload in class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    client.release();
    if (filePublicId !== null) {
      try {
        await cloudinary.uploader.destroy(filePublicId, LEARN_FILE_DESTROY_OPTIONS);
      } catch (destroyErr) {
        process.stderr.write(`[LEARN_CLASS_UPLOAD] Removing ${filePublicId} from Cloudinary failed: ${inspect(destroyErr, { depth: null })}\n`);
      }
    }
    throw err;
  }
  client.release();
  if (abortOutcome !== null) {
    if (filePublicId !== null) {
      try {
        await cloudinary.uploader.destroy(filePublicId, LEARN_FILE_DESTROY_OPTIONS);
      } catch (destroyErr) {
        process.stderr.write(`[LEARN_CLASS_UPLOAD] Removing ${filePublicId} after abort failed: ${inspect(destroyErr, { depth: null })}\n`);
      }
    }
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Class document insert succeeded with no row");
  }
  return { outcome: "created", document: document };
};

// ===========================================================================
// POST /learn/classes/:classId/notes
// ===========================================================================
export type CreateClassNoteResult =
  | { outcome: "created"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "too_many_documents" };

export const createClassNote = async (
  userId: string,
  classId: string,
  input: {
    title: string;
    html: string;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
  },
): Promise<CreateClassNoteResult> => {
  let checks;
  try {
    checks = await pool.query<{ role: LearnClassRole; shelf_id: string; document_count: number }>(
      `SELECT m.role, s.id AS shelf_id,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_NOTE] Checking class ${classId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const checkRow = checks.rows[0];
  if (checkRow === undefined) {
    return { outcome: "not_found" };
  }
  if (checkRow.role !== "owner") {
    return { outcome: "not_owner" };
  }
  if (checkRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
    return { outcome: "too_many_documents" };
  }

  const bodyHtml = sanitizeHtml(input.html.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
  const withBreaks = bodyHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|h2|h3|li|blockquote|pre|tr|div)>/gi, "$&\n\n");
  const noteText = sanitizeHtml(withBreaks, TEXT_ONLY_OPTIONS)
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  const pageTexts: string[] = [];
  let current = "";
  for (const paragraph of noteText.split(/\n{2,}/)) {
    const trimmed = paragraph.trim();
    if (trimmed === "") {
      continue;
    }
    if (current !== "" && current.length + trimmed.length + 2 > LEARN_PAGE_CHARS) {
      pageTexts.push(current);
      current = "";
    }
    if (trimmed.length > LEARN_PAGE_CHARS) {
      let rest = trimmed;
      while (rest.length > LEARN_PAGE_CHARS) {
        pageTexts.push(rest.slice(0, LEARN_PAGE_CHARS));
        rest = rest.slice(LEARN_PAGE_CHARS);
      }
      current = rest;
      continue;
    }
    if (current === "") {
      current = trimmed;
    } else {
      current = `${current}\n\n${trimmed}`;
    }
  }
  if (current !== "") {
    pageTexts.push(current);
  }
  const pageNumbers: number[] = [];
  for (let index = 0; index < pageTexts.length; index++) {
    pageNumbers.push(index + 1);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_NOTE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  let abortOutcome: "not_found" | "too_many_documents" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const recheck = await client.query<{ shelf_found: boolean; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND class_id = $2 AND owner_id = $3) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $3) AS document_count`,
      [checkRow.shelf_id, classId, userId],
    );
    const recheckRow = recheck.rows[0];
    if (recheckRow === undefined || !recheckRow.shelf_found) {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else if (recheckRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
      abortOutcome = "too_many_documents";
      await client.query("ROLLBACK");
    } else {
      const inserted = await client.query<{ document: LearnDocumentSummary }>(
        `INSERT INTO learn_documents AS d (owner_id, shelf_id, kind, title, page_count, body_html, cover_style, cover_color, shelf_order)
         VALUES ($1, $2, 'note', $3, $4, $5, $6, $7,
                 coalesce((SELECT max(shelf_order) + 1 FROM learn_documents WHERE shelf_id = $2), 0))
         RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
        [
          userId,
          checkRow.shelf_id,
          input.title,
          pageTexts.length,
          bodyHtml,
          input.coverStyle ?? "realistic",
          input.coverColor ?? "burgundy",
        ],
      );
      const insertedRow = inserted.rows[0];
      if (insertedRow === undefined) {
        throw new Error("INSERT ... RETURNING gave no row");
      }
      document = insertedRow.document;
      if (pageTexts.length > 0) {
        await client.query(
          `INSERT INTO learn_document_pages (document_id, page_number, content)
           SELECT $1, page.number, page.content
             FROM unnest($2::int[], $3::text[]) AS page(number, content)`,
          [document.id, pageNumbers, pageTexts],
        );
      }
      await client.query(`UPDATE learn_classes SET updated_at = now() WHERE id = $1`, [classId]);
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_NOTE] Saving note ${JSON.stringify(input.title)} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_NOTE] Rolling back note in class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Class note insert succeeded with no row");
  }
  return { outcome: "created", document: document };
};

// ===========================================================================
// POST /learn/classes/:classId/documents/copy
// Copies an existing document owned by the class owner (from their personal library or
// another class they own) onto this class shelf without re-uploading to Cloudinary.
// ===========================================================================
export type CopyDocumentToClassResult =
  | { outcome: "created"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "document_not_found" }
  | { outcome: "too_many_documents" };

export const copyDocumentToClass = async (
  userId: string,
  classId: string,
  sourceDocumentId: string,
): Promise<CopyDocumentToClassResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; shelf_id: string }>(
      `SELECT m.role, s.id AS shelf_id
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_COPY] Checking ownership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_COPY] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  let abortOutcome: "not_found" | "document_not_found" | "too_many_documents" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);

    const check = await client.query<{ shelf_found: boolean; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND class_id = $2 AND owner_id = $3) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $3) AS document_count`,
      [memberRow.shelf_id, classId, userId],
    );
    const checkRow = check.rows[0];
    if (checkRow === undefined || !checkRow.shelf_found) {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else if (checkRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
      abortOutcome = "too_many_documents";
      await client.query("ROLLBACK");
    } else {
      const source = await client.query<{
        kind: LearnDocumentKind;
        title: string;
        file_public_id: string | null;
        file_name: string | null;
        file_size_bytes: string;
        mime_type: string | null;
        page_count: number;
        body_html: string | null;
        body_text: string | null;
      }>(
        `SELECT kind, title, file_public_id, file_name, file_size_bytes, mime_type,
                page_count, body_html, body_text
           FROM learn_documents
          WHERE id = $1 AND owner_id = $2`,
        [sourceDocumentId, userId],
      );
      const sourceRow = source.rows[0];
      if (sourceRow === undefined) {
        abortOutcome = "document_not_found";
        await client.query("ROLLBACK");
      } else {
        const inserted = await client.query<{ document: LearnDocumentSummary }>(
          `INSERT INTO learn_documents AS d
             (owner_id, shelf_id, kind, title, file_public_id, file_name, file_size_bytes,
              mime_type, page_count, body_html, body_text)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
          [
            userId,
            memberRow.shelf_id,
            sourceRow.kind,
            sourceRow.title,
            sourceRow.file_public_id,
            sourceRow.file_name,
            Number(sourceRow.file_size_bytes),
            sourceRow.mime_type,
            sourceRow.page_count,
            sourceRow.body_html,
            sourceRow.body_text,
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          throw new Error("INSERT INTO learn_documents RETURNING gave no row");
        }
        document = insertedRow.document;
        await client.query(
          `INSERT INTO learn_document_pages (document_id, page_number, content)
           SELECT $1, page_number, content
             FROM learn_document_pages
            WHERE document_id = $2
            ORDER BY page_number`,
          [document.id, sourceDocumentId],
        );
        await client.query(`UPDATE learn_classes SET updated_at = now() WHERE id = $1`, [classId]);
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_COPY] Copying document ${sourceDocumentId} to class ${classId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_COPY] Rolling back copy to class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Copy document insert succeeded with no row");
  }
  return { outcome: "created", document: document };
};

// ===========================================================================
// GET /learn/classes/:classId/documents/:documentId
// ===========================================================================
export const getClassDocument = async (
  userId: string,
  classId: string,
  documentId: string,
): Promise<{ outcome: "found"; document: LearnDocumentView } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{
      document: LearnDocumentSummary;
      shelf_name: string;
      class_name: string;
      role: LearnClassRole;
      body_html: string | null;
      body_text: string | null;
      has_file: boolean;
    }>(
      `SELECT ${DOCUMENT_SUMMARY_JSON} AS document, s.name AS shelf_name, c.name AS class_name,
              m.role, d.body_html, d.body_text, (d.file_public_id IS NOT NULL) AS has_file
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         JOIN learn_classes c ON c.id = s.class_id
         JOIN learn_class_members m ON m.class_id = c.id AND m.user_id = $3
        WHERE d.id = $1 AND s.class_id = $2`,
      [documentId, classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_GET] Reading document ${documentId} of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = row.role === "owner";
  let summary = row.document;
  if (isOwner) {
    try {
      const touched = await pool.query<{ last_opened_at: Date }>(
        `UPDATE learn_documents SET last_opened_at = now() WHERE id = $1 AND owner_id = $2 RETURNING last_opened_at`,
        [documentId, userId],
      );
      const openedAt = touched.rows[0]?.last_opened_at;
      if (openedAt !== undefined) {
        summary = { ...summary, lastOpenedAt: openedAt.toISOString() };
      }
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_DOC_GET] Marking document ${documentId} opened failed: ${inspect(err, { depth: null })}\n`);
    }
  } else {
    summary = { ...summary, shareToken: null, lastOpenedAt: null };
  }
  return {
    outcome: "found",
    document: {
      ...summary,
      shelfName: row.shelf_name,
      classId: classId,
      className: row.class_name,
      canEdit: isOwner,
      bodyHtml: row.body_html,
      bodyText: row.body_text,
      hasFile: row.has_file,
    },
  };
};

// ===========================================================================
// PATCH /learn/classes/:classId/documents/:documentId
// ===========================================================================
export type UpdateClassDocumentResult =
  | { outcome: "updated"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "document_not_found" }
  | { outcome: "not_editable" };

export const updateClassDocument = async (
  userId: string,
  classId: string,
  documentId: string,
  input: {
    title?: string | undefined;
    html?: string | undefined;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
    shelfOrder?: number | undefined;
  },
): Promise<UpdateClassDocumentResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; shelf_id: string }>(
      `SELECT m.role, s.id AS shelf_id
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_UPDATE] Checking ownership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let existing;
  try {
    existing = await pool.query<{ kind: LearnDocumentKind }>(
      `SELECT kind FROM learn_documents WHERE id = $1 AND shelf_id = $2 AND owner_id = $3`,
      [documentId, memberRow.shelf_id, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_UPDATE] Reading document ${documentId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const existingRow = existing.rows[0];
  if (existingRow === undefined) {
    return { outcome: "document_not_found" };
  }
  if (input.html !== undefined && existingRow.kind !== "note") {
    return { outcome: "not_editable" };
  }

  let title: string | null = null;
  if (input.title !== undefined) {
    title = input.title;
  }
  let bodyHtml: string | null = null;
  const pageTexts: string[] = [];
  if (input.html !== undefined) {
    bodyHtml = sanitizeHtml(input.html.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
    const withBreaks = bodyHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|h1|h2|h3|li|blockquote|pre|tr|div)>/gi, "$&\n\n");
    const noteText = sanitizeHtml(withBreaks, TEXT_ONLY_OPTIONS)
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
    let current = "";
    for (const paragraph of noteText.split(/\n{2,}/)) {
      const trimmed = paragraph.trim();
      if (trimmed === "") {
        continue;
      }
      if (current !== "" && current.length + trimmed.length + 2 > LEARN_PAGE_CHARS) {
        pageTexts.push(current);
        current = "";
      }
      if (trimmed.length > LEARN_PAGE_CHARS) {
        let rest = trimmed;
        while (rest.length > LEARN_PAGE_CHARS) {
          pageTexts.push(rest.slice(0, LEARN_PAGE_CHARS));
          rest = rest.slice(LEARN_PAGE_CHARS);
        }
        current = rest;
        continue;
      }
      if (current === "") {
        current = trimmed;
      } else {
        current = `${current}\n\n${trimmed}`;
      }
    }
    if (current !== "") {
      pageTexts.push(current);
    }
  }
  const pageNumbers: number[] = [];
  for (let index = 0; index < pageTexts.length; index++) {
    pageNumbers.push(index + 1);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_UPDATE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  try {
    await client.query("BEGIN");
    const updated = await client.query<{ document: LearnDocumentSummary }>(
      `UPDATE learn_documents d
          SET title = coalesce($3, d.title),
              body_html = CASE WHEN $4::text IS NULL THEN d.body_html ELSE $4 END,
              page_count = CASE WHEN $4::text IS NULL THEN d.page_count ELSE $5 END,
              cover_style = coalesce($7, d.cover_style),
              cover_color = coalesce($8, d.cover_color),
              shelf_order = coalesce($9, d.shelf_order),
              updated_at = now()
        WHERE d.id = $1 AND d.shelf_id = $2 AND d.owner_id = $6
        RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
      [
        documentId,
        memberRow.shelf_id,
        title,
        bodyHtml,
        pageTexts.length,
        userId,
        input.coverStyle ?? null,
        input.coverColor ?? null,
        input.shelfOrder ?? null,
      ],
    );
    const updatedRow = updated.rows[0];
    if (updatedRow !== undefined) {
      document = updatedRow.document;
      if (bodyHtml !== null) {
        await client.query(`DELETE FROM learn_document_pages WHERE document_id = $1`, [documentId]);
        if (pageTexts.length > 0) {
          await client.query(
            `INSERT INTO learn_document_pages (document_id, page_number, content)
             SELECT $1, page.number, page.content
               FROM unnest($2::int[], $3::text[]) AS page(number, content)`,
            [documentId, pageNumbers, pageTexts],
          );
        }
      }
      await client.query(`UPDATE learn_classes SET updated_at = now() WHERE id = $1`, [classId]);
    }
    await client.query("COMMIT");
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_UPDATE] Updating document ${documentId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_DOC_UPDATE] Rolling back update of document ${documentId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (document === null) {
    return { outcome: "document_not_found" };
  }
  return { outcome: "updated", document: document };
};

// ===========================================================================
// DELETE /learn/classes/:classId/documents/:documentId
// ===========================================================================
export const deleteClassDocument = async (
  userId: string,
  classId: string,
  documentId: string,
): Promise<{ outcome: "deleted" } | { outcome: "not_found" } | { outcome: "not_owner" } | { outcome: "document_not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; shelf_id: string }>(
      `SELECT m.role, s.id AS shelf_id
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_DELETE] Checking ownership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let deleted;
  try {
    deleted = await pool.query(
      `DELETE FROM learn_documents WHERE id = $1 AND shelf_id = $2 AND owner_id = $3`,
      [documentId, memberRow.shelf_id, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_DELETE] Deleting document ${documentId} from class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((deleted.rowCount ?? 0) === 0) {
    return { outcome: "document_not_found" };
  }
  return { outcome: "deleted" };
};

// ===========================================================================
// GET /learn/classes/:classId/documents/:documentId/file
// ===========================================================================
export const readClassDocumentFile = async (
  userId: string,
  classId: string,
  documentId: string,
): Promise<{ outcome: "found"; publicId: string; fileName: string; mimeType: string } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{ file_public_id: string; file_name: string; mime_type: string }>(
      `SELECT d.file_public_id, d.file_name, d.mime_type
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         JOIN learn_class_members m ON m.class_id = s.class_id AND m.user_id = $3
        WHERE d.id = $1 AND s.class_id = $2 AND d.file_public_id IS NOT NULL`,
      [documentId, classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DOC_FILE] Reading file of document ${documentId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "found", publicId: row.file_public_id, fileName: row.file_name, mimeType: row.mime_type };
};

// ===========================================================================
// PUT /learn/classes/:classId/documents/:documentId/position
// Owner reorders a book on the class shelf (swapping with any occupant in that slot).
// ===========================================================================
export type ReorderClassDocumentResult =
  | { outcome: "reordered"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "document_not_found" };

export const reorderClassDocument = async (
  userId: string,
  classId: string,
  documentId: string,
  shelfOrder: number,
): Promise<ReorderClassDocumentResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; shelf_id: string }>(
      `SELECT m.role, s.id AS shelf_id
         FROM learn_class_members m
         JOIN learn_shelves s ON s.class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_REORDER] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_REORDER] Getting a database connection failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  let notFound = false;
  try {
    await client.query("BEGIN");
    const docRes = await client.query<{ shelf_order: number }>(
      `SELECT shelf_order FROM learn_documents WHERE id = $1 AND shelf_id = $2 FOR UPDATE`,
      [documentId, memberRow.shelf_id],
    );
    const current = docRes.rows[0];
    if (current === undefined) {
      notFound = true;
      await client.query("ROLLBACK");
    } else {
      const occupantRes = await client.query<{ id: string }>(
        `SELECT id
           FROM learn_documents
          WHERE shelf_id = $1 AND shelf_order = $2 AND id <> $3
          ORDER BY updated_at DESC
          LIMIT 1
          FOR UPDATE`,
        [memberRow.shelf_id, shelfOrder, documentId],
      );
      const occupant = occupantRes.rows[0];
      if (occupant !== undefined) {
        await client.query(`UPDATE learn_documents SET shelf_order = $2 WHERE id = $1`, [
          occupant.id,
          current.shelf_order,
        ]);
      }
      const updated = await client.query<{ document: LearnDocumentSummary }>(
        `UPDATE learn_documents d
            SET shelf_order = $2, updated_at = now()
          WHERE d.id = $1
          RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
        [documentId, shelfOrder],
      );
      document = updated.rows[0]?.document ?? null;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_DOC_REORDER] Reordering document ${documentId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_CLASS_DOC_REORDER] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (notFound || document === null) {
    return { outcome: "document_not_found" };
  }
  return { outcome: "reordered", document: document };
};
