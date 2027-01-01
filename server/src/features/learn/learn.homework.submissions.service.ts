// src/features/learn/learn.homework.submissions.service.ts
//
// Learn, phase 4: taking homework (server-side timer, draft saving, file uploads,
// manual and automatic submission), manual grading, and one-per-submission appeals.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_ENABLED, CLOUDINARY_FOLDER } from "../../config/env.ts";
import { inspectHomeworkUpload } from "./learn.homework.files.ts";
import { runHomeworkAutoSubmitSweep } from "./learn.homework.service.ts";
import {
  LEARN_FILE_NAME_MAX_LENGTH,
  LEARN_HOMEWORK_ANSWER_FILES_MAX,
  LEARN_HOMEWORK_FILE_SUBFOLDER,
} from "./learn.types.ts";
import type {
  LearnAiProvider,
  LearnClassRole,
  LearnHomeworkAiDraftSummaryView,
  LearnHomeworkAnswerAiDraftView,
  LearnHomeworkAnswerFileView,
  LearnHomeworkAnswerView,
  LearnHomeworkAppealDecision,
  LearnHomeworkAppealView,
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
  | { outcome: "started"; submission: LearnHomeworkSubmissionDetailView; ownerId: string }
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
  let classOwnerId = "";
  let abortOutcome: "not_found" | "closed" | null = null;
  try {
    await client.query("BEGIN");
    const hwRes = await client.query<{
      status: string;
      due_at: Date | null;
      closes_at: Date | null;
      time_limit_minutes: number | null;
      max_score: number;
      owner_id: string;
    }>(
      `SELECT h.status, h.due_at, h.closes_at, h.time_limit_minutes, c.owner_id,
              (SELECT coalesce(sum(q.points), 0)::double precision FROM learn_homework_questions q WHERE q.homework_id = h.id) AS max_score
         FROM learn_homeworks h
         JOIN learn_classes c ON c.id = h.class_id
        WHERE h.id = $1 AND h.class_id = $2`,
      [homeworkId, classId],
    );
    const hwRow = hwRes.rows[0];
    if (hwRow === undefined || hwRow.status !== "published") {
      abortOutcome = "not_found";
      await client.query("ROLLBACK");
    } else {
      classOwnerId = hwRow.owner_id;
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
  let loaded;
  try {
    loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_START] Reading back submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return { outcome: "started", submission: loaded.submission, ownerId: classOwnerId };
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

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortOutcome: "not_started" | "already_submitted" | "auto_submitted" | null = null;
  let row: {
    question_id: string;
    selected_option_indices: number[] | null;
    answer_text: string | null;
    updated_at: Date;
  } | null = null;

  try {
    await client.query("BEGIN");
    const subRes = await client.query<{ id: string; status: LearnHomeworkSubmissionStatus; expires_at: Date | null }>(
      `SELECT s.id, s.status, s.expires_at
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3
        FOR UPDATE OF s`,
      [homeworkId, classId, userId],
    );
    const subRow = subRes.rows[0];
    if (subRow === undefined) {
      abortOutcome = "not_started";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "pending") {
      abortOutcome = "already_submitted";
      await client.query("ROLLBACK");
    } else if (subRow.expires_at !== null && subRow.expires_at.getTime() <= Date.now()) {
      abortOutcome = "auto_submitted";
      await client.query("ROLLBACK");
    } else {
      const saved = await client.query<{
        question_id: string;
        selected_option_indices: number[] | null;
        answer_text: string | null;
        updated_at: Date;
      }>(
        `INSERT INTO learn_homework_answers (submission_id, question_id, selected_option_indices, answer_text, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (submission_id, question_id)
         DO UPDATE SET selected_option_indices = $3, answer_text = $4, updated_at = now()
         RETURNING question_id, selected_option_indices, answer_text, updated_at`,
        [subRow.id, questionId, selectedIndices, answerText],
      );
      row = saved.rows[0] ?? null;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_ANSWER] Saving answer for question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_ANSWER] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome === "auto_submitted") {
    try {
      await runHomeworkAutoSubmitSweep();
    } catch (sweepErr) {
      process.stderr.write(`[LEARN_HW_ANSWER] Auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
    }
    return { outcome: "auto_submitted" };
  }
  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  if (row === null) {
    throw new Error("Saving answer returned no row");
  }
  return {
    outcome: "saved",
    answer: {
      questionId: row.question_id,
      selectedOptionIndices: row.selected_option_indices,
      answerText: row.answer_text,
      files: [],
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
  | { outcome: "too_many_files"; maxFiles: number }
  | { outcome: "unsupported_file" }
  | { outcome: "code_file_too_large" }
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
    qRes = await pool.query<{ kind: LearnHomeworkQuestionKind; max_files: number }>(
      `SELECT kind, max_files FROM learn_homework_questions WHERE id = $1 AND homework_id = $2`,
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
  const maxFiles = Math.max(1, Math.min(LEARN_HOMEWORK_ANSWER_FILES_MAX, qRow.max_files));

  // Pre-check file count before pushing to Cloudinary so we fail fast on limit.
  try {
    const countRes = await pool.query<{ cnt: number }>(
      `SELECT count(f.id)::int AS cnt
         FROM learn_homework_answer_files f
         JOIN learn_homework_answers a ON a.id = f.answer_id
        WHERE a.submission_id = $1 AND a.question_id = $2`,
      [subRow.id, questionId],
    );
    if ((countRes.rows[0]?.cnt ?? 0) >= maxFiles) {
      return { outcome: "too_many_files", maxFiles };
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE] Counting files for question ${questionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let displayName = file.originalName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (displayName === "") {
    displayName = "submission";
  }
  displayName = displayName.slice(0, LEARN_FILE_NAME_MAX_LENGTH);

  let inspected;
  try {
    inspected = await inspectHomeworkUpload(file.buffer, displayName, {
      allowImages: true,
      logTag: "LEARN_HW_FILE",
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_FILE] Inspecting answer file ${JSON.stringify(displayName)} for question ${questionId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (inspected.outcome !== "ok") {
    return { outcome: inspected.outcome };
  }
  const { mimeType, extractedText } = inspected;
  if (!CLOUDINARY_ENABLED) {
    return { outcome: "storage_unavailable" };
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
  let abortOutcome: "already_submitted" | "auto_submitted" | "too_many_files" | null = null;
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
      const upserted = await client.query<{ id: string; updated_at: Date }>(
        `INSERT INTO learn_homework_answers (submission_id, question_id, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (submission_id, question_id)
         DO UPDATE SET updated_at = now()
         RETURNING id, updated_at`,
        [subRow.id, questionId],
      );
      const answerRow = upserted.rows[0];
      if (answerRow === undefined) {
        throw new Error("Upserting answer row returned no row");
      }
      const lockedCountRes = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM learn_homework_answer_files WHERE answer_id = $1`,
        [answerRow.id],
      );
      if ((lockedCountRes.rows[0]?.cnt ?? 0) >= maxFiles) {
        abortOutcome = "too_many_files";
        await client.query("ROLLBACK");
      } else {
        await client.query(
          `INSERT INTO learn_homework_answer_files
             (answer_id, file_public_id, file_name, file_size_bytes, file_mime_type, extracted_text)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [answerRow.id, uploaded.public_id, displayName, file.buffer.length, mimeType, extractedText],
        );
        const filesRes = await client.query<{
          id: string;
          file_name: string;
          file_size_bytes: string;
          file_mime_type: string;
          created_at: Date;
        }>(
          `SELECT id, file_name, file_size_bytes, file_mime_type, created_at
             FROM learn_homework_answer_files
            WHERE answer_id = $1
            ORDER BY created_at ASC, id ASC`,
          [answerRow.id],
        );
        const files: LearnHomeworkAnswerFileView[] = filesRes.rows.map((f) => ({
          id: f.id,
          fileName: f.file_name,
          fileSizeBytes: Number(f.file_size_bytes),
          fileMimeType: f.file_mime_type,
          createdAt: f.created_at.toISOString(),
        }));
        savedAnswer = {
          questionId: questionId,
          selectedOptionIndices: null,
          answerText: null,
          files: files,
          pointsAwarded: null,
          feedback: "",
          aiDraft: null,
          updatedAt: answerRow.updated_at.toISOString(),
        };
        await client.query("COMMIT");
      }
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
    if (abortOutcome === "too_many_files") {
      return { outcome: "too_many_files", maxFiles };
    }
    return { outcome: abortOutcome };
  }
  if (savedAnswer === null) {
    throw new Error("File answer save succeeded with no row");
  }
  return { outcome: "saved", answer: savedAnswer };
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId/files/:fileId
// ===========================================================================
export type DeleteHomeworkAnswerFileResult =
  | { outcome: "deleted"; answer: LearnHomeworkAnswerView }
  | { outcome: "not_found" }
  | { outcome: "not_started" }
  | { outcome: "already_submitted" }
  | { outcome: "auto_submitted" }
  | { outcome: "file_not_found" };

export const deleteHomeworkAnswerFile = async (
  userId: string,
  classId: string,
  homeworkId: string,
  questionId: string,
  fileId: string,
): Promise<DeleteHomeworkAnswerFileResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE_DEL] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_FILE_DEL] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortOutcome: "not_started" | "already_submitted" | "auto_submitted" | "file_not_found" | null = null;
  let updatedAnswer: LearnHomeworkAnswerView | null = null;
  try {
    await client.query("BEGIN");
    const subRes = await client.query<{ id: string; status: LearnHomeworkSubmissionStatus; expires_at: Date | null }>(
      `SELECT s.id, s.status, s.expires_at
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.homework_id = $1 AND h.class_id = $2 AND s.student_id = $3
        FOR UPDATE OF s`,
      [homeworkId, classId, userId],
    );
    const subRow = subRes.rows[0];
    if (subRow === undefined) {
      abortOutcome = "not_started";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "pending") {
      abortOutcome = "already_submitted";
      await client.query("ROLLBACK");
    } else if (subRow.expires_at !== null && subRow.expires_at.getTime() <= Date.now()) {
      abortOutcome = "auto_submitted";
      await client.query("ROLLBACK");
    } else {
      const answerRes = await client.query<{ id: string }>(
        `SELECT id FROM learn_homework_answers WHERE submission_id = $1 AND question_id = $2`,
        [subRow.id, questionId],
      );
      const answerRow = answerRes.rows[0];
      if (answerRow === undefined) {
        abortOutcome = "file_not_found";
        await client.query("ROLLBACK");
      } else {
        const deleted = await client.query<{ id: string }>(
          `DELETE FROM learn_homework_answer_files WHERE id = $1 AND answer_id = $2 RETURNING id`,
          [fileId, answerRow.id],
        );
        if (deleted.rows[0] === undefined) {
          abortOutcome = "file_not_found";
          await client.query("ROLLBACK");
        } else {
          const touched = await client.query<{ updated_at: Date }>(
            `UPDATE learn_homework_answers SET updated_at = now() WHERE id = $1 RETURNING updated_at`,
            [answerRow.id],
          );
          const remainingRes = await client.query<{
            id: string;
            file_name: string;
            file_size_bytes: string;
            file_mime_type: string;
            created_at: Date;
          }>(
            `SELECT id, file_name, file_size_bytes, file_mime_type, created_at
               FROM learn_homework_answer_files
              WHERE answer_id = $1
              ORDER BY created_at ASC, id ASC`,
            [answerRow.id],
          );
          updatedAnswer = {
            questionId: questionId,
            selectedOptionIndices: null,
            answerText: null,
            files: remainingRes.rows.map((f) => ({
              id: f.id,
              fileName: f.file_name,
              fileSizeBytes: Number(f.file_size_bytes),
              fileMimeType: f.file_mime_type,
              createdAt: f.created_at.toISOString(),
            })),
            pointsAwarded: null,
            feedback: "",
            aiDraft: null,
            updatedAt: (touched.rows[0]?.updated_at ?? new Date()).toISOString(),
          };
          await client.query("COMMIT");
        }
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_FILE_DEL] Deleting file ${fileId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_FILE_DEL] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    if (abortOutcome === "auto_submitted") {
      try {
        await runHomeworkAutoSubmitSweep();
      } catch (sweepErr) {
        process.stderr.write(`[LEARN_HW_FILE_DEL] Auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
      }
    }
    return { outcome: abortOutcome };
  }
  if (updatedAnswer === null) {
    throw new Error("Delete answer file succeeded with no answer");
  }
  return { outcome: "deleted", answer: updatedAnswer };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/submit
// ===========================================================================
export type SubmitHomeworkResult =
  | { outcome: "submitted"; submission: LearnHomeworkSubmissionDetailView; ownerId: string }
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
  let ownerId = "";
  let abortOutcome: "not_started" | "already_submitted" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      id: string;
      status: LearnHomeworkSubmissionStatus;
      expires_at: Date | null;
      due_at: Date | null;
      owner_id: string;
    }>(
      `SELECT s.id, s.status, s.expires_at, h.due_at, c.owner_id
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
         JOIN learn_classes c ON c.id = h.class_id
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
      ownerId = subRow.owner_id;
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
        `SELECT id, points::double precision AS points, correct_option_indices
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
  let loaded;
  try {
    loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUBMIT] Reading back submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return { outcome: "submitted", submission: loaded.submission, ownerId: ownerId };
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
      homework_title: string;
      has_marking_scheme: boolean;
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
      released_at: Date | null;
      can_appeal: boolean;
      appeal_regrade_pending: boolean;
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
      `SELECT s.id, s.homework_id, h.title AS homework_title,
              (
                EXISTS (SELECT 1 FROM learn_homework_reference_files rf WHERE rf.homework_id = h.id AND rf.extracted_text <> '')
                OR btrim(h.grading_notes) <> ''
                OR EXISTS (
                  SELECT 1 FROM learn_homework_rubrics r
                  JOIN learn_homework_questions q ON q.id = r.question_id
                  WHERE q.homework_id = h.id AND (btrim(r.model_answer) <> '' OR btrim(r.grading_criteria) <> '')
                )
              ) AS has_marking_scheme,
              s.student_id, s.status, s.started_at, s.expires_at,
              s.submitted_at, s.auto_submitted, s.is_late, s.late_seconds,
              s.total_score::double precision AS total_score,
              s.max_score::double precision AS max_score, s.overall_feedback, s.graded_at, s.released_at,
              s.can_appeal, s.appeal_regrade_pending,
              s.appeal_message, s.appealed_at,
              s.resolution_note, s.resolved_at,
              s.ai_draft_total_score::double precision AS ai_draft_total_score, s.ai_draft_overall_feedback, s.ai_draft_provider,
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
  let answerFilesRes;
  let appealsRes;
  try {
    questionsRes = await pool.query<{
      id: string;
      position: number;
      kind: LearnHomeworkQuestionKind;
      prompt: string;
      points: number;
      options: string[] | null;
      allow_multiple: boolean;
      max_files: number;
      correct_option_indices: number[] | null;
      model_answer: string | null;
      grading_criteria: string | null;
    }>(
      `SELECT q.id, q.position, q.kind, q.prompt, q.points::double precision AS points, q.options, q.allow_multiple,
              q.max_files, q.correct_option_indices, r.model_answer, r.grading_criteria
         FROM learn_homework_questions q
         LEFT JOIN learn_homework_rubrics r ON r.question_id = q.id
        WHERE q.homework_id = $1
        ORDER BY q.position ASC`,
      [homeworkId],
    );
    answersRes = await pool.query<{
      id: string;
      question_id: string;
      selected_option_indices: number[] | null;
      answer_text: string | null;
      points_awarded: number | null;
      feedback: string;
      ai_draft_points: number | null;
      ai_draft_feedback: string;
      ai_draft_needs_review: boolean;
      updated_at: Date;
    }>(
      `SELECT id, question_id, selected_option_indices, answer_text,
              points_awarded::double precision AS points_awarded, feedback,
              ai_draft_points::double precision AS ai_draft_points, ai_draft_feedback, ai_draft_needs_review, updated_at
         FROM learn_homework_answers
        WHERE submission_id = $1`,
      [subRow.id],
    );
    answerFilesRes = await pool.query<{
      id: string;
      answer_id: string;
      file_name: string;
      file_size_bytes: string;
      file_mime_type: string;
      created_at: Date;
    }>(
      `SELECT f.id, f.answer_id, f.file_name, f.file_size_bytes, f.file_mime_type, f.created_at
         FROM learn_homework_answer_files f
         JOIN learn_homework_answers a ON a.id = f.answer_id
        WHERE a.submission_id = $1
        ORDER BY f.created_at ASC, f.id ASC`,
      [subRow.id],
    );
    appealsRes = await pool.query<{
      id: string;
      round_number: number;
      student_message: string;
      previous_score: number | null;
      new_score: number | null;
      decision: LearnHomeworkAppealDecision;
      teacher_comment: string;
      allow_reappeal: boolean | null;
      decided_at: Date | null;
      created_at: Date;
    }>(
      `SELECT id, round_number, student_message,
              previous_score::double precision AS previous_score,
              new_score::double precision AS new_score,
              decision, teacher_comment, allow_reappeal, decided_at, created_at
         FROM learn_homework_appeals
        WHERE submission_id = $1
        ORDER BY round_number DESC, created_at DESC`,
      [subRow.id],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SUB_GET] Reading answers of submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const showGrade = isOwner || subRow.status === "released" || subRow.status === "appealed";
  const showModelAnswers = isOwner || (showGrade && subRow.show_model_answers_after_grading);
  const visibleStatus: LearnHomeworkSubmissionStatus =
    !isOwner && subRow.status === "graded" ? "submitted" : subRow.status;

  const questions: LearnHomeworkQuestionView[] = [];
  for (const q of questionsRes.rows) {
    let gradingCriteria: string | null = null;
    if (isOwner) {
      if (q.kind === "mcq") {
        gradingCriteria = "";
      } else {
        gradingCriteria = q.grading_criteria ?? "";
      }
    }
    questions.push({
      id: q.id,
      position: q.position,
      kind: q.kind,
      prompt: q.prompt,
      points: q.points,
      options: q.options,
      allowMultiple: q.allow_multiple,
      maxFiles: q.max_files,
      correctOptionIndices: showGrade ? q.correct_option_indices : null,
      modelAnswer: showModelAnswers ? (q.model_answer ?? "") : null,
      gradingCriteria: gradingCriteria,
    });
  }

  const filesByAnswerId = new Map<string, LearnHomeworkAnswerFileView[]>();
  for (const f of answerFilesRes.rows) {
    const list = filesByAnswerId.get(f.answer_id) ?? [];
    list.push({
      id: f.id,
      fileName: f.file_name,
      fileSizeBytes: Number(f.file_size_bytes),
      fileMimeType: f.file_mime_type,
      createdAt: f.created_at.toISOString(),
    });
    filesByAnswerId.set(f.answer_id, list);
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
      files: filesByAnswerId.get(a.id) ?? [],
      pointsAwarded: showGrade ? a.points_awarded : null,
      feedback: showGrade ? a.feedback : "",
      aiDraft: answerAiDraft,
      updatedAt: a.updated_at.toISOString(),
    });
  }

  const studentSnippet = {
    id: subRow.student_id,
    username: subRow.username,
    displayName: subRow.display_name,
    profileImage: subRow.avatar_url,
  };
  const appeals: LearnHomeworkAppealView[] = [];
  for (const ap of appealsRes.rows) {
    appeals.push({
      id: ap.id,
      submissionId: subRow.id,
      homeworkId: subRow.homework_id,
      homeworkTitle: subRow.homework_title,
      student: studentSnippet,
      roundNumber: ap.round_number,
      studentMessage: ap.student_message,
      previousScore: ap.previous_score,
      newScore: ap.new_score,
      maxScore: subRow.max_score,
      decision: ap.decision,
      teacherComment: ap.teacher_comment,
      allowReappeal: ap.allow_reappeal,
      submissionStatus: visibleStatus,
      canAppealNow: subRow.status === "released" && subRow.can_appeal,
      decidedAt: ap.decided_at === null ? null : ap.decided_at.toISOString(),
      createdAt: ap.created_at.toISOString(),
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
      homeworkTitle: subRow.homework_title,
      hasMarkingScheme: isOwner ? subRow.has_marking_scheme : false,
      student: studentSnippet,
      status: visibleStatus,
      startedAt: subRow.started_at.toISOString(),
      expiresAt: subRow.expires_at === null ? null : subRow.expires_at.toISOString(),
      submittedAt: subRow.submitted_at === null ? null : subRow.submitted_at.toISOString(),
      autoSubmitted: subRow.auto_submitted,
      isLate: subRow.is_late,
      lateSeconds: subRow.late_seconds,
      totalScore: showGrade ? subRow.total_score : null,
      maxScore: subRow.max_score,
      overallFeedback: showGrade ? subRow.overall_feedback : "",
      gradedAt: showGrade && subRow.graded_at !== null ? subRow.graded_at.toISOString() : null,
      releasedAt: showGrade && subRow.released_at !== null ? subRow.released_at.toISOString() : null,
      canAppeal: subRow.can_appeal,
      appealRegradePending: subRow.appeal_regrade_pending,
      appealMessage: subRow.appeal_message,
      appealedAt: subRow.appealed_at === null ? null : subRow.appealed_at.toISOString(),
      resolutionNote: subRow.resolution_note,
      resolvedAt: subRow.resolved_at === null ? null : subRow.resolved_at.toISOString(),
      latestAppealMessage: appeals[0]?.studentMessage ?? subRow.appeal_message,
      latestTeacherComment: appeals[0]?.teacherComment || subRow.resolution_note,
      aiDraft: subAiDraft,
      appeals: appeals,
      answers: answers,
    },
  };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/answers/:questionId/files/:fileId
// ===========================================================================
export const readHomeworkAnswerFile = async (
  userId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  questionId: string,
  fileId: string,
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
      `SELECT f.file_public_id, f.file_name, f.file_mime_type
         FROM learn_homework_answer_files f
         JOIN learn_homework_answers a ON a.id = f.answer_id
         JOIN learn_homework_submissions s ON s.id = a.submission_id
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE a.submission_id = $1 AND a.question_id = $2
          AND s.homework_id = $3 AND h.class_id = $4
          AND f.id = $5
          AND ($6::boolean = true OR s.student_id = $7)`,
      [submissionId, questionId, homeworkId, classId, fileId, isOwner, userId],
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
    } else if (subRow.status !== "submitted" && subRow.status !== "graded") {
      abortOutcome = { outcome: "not_gradable" };
      await client.query("ROLLBACK");
    } else {
      studentId = subRow.student_id;
      homeworkTitle = subRow.homework_title;

      const questionsRes = await client.query<{ id: string; points: number }>(
        `SELECT id, points::double precision AS points FROM learn_homework_questions WHERE homework_id = $1`,
        [homeworkId],
      );
      const maxByQuestion = new Map<string, number>();
      let maxScoreHundredths = 0;
      for (const q of questionsRes.rows) {
        maxByQuestion.set(q.id, q.points);
        maxScoreHundredths = maxScoreHundredths + Math.round(q.points * 100);
      }
      const maxScore = maxScoreHundredths / 100;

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
          `SELECT coalesce(sum(points_awarded), 0)::double precision AS total
             FROM learn_homework_answers
            WHERE submission_id = $1`,
          [submissionId],
        );
        const totalScore = totalRes.rows[0]?.total ?? 0;

        await client.query(
          `UPDATE learn_homework_submissions
              SET status = 'graded',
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
  let loaded;
  try {
    loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GRADE] Reading back graded submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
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
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/release
// Teacher releases a graded mark so the student can see it (with canAppeal choice).
// ===========================================================================
export type ReleaseHomeworkSubmissionResult =
  | { outcome: "released"; submission: LearnHomeworkSubmissionDetailView; studentId: string; homeworkTitle: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "submission_not_found" }
  | { outcome: "not_graded" };

export const releaseHomeworkSubmission = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  canAppeal: boolean,
): Promise<ReleaseHomeworkSubmissionResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RELEASE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_RELEASE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let studentId = "";
  let homeworkTitle = "";
  let abortOutcome: "submission_not_found" | "not_graded" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      student_id: string;
      status: LearnHomeworkSubmissionStatus;
      total_score: number | null;
      homework_title: string;
    }>(
      `SELECT s.student_id, s.status, s.total_score::double precision AS total_score, h.title AS homework_title
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.id = $1 AND s.homework_id = $2 AND h.class_id = $3
        FOR UPDATE OF s`,
      [submissionId, homeworkId, classId],
    );
    const subRow = locked.rows[0];
    if (subRow === undefined) {
      abortOutcome = "submission_not_found";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "graded") {
      abortOutcome = "not_graded";
      await client.query("ROLLBACK");
    } else {
      studentId = subRow.student_id;
      homeworkTitle = subRow.homework_title;
      await client.query(
        `UPDATE learn_homework_submissions
            SET status = 'released',
                released_at = now(),
                released_by = $2,
                can_appeal = $3,
                appeal_regrade_pending = false
          WHERE id = $1`,
        [submissionId, ownerId, canAppeal],
      );
      // If this release completes an approved appeal re-grade, stamp new_score & allow_reappeal on that appeal record.
      await client.query(
        `UPDATE learn_homework_appeals
            SET new_score = $2,
                allow_reappeal = $3
          WHERE id = (
            SELECT id FROM learn_homework_appeals
             WHERE submission_id = $1 AND decision = 'approved' AND new_score IS NULL
             ORDER BY round_number DESC
             LIMIT 1
          )`,
        [submissionId, subRow.total_score, canAppeal],
      );
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RELEASE] Releasing submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_RELEASE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  let loaded;
  try {
    loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RELEASE] Reading back released submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (loaded.outcome !== "found") {
    throw new Error(`Released submission ${submissionId} could not be read back`);
  }
  return {
    outcome: "released",
    submission: loaded.submission,
    studentId: studentId,
    homeworkTitle: homeworkTitle,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/release-all (and per-homework)
// Releases all `graded` submissions in the class (or one homework).
// ===========================================================================
export type ReleaseAllGradesResult =
  | {
      outcome: "released";
      releasedCount: number;
      releasedItems: {
        studentId: string;
        homeworkId: string;
        homeworkTitle: string;
        totalScore: number;
        maxScore: number;
      }[];
    }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const releaseAllHomeworkGrades = async (
  ownerId: string,
  classId: string,
  homeworkId: string | null,
  canAppeal: boolean,
): Promise<ReleaseAllGradesResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RELEASE_ALL] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_RELEASE_ALL] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const releasedItems: {
    studentId: string;
    homeworkId: string;
    homeworkTitle: string;
    totalScore: number;
    maxScore: number;
  }[] = [];

  try {
    await client.query("BEGIN");
    const subsRes = await client.query<{
      id: string;
      student_id: string;
      homework_id: string;
      homework_title: string;
      total_score: number | null;
      max_score: number;
    }>(
      `SELECT s.id, s.student_id, s.homework_id, h.title AS homework_title,
              s.total_score::double precision AS total_score, s.max_score::double precision AS max_score
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE h.class_id = $1
          AND s.status = 'graded'
          AND ($2::uuid IS NULL OR s.homework_id = $2)
        FOR UPDATE OF s`,
      [classId, homeworkId],
    );
    for (const row of subsRes.rows) {
      await client.query(
        `UPDATE learn_homework_submissions
            SET status = 'released',
                released_at = now(),
                released_by = $2,
                can_appeal = $3,
                appeal_regrade_pending = false
          WHERE id = $1`,
        [row.id, ownerId, canAppeal],
      );
      await client.query(
        `UPDATE learn_homework_appeals
            SET new_score = $2,
                allow_reappeal = $3
          WHERE id = (
            SELECT id FROM learn_homework_appeals
             WHERE submission_id = $1 AND decision = 'approved' AND new_score IS NULL
             ORDER BY round_number DESC
             LIMIT 1
          )`,
        [row.id, row.total_score, canAppeal],
      );
      releasedItems.push({
        studentId: row.student_id,
        homeworkId: row.homework_id,
        homeworkTitle: row.homework_title,
        totalScore: row.total_score ?? 0,
        maxScore: row.max_score,
      });
    }
    await client.query("COMMIT");
  } catch (err) {
    process.stderr.write(`[LEARN_HW_RELEASE_ALL] Releasing graded work in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_RELEASE_ALL] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  return {
    outcome: "released",
    releasedCount: releasedItems.length,
    releasedItems: releasedItems,
  };
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-access
// Teacher toggles whether a released submission can be appealed / re-appealed.
// ===========================================================================
export type SetAppealAccessResult =
  | { outcome: "updated"; submission: LearnHomeworkSubmissionDetailView }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "submission_not_found" }
  | { outcome: "not_released" };

export const setHomeworkSubmissionAppealAccess = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  canAppeal: boolean,
): Promise<SetAppealAccessResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_ACCESS] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let updated;
  try {
    updated = await pool.query<{ status: LearnHomeworkSubmissionStatus }>(
      `SELECT s.status
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
        WHERE s.id = $1 AND s.homework_id = $2 AND h.class_id = $3`,
      [submissionId, homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_ACCESS] Checking submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "submission_not_found" };
  }
  if (row.status !== "released") {
    return { outcome: "not_released" };
  }

  let updateRes;
  try {
    updateRes = await pool.query(
      `UPDATE learn_homework_submissions SET can_appeal = $2 WHERE id = $1 AND status = 'released'`,
      [submissionId, canAppeal],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_ACCESS] Updating can_appeal on ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((updateRes.rowCount ?? 0) === 0) {
    return { outcome: "not_released" };
  }

  let loaded;
  try {
    loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_ACCESS] Reading back submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return { outcome: "updated", submission: loaded.submission };
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/appeal-access (and per-homework)
// Teacher toggles appeal access for all released submissions at once.
// ===========================================================================
export type SetAllAppealAccessResult =
  | {
      outcome: "updated";
      updatedCount: number;
      affectedItems: { studentId: string; homeworkId: string }[];
    }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const setAllHomeworkAppealAccess = async (
  ownerId: string,
  classId: string,
  homeworkId: string | null,
  canAppeal: boolean,
): Promise<SetAllAppealAccessResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_ACCESS_ALL] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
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

  let updated;
  try {
    updated = await pool.query<{ student_id: string; homework_id: string }>(
      `UPDATE learn_homework_submissions s
          SET can_appeal = $3
         FROM learn_homeworks h
        WHERE s.homework_id = h.id
          AND h.class_id = $1
          AND s.status = 'released'
          AND ($2::uuid IS NULL OR s.homework_id = $2)
          AND s.can_appeal <> $3
        RETURNING s.student_id, s.homework_id`,
      [classId, homeworkId, canAppeal],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_APPEAL_ACCESS_ALL] Bulk updating can_appeal in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const affectedItems: { studentId: string; homeworkId: string }[] = [];
  for (const row of updated.rows) {
    affectedItems.push({ studentId: row.student_id, homeworkId: row.homework_id });
  }
  return {
    outcome: "updated",
    updatedCount: affectedItems.length,
    affectedItems: affectedItems,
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
  | { outcome: "not_released" }
  | { outcome: "appeals_closed" }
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
  let abortOutcome: "not_found" | "not_released" | "appeals_closed" | "already_appealed" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      id: string;
      status: LearnHomeworkSubmissionStatus;
      can_appeal: boolean;
      total_score: number | null;
      homework_title: string;
    }>(
      `SELECT s.id, s.status, s.can_appeal, s.total_score::double precision AS total_score, h.title AS homework_title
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
    } else if (subRow.status === "appealed") {
      abortOutcome = "already_appealed";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "released") {
      abortOutcome = "not_released";
      await client.query("ROLLBACK");
    } else if (!subRow.can_appeal) {
      abortOutcome = "appeals_closed";
      await client.query("ROLLBACK");
    } else {
      submissionId = subRow.id;
      homeworkTitle = subRow.homework_title;
      const roundRes = await client.query<{ next_round: number }>(
        `SELECT coalesce(max(round_number), 0)::int + 1 AS next_round
           FROM learn_homework_appeals
          WHERE submission_id = $1`,
        [subRow.id],
      );
      const nextRound = roundRes.rows[0]?.next_round ?? 1;
      await client.query(
        `INSERT INTO learn_homework_appeals
           (submission_id, homework_id, student_id, round_number, student_message, previous_score, decision)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')`,
        [subRow.id, homeworkId, userId, nextRound, message, subRow.total_score],
      );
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
  let loaded;
  try {
    loaded = await getHomeworkSubmission(userId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL] Reading back appealed submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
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
// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-decision
// Teacher approves an appeal (-> back to Ungraded) OR rejects it (-> stays Released with allowReappeal).
// ===========================================================================
export type DecideAppealResult =
  | {
      outcome: "decided";
      decision: "approved" | "rejected";
      allowReappeal: boolean;
      submission: LearnHomeworkSubmissionDetailView;
      studentId: string;
      homeworkTitle: string;
    }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "submission_not_found" }
  | { outcome: "not_appealed" };

export const decideHomeworkAppeal = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  submissionId: string,
  input: {
    decision: "approved" | "rejected";
    teacherComment: string;
    allowReappeal: boolean;
  },
): Promise<DecideAppealResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_DECIDE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_APPEAL_DECIDE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let studentId = "";
  let homeworkTitle = "";
  let abortOutcome: "submission_not_found" | "not_appealed" | null = null;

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
      abortOutcome = "submission_not_found";
      await client.query("ROLLBACK");
    } else if (subRow.status !== "appealed") {
      abortOutcome = "not_appealed";
      await client.query("ROLLBACK");
    } else {
      studentId = subRow.student_id;
      homeworkTitle = subRow.homework_title;

      if (input.decision === "approved") {
        await client.query(
          `UPDATE learn_homework_appeals
              SET decision = 'approved',
                  teacher_comment = $2,
                  decided_by = $3,
                  decided_at = now()
            WHERE id = (
              SELECT id FROM learn_homework_appeals
               WHERE submission_id = $1 AND decision = 'pending'
               ORDER BY round_number DESC
               LIMIT 1
            )`,
          [submissionId, input.teacherComment, ownerId],
        );
        // Send back to Ungraded (status = 'submitted') and flag as approved appeal pending re-grade.
        await client.query(
          `UPDATE learn_homework_submissions
              SET status = 'submitted',
                  appeal_regrade_pending = true,
                  resolution_note = $2,
                  ai_draft_total_score = NULL,
                  ai_draft_overall_feedback = '',
                  ai_draft_provider = NULL,
                  ai_draft_model = NULL,
                  ai_draft_graded_at = NULL,
                  ai_draft_needs_review = false
            WHERE id = $1`,
          [submissionId, input.teacherComment || null],
        );
        await client.query(
          `UPDATE learn_homework_answers
              SET ai_draft_points = NULL, ai_draft_feedback = '', ai_draft_needs_review = false
            WHERE submission_id = $1`,
          [submissionId],
        );
      } else {
        await client.query(
          `UPDATE learn_homework_appeals
              SET decision = 'rejected',
                  teacher_comment = $2,
                  allow_reappeal = $3,
                  decided_by = $4,
                  decided_at = now()
            WHERE id = (
              SELECT id FROM learn_homework_appeals
               WHERE submission_id = $1 AND decision = 'pending'
               ORDER BY round_number DESC
               LIMIT 1
            )`,
          [submissionId, input.teacherComment, input.allowReappeal, ownerId],
        );
        await client.query(
          `UPDATE learn_homework_submissions
              SET status = 'released',
                  can_appeal = $2,
                  appeal_regrade_pending = false,
                  resolution_note = $3,
                  resolved_at = now(),
                  resolved_by = $4
            WHERE id = $1`,
          [submissionId, input.allowReappeal, input.teacherComment, ownerId],
        );
      }
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_DECIDE] Deciding appeal on ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_APPEAL_DECIDE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  let loaded;
  try {
    loaded = await getHomeworkSubmission(ownerId, classId, homeworkId, submissionId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_APPEAL_DECIDE] Reading back submission ${submissionId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (loaded.outcome !== "found") {
    throw new Error(`Submission ${submissionId} could not be read back`);
  }
  return {
    outcome: "decided",
    decision: input.decision,
    allowReappeal: input.allowReappeal,
    submission: loaded.submission,
    studentId: studentId,
    homeworkTitle: homeworkTitle,
  };
};
