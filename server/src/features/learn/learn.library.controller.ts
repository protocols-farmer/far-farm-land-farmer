// src/features/learn/learn.library.controller.ts
//
// Learn, phase 1: the library. Everything needs a logged-in member; making things
// (shelves, uploads, notes) also needs a verified email (learn.routes.ts).
//   GET    /learn/shelves                          your shelves and how full the library is
//   POST   /learn/shelves                          { name, description? } -> 201
//   PATCH  /learn/shelves/:shelfId                 { name?, description? }
//   DELETE /learn/shelves/:shelfId                 with its documents
//   POST   /learn/shelves/:shelfId/share           { enabled }
//   POST   /learn/shelves/:shelfId/documents       multipart: file (+ title?) -> 201
//   POST   /learn/shelves/:shelfId/notes           { title, html? } -> 201
//   GET    /learn/documents?shelfId=&q=            list, or search titles and text
//   GET    /learn/documents/:documentId            the reader's data
//   PATCH  /learn/documents/:documentId            { title?, shelfId?, html? (notes) }
//   DELETE /learn/documents/:documentId
//   POST   /learn/documents/:documentId/share      { enabled }
//   POST   /learn/documents/:documentId/editable-copy -> 201 a note
//   GET    /learn/documents/:documentId/file       the original PDF or Word file
//   GET    /learn/shared/:token                    a shared shelf or document
//   GET    /learn/shared/:token/documents/:documentId        (and /file)
import type { Request, Response } from "express";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import { cloudinary } from "../../db/cloudinary.ts";
import { publishToMembers } from "../chat/chat.events.ts";
import {
  LEARN_UPLOAD_LIMIT_PER_ACCOUNT,
  LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import {
  createNoteSchema,
  createShelfSchema,
  learnIdSchema,
  learnShareTokenSchema,
  listDocumentsQuerySchema,
  reorderDocumentSchema,
  sharingSchema,
  updateDocumentSchema,
  updateShelfSchema,
  uploadDocumentFieldsSchema,
} from "./learn.schema.ts";
import {
  createEditableCopy,
  createNote,
  createShelf,
  deleteDocument,
  deleteShelf,
  getDocument,
  listDocuments,
  listShelves,
  readDocumentFile,
  readShared,
  recordDocumentShare,
  recordShelfShare,
  reorderDocument,
  readSharedDocument,
  setDocumentSharing,
  setShelfSharing,
  updateDocument,
  updateShelf,
  uploadDocument,
} from "./learn.library.service.ts";
import {
  LEARN_FILE_FIELD,
  LEARN_FILE_MAX_BYTES,
  LEARN_SHARE_DEDUPE_SECONDS,
  LEARN_UPLOAD_FIELD_MAX_BYTES,
  LEARN_UPLOAD_FIELDS_MAX_COUNT,
} from "./learn.types.ts";

// How long the signed Cloudinary link our server fetches a file with stays valid.
const LEARN_FILE_LINK_TTL_SECONDS = 120;

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const shelfNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "SHELF_NOT_FOUND", message: "We couldn't find that shelf." } });
};

const documentNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "DOCUMENT_NOT_FOUND", message: "We couldn't find that document." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

// One file (and its optional title) per request, in memory, then to Cloudinary.
const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_FILE_MAX_BYTES,
    files: 1,
    fields: LEARN_UPLOAD_FIELDS_MAX_COUNT,
    fieldSize: LEARN_UPLOAD_FIELD_MAX_BYTES,
    parts: 1 + LEARN_UPLOAD_FIELDS_MAX_COUNT,
  },
}).single(LEARN_FILE_FIELD);

// ===========================================================================
// GET /learn/shelves
// ===========================================================================
export const listShelvesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  let result;
  try {
    result = await listShelves(authUser.userId);
  } catch (err) {
    process.stderr.write(`[LEARN_SHELVES] Listing the shelves of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't load your library. Please try again.");
    return;
  }
  res.status(200).json({ data: { shelves: result.shelves, usage: result.usage } });
};

// ===========================================================================
// POST /learn/shelves
// ===========================================================================
export const createShelfController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = createShelfSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createShelf(authUser.userId, {
      name: parsed.data.name,
      description: parsed.data.description,
      woodTone: parsed.data.woodTone,
      decoration: parsed.data.decoration,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_CREATE] Creating a shelf for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't create the shelf. Please try again.");
    return;
  }
  if (result.outcome === "name_taken") {
    res.status(409).json({ error: { code: "SHELF_NAME_TAKEN", message: "You already have a shelf with that name." } });
    return;
  }
  if (result.outcome === "too_many") {
    res.status(409).json({ error: { code: "TOO_MANY_SHELVES", message: "You've reached the most shelves you can have. Delete one first." } });
    return;
  }
  res.status(201).json({ data: { shelf: result.shelf } });
};

// ===========================================================================
// PATCH /learn/shelves/:shelfId
// ===========================================================================
export const updateShelfController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }
  const parsed = updateShelfSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateShelf(authUser.userId, shelfId.data, {
      name: parsed.data.name,
      description: parsed.data.description,
      woodTone: parsed.data.woodTone,
      decoration: parsed.data.decoration,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_UPDATE] Updating shelf ${shelfId.data} of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't save the shelf. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    shelfNotFound(res);
    return;
  }
  if (result.outcome === "name_taken") {
    res.status(409).json({ error: { code: "SHELF_NAME_TAKEN", message: "You already have a shelf with that name." } });
    return;
  }
  res.status(200).json({ data: { shelf: result.shelf } });
};

// ===========================================================================
// DELETE /learn/shelves/:shelfId
// ===========================================================================
export const deleteShelfController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteShelf(authUser.userId, shelfId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_DELETE] Deleting shelf ${shelfId.data} of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't delete the shelf. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    shelfNotFound(res);
    return;
  }
  res.status(200).json({ data: { deleted: true, documentCount: result.documentCount } });
};

// ===========================================================================
// POST /learn/shelves/:shelfId/share
// ===========================================================================
export const shareShelfController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }
  const parsed = sharingSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Choose whether to share it.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setShelfSharing(authUser.userId, shelfId.data, parsed.data.enabled);
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_SHARE] Sharing shelf ${shelfId.data} of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't change the sharing. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    shelfNotFound(res);
    return;
  }
  res.status(200).json({ data: { shelf: result.shelf } });
};

// ===========================================================================
// GET /learn/documents?shelfId=&q=
// ===========================================================================
export const listDocumentsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const parsed = listDocumentsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    validationFailed(res, "That search isn't valid.", parsed.error);
    return;
  }
  let shelfId: string | null = null;
  if (parsed.data.shelfId !== undefined) {
    shelfId = parsed.data.shelfId;
  }
  let query = "";
  if (parsed.data.q !== undefined) {
    query = parsed.data.q;
  }
  let result;
  try {
    result = await listDocuments(authUser.userId, { shelfId: shelfId, query: query });
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENTS_LIST] Listing documents of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't load your documents. Please try again.");
    return;
  }
  if (result.outcome === "shelf_not_found") {
    shelfNotFound(res);
    return;
  }
  res.status(200).json({ data: { documents: result.documents } });
};

// ===========================================================================
// POST /learn/shelves/:shelfId/documents
// ===========================================================================
export const uploadDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }

  // Counted before the body is read: a refused upload costs nothing.
  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-upload:account:${authUser.userId}`,
      LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(`[LEARN_UPLOAD] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (limit.count > LEARN_UPLOAD_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(limit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've uploaded a lot of files in a short time. Please try again later.",
        retryAfterSeconds: limit.ttlSeconds,
      },
    });
    return;
  }

  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      documentUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(`[LEARN_UPLOAD] Reading the upload of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    uploadError = err;
  }
  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: "A file can be at most 25 MB." } });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "We couldn't read that upload. Please try again." } });
    return;
  }
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a file to upload." } });
    return;
  }
  const fields = uploadDocumentFieldsSchema.safeParse(req.body ?? {});
  if (!fields.success) {
    validationFailed(res, "Please check the title.", fields.error);
    return;
  }
  let title: string | null = null;
  if (fields.data.title !== undefined && fields.data.title !== "") {
    title = fields.data.title;
  }

  // Browsers send the name as Latin-1 bytes; multer gives them back as such.
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await uploadDocument(authUser.userId, shelfId.data, {
      buffer: file.buffer,
      originalName: originalName,
      title: title,
      coverStyle: fields.data.coverStyle,
      coverColor: fields.data.coverColor,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_UPLOAD] Uploading to shelf ${shelfId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't save that file. Please try again.");
    return;
  }
  if (result.outcome === "shelf_not_found") {
    shelfNotFound(res);
    return;
  }
  if (result.outcome === "unsupported") {
    res.status(415).json({
      error: { code: "UNSUPPORTED_FILE", message: "You can add PDF, Word (.docx), text (.txt) and Markdown (.md) files." },
    });
    return;
  }
  if (result.outcome === "text_too_large") {
    res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: "Text and Markdown files can be at most 2 MB." } });
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  if (result.outcome === "storage_full") {
    res.status(409).json({ error: { code: "STORAGE_FULL", message: "Your library is out of space. Delete some files first." } });
    return;
  }
  if (result.outcome === "unreadable") {
    res.status(422).json({
      error: { code: "UNREADABLE_FILE", message: "We couldn't read that file. It may be damaged or locked with a password." },
    });
    return;
  }
  if (result.outcome === "too_many_pages") {
    res.status(422).json({ error: { code: "TOO_MANY_PAGES", message: "That PDF has too many pages (2,000 at most)." } });
    return;
  }
  if (result.outcome === "storage_unavailable") {
    res.status(503).json({ error: { code: "UPLOADS_DISABLED", message: "File uploads are unavailable right now." } });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({ error: { code: "UPLOAD_FAILED", message: "We couldn't store that file. Please try again." } });
    return;
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// POST /learn/shelves/:shelfId/notes
// ===========================================================================
export const createNoteController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }
  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createNote(authUser.userId, shelfId.data, {
      title: parsed.data.title,
      html: parsed.data.html,
      coverStyle: parsed.data.coverStyle,
      coverColor: parsed.data.coverColor,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_NOTE_CREATE] Creating a note in shelf ${shelfId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't create the note. Please try again.");
    return;
  }
  if (result.outcome === "shelf_not_found") {
    shelfNotFound(res);
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// GET /learn/documents/:documentId
// ===========================================================================
export const getDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await getDocument(authUser.userId, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_GET] Reading document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't open that document. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// PATCH /learn/documents/:documentId
// ===========================================================================
export const updateDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const parsed = updateDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the highlighted fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateDocument(authUser.userId, documentId.data, {
      title: parsed.data.title,
      shelfId: parsed.data.shelfId,
      html: parsed.data.html,
      coverStyle: parsed.data.coverStyle,
      coverColor: parsed.data.coverColor,
      shelfOrder: parsed.data.shelfOrder,
    });
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_UPDATE] Updating document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't save your changes. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "shelf_not_found") {
    shelfNotFound(res);
    return;
  }
  if (result.outcome === "not_editable") {
    res.status(409).json({
      error: { code: "NOT_EDITABLE", message: "Only notes can be edited. Make an editable copy first." },
    });
    return;
  }
  if (result.classSync !== null) {
    try {
      await publishToMembers(result.classSync.chatRoomId, "LEARN_SYNC", { classId: result.classSync.classId }, authUser.userId);
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_DOCUMENT_UPDATE] Sending LEARN_SYNC for class ${result.classSync.classId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// PUT /learn/documents/:documentId/position
// ===========================================================================
export const reorderDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const parsed = reorderDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please pick a valid shelf slot.", parsed.error);
    return;
  }
  let result;
  try {
    result = await reorderDocument(authUser.userId, documentId.data, parsed.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_DOC_REORDER] Reordering document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't move that book. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "shelf_not_found") {
    shelfNotFound(res);
    return;
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// DELETE /learn/documents/:documentId
// ===========================================================================
export const deleteDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteDocument(authUser.userId, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_DELETE] Deleting document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't delete that document. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  if (result.classSync !== null) {
    try {
      await publishToMembers(result.classSync.chatRoomId, "LEARN_SYNC", { classId: result.classSync.classId }, authUser.userId);
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_DOCUMENT_DELETE] Sending LEARN_SYNC for class ${result.classSync.classId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// POST /learn/documents/:documentId/share
// ===========================================================================
export const shareDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const parsed = sharingSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Choose whether to share it.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setDocumentSharing(authUser.userId, documentId.data, parsed.data.enabled);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_SHARE] Sharing document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't change the sharing. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// POST /learn/documents/:documentId/editable-copy
// ===========================================================================
export const editableCopyController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await createEditableCopy(authUser.userId, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_EDITABLE_COPY] Copying document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't make the copy. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }
  if (result.outcome === "too_many_documents") {
    res.status(409).json({ error: { code: "LIBRARY_FULL", message: "Your library has the most documents it can hold. Delete some first." } });
    return;
  }
  if (result.outcome === "no_text") {
    res.status(422).json({
      error: { code: "NO_TEXT", message: "There's no text to copy in this document (a scanned PDF has only pictures)." },
    });
    return;
  }
  if (result.outcome === "too_long") {
    res.status(422).json({ error: { code: "TOO_LONG", message: "This document is too long to turn into a note." } });
    return;
  }
  if (result.classSync !== null) {
    try {
      await publishToMembers(result.classSync.chatRoomId, "LEARN_SYNC", { classId: result.classSync.classId }, authUser.userId);
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_EDITABLE_COPY] Sending LEARN_SYNC for class ${result.classSync.classId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(201).json({ data: { document: result.document } });
};

// ===========================================================================
// GET /learn/documents/:documentId/file
// The file comes through our server: Cloudinary keeps it private, and every request
// is checked here.
// ===========================================================================
export const documentFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  let result;
  try {
    result = await readDocumentFile(authUser.userId, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_FILE] Finding the file of document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't open that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    documentNotFound(res);
    return;
  }

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(result.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + LEARN_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_FILE] Fetching ${result.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(`[LEARN_DOCUMENT_FILE] Cloudinary answered ${upstream.status} for ${result.publicId} (requestId=${req.requestId})\n`);
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }

  // PDFs open in the reader (inline); Word files download. The name is encoded for
  // the header (RFC 5987), with a plain fallback.
  let disposition = "inline";
  if (result.mimeType !== "application/pdf") {
    disposition = "attachment";
  }
  const asciiName = result.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", result.mimeType);
  res.setHeader("Content-Disposition", `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const length = upstream.headers.get("content-length");
  if (length !== null) {
    res.setHeader("Content-Length", length);
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const body = Readable.fromWeb(upstream.body as WebReadableStream<Uint8Array>);
      body.on("error", reject);
      res.on("close", () => {
        if (!body.destroyed) {
          body.destroy();
        }
        resolve();
      });
      body.pipe(res);
    });
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_FILE] Sending ${result.publicId} to ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    res.destroy();
  }
};

// ===========================================================================
// GET /learn/shared/:token
// ===========================================================================
export const sharedController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const token = learnShareTokenSchema.safeParse(req.params["token"]);
  if (!token.success) {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  let result;
  try {
    result = await readShared(token.data);
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED] Opening a shared link for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't open that link. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  res.status(200).json({ data: { shared: result.shared } });
};

// ===========================================================================
// GET /learn/shared/:token/documents/:documentId
// ===========================================================================
export const sharedDocumentController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const token = learnShareTokenSchema.safeParse(req.params["token"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!token.success || !documentId.success) {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  let result;
  try {
    result = await readSharedDocument(token.data, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED_DOCUMENT] Opening shared document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't open that document. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  res.status(200).json({ data: { document: result.document } });
};

// ===========================================================================
// GET /learn/shared/:token/documents/:documentId/file
// ===========================================================================
export const sharedDocumentFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const token = learnShareTokenSchema.safeParse(req.params["token"]);
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!token.success || !documentId.success) {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  let result;
  try {
    result = await readSharedDocument(token.data, documentId.data);
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED_FILE] Finding shared document ${documentId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't open that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.file === null) {
    res.status(404).json({ error: { code: "SHARE_NOT_FOUND", message: "This link doesn't work anymore." } });
    return;
  }
  const file = result.file;

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(file.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + LEARN_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED_FILE] Fetching ${file.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(`[LEARN_SHARED_FILE] Cloudinary answered ${upstream.status} for ${file.publicId} (requestId=${req.requestId})\n`);
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  let disposition = "inline";
  if (file.mimeType !== "application/pdf") {
    disposition = "attachment";
  }
  const asciiName = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const length = upstream.headers.get("content-length");
  if (length !== null) {
    res.setHeader("Content-Length", length);
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const body = Readable.fromWeb(upstream.body as WebReadableStream<Uint8Array>);
      body.on("error", reject);
      res.on("close", () => {
        if (!body.destroyed) {
          body.destroy();
        }
        resolve();
      });
      body.pipe(res);
    });
  } catch (err) {
    process.stderr.write(`[LEARN_SHARED_FILE] Sending ${file.publicId} to ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    res.destroy();
  }
};


// ===========================================================================
// POST /learn/shelves/:shelfId/shares
// ===========================================================================
export const recordShelfShareController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const shelfId = learnIdSchema.safeParse(req.params["shelfId"]);
  if (!shelfId.success) {
    shelfNotFound(res);
    return;
  }
  const rawToken = typeof (req.body as Record<string, unknown> | undefined)?.["shareToken"] === "string"
    ? (req.body as Record<string, unknown>)["shareToken"]
    : undefined;
  const parsedToken = rawToken !== undefined ? learnShareTokenSchema.safeParse(rawToken) : null;
  if (parsedToken !== null && !parsedToken.success) {
    shelfNotFound(res);
    return;
  }
  const shareToken = parsedToken?.success ? parsedToken.data : null;

  const dedupeKey = `${REDIS_KEY_PREFIX}learn-shelf-share:${shelfId.data}:user:${authUser.userId}`;
  let countIt = false;
  try {
    countIt = await redis.setIfNotExistsWithExpiry(dedupeKey, "1", LEARN_SHARE_DEDUPE_SECONDS);
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_SHARE_COUNT] Share de-duplication unavailable for shelf ${shelfId.data} (${authUser.userId}) (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    countIt = false;
  }
  let result;
  try {
    result = await recordShelfShare(authUser.userId, shelfId.data, countIt, shareToken);
  } catch (err) {
    process.stderr.write(`[LEARN_SHELF_SHARE_COUNT] Recording share for shelf ${shelfId.data} (${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't record that share. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    if (countIt) {
      try {
        await redis.del(dedupeKey);
      } catch (err) {
        process.stderr.write(`[LEARN_SHELF_SHARE_COUNT] Clearing unused dedupe key ${dedupeKey} failed: ${inspect(err, { depth: null })}\n`);
      }
    }
    shelfNotFound(res);
    return;
  }
  res.status(200).json({ data: { sharesCount: result.sharesCount } });
};

// ===========================================================================
// POST /learn/documents/:documentId/shares
// ===========================================================================
export const recordDocumentShareController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const documentId = learnIdSchema.safeParse(req.params["documentId"]);
  if (!documentId.success) {
    documentNotFound(res);
    return;
  }
  const rawToken = typeof (req.body as Record<string, unknown> | undefined)?.["shareToken"] === "string"
    ? (req.body as Record<string, unknown>)["shareToken"]
    : undefined;
  const parsedToken = rawToken !== undefined ? learnShareTokenSchema.safeParse(rawToken) : null;
  if (parsedToken !== null && !parsedToken.success) {
    documentNotFound(res);
    return;
  }
  const shareToken = parsedToken?.success ? parsedToken.data : null;

  const dedupeKey = `${REDIS_KEY_PREFIX}learn-doc-share:${documentId.data}:user:${authUser.userId}`;
  let countIt = false;
  try {
    countIt = await redis.setIfNotExistsWithExpiry(dedupeKey, "1", LEARN_SHARE_DEDUPE_SECONDS);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_SHARE_COUNT] Share de-duplication unavailable for document ${documentId.data} (${authUser.userId}) (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    countIt = false;
  }
  let result;
  try {
    result = await recordDocumentShare(authUser.userId, documentId.data, countIt, shareToken);
  } catch (err) {
    process.stderr.write(`[LEARN_DOCUMENT_SHARE_COUNT] Recording share for document ${documentId.data} (${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`);
    internalError(res, "We couldn't record that share. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    if (countIt) {
      try {
        await redis.del(dedupeKey);
      } catch (err) {
        process.stderr.write(`[LEARN_DOCUMENT_SHARE_COUNT] Clearing unused dedupe key ${dedupeKey} failed: ${inspect(err, { depth: null })}\n`);
      }
    }
    documentNotFound(res);
    return;
  }
  res.status(200).json({ data: { sharesCount: result.sharesCount } });
};
