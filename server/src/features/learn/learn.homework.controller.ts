// src/features/learn/learn.homework.controller.ts
//
// Learn, phase 4: homework endpoints under /learn/classes/:classId/homeworks.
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
import { publishToMembers, publishToUser } from "../chat/chat.events.ts";
import { notifyNotice } from "../notifications/notifications.service.ts";
import {
  appealHomeworkSchema,
  createHomeworkSchema,
  decideHomeworkAppealSchema,
  gradeHomeworkSchema,
  learnIdSchema,
  releaseAllHomeworkGradesSchema,
  releaseHomeworkGradeSchema,
  saveHomeworkAnswerSchema,
  setHomeworkAppealAccessSchema,
  updateHomeworkSchema,
} from "./learn.schema.ts";
import {
  createHomework,
  deleteHomework,
  deleteHomeworkQuestionFile,
  getClassHomeworkWorkspace,
  getHomeworkDetail,
  listClassHomeworks,
  publishHomework,
  readHomeworkQuestionFile,
  updateHomework,
  uploadHomeworkQuestionFile,
} from "./learn.homework.service.ts";
import {
  appealHomeworkSubmission,
  decideHomeworkAppeal,
  deleteHomeworkAnswerFile,
  getHomeworkSubmission,
  gradeHomeworkSubmission,
  readHomeworkAnswerFile,
  releaseAllHomeworkGrades,
  releaseHomeworkSubmission,
  saveHomeworkAnswer,
  setAllHomeworkAppealAccess,
  setHomeworkSubmissionAppealAccess,
  startHomework,
  submitHomework,
  uploadHomeworkAnswerFile,
} from "./learn.homework.submissions.service.ts";
import {
  LEARN_HOMEWORK_FILE_FIELD,
  LEARN_HOMEWORK_FILE_MAX_BYTES,
} from "./learn.types.ts";

const HOMEWORK_FILE_LINK_TTL_SECONDS = 120;

const notLoggedIn = (res: Response): void => {
  res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
};

const classNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "CLASS_NOT_FOUND", message: "We couldn't find that class." } });
};

const notClassOwner = (res: Response): void => {
  res.status(403).json({ error: { code: "NOT_CLASS_OWNER", message: "Only the class owner can do that." } });
};

const homeworkNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "HOMEWORK_NOT_FOUND", message: "We couldn't find that homework." } });
};

const submissionNotFound = (res: Response): void => {
  res.status(404).json({ error: { code: "SUBMISSION_NOT_FOUND", message: "We couldn't find that submission." } });
};

const internalError = (res: Response, message: string): void => {
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: message } });
};

const validationFailed = (res: Response, message: string, error: z.ZodError): void => {
  res.status(400).json({
    error: { code: "VALIDATION_FAILED", message: message, fields: z.flattenError(error).fieldErrors },
  });
};

const homeworkFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LEARN_HOMEWORK_FILE_MAX_BYTES,
    files: 1,
    fields: 0,
    parts: 1,
  },
}).single(LEARN_HOMEWORK_FILE_FIELD);

// ===========================================================================
// GET /learn/classes/:classId/homeworks/workspace
// ===========================================================================
export const getHomeworkWorkspaceController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let result;
  try {
    result = await getClassHomeworkWorkspace(authUser.userId, classId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_WORKSPACE] Loading workspace for class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the homework workspace. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  res.status(200).json({ data: { workspace: result.workspace } });
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks
// ===========================================================================
export const listHomeworksController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let result;
  try {
    result = await listClassHomeworks(authUser.userId, classId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_LIST] Listing homeworks in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load the homework list. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  res.status(200).json({ data: { homeworks: result.homeworks } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks
// ===========================================================================
export const createHomeworkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  const parsed = createHomeworkSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the homework fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await createHomework(authUser.userId, classId.data, {
      title: parsed.data.title,
      instructions: parsed.data.instructions,
      dueAt: parsed.data.dueAt ?? null,
      closesAt: parsed.data.closesAt ?? null,
      timeLimitMinutes: parsed.data.timeLimitMinutes ?? null,
      questions: parsed.data.questions,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_CREATE] Creating homework in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't create that homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "too_many") {
    res.status(409).json({
      error: { code: "TOO_MANY_HOMEWORKS", message: "This class has reached the maximum number of homeworks." },
    });
    return;
  }
  res.status(201).json({ data: { homework: result.homework } });
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export const getHomeworkController = async (req: Request, res: Response): Promise<void> => {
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
    result = await getHomeworkDetail(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_GET] Loading homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    homeworkNotFound(res);
    return;
  }
  res.status(200).json({ data: { homework: result.homework } });
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export const updateHomeworkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  const parsed = updateHomeworkSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the homework fields.", parsed.error);
    return;
  }
  let result;
  try {
    result = await updateHomework(authUser.userId, classId.data, homeworkId.data, {
      title: parsed.data.title,
      instructions: parsed.data.instructions,
      dueAt: parsed.data.dueAt,
      closesAt: parsed.data.closesAt,
      timeLimitMinutes: parsed.data.timeLimitMinutes,
      questions: parsed.data.questions,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_UPDATE] Updating homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save the homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "questions_locked") {
    res.status(409).json({
      error: {
        code: "HOMEWORK_QUESTIONS_LOCKED",
        message: "Questions and timer can't be changed after a homework is published.",
      },
    });
    return;
  }
  if (result.outcome === "invalid_dates") {
    res.status(400).json({
      error: { code: "INVALID_DATES", message: "The close date must be on or after the due date." },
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
        `[LEARN_HW_UPDATE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { homework: result.homework } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/publish
// ===========================================================================
export const publishHomeworkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  let result;
  try {
    result = await publishHomework(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_PUBLISH] Publishing homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't publish that homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "already_published") {
    res.status(409).json({ error: { code: "ALREADY_PUBLISHED", message: "This homework is already published." } });
    return;
  }
  if (result.outcome === "no_questions") {
    res.status(400).json({
      error: { code: "NO_QUESTIONS", message: "Add at least one question before publishing." },
    });
    return;
  }

  for (const participantId of result.participantIds) {
    try {
      await notifyNotice({
        recipientId: participantId,
        type: "LEARN_HOMEWORK_PUBLISHED",
        title: `New homework in ${result.className}`,
        body: result.homework.title,
        link: `/learn/classes/${classId.data}/homework/${homeworkId.data}`,
        postId: null,
        opportunityId: null,
      });
    } catch (notifyErr) {
      process.stderr.write(
        `[LEARN_HW_PUBLISH] Notifying ${participantId} failed: ${inspect(notifyErr, { depth: null })}\n`,
      );
    }
    try {
      await publishToUser(participantId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_HW_PUBLISH] Sending LEARN_SYNC to ${participantId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { homework: result.homework } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export const deleteHomeworkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success) {
    homeworkNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteHomework(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_DELETE] Deleting homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't delete that homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "homework_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.wasPublished) {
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
        `[LEARN_HW_DELETE] Sending LEARN_SYNC for class ${classId.data} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/start
// ===========================================================================
export const startHomeworkController = async (req: Request, res: Response): Promise<void> => {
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
    result = await startHomework(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_START] User ${authUser.userId} starting homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't start that homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "owner_cannot_submit") {
    res.status(400).json({
      error: { code: "OWNER_CANNOT_SUBMIT", message: "Class owners can't submit their own homework." },
    });
    return;
  }
  if (result.outcome === "closed") {
    res.status(409).json({
      error: { code: "HOMEWORK_CLOSED", message: "This homework is closed and no longer accepts submissions." },
    });
    return;
  }
  try {
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_START] Sending LEARN_SYNC to owner ${result.ownerId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};



// ===========================================================================
// PUT /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId
// ===========================================================================
export const saveHomeworkAnswerController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const questionId = learnIdSchema.safeParse(req.params["questionId"]);
  if (!classId.success || !homeworkId.success || !questionId.success) {
    homeworkNotFound(res);
    return;
  }
  const parsed = saveHomeworkAnswerSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check your answer.", parsed.error);
    return;
  }
  let result;
  try {
    result = await saveHomeworkAnswer(authUser.userId, classId.data, homeworkId.data, questionId.data, {
      selectedOptionIndices: parsed.data.selectedOptionIndices,
      answerText: parsed.data.answerText,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_ANSWER] Saving answer for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save your answer. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "question_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_started") {
    res.status(409).json({ error: { code: "NOT_STARTED", message: "Start the homework before saving answers." } });
    return;
  }
  if (result.outcome === "already_submitted") {
    res.status(409).json({ error: { code: "ALREADY_SUBMITTED", message: "This homework has already been submitted." } });
    return;
  }
  if (result.outcome === "auto_submitted") {
    res.status(409).json({
      error: { code: "HOMEWORK_AUTO_SUBMITTED", message: "Time ran out and your saved answers were submitted automatically." },
    });
    return;
  }
  if (result.outcome === "wrong_question_kind" || result.outcome === "invalid_option") {
    res.status(400).json({ error: { code: "INVALID_ANSWER", message: "That answer doesn't match this question." } });
    return;
  }
  res.status(200).json({ data: { answer: result.answer } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId/file
// ===========================================================================
export const uploadHomeworkAnswerFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const questionId = learnIdSchema.safeParse(req.params["questionId"]);
  if (!classId.success || !homeworkId.success || !questionId.success) {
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
      `[LEARN_HW_FILE] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
      homeworkFileUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE] Reading upload of ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a file to upload." } });
    return;
  }
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await uploadHomeworkAnswerFile(authUser.userId, classId.data, homeworkId.data, questionId.data, {
      buffer: file.buffer,
      originalName: originalName,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE] Uploading file answer for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "question_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_started") {
    res.status(409).json({ error: { code: "NOT_STARTED", message: "Start the homework before uploading files." } });
    return;
  }
  if (result.outcome === "already_submitted") {
    res.status(409).json({ error: { code: "ALREADY_SUBMITTED", message: "This homework has already been submitted." } });
    return;
  }
  if (result.outcome === "auto_submitted") {
    res.status(409).json({
      error: { code: "HOMEWORK_AUTO_SUBMITTED", message: "Time ran out and your saved answers were submitted automatically." },
    });
    return;
  }
  if (result.outcome === "wrong_question_kind") {
    res.status(400).json({ error: { code: "INVALID_ANSWER", message: "This question doesn't take a file upload." } });
    return;
  }
  if (result.outcome === "too_many_files") {
    res.status(409).json({
      error: {
        code: "ANSWER_FILE_LIMIT",
        message:
          result.maxFiles === 1
            ? "You can upload at most 1 file for this question."
            : `You can upload at most ${result.maxFiles} files for this question.`,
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
        message: "Upload a PDF, Word (.docx), text, Markdown, source code (.ts, .py, .c, etc.), or image (PNG, JPEG, WebP) file.",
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
  res.status(200).json({ data: { answer: result.answer } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId/files/:fileId
// ===========================================================================
export const deleteHomeworkAnswerFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const questionId = learnIdSchema.safeParse(req.params["questionId"]);
  const fileId = learnIdSchema.safeParse(req.params["fileId"]);
  if (!classId.success || !homeworkId.success || !questionId.success || !fileId.success) {
    homeworkNotFound(res);
    return;
  }
  let result;
  try {
    result = await deleteHomeworkAnswerFile(authUser.userId, classId.data, homeworkId.data, questionId.data, fileId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE_DEL] Removing answer file ${fileId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found" || result.outcome === "file_not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_started") {
    res.status(409).json({ error: { code: "NOT_STARTED", message: "Start this homework before editing your answers." } });
    return;
  }
  if (result.outcome === "already_submitted") {
    res.status(409).json({ error: { code: "ALREADY_SUBMITTED", message: "This homework has already been submitted." } });
    return;
  }
  if (result.outcome === "auto_submitted") {
    res.status(409).json({
      error: { code: "HOMEWORK_AUTO_SUBMITTED", message: "Time ran out and your saved answers were submitted automatically." },
    });
    return;
  }
  res.status(200).json({ data: { answer: result.answer } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submit
// ===========================================================================
export const submitHomeworkController = async (req: Request, res: Response): Promise<void> => {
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
    result = await submitHomework(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_SUBMIT] Submitting homework ${homeworkId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't submit your homework. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_started") {
    res.status(409).json({ error: { code: "NOT_STARTED", message: "Start the homework before submitting." } });
    return;
  }
  if (result.outcome === "already_submitted") {
    res.status(409).json({ error: { code: "ALREADY_SUBMITTED", message: "You've already submitted this homework." } });
    return;
  }
  try {
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_SUBMIT] Sending LEARN_SYNC to owner ${result.ownerId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};



// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId
// ===========================================================================
export const getHomeworkSubmissionController = async (req: Request, res: Response): Promise<void> => {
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
  let result;
  try {
    result = await getHomeworkSubmission(authUser.userId, classId.data, homeworkId.data, submissionId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_SUB_GET] Reading submission ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't load that submission. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    submissionNotFound(res);
    return;
  }
  res.status(200).json({ data: { submission: result.submission, questions: result.questions } });
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/answers/:questionId/files/:fileId
// ===========================================================================
export const homeworkAnswerFileController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  const questionId = learnIdSchema.safeParse(req.params["questionId"]);
  const fileId = learnIdSchema.safeParse(req.params["fileId"]);
  if (
    !classId.success ||
    !homeworkId.success ||
    !submissionId.success ||
    !questionId.success ||
    !fileId.success
  ) {
    submissionNotFound(res);
    return;
  }
  let result;
  try {
    result = await readHomeworkAnswerFile(
      authUser.userId,
      classId.data,
      homeworkId.data,
      submissionId.data,
      questionId.data,
      fileId.data,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE_GET] Reading answer file for submission ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that file. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    submissionNotFound(res);
    return;
  }

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(result.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + HOMEWORK_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE_GET] Fetching ${result.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(
      `[LEARN_HW_FILE_GET] Cloudinary answered ${upstream.status} for ${result.publicId} (requestId=${req.requestId})\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }

  let disposition = "attachment";
  if (result.mimeType === "application/pdf" || result.mimeType.startsWith("image/")) {
    disposition = "inline";
  }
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
      `[LEARN_HW_FILE_GET] Streaming ${result.publicId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.destroy();
  }
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/grade
// ===========================================================================
export const gradeHomeworkController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success || !submissionId.success) {
    submissionNotFound(res);
    return;
  }
  const parsed = gradeHomeworkSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the grades.", parsed.error);
    return;
  }
  let result;
  try {
    result = await gradeHomeworkSubmission(authUser.userId, classId.data, homeworkId.data, submissionId.data, {
      grades: parsed.data.grades,
      overallFeedback: parsed.data.overallFeedback,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_GRADE] Grading submission ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save the grade. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "submission_not_found") {
    submissionNotFound(res);
    return;
  }
  if (result.outcome === "not_gradable") {
    res.status(409).json({
      error: { code: "NOT_GRADABLE", message: "Only submitted or graded (unreleased) work can be graded here." },
    });
    return;
  }
  if (result.outcome === "invalid_grade") {
    res.status(400).json({ error: { code: "INVALID_GRADE", message: result.message } });
    return;
  }

  // Saving a grade puts it into the private `graded` stage — students are notified only when released.
  res.status(200).json({ data: { submission: result.submission } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/release
// ===========================================================================
export const releaseHomeworkSubmissionController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success || !submissionId.success) {
    submissionNotFound(res);
    return;
  }
  const parsed = releaseHomeworkGradeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the release options.", parsed.error);
    return;
  }
  let result;
  try {
    result = await releaseHomeworkSubmission(
      authUser.userId,
      classId.data,
      homeworkId.data,
      submissionId.data,
      parsed.data.canAppeal,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_RELEASE] Releasing submission ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't release that mark. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "submission_not_found") {
    submissionNotFound(res);
    return;
  }
  if (result.outcome === "not_graded") {
    res.status(409).json({
      error: { code: "NOT_GRADED", message: "Grade this submission before releasing its mark." },
    });
    return;
  }

  try {
    await notifyNotice({
      recipientId: result.studentId,
      type: "LEARN_HOMEWORK_GRADED",
      title: `Grade released: ${result.homeworkTitle}`,
      body: `Score: ${result.submission.totalScore ?? 0} / ${result.submission.maxScore}`,
      link: `/learn/classes/${classId.data}/homework/${homeworkId.data}`,
      postId: null,
      opportunityId: null,
    });
  } catch (notifyErr) {
    process.stderr.write(
      `[LEARN_HW_RELEASE] Notifying ${result.studentId} failed: ${inspect(notifyErr, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.studentId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_RELEASE] Sending LEARN_SYNC to ${result.studentId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/release-all
// POST /learn/classes/:classId/homeworks/:homeworkId/release-all
// ===========================================================================
export const releaseAllHomeworkGradesController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let homeworkId: string | null = null;
  if (req.params["homeworkId"] !== undefined) {
    const parsedHwId = learnIdSchema.safeParse(req.params["homeworkId"]);
    if (!parsedHwId.success) {
      homeworkNotFound(res);
      return;
    }
    homeworkId = parsedHwId.data;
  }
  const parsed = releaseAllHomeworkGradesSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    validationFailed(res, "Please check the release options.", parsed.error);
    return;
  }
  let result;
  try {
    result = await releaseAllHomeworkGrades(authUser.userId, classId.data, homeworkId, parsed.data.canAppeal);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_RELEASE_ALL] Releasing marks in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't release those marks. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }

  for (const item of result.releasedItems) {
    try {
      await notifyNotice({
        recipientId: item.studentId,
        type: "LEARN_HOMEWORK_GRADED",
        title: `Grade released: ${item.homeworkTitle}`,
        body: `Score: ${item.totalScore} / ${item.maxScore}`,
        link: `/learn/classes/${classId.data}/homework/${item.homeworkId}`,
        postId: null,
        opportunityId: null,
      });
    } catch (notifyErr) {
      process.stderr.write(
        `[LEARN_HW_RELEASE_ALL] Notifying ${item.studentId} failed: ${inspect(notifyErr, { depth: null })}\n`,
      );
    }
    try {
      await publishToUser(item.studentId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: item.homeworkId });
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_HW_RELEASE_ALL] Sending LEARN_SYNC to ${item.studentId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { releasedCount: result.releasedCount } });
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-access
// ===========================================================================
export const setHomeworkAppealAccessController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success || !submissionId.success) {
    submissionNotFound(res);
    return;
  }
  const parsed = setHomeworkAppealAccessSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please choose whether appeals are allowed.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setHomeworkSubmissionAppealAccess(
      authUser.userId,
      classId.data,
      homeworkId.data,
      submissionId.data,
      parsed.data.canAppeal,
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_ACCESS] Updating appeal access for ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update appeal access. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "submission_not_found") {
    submissionNotFound(res);
    return;
  }
  if (result.outcome === "not_released") {
    res.status(409).json({
      error: { code: "NOT_RELEASED", message: "Appeal access can only be changed on released grades." },
    });
    return;
  }
  try {
    await publishToUser(result.submission.student.id, "", "LEARN_SYNC", {
      classId: classId.data,
      homeworkId: homeworkId.data,
    });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_ACCESS] Sending LEARN_SYNC to ${result.submission.student.id} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/appeal-access
// PATCH /learn/classes/:classId/homeworks/:homeworkId/appeal-access
// ===========================================================================
export const setAllHomeworkAppealAccessController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  let homeworkId: string | null = null;
  if (req.params["homeworkId"] !== undefined) {
    const parsedHwId = learnIdSchema.safeParse(req.params["homeworkId"]);
    if (!parsedHwId.success) {
      homeworkNotFound(res);
      return;
    }
    homeworkId = parsedHwId.data;
  }
  const parsed = setHomeworkAppealAccessSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please choose whether appeals are allowed.", parsed.error);
    return;
  }
  let result;
  try {
    result = await setAllHomeworkAppealAccess(authUser.userId, classId.data, homeworkId, parsed.data.canAppeal);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_ACCESS_ALL] Updating appeal access in class ${classId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't update appeal access. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }

  for (const item of result.affectedItems) {
    try {
      await publishToUser(item.studentId, "", "LEARN_SYNC", {
        classId: classId.data,
        homeworkId: item.homeworkId,
      });
    } catch (syncErr) {
      process.stderr.write(
        `[LEARN_HW_APPEAL_ACCESS_ALL] Sending LEARN_SYNC to ${item.studentId} failed: ${inspect(syncErr, { depth: null })}\n`,
      );
    }
  }
  res.status(200).json({ data: { updatedCount: result.updatedCount } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-decision
// ===========================================================================
export const decideHomeworkAppealController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    notLoggedIn(res);
    return;
  }
  const classId = learnIdSchema.safeParse(req.params["classId"]);
  const homeworkId = learnIdSchema.safeParse(req.params["homeworkId"]);
  const submissionId = learnIdSchema.safeParse(req.params["submissionId"]);
  if (!classId.success) {
    classNotFound(res);
    return;
  }
  if (!homeworkId.success || !submissionId.success) {
    submissionNotFound(res);
    return;
  }
  const parsed = decideHomeworkAppealSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please check the appeal decision.", parsed.error);
    return;
  }
  let result;
  try {
    result = await decideHomeworkAppeal(authUser.userId, classId.data, homeworkId.data, submissionId.data, {
      decision: parsed.data.decision,
      teacherComment: parsed.data.teacherComment,
      allowReappeal: parsed.data.allowReappeal,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_DECIDE] Deciding appeal on ${submissionId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save that appeal decision. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    classNotFound(res);
    return;
  }
  if (result.outcome === "not_owner") {
    notClassOwner(res);
    return;
  }
  if (result.outcome === "submission_not_found") {
    submissionNotFound(res);
    return;
  }
  if (result.outcome === "not_appealed") {
    res.status(409).json({
      error: { code: "NOT_APPEALED", message: "This submission doesn't have an open appeal." },
    });
    return;
  }

  try {
    let noticeBody = "Your teacher left feedback. Appeals are now closed.";
    if (result.decision === "approved") {
      noticeBody = "Your work was sent back for re-grading. You'll be notified when the new mark is released.";
    } else if (result.allowReappeal) {
      noticeBody = "Your teacher left feedback. Further appeal is open.";
    }
    await notifyNotice({
      recipientId: result.studentId,
      type: "LEARN_HOMEWORK_APPEAL_RESOLVED",
      title:
        result.decision === "approved"
          ? `Appeal approved: ${result.homeworkTitle}`
          : `Appeal not approved: ${result.homeworkTitle}`,
      body: noticeBody,
      link: `/learn/classes/${classId.data}/homework/${homeworkId.data}`,
      postId: null,
      opportunityId: null,
    });
  } catch (notifyErr) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_DECIDE] Notifying ${result.studentId} failed: ${inspect(notifyErr, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.studentId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_DECIDE] Sending LEARN_SYNC to ${result.studentId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};



// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/appeal
// ===========================================================================
export const appealHomeworkController = async (req: Request, res: Response): Promise<void> => {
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
  const parsed = appealHomeworkSchema.safeParse(req.body);
  if (!parsed.success) {
    validationFailed(res, "Please explain what you'd like reviewed.", parsed.error);
    return;
  }
  let result;
  try {
    result = await appealHomeworkSubmission(authUser.userId, classId.data, homeworkId.data, parsed.data.message);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL] Appealing homework ${homeworkId.data} for ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't submit your appeal. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    homeworkNotFound(res);
    return;
  }
  if (result.outcome === "not_released") {
    res.status(409).json({
      error: { code: "NOT_RELEASED", message: "You can only appeal after your mark has been released." },
    });
    return;
  }
  if (result.outcome === "appeals_closed") {
    res.status(409).json({
      error: { code: "APPEALS_CLOSED", message: "Appeals are closed for this grade." },
    });
    return;
  }
  if (result.outcome === "already_appealed") {
    res.status(409).json({
      error: { code: "ALREADY_APPEALED", message: "You already have an appeal waiting for review." },
    });
    return;
  }

  try {
    await notifyNotice({
      recipientId: result.ownerId,
      type: "LEARN_HOMEWORK_APPEALED",
      title: `Grade appeal: ${result.homeworkTitle}`,
      body: `@${result.studentUsername} asked you to review their grade.`,
      link: `/learn/classes/${classId.data}/homework/${homeworkId.data}`,
      postId: null,
      opportunityId: null,
    });
  } catch (notifyErr) {
    process.stderr.write(
      `[LEARN_HW_APPEAL] Notifying owner ${result.ownerId} failed: ${inspect(notifyErr, { depth: null })}\n`,
    );
  }
  try {
    await publishToUser(result.ownerId, "", "LEARN_SYNC", { classId: classId.data, homeworkId: homeworkId.data });
  } catch (syncErr) {
    process.stderr.write(
      `[LEARN_HW_APPEAL] Sending LEARN_SYNC to owner ${result.ownerId} failed: ${inspect(syncErr, { depth: null })}\n`,
    );
  }
  res.status(200).json({ data: { submission: result.submission } });
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/question-file
// ===========================================================================
export const uploadHomeworkQuestionFileController = async (req: Request, res: Response): Promise<void> => {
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
      `[LEARN_HW_QFILE_UPLOAD] Rate limit unavailable for ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
      homeworkFileUpload(req, res, (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Reading question sheet upload failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    res.status(400).json({ error: { code: "NO_FILE", message: "Choose a question sheet file to upload." } });
    return;
  }
  const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");

  let result;
  try {
    result = await uploadHomeworkQuestionFile(authUser.userId, classId.data, homeworkId.data, {
      buffer: file.buffer,
      originalName: originalName,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Uploading question sheet failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't save that question sheet. Please try again.");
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
      error: {
        code: "QUESTIONS_LOCKED",
        message: "Published homework questions and question sheets can't be changed.",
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
  res.status(200).json({ data: { questionFile: result.questionFile } });
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId/question-file
// ===========================================================================
export const deleteHomeworkQuestionFileController = async (req: Request, res: Response): Promise<void> => {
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
    result = await deleteHomeworkQuestionFile(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_DEL] Deleting question sheet failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't remove that question sheet. Please try again.");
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
      error: {
        code: "QUESTIONS_LOCKED",
        message: "Published homework questions and question sheets can't be changed.",
      },
    });
    return;
  }
  res.status(200).json({ data: { deleted: true } });
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/question-file/file
// ===========================================================================
export const homeworkQuestionFileController = async (req: Request, res: Response): Promise<void> => {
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
    result = await readHomeworkQuestionFile(authUser.userId, classId.data, homeworkId.data);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_GET] Reading question sheet of homework ${homeworkId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    internalError(res, "We couldn't open that question sheet. Please try again.");
    return;
  }
  if (result.outcome === "not_found") {
    res.status(404).json({ error: { code: "QUESTION_FILE_NOT_FOUND", message: "We couldn't find that question sheet." } });
    return;
  }

  let upstream: globalThis.Response;
  try {
    const url = cloudinary.utils.private_download_url(result.publicId, "", {
      resource_type: "raw",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + HOMEWORK_FILE_LINK_TTL_SECONDS,
    });
    upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_GET] Fetching ${result.publicId} from Cloudinary failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(502).json({ error: { code: "FILE_UNAVAILABLE", message: "We couldn't open that file. Please try again." } });
    return;
  }
  if (!upstream.ok || upstream.body === null) {
    process.stderr.write(
      `[LEARN_HW_QFILE_GET] Cloudinary answered ${upstream.status} for ${result.publicId} (requestId=${req.requestId})\n`,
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
      `[LEARN_HW_QFILE_GET] Streaming ${result.publicId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.destroy();
  }
};
