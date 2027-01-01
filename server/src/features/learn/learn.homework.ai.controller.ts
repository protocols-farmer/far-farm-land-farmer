// src/features/learn/learn.homework.ai.controller.ts
//
// Learn, phase 5: AI grading, teacher answer sheet, and private teacher-only
// grading reference files under /learn/classes/:classId/homeworks/:homeworkId.
import type { Request, Response } from "express";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { cloudinary } from "../../db/cloudinary.ts";
import {
  LEARN_UPLOAD_LIMIT_PER_ACCOUNT,
  LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { publishToMembers } from "../chat/chat.events.ts";
import {
  aiExtractHomeworkQuestionsSchema,
  aiGradeAllSchema,
  aiGradeSubmissionSchema,
  aiSuggestAnswerSheetSchema,
  learnIdSchema,
  saveHomeworkAnswerSheetSchema,
} from "./learn.schema.ts";
import {
  aiGradeAllHomeworkSubmissions,
  aiGradeHomeworkSubmission,
  approveAllAiDraftGrades,
  deleteHomeworkReferenceFile,
  extractHomeworkQuestionsFromFile,
  readHomeworkReferenceFile,
  saveHomeworkAnswerSheet,
  suggestHomeworkAnswerSheet,
  uploadHomeworkReferenceFile,
} from "./learn.homework.ai.service.ts";
import {
  LEARN_HOMEWORK_FILE_FIELD,
  LEARN_HOMEWORK_FILE_MAX_BYTES,
  LEARN_HOMEWORK_REF_FILES_MAX,
} from "./learn.types.ts";

const REF_FILE_LINK_TTL_SECONDS = 120;

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const homeworkNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "HOMEWORK_NOT_FOUND", message: "We couldn't find that homework." } });
};

const submissionNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "SUBMISSION_NOT_FOUND", message: "We couldn't find that submission." } });
};

const notClassOwner = (res: Response): void => {
  res.status(403).json({ error: { code: "NOT_CLASS_OWNER", message: "Only the class owner can do that." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

const refFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_HOMEWORK_FILE_MAX_BYTES,
    files: 1,
    fields: 0,
    parts: 1,
  },
}).single(LEARN_HOMEWORK_FILE_FIELD);

const extractQuestionsUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_HOMEWORK_FILE_MAX_BYTES,
    files: 1,
    fields: 4,
    parts: 5,
  },
}).single(LEARN_HOMEWORK_FILE_FIELD);

// ===========================================================================
// PUT /learn/classes/:classId/homeworks/:homeworkId/answer-sheet
// ===========================================================================
export const saveHomeworkAnswerSheetController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  const parsed = saveHomeworkAnswerSheetSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the answer sheet details.", parsed.error);
    return;
  }

  let result;
  try {
    result = await saveHomeworkAnswerSheet(authUser.userId, classId.data, homeworkId.data, parsed.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_SHEET] Saving answer sheet for homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save the answer sheet. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "invalid_question") {
    res.status(400).json({
      error: { code: "INVALID_QUESTION", message: "One of the rubric entries doesn't match a question in this homework." },
    });
    return;
  }
  if (result.homework.status === "published") {
    try {
      const roomRes = await pool.query<{ id: string }>(
        `SELECT id FROM chat_rooms WHERE learn_class_id = $1`,
        [classId.data],
      );
      const roomId = roomRes.rows[0]?.id;
      if (roomId !== undefined) {
        await publishToMembers(roomId, "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data }, authUser.userId);
      }
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_HW_SHEET] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { homework: result.homework } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/reference-files
// ===========================================================================
export const uploadHomeworkReferenceFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-upload:account:${authUser.userId}`,
      LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_UPLOAD] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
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

  try {
    await new Promise<void>((resolve, reject) => {
      refFileUpload(req, res, (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_UPLOAD] Reading reference file upload failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: {
          code: "FILE_TOO_LARGE",
          message: `Files can be at most ${Math.round(LEARN_HOMEWORK_FILE_MAX_BYTES / (1024 * 1024))} MB.`,
        },
      });
      return;
    }
    res.status(400).json({ error: { code: "INVALID_UPLOAD", message: "We couldn't read that upload. Please try again." } });
    return;
  }

  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a grading reference file to upload." } });
    return;
  }
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await uploadHomeworkReferenceFile(authUser.userId, classId.data, homeworkId.data, {
      buffer: file.buffer,
      originalName: originalName,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_UPLOAD] Uploading reference file failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save that grading document. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "too_many_files") {
    res.status(409).json({
      error: {
        code: "REFERENCE_FILE_LIMIT",
        message: `You can upload at most ${LEARN_HOMEWORK_REF_FILES_MAX} private grading documents per homework.`,
      },
    });
    return;
  }
  if (result.outcome === "code_file_too_large") {
    res.status(413).json({
      error: { code: "FILE_TOO_LARGE", message: "Code and text files can be at most 2 MB." },
    });
    return;
  }
  if (result.outcome === "unsupported_file") {
    res.status(415).json({
      error: {
        code: "UNSUPPORTED_FILE",
        message: "Upload a PDF, Word (.docx), text, Markdown, or source code (.ts, .py, .c, etc.) file.",
      },
    });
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
  res.status(201).json({ data: { referenceFile: result.referenceFile } });
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/reference-files/:fileId/file
// ===========================================================================
export const homeworkReferenceFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const fileId = learnIdSchema.safeParse(req.params["fileId"]);
  if (!classId.success || !homeworkId.success || !fileId.success) {
    homeworkNotFound(res);
    return;
  }

  let result;
  try {
    result = await readHomeworkReferenceFile(authUser.userId, classId.data, homeworkId.data, fileId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_GET] Reading reference file ${fileId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "REFERENCE_FILE_NOT_FOUND", message: "We couldn't find that file." } });
    return;
  }

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(result.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + REF_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_GET] Fetching ${result.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(
      `[LEARN_HW_REF_GET] Cloudinary answered ${upstream.status} for ${result.publicId} (requestId=${req.requestId})\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }

  const disposition = result.mimeType === "application/pdf" ? "inline" : "attachment";
  const asciiName = result.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", result.mimeType);
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
  );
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
      res.on("close", () => resolve());
      body.pipe(res);
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_GET] Streaming ${result.publicId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.destroy();
  }
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId/reference-files/:fileId
// ===========================================================================
export const deleteHomeworkReferenceFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const fileId = learnIdSchema.safeParse(req.params["fileId"]);
  if (!classId.success || !homeworkId.success || !fileId.success) {
    homeworkNotFound(res);
    return;
  }

  let result;
  try {
    result = await deleteHomeworkReferenceFile(authUser.userId, classId.data, homeworkId.data, fileId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_REF_DEL] Deleting reference file ${fileId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "file_not_found") {
    res.status(404).json({ error: { code: "REFERENCE_FILE_NOT_FOUND", message: "We couldn't find that file." } });
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/ai/suggest-answer-sheet
// ===========================================================================
export const suggestHomeworkAnswerSheetController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  const parsed = aiSuggestAnswerSheetSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the AI provider and model.", parsed.error);
    return;
  }

  let result;
  try {
    result = await suggestHomeworkAnswerSheet(authUser.userId, classId.data, homeworkId.data, parsed.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_SUGGEST] Suggesting answer sheet for homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't generate an answer sheet right now. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "no_questions") {
    res.status(409).json({
      error: { code: "NO_QUESTIONS", message: "Add at least one question before asking AI to suggest an answer sheet." },
    });
    return;
  }
  if (result.outcome === "no_key") {
    let label = "Gemini, Claude, or OpenAI";
    if (result.provider === "gemini") {
      label = "Gemini";
    } else if (result.provider === "claude") {
      label = "Claude";
    } else if (result.provider === "openai") {
      label = "OpenAI";
    }
    res.status(409).json({
      error: { code: "AI_NO_KEY", message: `Add your ${label} API key in Learn settings to use AI grading.` },
    });
    return;
  }
  if (result.outcome === "invalid_model") {
    res.status(400).json({ error: { code: "AI_INVALID_MODEL", message: "That AI model isn't available." } });
    return;
  }
  if (result.outcome === "key_unreadable") {
    res.status(409).json({
      error: { code: "AI_KEY_UNREADABLE", message: "Your saved AI key couldn't be read. Please re-save it in Learn settings." },
    });
    return;
  }
  if (result.outcome === "ai_refused") {
    res.status(422).json({
      error: { code: "AI_DECLINED", message: "The AI declined to suggest an answer sheet for this homework." },
    });
    return;
  }
  if (result.outcome === "ai_problem") {
    res.status(502).json({ error: { code: result.problem.code, message: result.problem.message } });
    return;
  }
  if (result.outcome === "ai_invalid_response") {
    res.status(502).json({
      error: { code: "AI_INVALID_RESPONSE", message: "The AI returned an unexpected format. Please try again." },
    });
    return;
  }
  res.status(200).json({ data: { suggestion: result.suggestion } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/ai-grade
// ===========================================================================
export const aiGradeSubmissionController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  if (!classId.success || !homeworkId.success || !submissionId.success) {
    submissionNotFound(res);
    return;
  }
  const parsed = aiGradeSubmissionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the AI provider and model.", parsed.error);
    return;
  }

  let result;
  try {
    result = await aiGradeHomeworkSubmission(
      authUser.userId,
      classId.data,
      homeworkId.data,
      submissionId.data,
      parsed.data,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_GRADE] AI grading submission ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't run AI grading right now. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "submission_not_found") {
    submissionNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "not_gradable") {
    res.status(409).json({
      error: {
        code: "NOT_GRADABLE",
        message: "AI can only draft grades for ungraded or graded (unreleased) work.",
      },
    });
    return;
  }
  if (result.outcome === "no_marking_scheme") {
    res.status(422).json({
      error: {
        code: "NO_MARKING_SCHEME",
        message: "Add a marking scheme (upload a file or write answer criteria) before using AI grading.",
      },
    });
    return;
  }
  if (result.outcome === "no_key") {
    let label = "Gemini, Claude, or OpenAI";
    if (result.provider === "gemini") {
      label = "Gemini";
    } else if (result.provider === "claude") {
      label = "Claude";
    } else if (result.provider === "openai") {
      label = "OpenAI";
    }
    res.status(409).json({
      error: { code: "AI_NO_KEY", message: `Add your ${label} API key in Learn settings to use AI grading.` },
    });
    return;
  }
  if (result.outcome === "invalid_model") {
    res.status(400).json({ error: { code: "AI_INVALID_MODEL", message: "That AI model isn't available." } });
    return;
  }
  if (result.outcome === "key_unreadable") {
    res.status(409).json({
      error: { code: "AI_KEY_UNREADABLE", message: "Your saved AI key couldn't be read. Please re-save it in Learn settings." },
    });
    return;
  }
  if (result.outcome === "ai_refused") {
    res.status(422).json({
      error: { code: "AI_DECLINED", message: "The AI declined to grade this submission." },
    });
    return;
  }
  if (result.outcome === "ai_problem") {
    res.status(502).json({ error: { code: result.problem.code, message: result.problem.message } });
    return;
  }
  if (result.outcome === "ai_invalid_response") {
    res.status(502).json({
      error: { code: "AI_INVALID_RESPONSE", message: "The AI returned an unexpected grading format. Please try again." },
    });
    return;
  }
  res.status(200).json({ data: { submission: result.submission, questions: result.questions } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/ai/grade-all
// ===========================================================================
export const aiGradeAllController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  const parsed = aiGradeAllSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the AI grading options.", parsed.error);
    return;
  }

  let result;
  try {
    result = await aiGradeAllHomeworkSubmissions(authUser.userId, classId.data, homeworkId.data, parsed.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_BATCH] Batch AI grading for homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't run batch AI grading. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "no_marking_scheme") {
    res.status(422).json({
      error: {
        code: "NO_MARKING_SCHEME",
        message: "Add a marking scheme (upload a file or write answer criteria) before using AI grading.",
      },
    });
    return;
  }
  if (result.outcome === "no_key") {
    let label = "Gemini, Claude, or OpenAI";
    if (result.provider === "gemini") {
      label = "Gemini";
    } else if (result.provider === "claude") {
      label = "Claude";
    } else if (result.provider === "openai") {
      label = "OpenAI";
    }
    res.status(409).json({
      error: { code: "AI_NO_KEY", message: `Add your ${label} API key in Learn settings to use AI grading.` },
    });
    return;
  }
  if (result.outcome === "invalid_model") {
    res.status(400).json({ error: { code: "AI_INVALID_MODEL", message: "That AI model isn't available." } });
    return;
  }
  if (result.outcome === "key_unreadable") {
    res.status(409).json({
      error: { code: "AI_KEY_UNREADABLE", message: "Your saved AI key couldn't be read. Please re-save it in Learn settings." },
    });
    return;
  }
  res.status(200).json({ data: { batch: result.result } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/ai/approve-all
// ===========================================================================
export const approveAllAiDraftsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }

  let result;
  try {
    result = await approveAllAiDraftGrades(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_APPROVE] Approving AI drafts for homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't approve those grades. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }

  // Moving approved AI drafts into private `graded` staging — students are notified only when released.
  res.status(200).json({
    data: {
      approvedCount: result.approvedCount,
      skippedNeedsReviewCount: result.skippedNeedsReviewCount,
    },
  });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/ai/extract-questions
// ===========================================================================
export const extractHomeworkQuestionsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success || !homeworkId.success) {
    homeworkNotFound(res);
    return;
  }

  let limit;
  try {
    limit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:learn-upload:account:${authUser.userId}`,
      LEARN_UPLOAD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_EXTRACT] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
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
      extractQuestionsUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_EXTRACT] Reading upload of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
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
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a file to extract questions from." } });
    return;
  }

  const parsed = aiExtractHomeworkQuestionsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Pick a valid AI model.", parsed.error);
    return;
  }
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await extractHomeworkQuestionsFromFile(
      authUser.userId,
      classId.data,
      homeworkId.data,
      { buffer: file.buffer, originalName: originalName },
      { provider: parsed.data.provider, model: parsed.data.model },
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_AI_EXTRACT] Extracting questions for homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't extract questions from that file. Please try again.");
    return;
  }

  if (result.outcome === "not_found" || result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "questions_locked") {
    res.status(409).json({
      error: { code: "HOMEWORK_QUESTIONS_LOCKED", message: "Questions can't be imported after a homework is published." },
    });
    return;
  }
  if (result.outcome === "code_file_too_large") {
    res.status(413).json({
      error: { code: "FILE_TOO_LARGE", message: "Code and text files can be at most 2 MB." },
    });
    return;
  }
  if (result.outcome === "unsupported_file") {
    res.status(415).json({
      error: {
        code: "UNSUPPORTED_FILE",
        message: "Upload a PDF, Word (.docx), text, Markdown, or source code file.",
      },
    });
    return;
  }
  if (result.outcome === "unreadable_file") {
    res.status(422).json({
      error: {
        code: "UNREADABLE_FILE",
        message:
          "We couldn't read any text from that file (for example, a scanned image PDF). Upload a text-based PDF, Word (.docx), Markdown, or text file.",
      },
    });
    return;
  }
  if (result.outcome === "no_key") {
    let label = "Gemini, Claude, or OpenAI";
    if (result.provider === "gemini") {
      label = "Gemini";
    } else if (result.provider === "claude") {
      label = "Claude";
    } else if (result.provider === "openai") {
      label = "OpenAI";
    }
    res.status(409).json({
      error: { code: "AI_NO_KEY", message: `Add your ${label} API key in Learn settings to import questions with AI.` },
    });
    return;
  }
  if (result.outcome === "invalid_model") {
    res.status(400).json({ error: { code: "AI_INVALID_MODEL", message: "That AI model isn't available." } });
    return;
  }
  if (result.outcome === "key_unreadable") {
    res.status(409).json({
      error: { code: "AI_KEY_UNREADABLE", message: "Your saved AI key couldn't be read. Please re-save it in Learn settings." },
    });
    return;
  }
  if (result.outcome === "ai_failed") {
    res.status(502).json({
      error: { code: result.problem.code, message: result.problem.message },
    });
    return;
  }
  if (result.outcome === "bad_ai_output") {
    res.status(502).json({
      error: { code: "AI_BAD_OUTPUT", message: "The AI returned an unexpected format. Please try again." },
    });
    return;
  }
  if (result.outcome === "no_questions_found") {
    res.status(422).json({
      error: {
        code: "NO_QUESTIONS_FOUND",
        message: "We couldn't find any questions in that file. Try another document or build the homework manually.",
      },
    });
    return;
  }
  res.status(200).json({ data: { extracted: result.extracted } });
};
