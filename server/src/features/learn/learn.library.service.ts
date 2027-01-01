// src/features/learn/learn.library.service.ts
//
// Learn, phase 1: shelves and documents. Every function checks ownership itself: a
// shelf or document of someone else answers "not_found", never "forbidden" (nobody
// learns that it exists). Shared links are read with readShared / readSharedDocument.
import { randomBytes } from "node:crypto";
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
import { CONTENT_SANITIZE_OPTIONS } from "../posts/posts.sanitize.ts";
import { prepareNoteHtmlAndPages } from "./learn.pages.ts";
import {
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_DOCUMENTS_MAX_PER_USER,
  LEARN_FILE_NAME_MAX_LENGTH,
  LEARN_FILES_SUBFOLDER,
  LEARN_NOTE_HTML_MAX_LENGTH,
  LEARN_PAGE_CHARS,
  LEARN_PDF_MAX_PAGES,
  LEARN_SEARCH_RESULTS_LIMIT,
  LEARN_SHARE_TOKEN_BYTES,
  LEARN_SHELVES_MAX_PER_USER,
  LEARN_STORAGE_MAX_BYTES_PER_USER,
  LEARN_TEXT_FILE_MAX_BYTES,
} from "./learn.types.ts";
import type {
  LearnBookCoverColor,
  LearnBookCoverStyle,
  LearnDocumentKind,
  LearnDocumentSummary,
  LearnDocumentView,
  LearnLibraryUsage,
  LearnOwnerSnippet,
  LearnSearchHit,
  LearnSharedView,
  LearnShelfDecoration,
  LearnShelfView,
  LearnShelfWoodTone,
} from "./learn.types.ts";

// Markdown files are rendered once, when they are uploaded (raw HTML in them is
// ignored, then everything is sanitized like post content).
const markdown = new Remarkable({ html: false, typographer: true }).use(linkify);

// The columns every document summary is built from, as one JSON object (Postgres
// writes the timestamps as ISO 8601). Text only: it holds the SELECT list, it does
// nothing.
const DOCUMENT_SUMMARY_JSON = `json_build_object(
  'id', d.id, 'shelfId', d.shelf_id, 'kind', d.kind, 'title', d.title,
  'fileName', d.file_name, 'sizeBytes', d.file_size_bytes, 'pageCount', d.page_count,
  'coverStyle', d.cover_style, 'coverColor', d.cover_color, 'shelfOrder', d.shelf_order,
  'shareToken', d.share_token, 'sharesCount', d.shares_count, 'lastOpenedAt', d.last_opened_at,
  'createdAt', d.created_at, 'updatedAt', d.updated_at)`;

const SHELF_JSON = `json_build_object(
  'id', s.id, 'name', s.name, 'description', s.description,
  'woodTone', s.wood_tone, 'decoration', s.decoration, 'position', s.position,
  'documentCount', (SELECT count(*)::int FROM learn_documents d WHERE d.shelf_id = s.id),
  'shareToken', s.share_token, 'sharesCount', s.shares_count, 'createdAt', s.created_at, 'updatedAt', s.updated_at)`;

// Deleting a library file from Cloudinary: raw and private, like its upload.
const LEARN_FILE_DESTROY_OPTIONS = {
  resource_type: "raw" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

// ===========================================================================
// GET /learn/shelves
// ===========================================================================
export const listShelves = async (
  userId: string,
): Promise<{ shelves: LearnShelfView[]; usage: LearnLibraryUsage }> => {
  let shelves;
  let usage;
  try {
    shelves = await pool.query<{ shelf: LearnShelfView }>(
      `SELECT ${SHELF_JSON} AS shelf
         FROM learn_shelves s
        WHERE s.owner_id = $1 AND s.class_id IS NULL
        ORDER BY lower(s.name), s.id`,
      [userId],
    );
    usage = await pool.query<{ used_bytes: string; document_count: number }>(
      `SELECT coalesce((SELECT sum(u.file_size_bytes)
                          FROM (SELECT DISTINCT ON (file_public_id) file_size_bytes
                                  FROM learn_documents
                                 WHERE owner_id = $1 AND file_public_id IS NOT NULL) u), 0)::bigint AS used_bytes,
              (SELECT count(*)::int
                 FROM learn_documents d
                 JOIN learn_shelves s ON s.id = d.shelf_id
                WHERE d.owner_id = $1 AND s.class_id IS NULL) AS document_count`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHELVES] Reading the shelves of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const shelfViews: LearnShelfView[] = [];
  for (const row of shelves.rows) {
    shelfViews.push(row.shelf);
  }
  let usedBytes = 0;
  let documentCount = 0;
  const usageRow = usage.rows[0];
  if (usageRow !== undefined) {
    usedBytes = Number(usageRow.used_bytes);
    documentCount = usageRow.document_count;
  }
  return {
    shelves: shelfViews,
    usage: {
      usedBytes: usedBytes,
      maxBytes: LEARN_STORAGE_MAX_BYTES_PER_USER,
      documentCount: documentCount,
      maxDocuments: LEARN_DOCUMENTS_MAX_PER_USER,
    },
  };
};

// ===========================================================================
// POST /learn/shelves
// ===========================================================================
export type CreateShelfResult =
  | { outcome: "created"; shelf: LearnShelfView }
  | { outcome: "name_taken" }
  | { outcome: "too_many" };

export const createShelf = async (
  userId: string,
  input: {
    name: string;
    description: string;
    woodTone: LearnShelfWoodTone;
    decoration: LearnShelfDecoration;
  },
): Promise<CreateShelfResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_CREATE] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortOutcome: "too_many" | "name_taken" | null = null;
  let shelf: LearnShelfView | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const count = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM learn_shelves WHERE owner_id = $1 AND class_id IS NULL`,
      [userId],
    );
    if ((count.rows[0]?.count ?? 0) >= LEARN_SHELVES_MAX_PER_USER) {
      abortOutcome = "too_many";
      await client.query("ROLLBACK");
    } else {
      const inserted = await client.query<{ shelf: LearnShelfView }>(
        `WITH s AS (
           INSERT INTO learn_shelves (owner_id, name, description, wood_tone, decoration)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (owner_id, lower(name)) WHERE class_id IS NULL DO NOTHING
           RETURNING *
         )
         SELECT json_build_object(
           'id', s.id, 'name', s.name, 'description', s.description,
           'woodTone', s.wood_tone, 'decoration', s.decoration, 'position', s.position,
           'documentCount', 0,
           'shareToken', s.share_token, 'sharesCount', s.shares_count, 'createdAt', s.created_at, 'updatedAt', s.updated_at) AS shelf
           FROM s`,
        [userId, input.name, input.description, input.woodTone, input.decoration],
      );
      const row = inserted.rows[0];
      if (row === undefined) {
        abortOutcome = "name_taken";
        await client.query("ROLLBACK");
      } else {
        shelf = row.shelf;
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_CREATE] Creating shelf ${JSON.stringify(input.name)} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_SHELF_CREATE] Rolling back shelf creation for user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }
  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (shelf === null) {
    throw new Error("Shelf insert succeeded with no row");
  }
  return { outcome: "created", shelf: shelf };
};

// ===========================================================================
// PATCH /learn/shelves/:shelfId
// ===========================================================================
export type UpdateShelfResult =
  | { outcome: "updated"; shelf: LearnShelfView }
  | { outcome: "not_found" }
  | { outcome: "name_taken" };

export const updateShelf = async (
  userId: string,
  shelfId: string,
  input: {
    name?: string | undefined;
    description?: string | undefined;
    woodTone?: LearnShelfWoodTone | undefined;
    decoration?: LearnShelfDecoration | undefined;
  },
): Promise<UpdateShelfResult> => {
  let name: string | null = null;
  if (input.name !== undefined) {
    name = input.name;
  }
  let description: string | null = null;
  if (input.description !== undefined) {
    description = input.description;
  }
  let woodTone: LearnShelfWoodTone | null = null;
  if (input.woodTone !== undefined) {
    woodTone = input.woodTone;
  }
  let decoration: LearnShelfDecoration | null = null;
  if (input.decoration !== undefined) {
    decoration = input.decoration;
  }

  let updated;
  try {
    updated = await pool.query<{ shelf: LearnShelfView }>(
      `UPDATE learn_shelves s
          SET name = coalesce($3, s.name),
              description = coalesce($4, s.description),
              wood_tone = coalesce($5, s.wood_tone),
              decoration = coalesce($6, s.decoration),
              updated_at = now()
        WHERE s.id = $1 AND s.owner_id = $2 AND s.class_id IS NULL
        RETURNING ${SHELF_JSON} AS shelf`,
      [shelfId, userId, name, description, woodTone, decoration],
    );
  } catch (err) {
    // Another shelf of theirs already has that name.
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
      return { outcome: "name_taken" };
    }
    process.stderr.write(`[LEARN_SHELF_UPDATE] Updating shelf ${shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "updated", shelf: row.shelf };
};

// ===========================================================================
// DELETE /learn/shelves/:shelfId
// Its documents go with it; their files are trashed by the database trigger and
// removed from Cloudinary by the hourly cleanup.
// ===========================================================================
export const deleteShelf = async (
  userId: string,
  shelfId: string,
): Promise<{ outcome: "deleted"; documentCount: number } | { outcome: "not_found" }> => {
  let deleted;
  try {
    deleted = await pool.query<{ document_count: number }>(
      `DELETE FROM learn_shelves s
        WHERE s.id = $1 AND s.owner_id = $2 AND s.class_id IS NULL
        RETURNING (SELECT count(*)::int FROM learn_documents d WHERE d.shelf_id = s.id) AS document_count`,
      [shelfId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_DELETE] Deleting shelf ${shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = deleted.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "deleted", documentCount: row.document_count };
};

// ===========================================================================
// POST /learn/shelves/:shelfId/share
// On: a link is made if there is none (the same link stays while sharing is on).
// Off: the link stops working for good.
// ===========================================================================
export const setShelfSharing = async (
  userId: string,
  shelfId: string,
  enabled: boolean,
): Promise<{ outcome: "updated"; shelf: LearnShelfView } | { outcome: "not_found" }> => {
  let newToken: string | null = null;
  if (enabled) {
    try {
      newToken = randomBytes(LEARN_SHARE_TOKEN_BYTES).toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[LEARN_SHELF_SHARE] Creating share token for shelf ${shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  let updated;
  try {
    updated = await pool.query<{ shelf: LearnShelfView }>(
      `UPDATE learn_shelves s
          SET share_token = CASE WHEN $3::boolean THEN coalesce(s.share_token, $4) ELSE NULL END,
              updated_at = now()
        WHERE s.id = $1 AND s.owner_id = $2 AND s.class_id IS NULL
        RETURNING ${SHELF_JSON} AS shelf`,
      [shelfId, userId, enabled, newToken],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_SHARE] Turning sharing ${enabled ? "on" : "off"} for shelf ${shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "updated", shelf: row.shelf };
};

// ===========================================================================
// POST /learn/shelves/:shelfId/shares
// Records a link copy/share for an actively shared shelf and returns the count.
// ===========================================================================
export const recordShelfShare = async (
  userId: string,
  shelfId: string,
  countIt: boolean,
  shareToken: string | null = null,
): Promise<{ outcome: "done"; sharesCount: number } | { outcome: "not_found" }> => {
  if (!countIt) {
    let current;
    try {
      current = await pool.query<{ shares_count: number }>(
        `SELECT s.shares_count
           FROM learn_shelves s
           JOIN users u ON u.id = s.owner_id
          WHERE s.id = $1 AND s.class_id IS NULL AND s.share_token IS NOT NULL
            AND (s.owner_id = $2 OR ($3::text IS NOT NULL AND s.share_token = $3))
            AND u.delete_after IS NULL
            AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
        [shelfId, userId, shareToken],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_SHELF_SHARE_COUNT] Reading share count for shelf ${shelfId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const row = current.rows[0];
    if (row === undefined) {
      return { outcome: "not_found" };
    }
    return { outcome: "done", sharesCount: Number(row.shares_count) };
  }

  let updated;
  try {
    updated = await pool.query<{ shares_count: number }>(
      `UPDATE learn_shelves s
          SET shares_count = s.shares_count + 1
         FROM users u
        WHERE s.id = $1 AND s.owner_id = u.id AND s.class_id IS NULL
          AND s.share_token IS NOT NULL
          AND (s.owner_id = $2 OR ($3::text IS NOT NULL AND s.share_token = $3))
          AND u.delete_after IS NULL
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
        RETURNING s.shares_count`,
      [shelfId, userId, shareToken],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_SHARE_COUNT] Incrementing share count for shelf ${shelfId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", sharesCount: Number(row.shares_count) };
};

// ===========================================================================
// GET /learn/documents?shelfId=&q=
// Without q: the documents of one shelf (or all), most recently changed first.
// With q: titles that look like it, and pages whose text matches it (best first),
// with the matching words of the best page marked.
// ===========================================================================
export type ListDocumentsResult =
  | { outcome: "listed"; documents: LearnSearchHit[] }
  | { outcome: "shelf_not_found" };

export const listDocuments = async (
  userId: string,
  input: { shelfId: string | null; query: string },
): Promise<ListDocumentsResult> => {
  if (input.shelfId !== null) {
    let shelf;
    try {
      shelf = await pool.query(`SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL`, [
        input.shelfId,
        userId,
      ]);
    } catch (err) {
      process.stderr.write(`[LEARN_DOCUMENTS_LIST] Checking shelf ${input.shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    if (shelf.rowCount === 0) {
      return { outcome: "shelf_not_found" };
    }
  }

  if (input.query === "") {
    let listed;
    try {
      listed = await pool.query<{ document: LearnDocumentSummary }>(
        `SELECT ${DOCUMENT_SUMMARY_JSON} AS document
           FROM learn_documents d
           JOIN learn_shelves s ON s.id = d.shelf_id
          WHERE d.owner_id = $1 AND s.class_id IS NULL AND ($2::uuid IS NULL OR d.shelf_id = $2)
          ORDER BY d.updated_at DESC, d.id DESC`,
        [userId, input.shelfId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_DOCUMENTS_LIST] Listing the documents of user ${userId} (shelf ${input.shelfId}) failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const documents: LearnSearchHit[] = [];
    for (const row of listed.rows) {
      documents.push({ ...row.document, match: null });
    }
    return { outcome: "listed", documents: documents };
  }

  // websearch_to_tsquery never fails on what people type ("soil -sand", quotes...).
  let found;
  try {
    found = await pool.query<{
      document: LearnDocumentSummary;
      page_number: number | null;
      snippet: string | null;
    }>(
      `WITH q AS (SELECT websearch_to_tsquery('english', $3) AS query),
       best_pages AS (
         SELECT DISTINCT ON (p.document_id) p.document_id, p.page_number, p.content,
                ts_rank(p.search, q.query) AS rank
           FROM learn_document_pages p
           JOIN learn_documents d ON d.id = p.document_id
           JOIN learn_shelves s ON s.id = d.shelf_id
           CROSS JOIN q
          WHERE d.owner_id = $1 AND s.class_id IS NULL AND ($2::uuid IS NULL OR d.shelf_id = $2)
            AND p.search @@ q.query
          ORDER BY p.document_id, ts_rank(p.search, q.query) DESC, p.page_number
       )
       SELECT ${DOCUMENT_SUMMARY_JSON} AS document,
              bp.page_number,
              CASE WHEN bp.content IS NULL THEN NULL
                   ELSE ts_headline('english', bp.content, q.query,
                          'StartSel=<mark>, StopSel=</mark>, MaxWords=30, MinWords=12, MaxFragments=1')
              END AS snippet
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         CROSS JOIN q
         LEFT JOIN best_pages bp ON bp.document_id = d.id
        WHERE d.owner_id = $1 AND s.class_id IS NULL AND ($2::uuid IS NULL OR d.shelf_id = $2)
          AND (bp.document_id IS NOT NULL OR d.title ILIKE '%' || $4 || '%' OR word_similarity($3, d.title) > 0.4)
        ORDER BY (d.title ILIKE '%' || $4 || '%') DESC, coalesce(bp.rank, 0) DESC, d.updated_at DESC
        LIMIT $5`,
      [
        userId,
        input.shelfId,
        input.query,
        // For ILIKE: % and _ in what people typed are plain characters.
        input.query.replace(/[\\%_]/g, (character) => `\\${character}`),
        LEARN_SEARCH_RESULTS_LIMIT,
      ],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENTS_SEARCH] Searching ${JSON.stringify(input.query)} in the library of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const hits: LearnSearchHit[] = [];
  for (const row of found.rows) {
    let match: LearnSearchHit["match"] = null;
    if (row.page_number !== null && row.snippet !== null) {
      // The page text is the reader's own; only the <mark> tags we added may stay.
      const snippet = sanitizeHtml(row.snippet, { allowedTags: ["mark"], allowedAttributes: {} });
      match = { pageNumber: row.page_number, snippet: snippet };
    }
    hits.push({ ...row.document, match: match });
  }
  return { outcome: "listed", documents: hits };
};

// ===========================================================================
// POST /learn/shelves/:shelfId/documents
// ===========================================================================
export type UploadDocumentResult =
  | { outcome: "created"; document: LearnDocumentSummary }
  | { outcome: "shelf_not_found" }
  | { outcome: "unsupported" }
  | { outcome: "text_too_large" }
  | { outcome: "too_many_documents" }
  | { outcome: "storage_full" }
  | { outcome: "unreadable" }
  | { outcome: "too_many_pages" }
  | { outcome: "storage_unavailable" }
  | { outcome: "upload_failed" };

export const uploadDocument = async (
  userId: string,
  shelfId: string,
  file: {
    buffer: Buffer;
    originalName: string;
    title: string | null;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
  },
): Promise<UploadDocumentResult> => {
  // --- 1. The shelf is theirs, and there is room ----------------------------------------
  let checks;
  try {
    checks = await pool.query<{ shelf_found: boolean; used_bytes: string; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL) AS shelf_found,
              coalesce((SELECT sum(u.file_size_bytes)
                          FROM (SELECT DISTINCT ON (file_public_id) file_size_bytes
                                  FROM learn_documents
                                 WHERE owner_id = $2 AND file_public_id IS NOT NULL) u), 0)::bigint AS used_bytes,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count`,
      [shelfId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_UPLOAD] Checking shelf ${shelfId} and the library size of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const checkRow = checks.rows[0];
  if (checkRow === undefined || !checkRow.shelf_found) {
    return { outcome: "shelf_not_found" };
  }
  if (checkRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
    return { outcome: "too_many_documents" };
  }

  // --- 2. What the file is: by its first bytes for PDF and Word, by its name for text --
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

  // The title: what they typed, or the file's name without its extension.
  let title = file.title;
  if (title === null || title === "") {
    title = displayName.replace(/\.(pdf|docx|txt|md|markdown)$/i, "").replace(/[_]+/g, " ").trim();
    if (title === "") {
      title = "Untitled";
    }
  }
  title = title.slice(0, LEARN_DOCUMENT_TITLE_MAX_LENGTH);

  // --- 3. Read the text ---------------------------------------------------------------
  let pageTexts: string[] = [];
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
      // Damaged, or locked with a password.
      process.stderr.write(`[LEARN_UPLOAD] Reading the PDF ${JSON.stringify(displayName)} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    // Every page keeps its number, even an empty one (a scanned page has no text).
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
      process.stderr.write(`[LEARN_UPLOAD] Reading the Word file ${JSON.stringify(displayName)} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    // Pictures inside Word files come as data: links, which the settings drop.
    bodyHtml = sanitizeHtml(convertedHtml.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
    const cleanText = rawText.replace(/\u0000/g, "").replace(/\r\n?/g, "\n");
    // Slices of about LEARN_PAGE_CHARS characters, cut between paragraphs.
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
      process.stderr.write(`[LEARN_UPLOAD] The text file ${JSON.stringify(displayName)} of user ${userId} isn't UTF-8: ${inspect(err, { depth: null })}\n`);
      return { outcome: "unreadable" };
    }
    if (decoded.includes("\u0000")) {
      return { outcome: "unreadable" };
    }
    // A byte order mark at the start isn't text.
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

  // --- 4. Keep the original PDF or Word file (private: only our server can read it) ----
  let uploaded: UploadApiResponse | null = null;
  let mimeType: string | null = null;
  if (kind === "pdf" || kind === "docx") {
    if (kind === "pdf") {
      mimeType = "application/pdf";
    } else {
      mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
    // Plain characters in the address; the extension stays, so a download keeps its type.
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
      process.stderr.write(`[LEARN_UPLOAD] Cloudinary upload of ${JSON.stringify(displayName)} (${file.buffer.length} bytes) by user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      return { outcome: "upload_failed" };
    }
  }

  // --- 5. Save the document and its pages together ------------------------------------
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
    process.stderr.write(`[LEARN_UPLOAD] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    if (filePublicId !== null) {
      try {
        await cloudinary.uploader.destroy(filePublicId, LEARN_FILE_DESTROY_OPTIONS);
      } catch (destroyErr) {
        process.stderr.write(`[LEARN_UPLOAD] Removing ${filePublicId} from Cloudinary failed; queuing trash retry: ${inspect(destroyErr, { depth: null })}\n`);
        try {
          await pool.query(`INSERT INTO learn_file_trash (public_id) VALUES ($1) ON CONFLICT DO NOTHING`, [filePublicId]);
        } catch (trashErr) {
          process.stderr.write(`[LEARN_UPLOAD] Queuing ${filePublicId} in learn_file_trash failed: ${inspect(trashErr, { depth: null })}\n`);
        }
      }
    }
    throw err;
  }

  let document: LearnDocumentSummary | null = null;
  let abortOutcome: "shelf_not_found" | "too_many_documents" | "storage_full" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const recheck = await client.query<{ shelf_found: boolean; document_count: number; used_bytes: string }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count,
              coalesce((SELECT sum(u.file_size_bytes)
                          FROM (SELECT DISTINCT ON (file_public_id) file_size_bytes
                                  FROM learn_documents
                                 WHERE owner_id = $2 AND file_public_id IS NOT NULL) u), 0)::bigint AS used_bytes`,
      [shelfId, userId],
    );
    const recheckRow = recheck.rows[0];
    if (recheckRow === undefined || !recheckRow.shelf_found) {
      abortOutcome = "shelf_not_found";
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
          shelfId,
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
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_UPLOAD] Saving document ${JSON.stringify(title)} of user ${userId} in shelf ${shelfId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_UPLOAD] Rolling back the document of user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    client.release();
    if (filePublicId !== null) {
      try {
        await cloudinary.uploader.destroy(filePublicId, LEARN_FILE_DESTROY_OPTIONS);
      } catch (destroyErr) {
        process.stderr.write(`[LEARN_UPLOAD] Removing ${filePublicId} from Cloudinary failed; queuing trash retry: ${inspect(destroyErr, { depth: null })}\n`);
        try {
          await pool.query(`INSERT INTO learn_file_trash (public_id) VALUES ($1) ON CONFLICT DO NOTHING`, [filePublicId]);
        } catch (trashErr) {
          process.stderr.write(`[LEARN_UPLOAD] Queuing ${filePublicId} in learn_file_trash failed: ${inspect(trashErr, { depth: null })}\n`);
        }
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
        process.stderr.write(`[LEARN_UPLOAD] Removing ${filePublicId} from Cloudinary after quota abort failed; queuing trash retry: ${inspect(destroyErr, { depth: null })}\n`);
        try {
          await pool.query(`INSERT INTO learn_file_trash (public_id) VALUES ($1) ON CONFLICT DO NOTHING`, [filePublicId]);
        } catch (trashErr) {
          process.stderr.write(`[LEARN_UPLOAD] Queuing ${filePublicId} in learn_file_trash failed: ${inspect(trashErr, { depth: null })}\n`);
        }
      }
    }
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Document insert succeeded with no row");
  }
  return { outcome: "created", document: document };
};

// ===========================================================================
// POST /learn/shelves/:shelfId/notes
// ===========================================================================
export type CreateNoteResult =
  | { outcome: "created"; document: LearnDocumentSummary }
  | { outcome: "shelf_not_found" }
  | { outcome: "too_many_documents" };

export const createNote = async (
  userId: string,
  shelfId: string,
  input: {
    title: string;
    html: string;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
  },
): Promise<CreateNoteResult> => {
  let checks;
  try {
    checks = await pool.query<{ shelf_found: boolean; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count`,
      [shelfId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_NOTE_CREATE] Checking shelf ${shelfId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const checkRow = checks.rows[0];
  if (checkRow === undefined || !checkRow.shelf_found) {
    return { outcome: "shelf_not_found" };
  }
  if (checkRow.document_count >= LEARN_DOCUMENTS_MAX_PER_USER) {
    return { outcome: "too_many_documents" };
  }

  const { bodyHtml, pageTexts } = prepareNoteHtmlAndPages(input.html);
  const pageNumbers: number[] = [];
  for (let index = 0; index < pageTexts.length; index++) {
    pageNumbers.push(index + 1);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_NOTE_CREATE] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let document: LearnDocumentSummary | null = null;
  let abortOutcome: "shelf_not_found" | "too_many_documents" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const recheck = await client.query<{ shelf_found: boolean; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count`,
      [shelfId, userId],
    );
    const recheckRow = recheck.rows[0];
    if (recheckRow === undefined || !recheckRow.shelf_found) {
      abortOutcome = "shelf_not_found";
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
          shelfId,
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
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_NOTE_CREATE] Saving note ${JSON.stringify(input.title)} of user ${userId} in shelf ${shelfId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_NOTE_CREATE] Rolling back the note of user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    client.release();
    throw err;
  }
  client.release();
  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Note insert succeeded with no row");
  }
  return { outcome: "created", document: document };
};

// ===========================================================================
// GET /learn/documents/:documentId (also marks it opened, for "Recently opened")
// ===========================================================================
export const getDocument = async (
  userId: string,
  documentId: string,
): Promise<{ outcome: "found"; document: LearnDocumentView } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{
      document: LearnDocumentSummary;
      shelf_name: string;
      class_id: string | null;
      class_name: string | null;
      is_owner: boolean;
      body_html: string | null;
      body_text: string | null;
      has_file: boolean;
    }>(
      `SELECT ${DOCUMENT_SUMMARY_JSON} AS document, s.name AS shelf_name, s.class_id,
              c.name AS class_name, (d.owner_id = $2) AS is_owner, d.body_html, d.body_text,
              (d.file_public_id IS NOT NULL) AS has_file
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         LEFT JOIN learn_classes c ON c.id = s.class_id
        WHERE d.id = $1
          AND (
            (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
            ))
          )`,
      [documentId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_GET] Reading document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  let documentSummary = row.document;
  if (row.is_owner) {
    try {
      const touched = await pool.query<{ last_opened_at: Date }>(
        `UPDATE learn_documents SET last_opened_at = now() WHERE id = $1 AND owner_id = $2 RETURNING last_opened_at`,
        [documentId, userId],
      );
      const openedAt = touched.rows[0]?.last_opened_at;
      if (openedAt !== undefined) {
        documentSummary = { ...documentSummary, lastOpenedAt: openedAt.toISOString() };
      }
    } catch (err) {
      process.stderr.write(`[LEARN_DOCUMENT_GET] Marking document ${documentId} opened for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    }
  } else {
    documentSummary = { ...documentSummary, shareToken: null, lastOpenedAt: null };
  }
  return {
    outcome: "found",
    document: {
      ...documentSummary,
      shelfName: row.shelf_name,
      classId: row.class_id,
      className: row.class_name,
      canEdit: row.is_owner,
      bodyHtml: row.body_html,
      bodyText: row.body_text,
      hasFile: row.has_file,
    },
  };
};

// ===========================================================================
// PATCH /learn/documents/:documentId
// Title and shelf for every document; the content (html) of notes only.
// ===========================================================================
export type UpdateDocumentResult =
  | { outcome: "updated"; document: LearnDocumentSummary; classSync: { classId: string; chatRoomId: string } | null }
  | { outcome: "not_found" }
  | { outcome: "shelf_not_found" }
  | { outcome: "not_editable" };

export const updateDocument = async (
  userId: string,
  documentId: string,
  input: {
    title?: string | undefined;
    shelfId?: string | undefined;
    html?: string | undefined;
    coverStyle?: LearnBookCoverStyle | undefined;
    coverColor?: LearnBookCoverColor | undefined;
    shelfOrder?: number | undefined;
  },
): Promise<UpdateDocumentResult> => {
  let existing;
  try {
    existing = await pool.query<{ kind: LearnDocumentKind; shelf_id: string; class_id: string | null }>(
      `SELECT d.kind, d.shelf_id, s.class_id
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE d.id = $1 AND d.owner_id = $2`,
      [documentId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_UPDATE] Reading document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const existingRow = existing.rows[0];
  if (existingRow === undefined) {
    return { outcome: "not_found" };
  }
  if (input.html !== undefined && existingRow.kind !== "note") {
    return { outcome: "not_editable" };
  }
  if (input.shelfId !== undefined && existingRow.class_id !== null) {
    return { outcome: "shelf_not_found" };
  }

  let title: string | null = null;
  if (input.title !== undefined) {
    title = input.title;
  }
  let shelfId: string | null = null;
  if (input.shelfId !== undefined) {
    shelfId = input.shelfId;
  }
  let coverStyle: LearnBookCoverStyle | null = null;
  if (input.coverStyle !== undefined) {
    coverStyle = input.coverStyle;
  }
  let coverColor: LearnBookCoverColor | null = null;
  if (input.coverColor !== undefined) {
    coverColor = input.coverColor;
  }
  let shelfOrder: number | null = null;
  if (input.shelfOrder !== undefined) {
    shelfOrder = input.shelfOrder;
  }
  let bodyHtml: string | null = null;
  let pageTexts: string[] = [];
  if (input.html !== undefined) {
    const prepared = prepareNoteHtmlAndPages(input.html);
    bodyHtml = prepared.bodyHtml;
    pageTexts = prepared.pageTexts;
  }
  const pageNumbers: number[] = [];
  for (let index = 0; index < pageTexts.length; index++) {
    pageNumbers.push(index + 1);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_UPDATE] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let document: LearnDocumentSummary | null = null;
  let classSync: { classId: string; chatRoomId: string } | null = null;
  let shelfMissing = false;
  try {
    await client.query("BEGIN");
    if (shelfId !== null) {
      const targetShelf = await client.query<{ id: string }>(
        `SELECT id FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL FOR SHARE`,
        [shelfId, userId],
      );
      if (targetShelf.rowCount === 0) {
        shelfMissing = true;
        await client.query("ROLLBACK");
      } else if (shelfId !== existingRow.shelf_id && shelfOrder === null) {
        // Assign the next free slot on the destination shelf so moving via MoveDialog never collides on shelf_order = 0.
        const maxOrderRes = await client.query<{ next_order: number }>(
          `SELECT coalesce(max(shelf_order) + 1, 0)::int AS next_order FROM learn_documents WHERE shelf_id = $1`,
          [shelfId],
        );
        shelfOrder = maxOrderRes.rows[0]?.next_order ?? 0;
      }
    }
    if (!shelfMissing) {
      const updated = await client.query<{ document: LearnDocumentSummary }>(
        `UPDATE learn_documents d
            SET title = coalesce($3, d.title),
                shelf_id = coalesce($4, d.shelf_id),
                body_html = CASE WHEN $5::text IS NULL THEN d.body_html ELSE $5 END,
                page_count = CASE WHEN $5::text IS NULL THEN d.page_count ELSE $6 END,
                cover_style = coalesce($7, d.cover_style),
                cover_color = coalesce($8, d.cover_color),
                shelf_order = coalesce($9, d.shelf_order),
                updated_at = now()
          WHERE d.id = $1 AND d.owner_id = $2
          RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
        [documentId, userId, title, shelfId, bodyHtml, pageTexts.length, coverStyle, coverColor, shelfOrder],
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
        const classRes = await client.query<{ class_id: string; room_id: string }>(
          `UPDATE learn_classes c
              SET updated_at = now()
             FROM learn_shelves s, chat_rooms r
            WHERE s.id = $1 AND c.id = s.class_id AND r.learn_class_id = c.id
            RETURNING c.id AS class_id, r.id AS room_id`,
          [document.shelfId],
        );
        if (classRes.rows[0] !== undefined) {
          classSync = { classId: classRes.rows[0].class_id, chatRoomId: classRes.rows[0].room_id };
        }
      }
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_UPDATE] Updating document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_DOCUMENT_UPDATE] Rolling back document ${documentId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    client.release();
    throw err;
  }
  client.release();
  if (shelfMissing) {
    return { outcome: "shelf_not_found" };
  }
  if (document === null) {
    // Deleted between the two steps.
    return { outcome: "not_found" };
  }
  return { outcome: "updated", document: document, classSync: classSync };
};

// ===========================================================================
// DELETE /learn/documents/:documentId (its file is trashed by the trigger)
// ===========================================================================
export const deleteDocument = async (
  userId: string,
  documentId: string,
): Promise<{ outcome: "deleted"; classSync: { classId: string; chatRoomId: string } | null } | { outcome: "not_found" }> => {
  let deleted;
  try {
    deleted = await pool.query<{ shelf_id: string }>(
      `DELETE FROM learn_documents WHERE id = $1 AND owner_id = $2 RETURNING shelf_id`,
      [documentId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_DELETE] Deleting document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const deletedRow = deleted.rows[0];
  if (deletedRow === undefined) {
    return { outcome: "not_found" };
  }
  let classSync: { classId: string; chatRoomId: string } | null = null;
  try {
    const classRes = await pool.query<{ class_id: string; room_id: string }>(
      `UPDATE learn_classes c
          SET updated_at = now()
         FROM learn_shelves s, chat_rooms r
        WHERE s.id = $1 AND c.id = s.class_id AND r.learn_class_id = c.id
        RETURNING c.id AS class_id, r.id AS room_id`,
      [deletedRow.shelf_id],
    );
    if (classRes.rows[0] !== undefined) {
      classSync = { classId: classRes.rows[0].class_id, chatRoomId: classRes.rows[0].room_id };
    }
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_DELETE] Bumping class updated_at for shelf ${deletedRow.shelf_id} failed: ${inspect(err, { depth: null })}\n`);
  }
  return { outcome: "deleted", classSync: classSync };
};

// ===========================================================================
// POST /learn/documents/:documentId/share
// ===========================================================================
export const setDocumentSharing = async (
  userId: string,
  documentId: string,
  enabled: boolean,
): Promise<{ outcome: "updated"; document: LearnDocumentSummary } | { outcome: "not_found" }> => {
  let newToken: string | null = null;
  if (enabled) {
    try {
      newToken = randomBytes(LEARN_SHARE_TOKEN_BYTES).toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[LEARN_DOCUMENT_SHARE] Creating share token for document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }
  let updated;
  try {
    updated = await pool.query<{ document: LearnDocumentSummary }>(
      `UPDATE learn_documents d
          SET share_token = CASE WHEN $3::boolean THEN coalesce(d.share_token, $4) ELSE NULL END
         FROM learn_shelves s
        WHERE d.id = $1 AND d.owner_id = $2 AND s.id = d.shelf_id AND s.class_id IS NULL
        RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
      [documentId, userId, enabled, newToken],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_SHARE] Turning sharing ${enabled ? "on" : "off"} for document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "updated", document: row.document };
};

// ===========================================================================
// POST /learn/documents/:documentId/shares
// Records a link copy/share for an actively shared document and returns the count.
// ===========================================================================
export const recordDocumentShare = async (
  userId: string,
  documentId: string,
  countIt: boolean,
  shareToken: string | null = null,
): Promise<{ outcome: "done"; sharesCount: number } | { outcome: "not_found" }> => {
  if (!countIt) {
    let current;
    try {
      current = await pool.query<{ shares_count: number }>(
        `SELECT d.shares_count
           FROM learn_documents d
           JOIN learn_shelves s ON s.id = d.shelf_id
           JOIN users u ON u.id = d.owner_id
          WHERE d.id = $1 AND s.class_id IS NULL
            AND (d.share_token IS NOT NULL OR s.share_token IS NOT NULL)
            AND (d.owner_id = $2 OR ($3::text IS NOT NULL AND (d.share_token = $3 OR s.share_token = $3)))
            AND u.delete_after IS NULL
            AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
        [documentId, userId, shareToken],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_DOCUMENT_SHARE_COUNT] Reading share count for document ${documentId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const row = current.rows[0];
    if (row === undefined) {
      return { outcome: "not_found" };
    }
    return { outcome: "done", sharesCount: Number(row.shares_count) };
  }

  let updated;
  try {
    updated = await pool.query<{ shares_count: number }>(
      `UPDATE learn_documents d
          SET shares_count = d.shares_count + 1
         FROM learn_shelves s, users u
        WHERE d.id = $1 AND s.id = d.shelf_id AND u.id = d.owner_id
          AND s.class_id IS NULL
          AND (d.share_token IS NOT NULL OR s.share_token IS NOT NULL)
          AND (d.owner_id = $2 OR ($3::text IS NOT NULL AND (d.share_token = $3 OR s.share_token = $3)))
          AND u.delete_after IS NULL
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
        RETURNING d.shares_count`,
      [documentId, userId, shareToken],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_SHARE_COUNT] Incrementing share count for document ${documentId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", sharesCount: Number(row.shares_count) };
};

// ===========================================================================
// POST /learn/documents/:documentId/editable-copy
// A note made from any document, next to it on the same shelf: Word and Markdown keep
// their formatting, PDFs and text files become paragraphs (a PDF's pages are headed).
// ===========================================================================
export type EditableCopyResult =
  | { outcome: "created"; document: LearnDocumentSummary; classSync: { classId: string; chatRoomId: string } | null }
  | { outcome: "not_found" }
  | { outcome: "too_many_documents" }
  | { outcome: "no_text" }
  | { outcome: "too_long" };

export const createEditableCopy = async (userId: string, documentId: string): Promise<EditableCopyResult> => {
  let source;
  let pages;
  let count;
  try {
    source = await pool.query<{
      kind: LearnDocumentKind;
      title: string;
      shelf_id: string;
      body_html: string | null;
      body_text: string | null;
    }>(
      `SELECT kind, title, shelf_id, body_html, body_text FROM learn_documents WHERE id = $1 AND owner_id = $2`,
      [documentId, userId],
    );
    pages = await pool.query<{ page_number: number; content: string }>(
      `SELECT page_number, content FROM learn_document_pages WHERE document_id = $1 ORDER BY page_number`,
      [documentId],
    );
    count = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM learn_documents WHERE owner_id = $1`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_EDITABLE_COPY] Reading document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const sourceRow = source.rows[0];
  if (sourceRow === undefined) {
    return { outcome: "not_found" };
  }
  if ((count.rows[0]?.count ?? 0) >= LEARN_DOCUMENTS_MAX_PER_USER) {
    return { outcome: "too_many_documents" };
  }

  let html = "";
  if ((sourceRow.kind === "docx" || sourceRow.kind === "markdown" || sourceRow.kind === "note") && sourceRow.body_html !== null) {
    html = sourceRow.body_html;
  } else if (sourceRow.kind === "text" && sourceRow.body_text !== null) {
    for (const paragraph of sourceRow.body_text.split(/\n{2,}/)) {
      const trimmed = paragraph.trim();
      if (trimmed === "") {
        continue;
      }
      const escaped = trimmed.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      html = `${html}<p>${escaped.replace(/\n/g, "<br>")}</p>`;
    }
  } else if (sourceRow.kind === "pdf") {
    const hasAnyText = pages.rows.some((page) => page.content.trim() !== "");
    if (!hasAnyText) {
      return { outcome: "no_text" };
    }
    // Emit a dedicated page-marker divider for every PDF page (including blank / image-only
    // pages) so page numbers stay 1-to-1 with the original PDF and survive future edits.
    for (const page of pages.rows) {
      html = `${html}<div data-type="page-marker" data-page="${page.page_number}"></div>`;
      if (page.content.trim() === "") {
        html = `${html}<p></p>`;
        continue;
      }
      let paragraph = "";
      for (const line of page.content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed === "") {
          continue;
        }
        if (paragraph === "") {
          paragraph = trimmed;
        } else {
          paragraph = `${paragraph} ${trimmed}`;
        }
        if (/[.!?:"”)]$/.test(trimmed) || trimmed.length < 40) {
          const escaped = paragraph.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          html = `${html}<p>${escaped}</p>`;
          paragraph = "";
        }
      }
      if (paragraph !== "") {
        const escaped = paragraph.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        html = `${html}<p>${escaped}</p>`;
      }
    }
  }
  if (html === "") {
    return { outcome: "no_text" };
  }
  if (html.length > LEARN_NOTE_HTML_MAX_LENGTH) {
    return { outcome: "too_long" };
  }

  // The copy keeps the same pages of text (for a PDF, its page numbers stay right).
  let title = `${sourceRow.title} (editable)`;
  if (title.length > LEARN_DOCUMENT_TITLE_MAX_LENGTH) {
    title = `${sourceRow.title.slice(0, LEARN_DOCUMENT_TITLE_MAX_LENGTH - 11)} (editable)`;
  }
  const pageNumbers: number[] = [];
  const pageTexts: string[] = [];
  for (const page of pages.rows) {
    pageNumbers.push(page.page_number);
    pageTexts.push(page.content);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_EDITABLE_COPY] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  let document: LearnDocumentSummary | null = null;
  let copyClassSync: { classId: string; chatRoomId: string } | null = null;
  let abortOutcome: "not_found" | "too_many_documents" | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const recheck = await client.query<{ shelf_found: boolean; document_count: number }>(
      `SELECT EXISTS (SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2) AS shelf_found,
              (SELECT count(*)::int FROM learn_documents WHERE owner_id = $2) AS document_count`,
      [sourceRow.shelf_id, userId],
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
        `INSERT INTO learn_documents AS d (owner_id, shelf_id, kind, title, page_count, body_html, shelf_order)
         VALUES ($1, $2, 'note', $3, $4, $5,
                 coalesce((SELECT max(shelf_order) + 1 FROM learn_documents WHERE shelf_id = $2), 0))
         RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
        [userId, sourceRow.shelf_id, title, pageTexts.length, sanitizeHtml(html, CONTENT_SANITIZE_OPTIONS)],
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
      const classRes = await client.query<{ class_id: string; room_id: string }>(
        `UPDATE learn_classes c
            SET updated_at = now()
           FROM learn_shelves s, chat_rooms r
          WHERE s.id = $1 AND c.id = s.class_id AND r.learn_class_id = c.id
          RETURNING c.id AS class_id, r.id AS room_id`,
        [sourceRow.shelf_id],
      );
      if (classRes.rows[0] !== undefined) {
        copyClassSync = { classId: classRes.rows[0].class_id, chatRoomId: classRes.rows[0].room_id };
      }
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_EDITABLE_COPY] Saving the editable copy of document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_EDITABLE_COPY] Rolling back the copy of document ${documentId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    client.release();
    throw err;
  }
  client.release();
  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (document === null) {
    throw new Error("Editable copy insert succeeded with no row");
  }
  return { outcome: "created", document: document, classSync: copyClassSync };
};

// ===========================================================================
// The original file of one of their documents (GET /learn/documents/:id/file)
// ===========================================================================
export const readDocumentFile = async (
  userId: string,
  documentId: string,
): Promise<{ outcome: "found"; publicId: string; fileName: string; mimeType: string } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{ file_public_id: string; file_name: string; mime_type: string }>(
      `SELECT d.file_public_id, d.file_name, d.mime_type
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE d.id = $1 AND d.file_public_id IS NOT NULL
          AND (
            (s.class_id IS NULL AND d.owner_id = $2)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members lcm WHERE lcm.class_id = s.class_id AND lcm.user_id = $2
            ))
          )`,
      [documentId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_FILE] Reading the file of document ${documentId} of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return { outcome: "found", publicId: row.file_public_id, fileName: row.file_name, mimeType: row.mime_type };
};

// ===========================================================================
// PUT /learn/documents/:documentId/position
// Moves a personal book to a target shelf/slot, swapping with any occupant in that slot.
// ===========================================================================
export type ReorderDocumentResult =
  | { outcome: "reordered"; document: LearnDocumentSummary }
  | { outcome: "not_found" }
  | { outcome: "shelf_not_found" };

export const reorderDocument = async (
  userId: string,
  documentId: string,
  input: { shelfId?: string | undefined; shelfOrder: number },
): Promise<ReorderDocumentResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[LEARN_DOC_REORDER] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_found" | "shelf_not_found" | null = null;
  let document: LearnDocumentSummary | null = null;
  try {
    await client.query("BEGIN");
    const docRes = await client.query<{ shelf_id: string; shelf_order: number }>(
      `SELECT d.shelf_id, d.shelf_order
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE d.id = $1 AND d.owner_id = $2 AND s.class_id IS NULL
        FOR UPDATE OF d`,
      [documentId, userId],
    );
    const current = docRes.rows[0];
    if (current === undefined) {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else {
      const targetShelfId = input.shelfId ?? current.shelf_id;
      let targetShelfValid = targetShelfId === current.shelf_id;
      if (!targetShelfValid) {
        const shelfCheck = await client.query(
          `SELECT 1 FROM learn_shelves WHERE id = $1 AND owner_id = $2 AND class_id IS NULL`,
          [targetShelfId, userId],
        );
        targetShelfValid = (shelfCheck.rowCount ?? 0) > 0;
      }
      if (!targetShelfValid) {
        abortOutcome = "shelf_not_found";
        await client.query("ROLLBACK");
      } else {
        const occupantRes = await client.query<{ id: string }>(
          `SELECT id
             FROM learn_documents
            WHERE shelf_id = $1 AND shelf_order = $2 AND id <> $3
            ORDER BY updated_at DESC
            LIMIT 1
            FOR UPDATE`,
          [targetShelfId, input.shelfOrder, documentId],
        );
        const occupant = occupantRes.rows[0];
        if (occupant !== undefined) {
          await client.query(
            `UPDATE learn_documents SET shelf_id = $2, shelf_order = $3 WHERE id = $1`,
            [occupant.id, current.shelf_id, current.shelf_order],
          );
        }
        const updated = await client.query<{ document: LearnDocumentSummary }>(
          `UPDATE learn_documents d
              SET shelf_id = $2, shelf_order = $3, updated_at = now()
            WHERE d.id = $1
            RETURNING ${DOCUMENT_SUMMARY_JSON} AS document`,
          [documentId, targetShelfId, input.shelfOrder],
        );
        document = updated.rows[0]?.document ?? null;
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_DOC_REORDER] Reordering document ${documentId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_DOC_REORDER] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (document === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "reordered", document: document };
};

// ===========================================================================
// GET /learn/shared/:token
// A shelf link shows the shelf and its documents; a document link the document. An
// owner whose account is being deleted, or banned, shares nothing.
// ===========================================================================
export const readShared = async (
  token: string,
): Promise<{ outcome: "found"; shared: LearnSharedView } | { outcome: "not_found" }> => {
  let shelf;
  try {
    shelf = await pool.query<{
      id: string;
      name: string;
      description: string;
      wood_tone: LearnShelfWoodTone;
      decoration: LearnShelfDecoration;
      shares_count: number;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT s.id, s.name, s.description, s.wood_tone, s.decoration, s.shares_count, u.username, u.display_name, u.avatar_url
         FROM learn_shelves s
         JOIN users u ON u.id = s.owner_id
        WHERE s.share_token = $1 AND s.class_id IS NULL AND u.delete_after IS NULL
          AND NOT (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now()))`,
      [token],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED] Reading a shared shelf failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const shelfRow = shelf.rows[0];
  if (shelfRow !== undefined) {
    let documents;
    try {
      documents = await pool.query<{ document: LearnDocumentSummary }>(
        `SELECT ${DOCUMENT_SUMMARY_JSON} AS document
           FROM learn_documents d
          WHERE d.shelf_id = $1
          ORDER BY d.shelf_order ASC, d.updated_at DESC, d.id DESC`,
        [shelfRow.id],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_SHARED] Reading the documents of shared shelf ${shelfRow.id} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const owner: LearnOwnerSnippet = {
      username: shelfRow.username,
      displayName: shelfRow.display_name,
      profileImage: shelfRow.avatar_url,
    };
    const summaries: LearnDocumentSummary[] = [];
    for (const row of documents.rows) {
      // The visitor never sees the owner's other links, nor when they last opened it.
      summaries.push({ ...row.document, shareToken: null, lastOpenedAt: null });
    }
    return {
      outcome: "found",
      shared: {
        kind: "shelf",
        owner: owner,
        shelf: {
          id: shelfRow.id,
          name: shelfRow.name,
          description: shelfRow.description,
          woodTone: shelfRow.wood_tone,
          decoration: shelfRow.decoration,
          sharesCount: Number(shelfRow.shares_count),
        },
        documents: summaries,
      },
    };
  }

  let document;
  try {
    document = await pool.query<{
      document: LearnDocumentSummary;
      shelf_name: string;
      body_html: string | null;
      body_text: string | null;
      has_file: boolean;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT ${DOCUMENT_SUMMARY_JSON} AS document, s.name AS shelf_name, d.body_html, d.body_text,
              (d.file_public_id IS NOT NULL) AS has_file, u.username, u.display_name, u.avatar_url
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         JOIN users u ON u.id = d.owner_id
        WHERE d.share_token = $1 AND s.class_id IS NULL AND u.delete_after IS NULL
          AND NOT (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now()))`,
      [token],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED] Reading a shared document failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const documentRow = document.rows[0];
  if (documentRow === undefined) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "found",
    shared: {
      kind: "document",
      owner: {
        username: documentRow.username,
        displayName: documentRow.display_name,
        profileImage: documentRow.avatar_url,
      },
      document: {
        ...documentRow.document,
        shareToken: null,
        lastOpenedAt: null,
        shelfName: documentRow.shelf_name,
        classId: null,
        className: null,
        canEdit: false,
        bodyHtml: documentRow.body_html,
        bodyText: documentRow.body_text,
        hasFile: documentRow.has_file,
      },
    },
  };
};

// ===========================================================================
// GET /learn/shared/:token/documents/:documentId (and its /file)
// A document reached through a link: the shared document itself, or one on the
// shared shelf.
// ===========================================================================
export const readSharedDocument = async (
  token: string,
  documentId: string,
): Promise<
  | {
      outcome: "found";
      document: LearnDocumentView;
      file: { publicId: string; fileName: string; mimeType: string } | null;
    }
  | { outcome: "not_found" }
> => {
  let found;
  try {
    found = await pool.query<{
      document: LearnDocumentSummary;
      shelf_name: string;
      body_html: string | null;
      body_text: string | null;
      file_public_id: string | null;
      file_name: string | null;
      mime_type: string | null;
    }>(
      `SELECT ${DOCUMENT_SUMMARY_JSON} AS document, s.name AS shelf_name, d.body_html, d.body_text,
              d.file_public_id, d.file_name, d.mime_type
         FROM learn_documents d
         JOIN learn_shelves s ON s.id = d.shelf_id
         JOIN users u ON u.id = d.owner_id
        WHERE d.id = $2 AND s.class_id IS NULL AND (d.share_token = $1 OR s.share_token = $1)
          AND u.delete_after IS NULL
          AND NOT (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now()))`,
      [token, documentId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED_DOCUMENT] Reading shared document ${documentId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  let file: { publicId: string; fileName: string; mimeType: string } | null = null;
  if (row.file_public_id !== null && row.file_name !== null && row.mime_type !== null) {
    file = { publicId: row.file_public_id, fileName: row.file_name, mimeType: row.mime_type };
  }
  return {
    outcome: "found",
    document: {
      ...row.document,
      shareToken: null,
      lastOpenedAt: null,
      shelfName: row.shelf_name,
      classId: null,
      className: null,
      canEdit: false,
      bodyHtml: row.body_html,
      bodyText: row.body_text,
      hasFile: row.file_public_id !== null,
    },
    file: file,
  };
};
