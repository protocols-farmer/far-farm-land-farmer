// src/features/learn/learn.homework.submissions.service.ts
//
// Learn, phase 4: taking homework (server-side timer, draft saving, file uploads,
// manual and automatic submission), manual grading, and one-per-submission appeals.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import type { UploadApiResponse } from "cloudinary";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_ENABLED, CLOUDINARY_FOLDER } from "../../config/env.ts";
import { runHomeworkAutoSubmitSweep } from "./learn.homework.service.ts";
import {
  LEARN_FILE_NAME_MAX_LENGTH,
  LEARN_HOMEWORK_FILE_SUBFOLDER,
} from "./learn.types.ts";
import type {
  LearnAiProvider,
  LearnClassRole,
  LearnHomeworkAiDraftSummaryView,
  LearnHomeworkAnswerAiDraftView,
  LearnHomeworkAnswerView,
  LearnHomeworkQuestionKind,
  LearnHomeworkQuestionView,
  LearnHomeworkSubmissionDetailView,
  LearnHomeworkSubmissionStatus,
} from "./learn.types.ts";

const HOMEWORK_FILE_DESTROY_OPTIONS = {
  resource_type: "raw" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/start
// ===========================================================================
export type StartHomeworkResult =
  | { outcome: "started"; submission: LearnHomeworkSubmissionDetailView }
  | { outcome: "not_found" }
  | { outcome: "owner_cannot_submit" }
  | { outcome: "closed" };

export const startHomework = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<StartHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_START] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role === "owner") {
    return { outcome: "owner_cannot_submit" };
  }

  try {
    await runHomeworkAutoSubmitSweep();
  } catch (sweepErr) {
    process.stderr.write(`[LEARN_HW_START] Lazy auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_START] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let submissionId = "";
  let abortOutcome: "not_found" | "closed" | null = null;
  try {
    await client.query("BEGIN");
    const hwRes = await client.query<{
      status: string;
      due_at: Date | null;
      closes_at: Date | null;
      time_limit_minutes: number | null;
      max_score: number;
    }>(
      `SELECT h.status, h.due_at, h.closes_at, h.time_limit_minutes,
              (SELECT coalesce(sum(q.points), 0)::int FROM learn_homework_questions q WHERE q.homework_id = h.id) AS max_score
         FROM learn_homeworks h
        WHERE h.id = $1 AND h.class_id = $2`,
      [homeworkId, classId],
    );
    const hwRow = hwRes.rows[0];
    if (hwRow === undefined || hwRow.status !== "published") {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM learn_homework_submissions WHERE homework_id = $1 AND student_id = $2 FOR UPDATE`,
        [homeworkId, userId],
      );
      if (existing.rows[0] !== undefined) {
        submissionId = existing.rows[0].id;
        await client.query("COMMIT");
      } else {
        const now = new Date();
        // Hard cutoff: closes_at when set, otherwise due_at (null = open-ended).
        const hardCloseAt = hwRow.closes_at ?? hwRow.due_at;
        if (hardCloseAt !== null && now.getTime() >= hardCloseAt.getTime()) {
          abortOutcome = "closed";
          await client.query("ROLLBACK");
        } else {
          let expiresAt: Date | null = hardCloseAt;
          if (hwRow.time_limit_minutes !== null) {
            const timerEnd = new Date(now.getTime() + hwRow.time_limit_minutes * 60_000);
            if (expiresAt === null || timerEnd.getTime() < expiresAt.getTime()) {
              expiresAt = timerEnd;
            }
          }
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO learn_homework_submissions (homework_id, student_id, status, started_at, expires_at, max_score)
             VALUES ($1, $2, 'pending', $3, $4, $5)
             RETURNING id`,
            [homeworkId, userId, now, expiresAt, hwRow.max_score],
          );
          const newId = inserted.rows[0]?.id;
          if (newId === undefined) {
            throw new Error("INSERT INTO learn_homework_submissions RETURNING gave no row");
          }
          submissionId = newId;
          await client.query("COMMIT");
        }
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_START] Starting homework ${homeworkId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_START] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  const loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return { outcome: "started", submission: loaded.submission };
};

// ===========================================================================
// PUT /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId
// ===========================================================================
export type SaveHomeworkAnswerResult =
  | { outcome: "saved"; answer: LearnHomeworkAnswerView }
  | { outcome: "not_found" }
  | { outcome: "not_started" }
  | { outcome: "already_submitted" }
  | { outcome: "auto_submitted" }
  | { outcome: "question_not_found" }
  | { outcome: "wrong_question_kind" }
  | { outcome: "invalid_option" };

export const saveHomeworkAnswer = async (
  userId: string,
  classId: string,
  homeworkId: string,
  questionId: string,
  input: { selectedOptionIndices?: number[] | undefined; answerText?: string | undefined },
): Promise<SaveHomeworkAnswerResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined || memberRow.role === "owner") {
    return { outcome: "not_found" };
  }

  let subRes;
  try {
    subRes = await pool.query<{ id: string; status: LearnHomeworkSubmissionStatus; expires_at: Date | null }>(
      `SELECT s.id, s.status, s.expires_at
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3`,
      [homeworkId, classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Reading submission for homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const subRow = subRes.rows[0];
  if (subRow === undefined) {
    return { outcome: "not_started" };
  }
  if (subRow.status !== "pending") {
    return { outcome: "already_submitted" };
  }
  if (subRow.expires_at !== null && subRow.expires_at.getTime() <= Date.now()) {
    try {
      await runHomeworkAutoSubmitSweep();
    } catch (sweepErr) {
      process.stderr.write(`[LEARN_HW_ANSWER] Auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
    }
    return { outcome: "auto_submitted" };
  }

  let qRes;
  try {
    qRes = await pool.query<{
      kind: LearnHomeworkQuestionKind;
      options: string[] | null;
      allow_multiple: boolean;
    }>(
      `SELECT kind, options, allow_multiple FROM learn_homework_questions WHERE id = $1 AND homework_id = $2`,
      [questionId, homeworkId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Reading question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const qRow = qRes.rows[0];
  if (qRow === undefined) {
    return { outcome: "question_not_found" };
  }

  let selectedIndices: number[] | null = null;
  let answerText: string | null = null;

  if (qRow.kind === "mcq") {
    if (input.selectedOptionIndices === undefined) {
      return { outcome: "wrong_question_kind" };
    }
    const unique: number[] = [];
    const optionCount = qRow.options?.length ?? 0;
    for (const idx of input.selectedOptionIndices) {
      if (idx < 0 || idx >= optionCount) {
        return { outcome: "invalid_option" };
      }
      if (!unique.includes(idx)) {
        unique.push(idx);
      }
    }
    if (!qRow.allow_multiple && unique.length > 1) {
      return { outcome: "invalid_option" };
    }
    unique.sort((a, b) => a - b);
    selectedIndices = unique;
  } else if (qRow.kind === "short" || qRow.kind === "long") {
    if (input.answerText === undefined) {
      return { outcome: "wrong_question_kind" };
    }
    answerText = input.answerText.replace(/\u0000/g, "");
  } else {
    return { outcome: "wrong_question_kind" };
  }

  let saved;
  try {
    saved = await pool.query<{
      question_id: string;
      selected_option_indices: number[] | null;
      answer_text: string | null;
      file_public_id: string | null;
      file_name: string | null;
      file_size_bytes: string;
      file_mime_type: string | null;
      updated_at: Date;
    }>(
      `INSERT INTO learn_homework_answers (submission_id, question_id, selected_option_indices, answer_text, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (submission_id, question_id)
       DO UPDATE SET selected_option_indices = $3, answer_text = $4, updated_at = now()
       RETURNING question_id, selected_option_indices, answer_text, file_public_id, file_name,
                 file_size_bytes, file_mime_type, updated_at`,
      [subRow.id, questionId, selectedIndices, answerText],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Saving answer for question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = saved.rows[0];
  if (row === undefined) {
    throw new Error("Saving answer returned no row");
  }
  return {
    outcome: "saved",
    answer: {
      questionId: row.question_id,
      selectedOptionIndices: row.selected_option_indices,
      answerText: row.answer_text,
      fileName: row.file_name,
      fileSizeBytes: Number(row.file_size_bytes),
      fileMimeType: row.file_mime_type,
      hasFile: row.file_public_id !== null,
      pointsAwarded: null,
      feedback: "",
      aiDraft: null,
      updatedAt: row.updated_at.toISOString(),
    },
  };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId/file
// ===========================================================================
export type UploadHomeworkAnswerFileResult =
  | { outcome: "saved"; answer: LearnHomeworkAnswerView }
  | { outcome: "not_found" }
  | { outcome: "not_started" }
  | { outcome: "already_submitted" }
  | { outcome: "auto_submitted" }
  | { outcome: "question_not_found" }
  | { outcome: "wrong_question_kind" }
  | { outcome: "unsupported_file" }
  | { outcome: "storage_unavailable" }
  | { outcome: "upload_failed" };

export const uploadHomeworkAnswerFile = async (
  userId: string,
  classId: string,
  homeworkId: string,
  questionId: string,
  file: { buffer: Buffer; originalName: string },
): Promise<UploadHomeworkAnswerFileResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined || memberRow.role === "owner") {
    return { outcome: "not_found" };
  }

  let subRes;
  try {
    subRes = await pool.query<{ id: string; status: LearnHomeworkSubmissionStatus; expires_at: Date | null }>(
      `SELECT s.id, s.status, s.expires_at
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3`,
      [homeworkId, classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Reading submission for homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const subRow = subRes.rows[0];
  if (subRow === undefined) {
    return { outcome: "not_started" };
  }
  if (subRow.status !== "pending") {
    return { outcome: "already_submitted" };
  }
  if (subRow.expires_at !== null && subRow.expires_at.getTime() <= Date.now()) {
    try {
      await runHomeworkAutoSubmitSweep();
    } catch (sweepErr) {
      process.stderr.write(`[LEARN_HW_FILE] Auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
    }
    return { outcome: "auto_submitted" };
  }

  let qRes;
  try {
    qRes = await pool.query<{ kind: LearnHomeworkQuestionKind }>(
      `SELECT kind FROM learn_homework_questions WHERE id = $1 AND homework_id = $2`,
      [questionId, homeworkId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Reading question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const qRow = qRes.rows[0];
  if (qRow === undefined) {
    return { outcome: "question_not_found" };
  }
  if (qRow.kind !== "file") {
    return { outcome: "wrong_question_kind" };
  }

  let displayName = file.originalName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (displayName === "") {
    displayName = "submission";
  }
  displayName = displayName.slice(0, LEARN_FILE_NAME_MAX_LENGTH);
  const lower = displayName.toLowerCase();

  let mimeType: string | null = null;
  const isPdf = file.buffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const isZip =
    file.buffer.length > 4 &&
    file.buffer[0] === 0x50 &&
    file.buffer[1] === 0x4b &&
    file.buffer[2] === 0x03 &&
    file.buffer[3] === 0x04;
  const isPng =
    file.buffer.length > 8 &&
    file.buffer[0] === 0x89 &&
    file.buffer[1] === 0x50 &&
    file.buffer[2] === 0x4e &&
    file.buffer[3] === 0x47;
  const isJpeg =
    file.buffer.length > 3 &&
    file.buffer[0] === 0xff &&
    file.buffer[1] === 0xd8 &&
    file.buffer[2] === 0xff;
  const isWebp =
    file.buffer.length > 12 &&
    file.buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    file.buffer.subarray(8, 12).toString("ascii") === "WEBP";

  if (isPdf) {
    mimeType = "application/pdf";
  } else if (isZip && lower.endsWith(".docx")) {
    mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  } else if (isPng) {
    mimeType = "image/png";
  } else if (isJpeg) {
    mimeType = "image/jpeg";
  } else if (isWebp) {
    mimeType = "image/webp";
  } else if (lower.endsWith(".txt")) {
    mimeType = "text/plain";
  } else if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    mimeType = "text/markdown";
  }
  if (mimeType === null) {
    return { outcome: "unsupported_file" };
  }
  if (!CLOUDINARY_ENABLED) {
    return { outcome: "storage_unavailable" };
  }

  // Extract readable text now (PDF / DOCX / TXT / MD) so AI grading can read it
  // without re-downloading. Empty or unreadable files leave extractedText = null
  // so AI grading flags them for manual teacher review.
  let extractedText: string | null = null;
  if (mimeType === "application/pdf") {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(file.buffer));
      const extracted = await extractText(pdf, { mergePages: true });
      const text = typeof extracted.text === "string" ? extracted.text.replace(/\u0000/g, "").trim() : "";
      if (text !== "") {
        extractedText = text.slice(0, 60000);
      }
    } catch (extractErr) {
      process.stderr.write(
        `[LEARN_HW_FILE] Extracting text from PDF answer ${JSON.stringify(displayName)} failed: ${inspect(extractErr, { depth: null })}\n`,
      );
    }
  } else if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    try {
      const raw = await mammoth.extractRawText({ buffer: file.buffer });
      const text = raw.value.replace(/\u0000/g, "").trim();
      if (text !== "") {
        extractedText = text.slice(0, 60000);
      }
    } catch (extractErr) {
      process.stderr.write(
        `[LEARN_HW_FILE] Extracting text from DOCX answer ${JSON.stringify(displayName)} failed: ${inspect(extractErr, { depth: null })}\n`,
      );
    }
  } else if (mimeType === "text/plain" || mimeType === "text/markdown") {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(file.buffer).replace(/\u0000/g, "").trim();
      if (decoded !== "") {
        extractedText = decoded.slice(0, 60000);
      }
    } catch (extractErr) {
      process.stderr.write(
        `[LEARN_HW_FILE] Decoding text answer ${JSON.stringify(displayName)} failed: ${inspect(extractErr, { depth: null })}\n`,
      );
    }
  }

  const addressName = displayName.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
  let uploaded: UploadApiResponse;
  try {
    uploaded = await cloudinary.uploader.upload(`data:${mimeType};base64,${file.buffer.toString("base64")}`, {
      agent: cloudinaryAgent,
      folder: `${CLOUDINARY_FOLDER}/${LEARN_HOMEWORK_FILE_SUBFOLDER}`,
      resource_type: "raw",
      type: "private",
      use_filename: true,
      unique_filename: true,
      filename_override: addressName,
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE] Cloudinary upload of ${JSON.stringify(displayName)} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "upload_failed" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    try {
      await cloudinary.uploader.destroy(uploaded.public_id, HOMEWORK_FILE_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(`[LEARN_HW_FILE] Cleaning up ${uploaded.public_id} failed: ${inspect(destroyErr, { depth: null })}\n`);
    }
    throw err;
  }

  let savedAnswer: LearnHomeworkAnswerView | null = null;
  let abortOutcome: "already_submitted" | "auto_submitted" | null = null;
  try {
    await client.query("BEGIN");
    const recheck = await client.query<{ status: LearnHomeworkSubmissionStatus; expires_at: Date | null }>(
      `SELECT status, expires_at FROM learn_homework_submissions WHERE id = $1 FOR UPDATE`,
      [subRow.id],
    );
    const cur = recheck.rows[0];
    if (cur === undefined || cur.status !== "pending") {
      abortOutcome = "already_submitted";
      await client.query("ROLLBACK");
    } else if (cur.expires_at !== null && cur.expires_at.getTime() <= Date.now()) {
      abortOutcome = "auto_submitted";
      await client.query("ROLLBACK");
    } else {
      const upserted = await client.query<{ updated_at: Date }>(
        `INSERT INTO learn_homework_answers
           (submission_id, question_id, file_public_id, file_name, file_size_bytes, file_mime_type, extracted_text, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (submission_id, question_id)
         DO UPDATE SET file_public_id = $3, file_name = $4, file_size_bytes = $5, file_mime_type = $6, extracted_text = $7, updated_at = now()
         RETURNING updated_at`,
        [subRow.id, questionId, uploaded.public_id, displayName, file.buffer.length, mimeType, extractedText],
      );
      const updatedAt = upserted.rows[0]?.updated_at ?? new Date();
      savedAnswer = {
        questionId: questionId,
        selectedOptionIndices: null,
        answerText: null,
        fileName: displayName,
        fileSizeBytes: file.buffer.length,
        fileMimeType: mimeType,
        hasFile: true,
        pointsAwarded: null,
        feedback: "",
        aiDraft: null,
        updatedAt: updatedAt.toISOString(),
      };
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Saving file answer for question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_FILE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    client.release();
    try {
      await cloudinary.uploader.destroy(uploaded.public_id, HOMEWORK_FILE_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(`[LEARN_HW_FILE] Cleaning up ${uploaded.public_id} failed: ${inspect(destroyErr, { depth: null })}\n`);
    }
    throw err;
  }
  client.release();

  if (abortOutcome !== null) {
    try {
      await cloudinary.uploader.destroy(uploaded.public_id, HOMEWORK_FILE_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(`[LEARN_HW_FILE] Cleaning up ${uploaded.public_id} after abort failed: ${inspect(destroyErr, { depth: null })}\n`);
    }
    if (abortOutcome === "auto_submitted") {
      try {
        await runHomeworkAutoSubmitSweep();
      } catch (sweepErr) {
        process.stderr.write(`[LEARN_HW_FILE] Auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
      }
    }
    return { outcome: abortOutcome };
  }
  if (savedAnswer === null) {
    throw new Error("File answer save succeeded with no row");
  }
  return { outcome: "saved", answer: savedAnswer };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submit
// ===========================================================================
export type SubmitHomeworkResult =
  | { outcome: "submitted"; submission: LearnHomeworkSubmissionDetailView }
  | { outcome: "not_found" }
  | { outcome: "not_started" }
  | { outcome: "already_submitted" };

export const submitHomework = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<SubmitHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUBMIT] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined || memberRow.role === "owner") {
    return { outcome: "not_found" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUBMIT] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let submissionId = "";
  let abortOutcome: "not_started" | "already_submitted" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      id: string;
      status: LearnHomeworkSubmissionStatus;
      expires_at: Date | null;
      due_at: Date | null;
    }>(
      `SELECT s.id, s.status, s.expires_at, h.due_at
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3
        FOR UPDATE OF s`,
      [homeworkId, classId, userId],
    );
    const subRow = locked.rows[0];
    if (subRow === undefined) {
      abortOutcome = "not_started";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "pending") {
      abortOutcome = "already_submitted";
      await client.query("ROLLBACK");
    } else {
      submissionId = subRow.id;
      const now = new Date();
      let submittedAt = now;
      let autoSubmitted = false;
      if (subRow.expires_at !== null && now.getTime() >= subRow.expires_at.getTime()) {
        submittedAt = subRow.expires_at;
        autoSubmitted = true;
      }
      let isLate = false;
      let lateSeconds = 0;
      if (subRow.due_at !== null && submittedAt.getTime() > subRow.due_at.getTime()) {
        isLate = true;
        lateSeconds = Math.max(0, Math.floor((submittedAt.getTime() - subRow.due_at.getTime()) / 1000));
      }

      // Pre-score MCQ questions so owner sees automatic points during grading.
      const mcqQuestions = await client.query<{
        id: string;
        points: number;
        correct_option_indices: number[];
      }>(
        `SELECT id, points, correct_option_indices
           FROM learn_homework_questions
          WHERE homework_id = $1 AND kind = 'mcq'`,
        [homeworkId],
      );
      const existingAnswers = await client.query<{
        question_id: string;
        selected_option_indices: number[] | null;
      }>(
        `SELECT question_id, selected_option_indices FROM learn_homework_answers WHERE submission_id = $1`,
        [subRow.id],
      );
      const answerMap = new Map<string, number[]>();
      for (const ans of existingAnswers.rows) {
        if (ans.selected_option_indices !== null) {
          answerMap.set(ans.question_id, ans.selected_option_indices);
        }
      }
      for (const q of mcqQuestions.rows) {
        const selected = answerMap.get(q.id) ?? [];
        const sortedSelected = [...selected].sort((a, b) => a - b);
        const sortedCorrect = [...q.correct_option_indices].sort((a, b) => a - b);
        let exactMatch = sortedSelected.length === sortedCorrect.length;
        if (exactMatch) {
          for (let idx = 0; idx < sortedCorrect.length; idx++) {
            if (sortedSelected[idx] !== sortedCorrect[idx]) {
              exactMatch = false;
              break;
            }
          }
        }
        const awarded = exactMatch ? q.points : 0;
        await client.query(
          `INSERT INTO learn_homework_answers (submission_id, question_id, selected_option_indices, points_awarded)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (submission_id, question_id)
           DO UPDATE SET points_awarded = $4`,
          [subRow.id, q.id, sortedSelected, awarded],
        );
      }

      await client.query(
        `UPDATE learn_homework_submissions
            SET status = 'submitted',
                submitted_at = $2,
                auto_submitted = $3,
                is_late = $4,
                late_seconds = $5
          WHERE id = $1`,
        [subRow.id, submittedAt, autoSubmitted, isLate, lateSeconds],
      );
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUBMIT] Submitting homework ${homeworkId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_SUBMIT] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  const loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return { outcome: "submitted", submission: loaded.submission };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId
// ===========================================================================
export const getHomeworkSubmission = async (
  userId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
): Promise<
  | { outcome: "found"; submission: LearnHomeworkSubmissionDetailView; questions: LearnHomeworkQuestionView[] }
  | { outcome: "not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUB_GET] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  try {
    await runHomeworkAutoSubmitSweep();
  } catch (sweepErr) {
    process.stderr.write(`[LEARN_HW_SUB_GET] Lazy auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
  }

  let subRes;
  try {
    subRes = await pool.query<{
      id: string;
      homework_id: string;
      student_id: string;
      status: LearnHomeworkSubmissionStatus;
      started_at: Date;
      expires_at: Date | null;
      submitted_at: Date | null;
      auto_submitted: boolean;
      is_late: boolean;
      late_seconds: number;
      total_score: number | null;
      max_score: number;
      overall_feedback: string;
      graded_at: Date | null;
      appeal_message: string | null;
      appealed_at: Date | null;
      resolution_note: string | null;
      resolved_at: Date | null;
      username: string;
      display_name: string;
      avatar_url: string | null;
      show_model_answers_after_grading: boolean;
      ai_draft_total_score: number | null;
      ai_draft_overall_feedback: string;
      ai_draft_provider: LearnAiProvider | null;
      ai_draft_model: string | null;
      ai_draft_graded_at: Date | null;
      ai_draft_needs_review: boolean;
    }>(
      `SELECT s.id, s.homework_id, s.student_id, s.status, s.started_at, s.expires_at,
              s.submitted_at, s.auto_submitted, s.is_late, s.late_seconds, s.total_score,
              s.max_score, s.overall_feedback, s.graded_at, s.appeal_message, s.appealed_at,
              s.resolution_note, s.resolved_at,
              s.ai_draft_total_score, s.ai_draft_overall_feedback, s.ai_draft_provider,
              s.ai_draft_model, s.ai_draft_graded_at, s.ai_draft_needs_review,
              h.show_model_answers_after_grading,
              u.username, u.display_name, u.avatar_url
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
         JOIN users u ON u.id = s.student_id
        WHERE s.id = $1 AND s.homework_id = $2 AND h.class_id = $3
          AND ($4::boolean = true OR s.student_id = $5)`,
      [submissionId, homeworkId, classId, isOwner, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUB_GET] Reading submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const subRow = subRes.rows[0];
  if (subRow === undefined) {
    return { outcome: "not_found" };
  }

  let questionsRes;
  let answersRes;
  try {
    questionsRes = await pool.query<{
      id: string;
      position: number;
      kind: LearnHomeworkQuestionKind;
      prompt: string;
      points: number;
      options: string[] | null;
      allow_multiple: boolean;
      correct_option_indices: number[] | null;
      model_answer: string | null;
      grading_criteria: string | null;
    }>(
      `SELECT q.id, q.position, q.kind, q.prompt, q.points, q.options, q.allow_multiple,
              q.correct_option_indices, r.model_answer, r.grading_criteria
         FROM learn_homework_questions q
         LEFT JOIN learn_homework_rubrics r ON r.question_id = q.id
        WHERE q.homework_id = $1
        ORDER BY q.position ASC`,
      [homeworkId],
    );
    answersRes = await pool.query<{
      question_id: string;
      selected_option_indices: number[] | null;
      answer_text: string | null;
      file_public_id: string | null;
      file_name: string | null;
      file_size_bytes: string;
      file_mime_type: string | null;
      points_awarded: number | null;
      feedback: string;
      ai_draft_points: number | null;
      ai_draft_feedback: string;
      ai_draft_needs_review: boolean;
      updated_at: Date;
    }>(
      `SELECT question_id, selected_option_indices, answer_text, file_public_id, file_name,
              file_size_bytes, file_mime_type, points_awarded, feedback,
              ai_draft_points, ai_draft_feedback, ai_draft_needs_review, updated_at
         FROM learn_homework_answers
        WHERE submission_id = $1`,
      [subRow.id],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUB_GET] Reading answers of submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const showGrade =
    isOwner || subRow.status === "corrected" || subRow.status === "appealed" || subRow.status === "resolved";
  const showModelAnswers = isOwner || (showGrade && subRow.show_model_answers_after_grading);

  const questions: LearnHomeworkQuestionView[] = [];
  for (const q of questionsRes.rows) {
    questions.push({
      id: q.id,
      position: q.position,
      kind: q.kind,
      prompt: q.prompt,
      points: q.points,
      options: q.options,
      allowMultiple: q.allow_multiple,
      correctOptionIndices: showGrade ? q.correct_option_indices : null,
      modelAnswer: showModelAnswers ? (q.model_answer ?? "") : null,
      gradingCriteria: isOwner ? (q.grading_criteria ?? "") : null,
    });
  }

  const answers: LearnHomeworkAnswerView[] = [];
  for (const a of answersRes.rows) {
    let answerAiDraft: LearnHomeworkAnswerAiDraftView | null = null;
    if (isOwner && a.ai_draft_points !== null) {
      answerAiDraft = {
        pointsAwarded: a.ai_draft_points,
        feedback: a.ai_draft_feedback,
        needsReview: a.ai_draft_needs_review,
      };
    }
    answers.push({
      questionId: a.question_id,
      selectedOptionIndices: a.selected_option_indices,
      answerText: a.answer_text,
      fileName: a.file_name,
      fileSizeBytes: Number(a.file_size_bytes),
      fileMimeType: a.file_mime_type,
      hasFile: a.file_public_id !== null,
      pointsAwarded: showGrade ? a.points_awarded : null,
      feedback: showGrade ? a.feedback : "",
      aiDraft: answerAiDraft,
      updatedAt: a.updated_at.toISOString(),
    });
  }

  let subAiDraft: LearnHomeworkAiDraftSummaryView | null = null;
  if (
    isOwner &&
    subRow.ai_draft_graded_at !== null &&
    subRow.ai_draft_total_score !== null &&
    subRow.ai_draft_provider !== null &&
    subRow.ai_draft_model !== null
  ) {
    subAiDraft = {
      totalScore: subRow.ai_draft_total_score,
      overallFeedback: subRow.ai_draft_overall_feedback,
      provider: subRow.ai_draft_provider,
      model: subRow.ai_draft_model,
      gradedAt: subRow.ai_draft_graded_at.toISOString(),
      needsReview: subRow.ai_draft_needs_review,
    };
  }

  return {
    outcome: "found",
    questions: questions,
    submission: {
      id: subRow.id,
      homeworkId: subRow.homework_id,
      student: {
        id: subRow.student_id,
        username: subRow.username,
        displayName: subRow.display_name,
        profileImage: subRow.avatar_url,
      },
      status: subRow.status,
      startedAt: subRow.started_at.toISOString(),
      expiresAt: subRow.expires_at === null ? null : subRow.expires_at.toISOString(),
      submittedAt: subRow.submitted_at === null ? null : subRow.submitted_at.toISOString(),
      autoSubmitted: subRow.auto_submitted,
      isLate: subRow.is_late,
      lateSeconds: subRow.late_seconds,
      totalScore: showGrade ? subRow.total_score : null,
      maxScore: subRow.max_score,
      overallFeedback: showGrade ? subRow.overall_feedback : "",
      gradedAt: subRow.graded_at === null ? null : subRow.graded_at.toISOString(),
      appealMessage: subRow.appeal_message,
      appealedAt: subRow.appealed_at === null ? null : subRow.appealed_at.toISOString(),
      resolutionNote: subRow.resolution_note,
      resolvedAt: subRow.resolved_at === null ? null : subRow.resolved_at.toISOString(),
      aiDraft: subAiDraft,
      answers: answers,
    },
  };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/answers/:questionId/file
// ===========================================================================
export const readHomeworkAnswerFile = async (
  userId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  questionId: string,
): Promise<{ outcome: "found"; publicId: string; fileName: string; mimeType: string } | { outcome: "not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE_GET] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  let found;
  try {
    found = await pool.query<{ file_public_id: string; file_name: string; file_mime_type: string }>(
      `SELECT a.file_public_id, a.file_name, a.file_mime_type
         FROM learn_homework_answers a
         JOIN learn_homework_submissions s ON s.id = a.submission_id
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE a.submission_id = $1 AND a.question_id = $2
          AND s.homework_id = $3 AND h.class_id = $4
          AND a.file_public_id IS NOT NULL
          AND ($5::boolean = true OR s.student_id = $6)`,
      [submissionId, questionId, homeworkId, classId, isOwner, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE_GET] Reading file of submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "found",
    publicId: row.file_public_id,
    fileName: row.file_name,
    mimeType: row.file_mime_type,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/grade
// ===========================================================================
export type GradeHomeworkResult =
  | { outcome: "graded"; submission: LearnHomeworkSubmissionDetailView; studentId: string; homeworkTitle: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "submission_not_found" }
  | { outcome: "not_gradable" }
  | { outcome: "invalid_grade"; message: string };

export const gradeHomeworkSubmission = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  input: {
    grades: { questionId: string; pointsAwarded: number; feedback: string }[];
    overallFeedback: string;
  },
): Promise<GradeHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GRADE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  try {
    await runHomeworkAutoSubmitSweep();
  } catch (sweepErr) {
    process.stderr.write(`[LEARN_HW_GRADE] Lazy auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GRADE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let studentId = "";
  let homeworkTitle = "";
  let abortOutcome:
    | { outcome: "submission_not_found" }
    | { outcome: "not_gradable" }
    | { outcome: "invalid_grade"; message: string }
    | null = null;

  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      student_id: string;
      status: LearnHomeworkSubmissionStatus;
      homework_title: string;
    }>(
      `SELECT s.student_id, s.status, h.title AS homework_title
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.id = $1 AND s.homework_id = $2 AND h.class_id = $3
        FOR UPDATE OF s`,
      [submissionId, homeworkId, classId],
    );
    const subRow = locked.rows[0];
    if (subRow === undefined) {
      abortOutcome = { outcome: "submission_not_found" };
      await client.query("ROLLBACK");
    } else if (subRow.status !== "submitted" && subRow.status !== "corrected") {
      abortOutcome = { outcome: "not_gradable" };
      await client.query("ROLLBACK");
    } else {
      studentId = subRow.student_id;
      homeworkTitle = subRow.homework_title;

      const questionsRes = await client.query<{ id: string; points: number }>(
        `SELECT id, points FROM learn_homework_questions WHERE homework_id = $1`,
        [homeworkId],
      );
      const maxByQuestion = new Map<string, number>();
      let maxScore = 0;
      for (const q of questionsRes.rows) {
        maxByQuestion.set(q.id, q.points);
        maxScore = maxScore + q.points;
      }

      for (const g of input.grades) {
        const qMax = maxByQuestion.get(g.questionId);
        if (qMax === undefined) {
          abortOutcome = { outcome: "invalid_grade", message: "One of the graded questions doesn't belong to this homework." };
          break;
        }
        if (g.pointsAwarded > qMax) {
          abortOutcome = {
            outcome: "invalid_grade",
            message: `Points awarded (${g.pointsAwarded}) can't exceed the question's max points (${qMax}).`,
          };
          break;
        }
      }

      if (abortOutcome !== null) {
        await client.query("ROLLBACK");
      } else {
        for (const g of input.grades) {
          await client.query(
            `INSERT INTO learn_homework_answers
               (submission_id, question_id, points_awarded, feedback, ai_draft_points, ai_draft_feedback, ai_draft_needs_review)
             VALUES ($1, $2, $3, $4, NULL, '', false)
             ON CONFLICT (submission_id, question_id)
             DO UPDATE SET points_awarded = $3, feedback = $4,
                           ai_draft_points = NULL, ai_draft_feedback = '', ai_draft_needs_review = false`,
            [submissionId, g.questionId, g.pointsAwarded, g.feedback],
          );
        }
        await client.query(
          `UPDATE learn_homework_answers
              SET ai_draft_points = NULL, ai_draft_feedback = '', ai_draft_needs_review = false
            WHERE submission_id = $1`,
          [submissionId],
        );
        const totalRes = await client.query<{ total: number }>(
          `SELECT coalesce(sum(points_awarded), 0)::int AS total
             FROM learn_homework_answers
            WHERE submission_id = $1`,
          [submissionId],
        );
        const totalScore = totalRes.rows[0]?.total ?? 0;

        await client.query(
          `UPDATE learn_homework_submissions
              SET status = 'corrected',
                  total_score = $2,
                  max_score = $3,
                  overall_feedback = $4,
                  graded_at = now(),
                  graded_by = $5,
                  ai_draft_total_score = NULL,
                  ai_draft_overall_feedback = '',
                  ai_draft_provider = NULL,
                  ai_draft_model = NULL,
                  ai_draft_graded_at = NULL,
                  ai_draft_needs_review = false
            WHERE id = $1`,
          [submissionId, totalScore, maxScore, input.overallFeedback, ownerId],
        );
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GRADE] Grading submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_GRADE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return abortOutcome;
  }
  const loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  if (loaded.outcome !== "found") {
    throw new Error(`Graded submission ${submissionId} could not be read back`);
  }
  return {
    outcome: "graded",
    submission: loaded.submission,
    studentId: studentId,
    homeworkTitle: homeworkTitle,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/appeal
// ===========================================================================
export type AppealHomeworkResult =
  | {
      outcome: "appealed";
      submission: LearnHomeworkSubmissionDetailView;
      ownerId: string;
      homeworkTitle: string;
      studentUsername: string;
    }
  | { outcome: "not_found" }
  | { outcome: "not_corrected" }
  | { outcome: "already_appealed" };

export const appealHomeworkSubmission = async (
  userId: string,
  classId: string,
  homeworkId: string,
  message: string,
): Promise<AppealHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; owner_id: string; username: string }>(
      `SELECT m.role, c.owner_id, u.username
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN users u ON u.id = m.user_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined || memberRow.role === "owner") {
    return { outcome: "not_found" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let submissionId = "";
  let homeworkTitle = "";
  let abortOutcome: "not_found" | "not_corrected" | "already_appealed" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      id: string;
      status: LearnHomeworkSubmissionStatus;
      appealed_at: Date | null;
      homework_title: string;
    }>(
      `SELECT s.id, s.status, s.appealed_at, h.title AS homework_title
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3
        FOR UPDATE OF s`,
      [homeworkId, classId, userId],
    );
    const subRow = locked.rows[0];
    if (subRow === undefined) {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else if (subRow.appealed_at !== null || subRow.status === "appealed" || subRow.status === "resolved") {
      abortOutcome = "already_appealed";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "corrected") {
      abortOutcome = "not_corrected";
      await client.query("ROLLBACK");
    } else {
      submissionId = subRow.id;
      homeworkTitle = subRow.homework_title;
      await client.query(
        `UPDATE learn_homework_submissions
            SET status = 'appealed', appeal_message = $2, appealed_at = now()
          WHERE id = $1`,
        [subRow.id, message],
      );
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL] Appealing homework ${homeworkId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_APPEAL] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  const loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  if (loaded.outcome !== "found") {
    throw new Error(`Appealed submission ${submissionId} could not be read back`);
  }
  return {
    outcome: "appealed",
    submission: loaded.submission,
    ownerId: memberRow.owner_id,
    homeworkTitle: homeworkTitle,
    studentUsername: memberRow.username,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/resolve-appeal
// ===========================================================================
export type ResolveAppealResult =
  | { outcome: "resolved"; submission: LearnHomeworkSubmissionDetailView; studentId: string; homeworkTitle: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "submission_not_found" }
  | { outcome: "not_appealed" }
  | { outcome: "invalid_grade"; message: string };

export const resolveHomeworkAppeal = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  input: {
    resolutionNote: string;
    grades?: { questionId: string; pointsAwarded: number; feedback: string }[] | undefined;
    overallFeedback?: string | undefined;
  },
): Promise<ResolveAppealResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RESOLVE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_RESOLVE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let studentId = "";
  let homeworkTitle = "";
  let abortOutcome:
    | { outcome: "submission_not_found" }
    | { outcome: "not_appealed" }
    | { outcome: "invalid_grade"; message: string }
    | null = null;

  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      student_id: string;
      status: LearnHomeworkSubmissionStatus;
      overall_feedback: string;
      homework_title: string;
    }>(
      `SELECT s.student_id, s.status, s.overall_feedback, h.title AS homework_title
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.id = $1 AND s.homework_id = $2 AND h.class_id = $3
        FOR UPDATE OF s`,
      [submissionId, homeworkId, classId],
    );
    const subRow = locked.rows[0];
    if (subRow === undefined) {
      abortOutcome = { outcome: "submission_not_found" };
      await client.query("ROLLBACK");
    } else if (subRow.status !== "appealed") {
      abortOutcome = { outcome: "not_appealed" };
      await client.query("ROLLBACK");
    } else {
      studentId = subRow.student_id;
      homeworkTitle = subRow.homework_title;

      const questionsRes = await client.query<{ id: string; points: number }>(
        `SELECT id, points FROM learn_homework_questions WHERE homework_id = $1`,
        [homeworkId],
      );
      const maxByQuestion = new Map<string, number>();
      let maxScore = 0;
      for (const q of questionsRes.rows) {
        maxByQuestion.set(q.id, q.points);
        maxScore = maxScore + q.points;
      }

      if (input.grades !== undefined) {
        for (const g of input.grades) {
          const qMax = maxByQuestion.get(g.questionId);
          if (qMax === undefined) {
            abortOutcome = { outcome: "invalid_grade", message: "One of the graded questions doesn't belong to this homework." };
            break;
          }
          if (g.pointsAwarded > qMax) {
            abortOutcome = {
              outcome: "invalid_grade",
              message: `Points awarded (${g.pointsAwarded}) can't exceed the question's max points (${qMax}).`,
            };
            break;
          }
        }
      }

      if (abortOutcome !== null) {
        await client.query("ROLLBACK");
      } else {
        if (input.grades !== undefined) {
          for (const g of input.grades) {
            await client.query(
              `INSERT INTO learn_homework_answers (submission_id, question_id, points_awarded, feedback)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (submission_id, question_id)
               DO UPDATE SET points_awarded = $3, feedback = $4`,
              [submissionId, g.questionId, g.pointsAwarded, g.feedback],
            );
          }
        }
        const totalRes = await client.query<{ total: number }>(
          `SELECT coalesce(sum(points_awarded), 0)::int AS total
             FROM learn_homework_answers
            WHERE submission_id = $1`,
          [submissionId],
        );
        const totalScore = totalRes.rows[0]?.total ?? 0;
        const nextOverallFeedback =
          input.overallFeedback !== undefined ? input.overallFeedback : subRow.overall_feedback;

        await client.query(
          `UPDATE learn_homework_submissions
              SET status = 'resolved',
                  total_score = $2,
                  max_score = $3,
                  overall_feedback = $4,
                  resolution_note = $5,
                  resolved_at = now(),
                  resolved_by = $6
            WHERE id = $1`,
          [submissionId, totalScore, maxScore, nextOverallFeedback, input.resolutionNote, ownerId],
        );
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RESOLVE] Resolving appeal on submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_RESOLVE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return abortOutcome;
  }
  const loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  if (loaded.outcome !== "found") {
    throw new Error(`Resolved submission ${submissionId} could not be read back`);
  }
  return {
    outcome: "resolved",
    submission: loaded.submission,
    studentId: studentId,
    homeworkTitle: homeworkTitle,
  };
};
