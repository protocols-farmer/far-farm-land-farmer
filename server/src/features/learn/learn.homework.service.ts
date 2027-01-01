// src/features/learn/learn.homework.service.ts
//
// Learn, phase 4: homework lifecycle inside classes. Owners create drafts (freely
// editable), then publish them (questions become permanently immutable, enforced both
// here and by the database trigger). Also includes the background sweep that
// auto-submits expired pending attempts and auto-scores multiple-choice answers.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import type { UploadApiResponse } from "cloudinary";
import sanitizeHtml from "sanitize-html";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_ENABLED, CLOUDINARY_FOLDER } from "../../config/env.ts";
import { publishToUser } from "../chat/chat.events.ts";
import { CONTENT_SANITIZE_OPTIONS } from "../posts/posts.sanitize.ts";
import { inspectHomeworkUpload } from "./learn.homework.files.ts";
import type { HomeworkQuestionInput } from "./learn.schema.ts";
import {
  LEARN_FILE_NAME_MAX_LENGTH,
  LEARN_HOMEWORK_FILE_SUBFOLDER,
  LEARN_HOMEWORK_MAX_PER_CLASS,
} from "./learn.types.ts";
import type {
  LearnAiProvider,
  LearnClassHomeworkWorkspaceView,
  LearnClassRole,
  LearnClassUserSnippet,
  LearnHomeworkAiDraftSummaryView,
  LearnHomeworkAnswerFileView,
  LearnHomeworkAnswerView,
  LearnHomeworkAppealDecision,
  LearnHomeworkAppealView,
  LearnHomeworkDetailView,
  LearnHomeworkQuestionFileView,
  LearnHomeworkQuestionKind,
  LearnHomeworkQuestionView,
  LearnHomeworkReferenceFileView,
  LearnHomeworkStatus,
  LearnHomeworkSubmissionDetailView,
  LearnHomeworkSubmissionStatus,
  LearnHomeworkSubmissionSummaryView,
  LearnHomeworkSummaryView,
} from "./learn.types.ts";

const QFILE_DESTROY_OPTIONS = {
  resource_type: "raw" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

// Distinct advisory lock key (727270-727273 and 727280 are taken).
const HOMEWORK_SWEEP_ADVISORY_LOCK_KEY = 727281;
const HOMEWORK_SWEEP_BATCH_LIMIT = 200;

// ===========================================================================
// Background sweep: auto-submit expired pending homework submissions
// ===========================================================================
export const runHomeworkAutoSubmitSweep = async (): Promise<number> => {
  let lockClient: PoolClient;
  try {
    lockClient = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SWEEP] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let submittedCount = 0;
  try {
    const lock = await lockClient.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      HOMEWORK_SWEEP_ADVISORY_LOCK_KEY,
    ]);
    if (lock.rows[0]?.locked !== true) {
      return 0;
    }

    try {
      const expired = await lockClient.query<{ id: string }>(
        `SELECT id FROM learn_homework_submissions
          WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= now()
          ORDER BY expires_at ASC
          LIMIT $1`,
        [HOMEWORK_SWEEP_BATCH_LIMIT],
      );

      for (const item of expired.rows) {
        let txClient: PoolClient;
        try {
          txClient = await pool.connect();
        } catch (connErr) {
          process.stderr.write(`[LEARN_HW_SWEEP] Getting a tx connection failed: ${inspect(connErr, { depth: null })}\n`);
          continue;
        }
        try {
          await txClient.query("BEGIN");
          const lockedSub = await txClient.query<{
            id: string;
            homework_id: string;
            class_id: string;
            student_id: string;
            owner_id: string;
            expires_at: Date;
            due_at: Date | null;
          }>(
            `SELECT s.id, s.homework_id, h.class_id, s.student_id, c.owner_id, s.expires_at, h.due_at
               FROM learn_homework_submissions s
               JOIN learn_homeworks h ON h.id = s.homework_id
               JOIN learn_classes c ON c.id = h.class_id
              WHERE s.id = $1 AND s.status = 'pending' AND s.expires_at IS NOT NULL AND s.expires_at <= now()
              FOR UPDATE OF s`,
            [item.id],
          );
          const subRow = lockedSub.rows[0];
          if (subRow === undefined) {
            await txClient.query("ROLLBACK");
          } else {
            const submittedAt = subRow.expires_at;
            let isLate = false;
            let lateSeconds = 0;
            if (subRow.due_at !== null && submittedAt.getTime() > subRow.due_at.getTime()) {
              isLate = true;
              lateSeconds = Math.max(0, Math.floor((submittedAt.getTime() - subRow.due_at.getTime()) / 1000));
            }

            // Auto-score MCQ questions so owners see pre-calculated points when grading.
            const mcqQuestions = await txClient.query<{
              id: string;
              points: number;
              correct_option_indices: number[];
            }>(
              `SELECT id, points::double precision AS points, correct_option_indices
                 FROM learn_homework_questions
                WHERE homework_id = $1 AND kind = 'mcq'`,
              [subRow.homework_id],
            );
            const existingAnswers = await txClient.query<{
              question_id: string;
              selected_option_indices: number[] | null;
            }>(
              `SELECT question_id, selected_option_indices
                 FROM learn_homework_answers
                WHERE submission_id = $1`,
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
              await txClient.query(
                `INSERT INTO learn_homework_answers (submission_id, question_id, selected_option_indices, points_awarded)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (submission_id, question_id)
                 DO UPDATE SET points_awarded = $4`,
                [subRow.id, q.id, sortedSelected, awarded],
              );
            }

            await txClient.query(
              `UPDATE learn_homework_submissions
                  SET status = 'submitted',
                      submitted_at = $2,
                      auto_submitted = true,
                      is_late = $3,
                      late_seconds = $4
                WHERE id = $1`,
              [subRow.id, submittedAt, isLate, lateSeconds],
            );
            await txClient.query("COMMIT");
            submittedCount = submittedCount + 1;
            const syncPayload = { classId: subRow.class_id, homeworkId: subRow.homework_id };
            try {
              await publishToUser(subRow.student_id, "", "LEARN_SYNC", syncPayload);
              await publishToUser(subRow.owner_id, "", "LEARN_SYNC", syncPayload);
            } catch (syncErr) {
              process.stderr.write(
                `[LEARN_HW_SWEEP] Sending LEARN_SYNC for submission ${subRow.id} failed: ${inspect(syncErr, { depth: null })}\n`,
              );
            }
          }
        } catch (txErr) {
          process.stderr.write(
            `[LEARN_HW_SWEEP] Auto-submitting submission ${item.id} failed: ${inspect(txErr, { depth: null })}\n`,
          );
          try {
            await txClient.query("ROLLBACK");
          } catch (rbErr) {
            process.stderr.write(`[LEARN_HW_SWEEP] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
          }
        } finally {
          txClient.release();
        }
      }
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [HOMEWORK_SWEEP_ADVISORY_LOCK_KEY]);
      } catch (unlockErr) {
        process.stderr.write(`[LEARN_HW_SWEEP] Releasing advisory lock failed: ${inspect(unlockErr, { depth: null })}\n`);
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_SWEEP] Sweep failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  } finally {
    lockClient.release();
  }
  return submittedCount;
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks
// ===========================================================================
export const listClassHomeworks = async (
  userId: string,
  classId: string,
): Promise<{ outcome: "listed"; homeworks: LearnHomeworkSummaryView[] } | { outcome: "not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_LIST] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  // Lazily flush any expired submissions so counts & statuses are always up to date.
  try {
    await runHomeworkAutoSubmitSweep();
  } catch (sweepErr) {
    process.stderr.write(`[LEARN_HW_LIST] Lazy auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
  }

  let found;
  try {
    found = await pool.query<{
      id: string;
      class_id: string;
      title: string;
      instructions: string;
      status: LearnHomeworkStatus;
      due_at: Date | null;
      closes_at: Date | null;
      time_limit_minutes: number | null;
      published_at: Date | null;
      created_at: Date;
      updated_at: Date;
      question_count: number;
      max_score: number;
      submitted_count: number;
      graded_count: number;
      released_count: number;
      appealed_count: number;
      total_students: number;
      has_marking_scheme: boolean;
      sub_id: string | null;
      sub_status: LearnHomeworkSubmissionStatus | null;
      sub_started_at: Date | null;
      sub_expires_at: Date | null;
      sub_submitted_at: Date | null;
      sub_auto_submitted: boolean | null;
      sub_is_late: boolean | null;
      sub_late_seconds: number | null;
      sub_total_score: number | null;
      sub_max_score: number | null;
      sub_graded_at: Date | null;
      sub_released_at: Date | null;
      sub_can_appeal: boolean | null;
      sub_appeal_regrade_pending: boolean | null;
      sub_appealed_at: Date | null;
      sub_resolved_at: Date | null;
      me_username: string;
      me_display_name: string;
      me_avatar_url: string | null;
    }>(
      `SELECT h.id, h.class_id, h.title, h.instructions, h.status, h.due_at, h.closes_at,
              h.time_limit_minutes, h.published_at, h.created_at, h.updated_at,
              (SELECT count(*)::int FROM learn_homework_questions q WHERE q.homework_id = h.id) AS question_count,
              (SELECT coalesce(sum(q.points), 0)::double precision FROM learn_homework_questions q WHERE q.homework_id = h.id) AS max_score,
              (SELECT count(*)::int FROM learn_homework_submissions s WHERE s.homework_id = h.id AND s.status = 'submitted') AS submitted_count,
              (SELECT count(*)::int FROM learn_homework_submissions s WHERE s.homework_id = h.id AND s.status = 'graded') AS graded_count,
              (SELECT count(*)::int FROM learn_homework_submissions s WHERE s.homework_id = h.id AND s.status = 'released') AS released_count,
              (SELECT count(*)::int FROM learn_homework_submissions s WHERE s.homework_id = h.id AND s.status = 'appealed') AS appealed_count,
              (SELECT count(*)::int FROM learn_class_members m WHERE m.class_id = h.class_id AND m.role = 'participant') AS total_students,
              (
                EXISTS (SELECT 1 FROM learn_homework_reference_files rf WHERE rf.homework_id = h.id AND rf.extracted_text <> '')
                OR btrim(h.grading_notes) <> ''
                OR EXISTS (
                  SELECT 1 FROM learn_homework_rubrics r
                  JOIN learn_homework_questions q ON q.id = r.question_id
                  WHERE q.homework_id = h.id AND (btrim(r.model_answer) <> '' OR btrim(r.grading_criteria) <> '')
                )
              ) AS has_marking_scheme,
              ms.id AS sub_id, ms.status AS sub_status, ms.started_at AS sub_started_at, ms.expires_at AS sub_expires_at,
              ms.submitted_at AS sub_submitted_at, ms.auto_submitted AS sub_auto_submitted,
              ms.is_late AS sub_is_late, ms.late_seconds AS sub_late_seconds,
              ms.total_score::double precision AS sub_total_score, ms.max_score::double precision AS sub_max_score,
              ms.graded_at AS sub_graded_at, ms.released_at AS sub_released_at,
              ms.can_appeal AS sub_can_appeal, ms.appeal_regrade_pending AS sub_appeal_regrade_pending,
              ms.appealed_at AS sub_appealed_at, ms.resolved_at AS sub_resolved_at,
              u.username AS me_username, u.display_name AS me_display_name, u.avatar_url AS me_avatar_url
         FROM learn_homeworks h
         JOIN users u ON u.id = $2
         LEFT JOIN learn_homework_submissions ms ON ms.homework_id = h.id AND ms.student_id = $2
        WHERE h.class_id = $1
          AND ($3::boolean = true OR h.status = 'published')
        ORDER BY (h.status = 'draft') DESC, coalesce(h.published_at, h.created_at) DESC, h.id DESC`,
      [classId, userId, isOwner],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_LIST] Listing homeworks in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const homeworks: LearnHomeworkSummaryView[] = [];
  for (const row of found.rows) {
    let mySubmission: LearnHomeworkSubmissionSummaryView | null = null;
    if (!isOwner && row.sub_id !== null && row.sub_status !== null && row.sub_started_at !== null) {
      // Students never see private teacher `graded` state before release.
      const visibleStatus: LearnHomeworkSubmissionStatus =
        row.sub_status === "graded" ? "submitted" : row.sub_status;
      const showGrade = row.sub_status === "released" || row.sub_status === "appealed";
      mySubmission = {
        id: row.sub_id,
        homeworkId: row.id,
        homeworkTitle: row.title,
        student: {
          id: userId,
          username: row.me_username,
          displayName: row.me_display_name,
          profileImage: row.me_avatar_url,
        },
        status: visibleStatus,
        startedAt: row.sub_started_at.toISOString(),
        expiresAt: row.sub_expires_at === null ? null : row.sub_expires_at.toISOString(),
        submittedAt: row.sub_submitted_at === null ? null : row.sub_submitted_at.toISOString(),
        autoSubmitted: row.sub_auto_submitted === true,
        isLate: row.sub_is_late === true,
        lateSeconds: row.sub_late_seconds ?? 0,
        totalScore: showGrade ? row.sub_total_score : null,
        maxScore: row.sub_max_score ?? row.max_score,
        gradedAt: showGrade && row.sub_graded_at !== null ? row.sub_graded_at.toISOString() : null,
        releasedAt: showGrade && row.sub_released_at !== null ? row.sub_released_at.toISOString() : null,
        canAppeal: row.sub_can_appeal === true,
        appealRegradePending: row.sub_appeal_regrade_pending === true,
        appealedAt: row.sub_appealed_at === null ? null : row.sub_appealed_at.toISOString(),
        resolvedAt: row.sub_resolved_at === null ? null : row.sub_resolved_at.toISOString(),
        aiDraft: null,
      };
    }

    homeworks.push({
      id: row.id,
      classId: row.class_id,
      title: row.title,
      instructions: row.instructions,
      status: row.status,
      dueAt: row.due_at === null ? null : row.due_at.toISOString(),
      closesAt: row.closes_at === null ? null : row.closes_at.toISOString(),
      timeLimitMinutes: row.time_limit_minutes,
      questionCount: row.question_count,
      maxScore: row.max_score,
      publishedAt: row.published_at === null ? null : row.published_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      submittedCount: isOwner ? row.submitted_count : 0,
      gradedCount: isOwner ? row.graded_count : 0,
      releasedCount: isOwner ? row.released_count : 0,
      appealedCount: isOwner ? row.appealed_count : 0,
      totalStudents: isOwner ? row.total_students : 0,
      hasMarkingScheme: isOwner ? row.has_marking_scheme : false,
      mySubmission: mySubmission,
    });
  }
  return { outcome: "listed", homeworks: homeworks };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks
// ===========================================================================
export type CreateHomeworkResult =
  | { outcome: "created"; homework: LearnHomeworkDetailView }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "too_many" };

export const createHomework = async (
  userId: string,
  classId: string,
  input: {
    title: string;
    instructions: string;
    dueAt: string | null;
    closesAt: string | null;
    timeLimitMinutes: number | null;
    questions: HomeworkQuestionInput[];
  },
): Promise<CreateHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_CREATE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_CREATE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let homeworkId = "";
  let abortTooMany = false;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM learn_classes WHERE id = $1 FOR UPDATE`, [classId]);
    const count = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM learn_homeworks WHERE class_id = $1`,
      [classId],
    );
    if ((count.rows[0]?.count ?? 0) >= LEARN_HOMEWORK_MAX_PER_CLASS) {
      abortTooMany = true;
      await client.query("ROLLBACK");
    } else {
      const rawSanitizedInstructions = sanitizeHtml(
        input.instructions.replace(/\u0000/g, ""),
        CONTENT_SANITIZE_OPTIONS,
      );
      const sanitizedInstructions =
        rawSanitizedInstructions.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim() === ""
          ? ""
          : rawSanitizedInstructions;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO learn_homeworks (class_id, created_by, title, instructions, status, due_at, closes_at, time_limit_minutes)
         VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7)
         RETURNING id`,
        [classId, userId, input.title, sanitizedInstructions, input.dueAt, input.closesAt, input.timeLimitMinutes],
      );
      const newId = inserted.rows[0]?.id;
      if (newId === undefined) {
        throw new Error("INSERT INTO learn_homeworks RETURNING gave no row");
      }
      homeworkId = newId;

      for (let index = 0; index < input.questions.length; index++) {
        const q = input.questions[index]!;
        let options: string[] | null = null;
        let correctIndices: number[] | null = null;
        let allowMultiple = false;
        const maxFiles = q.kind === "file" ? q.maxFiles : 1;
        if (q.kind === "mcq") {
          options = q.options ?? null;
          allowMultiple = q.allowMultiple;
          correctIndices = q.correctOptionIndices ? [...q.correctOptionIndices].sort((a, b) => a - b) : null;
        }
        await client.query(
          `INSERT INTO learn_homework_questions
             (homework_id, position, kind, prompt, points, options, allow_multiple, correct_option_indices, max_files)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [homeworkId, index + 1, q.kind, q.prompt, q.points, options, allowMultiple, correctIndices, maxFiles],
        );
      }
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_CREATE] Creating homework in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_CREATE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortTooMany) {
    return { outcome: "too_many" };
  }

  let detail;
  try {
    detail = await getHomeworkDetail(userId, classId, homeworkId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_CREATE] Reading back homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (detail.outcome !== "found") {
    throw new Error(`New homework ${homeworkId} could not be read back`);
  }
  return { outcome: "created", homework: detail.homework };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export const getHomeworkDetail = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<{ outcome: "found"; homework: LearnHomeworkDetailView } | { outcome: "not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GET] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_GET] Lazy auto-submit sweep failed: ${inspect(sweepErr, { depth: null })}\n`);
  }

  let hwResult;
  try {
    hwResult = await pool.query<{
      id: string;
      class_id: string;
      title: string;
      instructions: string;
      status: LearnHomeworkStatus;
      due_at: Date | null;
      closes_at: Date | null;
      time_limit_minutes: number | null;
      show_model_answers_after_grading: boolean;
      grading_notes: string;
      question_file_public_id: string | null;
      question_file_name: string | null;
      question_file_size_bytes: string;
      question_file_mime_type: string | null;
      question_file_extracted_text: string;
      published_at: Date | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, class_id, title, instructions, status, due_at, closes_at,
              time_limit_minutes, show_model_answers_after_grading, grading_notes,
              question_file_public_id, question_file_name, question_file_size_bytes,
              question_file_mime_type, question_file_extracted_text,
              published_at, created_at, updated_at
         FROM learn_homeworks
        WHERE id = $1 AND class_id = $2`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GET] Reading homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const hwRow = hwResult.rows[0];
  if (hwRow === undefined) {
    return { outcome: "not_found" };
  }
  if (!isOwner && hwRow.status !== "published") {
    return { outcome: "not_found" };
  }

  let questionsResult;
  try {
    questionsResult = await pool.query<{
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
  } catch (err) {
    process.stderr.write(`[LEARN_HW_GET] Reading questions of homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  const referenceFiles: LearnHomeworkReferenceFileView[] = [];
  if (isOwner) {
    let refFilesRes;
    try {
      refFilesRes = await pool.query<{
        id: string;
        file_name: string;
        file_size_bytes: string;
        file_mime_type: string;
        extracted_text: string;
        created_at: Date;
      }>(
        `SELECT id, file_name, file_size_bytes, file_mime_type, extracted_text, created_at
           FROM learn_homework_reference_files
          WHERE homework_id = $1
          ORDER BY created_at ASC, id ASC`,
        [homeworkId],
      );
    } catch (err) {
      process.stderr.write(
        `[LEARN_HW_GET] Reading marking scheme files of homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (const f of refFilesRes.rows) {
      referenceFiles.push({
        id: f.id,
        fileName: f.file_name,
        fileSizeBytes: Number(f.file_size_bytes),
        fileMimeType: f.file_mime_type,
        hasText: f.extracted_text.trim().length > 0,
        createdAt: f.created_at.toISOString(),
      });
    }
  }

  let maxScoreHundredths = 0;
  for (const q of questionsResult.rows) {
    maxScoreHundredths = maxScoreHundredths + Math.round(q.points * 100);
  }
  const maxScore = maxScoreHundredths / 100;

  let mySubmissionSummary: LearnHomeworkSubmissionSummaryView | null = null;
  let mySubmissionDetail: LearnHomeworkSubmissionDetailView | null = null;
  const studentRows: { student: LearnClassUserSnippet; submission: LearnHomeworkSubmissionSummaryView | null }[] = [];
  let submittedCount = 0;
  let gradedCount = 0;
  let releasedCount = 0;
  let appealedCount = 0;
  let totalStudents = 0;

  let hasWrittenRubric = hwRow.grading_notes.trim() !== "";
  if (!hasWrittenRubric) {
    for (const q of questionsResult.rows) {
      if ((q.model_answer !== null && q.model_answer.trim() !== "") || (q.grading_criteria !== null && q.grading_criteria.trim() !== "")) {
        hasWrittenRubric = true;
        break;
      }
    }
  }
  let hasReadableReferenceFile = false;
  for (const rf of referenceFiles) {
    if (rf.hasText) {
      hasReadableReferenceFile = true;
      break;
    }
  }
  const hasMarkingScheme = isOwner && (hasReadableReferenceFile || hasWrittenRubric);

  if (!isOwner) {
    let subResult;
    try {
      subResult = await pool.query<{
        id: string;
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
      }>(
        `SELECT s.id, s.status, s.started_at, s.expires_at, s.submitted_at, s.auto_submitted,
                s.is_late, s.late_seconds, s.total_score::double precision AS total_score,
                s.max_score::double precision AS max_score, s.overall_feedback,
                s.graded_at, s.released_at, s.can_appeal, s.appeal_regrade_pending,
                s.appeal_message, s.appealed_at, s.resolution_note, s.resolved_at,
                u.username, u.display_name, u.avatar_url
           FROM learn_homework_submissions s
           JOIN users u ON u.id = s.student_id
          WHERE s.homework_id = $1 AND s.student_id = $2`,
        [homeworkId, userId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_HW_GET] Reading submission of user ${userId} for homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    const subRow = subResult.rows[0];
    if (subRow !== undefined) {
      let answersResult;
      let answerFilesResult;
      let appealsResult;
      try {
        answersResult = await pool.query<{
          id: string;
          question_id: string;
          selected_option_indices: number[] | null;
          answer_text: string | null;
          points_awarded: number | null;
          feedback: string;
          updated_at: Date;
        }>(
          `SELECT id, question_id, selected_option_indices, answer_text,
                  points_awarded::double precision AS points_awarded, feedback, updated_at
             FROM learn_homework_answers
            WHERE submission_id = $1`,
          [subRow.id],
        );
        answerFilesResult = await pool.query<{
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
        appealsResult = await pool.query<{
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
        process.stderr.write(`[LEARN_HW_GET] Reading answers/appeals of submission ${subRow.id} failed: ${inspect(err, { depth: null })}\n`);
        throw err;
      }

      const showGrade = subRow.status === "released" || subRow.status === "appealed";
      const visibleStatus: LearnHomeworkSubmissionStatus =
        subRow.status === "graded" ? "submitted" : subRow.status;
      const filesByAnswerId = new Map<string, LearnHomeworkAnswerFileView[]>();
      for (const f of answerFilesResult.rows) {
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
      for (const a of answersResult.rows) {
        answers.push({
          questionId: a.question_id,
          selectedOptionIndices: a.selected_option_indices,
          answerText: a.answer_text,
          files: filesByAnswerId.get(a.id) ?? [],
          pointsAwarded: showGrade ? a.points_awarded : null,
          feedback: showGrade ? a.feedback : "",
          aiDraft: null,
          updatedAt: a.updated_at.toISOString(),
        });
      }

      const studentSnippet: LearnClassUserSnippet = {
        id: userId,
        username: subRow.username,
        displayName: subRow.display_name,
        profileImage: subRow.avatar_url,
      };
      const appeals: LearnHomeworkAppealView[] = [];
      for (const ap of appealsResult.rows) {
        appeals.push({
          id: ap.id,
          submissionId: subRow.id,
          homeworkId: homeworkId,
          homeworkTitle: hwRow.title,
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

      mySubmissionSummary = {
        id: subRow.id,
        homeworkId: homeworkId,
        homeworkTitle: hwRow.title,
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
        gradedAt: showGrade && subRow.graded_at !== null ? subRow.graded_at.toISOString() : null,
        releasedAt: showGrade && subRow.released_at !== null ? subRow.released_at.toISOString() : null,
        canAppeal: subRow.can_appeal,
        appealRegradePending: subRow.appeal_regrade_pending,
        appealedAt: subRow.appealed_at === null ? null : subRow.appealed_at.toISOString(),
        resolvedAt: subRow.resolved_at === null ? null : subRow.resolved_at.toISOString(),
        latestAppealMessage: appeals[0]?.studentMessage ?? subRow.appeal_message,
        latestTeacherComment: appeals[0]?.teacherComment || subRow.resolution_note,
        aiDraft: null,
      };
      mySubmissionDetail = {
        ...mySubmissionSummary,
        overallFeedback: showGrade ? subRow.overall_feedback : "",
        appealMessage: subRow.appeal_message,
        resolutionNote: subRow.resolution_note,
        appeals: appeals,
        answers: answers,
      };
    }
  } else {
    let rosterResult;
    try {
      rosterResult = await pool.query<{
        student_id: string;
        username: string;
        display_name: string;
        avatar_url: string | null;
        sub_id: string | null;
        sub_status: LearnHomeworkSubmissionStatus | null;
        sub_started_at: Date | null;
        sub_expires_at: Date | null;
        sub_submitted_at: Date | null;
        sub_auto_submitted: boolean | null;
        sub_is_late: boolean | null;
        sub_late_seconds: number | null;
        sub_total_score: number | null;
        sub_max_score: number | null;
        sub_graded_at: Date | null;
        sub_released_at: Date | null;
        sub_can_appeal: boolean | null;
        sub_appeal_regrade_pending: boolean | null;
        sub_appealed_at: Date | null;
        sub_resolved_at: Date | null;
        sub_ai_draft_total_score: number | null;
        sub_ai_draft_overall_feedback: string | null;
        sub_ai_draft_provider: LearnAiProvider | null;
        sub_ai_draft_model: string | null;
        sub_ai_draft_graded_at: Date | null;
        sub_ai_draft_needs_review: boolean | null;
      }>(
        `SELECT u.id AS student_id, u.username, u.display_name, u.avatar_url,
                s.id AS sub_id, s.status AS sub_status, s.started_at AS sub_started_at, s.expires_at AS sub_expires_at,
                s.submitted_at AS sub_submitted_at, s.auto_submitted AS sub_auto_submitted,
                s.is_late AS sub_is_late, s.late_seconds AS sub_late_seconds,
                s.total_score::double precision AS sub_total_score, s.max_score::double precision AS sub_max_score,
                s.graded_at AS sub_graded_at, s.released_at AS sub_released_at,
                s.can_appeal AS sub_can_appeal, s.appeal_regrade_pending AS sub_appeal_regrade_pending,
                s.appealed_at AS sub_appealed_at, s.resolved_at AS sub_resolved_at,
                s.ai_draft_total_score::double precision AS sub_ai_draft_total_score,
                s.ai_draft_overall_feedback AS sub_ai_draft_overall_feedback,
                s.ai_draft_provider AS sub_ai_draft_provider,
                s.ai_draft_model AS sub_ai_draft_model,
                s.ai_draft_graded_at AS sub_ai_draft_graded_at,
                s.ai_draft_needs_review AS sub_ai_draft_needs_review
           FROM learn_class_members m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN learn_homework_submissions s ON s.homework_id = $2 AND s.student_id = m.user_id
          WHERE m.class_id = $1 AND m.role = 'participant'
          ORDER BY (s.status = 'appealed') DESC, (s.status = 'submitted') DESC, (s.status = 'graded') DESC, s.submitted_at DESC NULLS LAST, lower(u.display_name) ASC`,
        [classId, homeworkId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_HW_GET] Reading student submissions for homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    totalStudents = rosterResult.rows.length;
    for (const row of rosterResult.rows) {
      const student: LearnClassUserSnippet = {
        id: row.student_id,
        username: row.username,
        displayName: row.display_name,
        profileImage: row.avatar_url,
      };
      let submission: LearnHomeworkSubmissionSummaryView | null = null;
      if (row.sub_id !== null && row.sub_status !== null && row.sub_started_at !== null) {
        if (row.sub_status === "submitted") submittedCount = submittedCount + 1;
        if (row.sub_status === "graded") gradedCount = gradedCount + 1;
        if (row.sub_status === "released") releasedCount = releasedCount + 1;
        if (row.sub_status === "appealed") appealedCount = appealedCount + 1;
        let aiDraft: LearnHomeworkAiDraftSummaryView | null = null;
        if (
          row.sub_ai_draft_graded_at !== null &&
          row.sub_ai_draft_total_score !== null &&
          row.sub_ai_draft_provider !== null &&
          row.sub_ai_draft_model !== null
        ) {
          aiDraft = {
            totalScore: row.sub_ai_draft_total_score,
            overallFeedback: row.sub_ai_draft_overall_feedback ?? "",
            provider: row.sub_ai_draft_provider,
            model: row.sub_ai_draft_model,
            gradedAt: row.sub_ai_draft_graded_at.toISOString(),
            needsReview: row.sub_ai_draft_needs_review === true,
          };
        }
        submission = {
          id: row.sub_id,
          homeworkId: homeworkId,
          homeworkTitle: hwRow.title,
          hasMarkingScheme: hasMarkingScheme,
          student: student,
          status: row.sub_status,
          startedAt: row.sub_started_at.toISOString(),
          expiresAt: row.sub_expires_at === null ? null : row.sub_expires_at.toISOString(),
          submittedAt: row.sub_submitted_at === null ? null : row.sub_submitted_at.toISOString(),
          autoSubmitted: row.sub_auto_submitted === true,
          isLate: row.sub_is_late === true,
          lateSeconds: row.sub_late_seconds ?? 0,
          totalScore: row.sub_total_score,
          maxScore: row.sub_max_score ?? maxScore,
          gradedAt: row.sub_graded_at === null ? null : row.sub_graded_at.toISOString(),
          releasedAt: row.sub_released_at === null ? null : row.sub_released_at.toISOString(),
          canAppeal: row.sub_can_appeal === true,
          appealRegradePending: row.sub_appeal_regrade_pending === true,
          appealedAt: row.sub_appealed_at === null ? null : row.sub_appealed_at.toISOString(),
          resolvedAt: row.sub_resolved_at === null ? null : row.sub_resolved_at.toISOString(),
          aiDraft: aiDraft,
        };
      }
      studentRows.push({ student: student, submission: submission });
    }
  }

  const canSeeCorrectAnswers =
    isOwner ||
    (mySubmissionSummary !== null &&
      (mySubmissionSummary.status === "released" || mySubmissionSummary.status === "appealed"));
  const canSeeModelAnswers =
    isOwner || (canSeeCorrectAnswers && hwRow.show_model_answers_after_grading);

  const questions: LearnHomeworkQuestionView[] = [];
  for (const q of questionsResult.rows) {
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
      correctOptionIndices: canSeeCorrectAnswers ? q.correct_option_indices : null,
      modelAnswer: canSeeModelAnswers ? (q.model_answer ?? "") : null,
      gradingCriteria: gradingCriteria,
    });
  }

  let questionFile: LearnHomeworkQuestionFileView | null = null;
  if (
    hwRow.question_file_public_id !== null &&
    hwRow.question_file_name !== null &&
    hwRow.question_file_mime_type !== null
  ) {
    questionFile = {
      fileName: hwRow.question_file_name,
      fileSizeBytes: Number(hwRow.question_file_size_bytes),
      fileMimeType: hwRow.question_file_mime_type,
      hasText: hwRow.question_file_extracted_text.trim().length > 0,
    };
  }

  return {
    outcome: "found",
    homework: {
      id: hwRow.id,
      classId: hwRow.class_id,
      title: hwRow.title,
      instructions: hwRow.instructions,
      status: hwRow.status,
      dueAt: hwRow.due_at === null ? null : hwRow.due_at.toISOString(),
      closesAt: hwRow.closes_at === null ? null : hwRow.closes_at.toISOString(),
      timeLimitMinutes: hwRow.time_limit_minutes,
      showModelAnswersAfterGrading: hwRow.show_model_answers_after_grading,
      questionFile: questionFile,
      gradingNotes: isOwner ? hwRow.grading_notes : "",
      referenceFiles: referenceFiles,
      questionCount: questions.length,
      maxScore: maxScore,
      publishedAt: hwRow.published_at === null ? null : hwRow.published_at.toISOString(),
      createdAt: hwRow.created_at.toISOString(),
      updatedAt: hwRow.updated_at.toISOString(),
      submittedCount: submittedCount,
      gradedCount: gradedCount,
      releasedCount: releasedCount,
      appealedCount: appealedCount,
      totalStudents: totalStudents,
      hasMarkingScheme: hasMarkingScheme,
      mySubmission: mySubmissionSummary,
      questions: questions,
      mySubmissionDetail: mySubmissionDetail,
      studentRows: studentRows,
    },
  };
};

// ===========================================================================
// PATCH /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export type UpdateHomeworkResult =
  | { outcome: "updated"; homework: LearnHomeworkDetailView }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "homework_not_found" }
  | { outcome: "questions_locked" }
  | { outcome: "invalid_dates" };

export const updateHomework = async (
  userId: string,
  classId: string,
  homeworkId: string,
  input: {
    title?: string | undefined;
    instructions?: string | undefined;
    dueAt?: string | null | undefined;
    closesAt?: string | null | undefined;
    timeLimitMinutes?: number | null | undefined;
    questions?: HomeworkQuestionInput[] | undefined;
  },
): Promise<UpdateHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_UPDATE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_UPDATE] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortOutcome: "homework_not_found" | "questions_locked" | "invalid_dates" | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{
      status: LearnHomeworkStatus;
      title: string;
      instructions: string;
      due_at: Date | null;
      closes_at: Date | null;
      time_limit_minutes: number | null;
    }>(
      `SELECT status, title, instructions, due_at, closes_at, time_limit_minutes
         FROM learn_homeworks
        WHERE id = $1 AND class_id = $2
        FOR UPDATE`,
      [homeworkId, classId],
    );
    const existing = locked.rows[0];
    if (existing === undefined) {
      abortOutcome = "homework_not_found";
      await client.query("ROLLBACK");
    } else if (
      existing.status === "published" &&
      (input.questions !== undefined || input.timeLimitMinutes !== undefined)
    ) {
      abortOutcome = "questions_locked";
      await client.query("ROLLBACK");
    } else {
      const nextTitle = input.title !== undefined ? input.title : existing.title;
      let nextInstructions = existing.instructions;
      if (input.instructions !== undefined) {
        const rawSanitized = sanitizeHtml(input.instructions.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
        nextInstructions =
          rawSanitized.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim() === "" ? "" : rawSanitized;
      }
      let nextDueAt: Date | null = existing.due_at;
      if (input.dueAt !== undefined) {
        if (input.dueAt === null) {
          nextDueAt = null;
        } else {
          nextDueAt = new Date(input.dueAt);
        }
      }
      let nextClosesAt: Date | null = existing.closes_at;
      if (input.closesAt !== undefined) {
        if (input.closesAt === null) {
          nextClosesAt = null;
        } else {
          nextClosesAt = new Date(input.closesAt);
        }
      }
      const nextTimeLimit =
        input.timeLimitMinutes !== undefined ? input.timeLimitMinutes : existing.time_limit_minutes;

      if (nextDueAt !== null && nextClosesAt !== null && nextClosesAt.getTime() < nextDueAt.getTime()) {
        abortOutcome = "invalid_dates";
        await client.query("ROLLBACK");
      } else {
        await client.query(
          `UPDATE learn_homeworks
              SET title = $2, instructions = $3, due_at = $4, closes_at = $5, time_limit_minutes = $6
            WHERE id = $1`,
          [homeworkId, nextTitle, nextInstructions, nextDueAt, nextClosesAt, nextTimeLimit],
        );

        // If deadlines changed on a published homework, recalculate expires_at on active pending attempts.
        if (existing.status === "published" && (input.dueAt !== undefined || input.closesAt !== undefined)) {
          const nextHardCloseAt = nextClosesAt ?? nextDueAt;
          if (existing.time_limit_minutes !== null) {
            await client.query(
              `UPDATE learn_homework_submissions
                  SET expires_at = CASE
                    WHEN $2::timestamptz IS NULL THEN started_at + ($3::int * interval '1 minute')
                    ELSE least(started_at + ($3::int * interval '1 minute'), $2::timestamptz)
                  END
                WHERE homework_id = $1 AND status = 'pending'`,
              [homeworkId, nextHardCloseAt, existing.time_limit_minutes],
            );
          } else {
            await client.query(
              `UPDATE learn_homework_submissions
                  SET expires_at = $2::timestamptz
                WHERE homework_id = $1 AND status = 'pending'`,
              [homeworkId, nextHardCloseAt],
            );
          }
        }

        if (existing.status === "draft" && input.questions !== undefined) {
          // Snapshot existing questions & rubrics so saving/reordering/publishing a draft never wipes rubrics.
          const existingRows = await client.query<{
            id: string;
            position: number;
            kind: LearnHomeworkQuestionKind;
            model_answer: string | null;
            grading_criteria: string | null;
          }>(
            `SELECT q.id, q.position, q.kind, r.model_answer, r.grading_criteria
               FROM learn_homework_questions q
               LEFT JOIN learn_homework_rubrics r ON r.question_id = q.id
              WHERE q.homework_id = $1`,
            [homeworkId],
          );
          const existingIdSet = new Set(existingRows.rows.map((r) => r.id));
          const rubricByPosKind = new Map<string, { modelAnswer: string; gradingCriteria: string }>();
          for (const r of existingRows.rows) {
            if (r.model_answer !== null || r.grading_criteria !== null) {
              rubricByPosKind.set(`${r.position}:${r.kind}`, {
                modelAnswer: r.model_answer ?? "",
                gradingCriteria: r.grading_criteria ?? "",
              });
            }
          }

          const usedIds = new Set<string>();
          const matchedIdPerIndex: (string | null)[] = input.questions.map((q) => {
            if (q.id !== undefined && existingIdSet.has(q.id) && !usedIds.has(q.id)) {
              usedIds.add(q.id);
              return q.id;
            }
            return null;
          });
          const anyClientIdsProvided = usedIds.size > 0;

          if (usedIds.size > 0) {
            await client.query(
              `DELETE FROM learn_homework_questions WHERE homework_id = $1 AND NOT (id = ANY($2::uuid[]))`,
              [homeworkId, [...usedIds]],
            );
            // Temporarily shift surviving rows to avoid UNIQUE (homework_id, position) collisions during reorder.
            await client.query(
              `UPDATE learn_homework_questions SET position = position + 10000 WHERE homework_id = $1`,
              [homeworkId],
            );
          } else {
            await client.query(`DELETE FROM learn_homework_questions WHERE homework_id = $1`, [homeworkId]);
          }

          for (let index = 0; index < input.questions.length; index++) {
            const q = input.questions[index]!;
            const existingId = matchedIdPerIndex[index] ?? null;
            let options: string[] | null = null;
            let correctIndices: number[] | null = null;
            let allowMultiple = false;
            const maxFiles = q.kind === "file" ? q.maxFiles : 1;
            if (q.kind === "mcq") {
              options = q.options ?? null;
              allowMultiple = q.allowMultiple;
              correctIndices = q.correctOptionIndices ? [...q.correctOptionIndices].sort((a, b) => a - b) : null;
            }

            if (existingId !== null) {
              await client.query(
                `UPDATE learn_homework_questions
                    SET position = $2,
                        kind = $3,
                        prompt = $4,
                        points = $5,
                        options = $6,
                        allow_multiple = $7,
                        correct_option_indices = $8,
                        max_files = $9
                  WHERE id = $1`,
                [existingId, index + 1, q.kind, q.prompt, q.points, options, allowMultiple, correctIndices, maxFiles],
              );
              if (q.kind === "mcq") {
                await client.query(
                  `UPDATE learn_homework_rubrics SET grading_criteria = '', updated_at = now() WHERE question_id = $1 AND grading_criteria <> ''`,
                  [existingId],
                );
              }
            } else {
              const inserted = await client.query<{ id: string }>(
                `INSERT INTO learn_homework_questions
                   (homework_id, position, kind, prompt, points, options, allow_multiple, correct_option_indices, max_files)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 RETURNING id`,
                [homeworkId, index + 1, q.kind, q.prompt, q.points, options, allowMultiple, correctIndices, maxFiles],
              );
              const newQId = inserted.rows[0]?.id;
              if (!anyClientIdsProvided && newQId !== undefined) {
                const preserved = rubricByPosKind.get(`${index + 1}:${q.kind}`);
                if (preserved !== undefined && (preserved.modelAnswer !== "" || preserved.gradingCriteria !== "")) {
                  const cleanCriteria = q.kind === "mcq" ? "" : preserved.gradingCriteria;
                  await client.query(
                    `INSERT INTO learn_homework_rubrics (question_id, model_answer, grading_criteria, updated_at)
                     VALUES ($1, $2, $3, now())`,
                    [newQId, preserved.modelAnswer, cleanCriteria],
                  );
                }
              }
            }
          }
        }
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_UPDATE] Updating homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_UPDATE] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  let detail;
  try {
    detail = await getHomeworkDetail(userId, classId, homeworkId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_UPDATE] Reading back homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (detail.outcome !== "found") {
    return { outcome: "homework_not_found" };
  }
  return { outcome: "updated", homework: detail.homework };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/publish
// ===========================================================================
export type PublishHomeworkResult =
  | { outcome: "published"; homework: LearnHomeworkDetailView; participantIds: string[]; className: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "homework_not_found" }
  | { outcome: "already_published" }
  | { outcome: "no_questions" };

export const publishHomework = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<PublishHomeworkResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; class_name: string }>(
      `SELECT m.role, c.name AS class_name
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_PUBLISH] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_HW_PUBLISH] Getting a database connection failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortOutcome: "homework_not_found" | "already_published" | "no_questions" | null = null;
  const participantIds: string[] = [];
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ status: LearnHomeworkStatus }>(
      `SELECT status FROM learn_homeworks WHERE id = $1 AND class_id = $2 FOR UPDATE`,
      [homeworkId, classId],
    );
    const hwRow = locked.rows[0];
    if (hwRow === undefined) {
      abortOutcome = "homework_not_found";
      await client.query("ROLLBACK");
    } else if (hwRow.status === "published") {
      abortOutcome = "already_published";
      await client.query("ROLLBACK");
    } else {
      const qCount = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM learn_homework_questions WHERE homework_id = $1`,
        [homeworkId],
      );
      if ((qCount.rows[0]?.count ?? 0) === 0) {
        abortOutcome = "no_questions";
        await client.query("ROLLBACK");
      } else {
        await client.query(
          `UPDATE learn_homeworks SET status = 'published', published_at = now() WHERE id = $1`,
          [homeworkId],
        );
        await client.query(`UPDATE learn_classes SET updated_at = now() WHERE id = $1`, [classId]);
        const members = await client.query<{ user_id: string }>(
          `SELECT user_id FROM learn_class_members WHERE class_id = $1 AND role = 'participant'`,
          [classId],
        );
        for (const row of members.rows) {
          participantIds.push(row.user_id);
        }
        await client.query("COMMIT");
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_HW_PUBLISH] Publishing homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rbErr) {
      process.stderr.write(`[LEARN_HW_PUBLISH] Rollback failed: ${inspect(rbErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }
  let detail;
  try {
    detail = await getHomeworkDetail(userId, classId, homeworkId);
  } catch (err) {
    process.stderr.write(`[LEARN_HW_PUBLISH] Reading back homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (detail.outcome !== "found") {
    throw new Error(`Published homework ${homeworkId} could not be read back`);
  }
  return {
    outcome: "published",
    homework: detail.homework,
    participantIds: participantIds,
    className: memberRow.class_name,
  };
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId
// ===========================================================================
export const deleteHomework = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<
  | { outcome: "deleted"; wasPublished: boolean }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "homework_not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_DELETE] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    deleted = await pool.query<{ status: LearnHomeworkStatus }>(
      `DELETE FROM learn_homeworks WHERE id = $1 AND class_id = $2 RETURNING status`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_HW_DELETE] Deleting homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const deletedRow = deleted.rows[0];
  if (deletedRow === undefined) {
    return { outcome: "homework_not_found" };
  }
  return { outcome: "deleted", wasPublished: deletedRow.status === "published" };
};

// ===========================================================================
// POST /learn/classes/:classId/homeworks/:homeworkId/question-file
// ===========================================================================
export type UploadHomeworkQuestionFileResult =
  | { outcome: "uploaded"; questionFile: LearnHomeworkQuestionFileView }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "homework_not_found" }
  | { outcome: "questions_locked" }
  | { outcome: "unsupported_file" }
  | { outcome: "code_file_too_large" }
  | { outcome: "storage_unavailable" }
  | { outcome: "upload_failed" };

export const uploadHomeworkQuestionFile = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
  file: { buffer: Buffer; originalName: string },
): Promise<UploadHomeworkQuestionFileResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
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

  let hwCheck;
  try {
    hwCheck = await pool.query<{ status: LearnHomeworkStatus }>(
      `SELECT status FROM learn_homeworks WHERE id = $1 AND class_id = $2`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Checking homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const hwRow = hwCheck.rows[0];
  if (hwRow === undefined) {
    return { outcome: "homework_not_found" };
  }
  if (hwRow.status !== "draft") {
    return { outcome: "questions_locked" };
  }

  let displayName = file.originalName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (displayName === "") {
    displayName = "question-sheet";
  }
  displayName = displayName.slice(0, LEARN_FILE_NAME_MAX_LENGTH);

  let inspected;
  try {
    inspected = await inspectHomeworkUpload(file.buffer, displayName, {
      allowImages: false,
      logTag: "LEARN_HW_QFILE_UPLOAD",
    });
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Inspecting question file ${JSON.stringify(displayName)} for homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (inspected.outcome !== "ok") {
    return { outcome: inspected.outcome };
  }
  const mimeType = inspected.mimeType;
  const extractedText = inspected.extractedText ?? "";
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
      `[LEARN_HW_QFILE_UPLOAD] Cloudinary upload of ${JSON.stringify(displayName)} failed: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "upload_failed" };
  }

  let updated;
  try {
    updated = await pool.query<{ status: LearnHomeworkStatus }>(
      `UPDATE learn_homeworks
          SET question_file_public_id = $3,
              question_file_name = $4,
              question_file_size_bytes = $5,
              question_file_mime_type = $6,
              question_file_extracted_text = $7
        WHERE id = $1 AND class_id = $2 AND status = 'draft'
        RETURNING status`,
      [homeworkId, classId, uploaded.public_id, displayName, file.buffer.length, mimeType, extractedText],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_UPLOAD] Saving question sheet on homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await cloudinary.uploader.destroy(uploaded.public_id, QFILE_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(
        `[LEARN_HW_QFILE_UPLOAD] Cleaning up ${uploaded.public_id} failed: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    throw err;
  }

  if (updated.rows[0] === undefined) {
    try {
      await cloudinary.uploader.destroy(uploaded.public_id, QFILE_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(
        `[LEARN_HW_QFILE_UPLOAD] Cleaning up ${uploaded.public_id} after lock failed: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    return { outcome: "questions_locked" };
  }

  return {
    outcome: "uploaded",
    questionFile: {
      fileName: displayName,
      fileSizeBytes: file.buffer.length,
      fileMimeType: mimeType,
      hasText: extractedText.length > 0,
    },
  };
};

// ===========================================================================
// DELETE /learn/classes/:classId/homeworks/:homeworkId/question-file
// ===========================================================================
export const deleteHomeworkQuestionFile = async (
  ownerId: string,
  classId: string,
  homeworkId: string,
): Promise<
  | { outcome: "deleted" }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "homework_not_found" }
  | { outcome: "questions_locked" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_DEL] Checking ownership in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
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

  let hwCheck;
  try {
    hwCheck = await pool.query<{ status: LearnHomeworkStatus }>(
      `SELECT status FROM learn_homeworks WHERE id = $1 AND class_id = $2`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_DEL] Checking homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const hwRow = hwCheck.rows[0];
  if (hwRow === undefined) {
    return { outcome: "homework_not_found" };
  }
  if (hwRow.status !== "draft") {
    return { outcome: "questions_locked" };
  }

  let delRes;
  try {
    delRes = await pool.query(
      `UPDATE learn_homeworks
          SET question_file_public_id = NULL,
              question_file_name = NULL,
              question_file_size_bytes = 0,
              question_file_mime_type = NULL,
              question_file_extracted_text = ''
        WHERE id = $1 AND class_id = $2 AND status = 'draft'`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_DEL] Clearing question sheet on homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if ((delRes.rowCount ?? 0) === 0) {
    return { outcome: "questions_locked" };
  }
  return { outcome: "deleted" };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/:homeworkId/question-file/file
// ===========================================================================
export const readHomeworkQuestionFile = async (
  userId: string,
  classId: string,
  homeworkId: string,
): Promise<{ outcome: "found"; publicId: string; fileName: string; mimeType: string } | { outcome: "not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_GET] Checking membership in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  let found;
  try {
    found = await pool.query<{
      status: LearnHomeworkStatus;
      question_file_public_id: string | null;
      question_file_name: string | null;
      question_file_mime_type: string | null;
    }>(
      `SELECT status, question_file_public_id, question_file_name, question_file_mime_type
         FROM learn_homeworks
        WHERE id = $1 AND class_id = $2`,
      [homeworkId, classId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_QFILE_GET] Reading question sheet of homework ${homeworkId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  if (!isOwner && row.status !== "published") {
    return { outcome: "not_found" };
  }
  if (row.question_file_public_id === null || row.question_file_name === null || row.question_file_mime_type === null) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "found",
    publicId: row.question_file_public_id,
    fileName: row.question_file_name,
    mimeType: row.question_file_mime_type,
  };
};

// ===========================================================================
// GET /learn/classes/:classId/homeworks/workspace
// Dedicated tab data for Teacher (6 tabs) and Student (5 tabs).
// ===========================================================================
export const getClassHomeworkWorkspace = async (
  userId: string,
  classId: string,
): Promise<{ outcome: "ok"; workspace: LearnClassHomeworkWorkspaceView } | { outcome: "not_found" }> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_WORKSPACE] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  const isOwner = memberRow.role === "owner";

  let listed;
  try {
    listed = await listClassHomeworks(userId, classId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_WORKSPACE] Listing homeworks in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (listed.outcome !== "listed") {
    return { outcome: "not_found" };
  }

  if (isOwner) {
    const drafts: LearnHomeworkSummaryView[] = [];
    const published: LearnHomeworkSummaryView[] = [];
    for (const hw of listed.homeworks) {
      if (hw.status === "draft") {
        drafts.push(hw);
      } else {
        published.push(hw);
      }
    }

    let subsRes;
    let appealsRes;
    try {
      subsRes = await pool.query<{
        id: string;
        homework_id: string;
        homework_title: string;
        has_marking_scheme: boolean;
        student_id: string;
        username: string;
        display_name: string;
        avatar_url: string | null;
        status: LearnHomeworkSubmissionStatus;
        started_at: Date;
        expires_at: Date | null;
        submitted_at: Date | null;
        auto_submitted: boolean;
        is_late: boolean;
        late_seconds: number;
        total_score: number | null;
        max_score: number;
        graded_at: Date | null;
        released_at: Date | null;
        can_appeal: boolean;
        appeal_regrade_pending: boolean;
        appealed_at: Date | null;
        resolved_at: Date | null;
        latest_appeal_message: string | null;
        latest_teacher_comment: string | null;
        latest_appeal_decision: LearnHomeworkAppealDecision | null;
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
                s.student_id, u.username, u.display_name, u.avatar_url,
                s.status, s.started_at, s.expires_at, s.submitted_at, s.auto_submitted,
                s.is_late, s.late_seconds, s.total_score::double precision AS total_score,
                s.max_score::double precision AS max_score,
                s.graded_at, s.released_at, s.can_appeal, s.appeal_regrade_pending,
                s.appealed_at, s.resolved_at,
                (SELECT a.student_message FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_appeal_message,
                (SELECT a.teacher_comment FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_teacher_comment,
                (SELECT a.decision FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_appeal_decision,
                s.ai_draft_total_score::double precision AS ai_draft_total_score, s.ai_draft_overall_feedback, s.ai_draft_provider,
                s.ai_draft_model, s.ai_draft_graded_at, s.ai_draft_needs_review
           FROM learn_homework_submissions s
           JOIN learn_homeworks h ON h.id = s.homework_id
           JOIN users u ON u.id = s.student_id
          WHERE h.class_id = $1 AND s.status IN ('submitted', 'graded', 'released')
          ORDER BY s.appeal_regrade_pending DESC, coalesce(s.released_at, s.graded_at, s.submitted_at, s.updated_at) DESC, s.id DESC`,
        [classId],
      );

      appealsRes = await pool.query<{
        id: string;
        submission_id: string;
        homework_id: string;
        homework_title: string;
        student_id: string;
        username: string;
        display_name: string;
        avatar_url: string | null;
        round_number: number;
        student_message: string;
        previous_score: number | null;
        new_score: number | null;
        max_score: number;
        decision: LearnHomeworkAppealDecision;
        teacher_comment: string;
        allow_reappeal: boolean | null;
        submission_status: LearnHomeworkSubmissionStatus;
        can_appeal: boolean;
        decided_at: Date | null;
        created_at: Date;
      }>(
        `SELECT a.id, a.submission_id, a.homework_id, h.title AS homework_title,
                a.student_id, u.username, u.display_name, u.avatar_url,
                a.round_number, a.student_message,
                a.previous_score::double precision AS previous_score,
                a.new_score::double precision AS new_score,
                s.max_score::double precision AS max_score, a.decision, a.teacher_comment, a.allow_reappeal,
                s.status AS submission_status, s.can_appeal, a.decided_at, a.created_at
           FROM learn_homework_appeals a
           JOIN learn_homework_submissions s ON s.id = a.submission_id
           JOIN learn_homeworks h ON h.id = a.homework_id
           JOIN users u ON u.id = a.student_id
          WHERE h.class_id = $1 AND a.decision = 'pending' AND s.status = 'appealed'
          ORDER BY a.created_at ASC, a.id ASC`,
        [classId],
      );
    } catch (err) {
      process.stderr.write(
        `[LEARN_HW_WORKSPACE] Loading teacher workspace for class ${classId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    const ungraded: LearnHomeworkSubmissionSummaryView[] = [];
    const graded: LearnHomeworkSubmissionSummaryView[] = [];
    const released: LearnHomeworkSubmissionSummaryView[] = [];

    for (const row of subsRes.rows) {
      let aiDraft: LearnHomeworkAiDraftSummaryView | null = null;
      if (
        row.ai_draft_graded_at !== null &&
        row.ai_draft_total_score !== null &&
        row.ai_draft_provider !== null &&
        row.ai_draft_model !== null
      ) {
        aiDraft = {
          totalScore: row.ai_draft_total_score,
          overallFeedback: row.ai_draft_overall_feedback,
          provider: row.ai_draft_provider,
          model: row.ai_draft_model,
          gradedAt: row.ai_draft_graded_at.toISOString(),
          needsReview: row.ai_draft_needs_review,
        };
      }
      const view: LearnHomeworkSubmissionSummaryView = {
        id: row.id,
        homeworkId: row.homework_id,
        homeworkTitle: row.homework_title,
        hasMarkingScheme: row.has_marking_scheme,
        student: {
          id: row.student_id,
          username: row.username,
          displayName: row.display_name,
          profileImage: row.avatar_url,
        },
        status: row.status,
        startedAt: row.started_at.toISOString(),
        expiresAt: row.expires_at === null ? null : row.expires_at.toISOString(),
        submittedAt: row.submitted_at === null ? null : row.submitted_at.toISOString(),
        autoSubmitted: row.auto_submitted,
        isLate: row.is_late,
        lateSeconds: row.late_seconds,
        totalScore: row.total_score,
        maxScore: row.max_score,
        gradedAt: row.graded_at === null ? null : row.graded_at.toISOString(),
        releasedAt: row.released_at === null ? null : row.released_at.toISOString(),
        canAppeal: row.can_appeal,
        appealRegradePending: row.appeal_regrade_pending,
        appealedAt: row.appealed_at === null ? null : row.appealed_at.toISOString(),
        resolvedAt: row.resolved_at === null ? null : row.resolved_at.toISOString(),
        latestAppealMessage: row.latest_appeal_message,
        latestTeacherComment: row.latest_teacher_comment,
        latestAppealDecision: row.latest_appeal_decision,
        aiDraft: aiDraft,
      };
      if (row.status === "submitted") {
        ungraded.push(view);
      } else if (row.status === "graded") {
        graded.push(view);
      } else if (row.status === "released") {
        released.push(view);
      }
    }

    const appeals: LearnHomeworkAppealView[] = [];
    for (const row of appealsRes.rows) {
      appeals.push({
        id: row.id,
        submissionId: row.submission_id,
        homeworkId: row.homework_id,
        homeworkTitle: row.homework_title,
        student: {
          id: row.student_id,
          username: row.username,
          displayName: row.display_name,
          profileImage: row.avatar_url,
        },
        roundNumber: row.round_number,
        studentMessage: row.student_message,
        previousScore: row.previous_score,
        newScore: row.new_score,
        maxScore: row.max_score,
        decision: row.decision,
        teacherComment: row.teacher_comment,
        allowReappeal: row.allow_reappeal,
        submissionStatus: row.submission_status,
        canAppealNow: row.submission_status === "released" && row.can_appeal,
        decidedAt: row.decided_at === null ? null : row.decided_at.toISOString(),
        createdAt: row.created_at.toISOString(),
      });
    }

    return {
      outcome: "ok",
      workspace: {
        role: "owner",
        drafts: drafts,
        published: published,
        ungraded: ungraded,
        graded: graded,
        released: released,
        appeals: appeals,
      },
    };
  }

  // Participant (Student) 4-tab workspace (Homeworks, Submitted, Graded, Appeals)
  let studentSubsRes;
  let studentAppealsRes;
  try {
    studentSubsRes = await pool.query<{
      id: string;
      homework_id: string;
      homework_title: string;
      status: LearnHomeworkSubmissionStatus;
      started_at: Date;
      expires_at: Date | null;
      submitted_at: Date | null;
      auto_submitted: boolean;
      is_late: boolean;
      late_seconds: number;
      total_score: number | null;
      max_score: number;
      graded_at: Date | null;
      released_at: Date | null;
      can_appeal: boolean;
      appeal_regrade_pending: boolean;
      appealed_at: Date | null;
      resolved_at: Date | null;
      latest_appeal_message: string | null;
      latest_teacher_comment: string | null;
      latest_appeal_decision: LearnHomeworkAppealDecision | null;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT s.id, s.homework_id, h.title AS homework_title,
              s.status, s.started_at, s.expires_at, s.submitted_at, s.auto_submitted,
              s.is_late, s.late_seconds, s.total_score::double precision AS total_score,
              s.max_score::double precision AS max_score,
              s.graded_at, s.released_at, s.can_appeal, s.appeal_regrade_pending,
              s.appealed_at, s.resolved_at,
              (SELECT a.student_message FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_appeal_message,
              (SELECT a.teacher_comment FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_teacher_comment,
              (SELECT a.decision FROM learn_homework_appeals a WHERE a.submission_id = s.id ORDER BY a.round_number DESC LIMIT 1) AS latest_appeal_decision,
              u.username, u.display_name, u.avatar_url
         FROM learn_homework_submissions s
         JOIN learn_homeworks h ON h.id = s.homework_id
         JOIN users u ON u.id = s.student_id
        WHERE h.class_id = $1 AND s.student_id = $2 AND s.status <> 'pending'
        ORDER BY s.appeal_regrade_pending DESC, coalesce(s.released_at, s.appealed_at, s.submitted_at, s.updated_at) DESC, s.id DESC`,
      [classId, userId],
    );

    studentAppealsRes = await pool.query<{
      id: string;
      submission_id: string;
      homework_id: string;
      homework_title: string;
      round_number: number;
      student_message: string;
      previous_score: number | null;
      new_score: number | null;
      max_score: number;
      decision: LearnHomeworkAppealDecision;
      teacher_comment: string;
      allow_reappeal: boolean | null;
      submission_status: LearnHomeworkSubmissionStatus;
      can_appeal: boolean;
      decided_at: Date | null;
      created_at: Date;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT a.id, a.submission_id, a.homework_id, h.title AS homework_title,
              a.round_number, a.student_message,
              a.previous_score::double precision AS previous_score,
              a.new_score::double precision AS new_score,
              s.max_score::double precision AS max_score, a.decision, a.teacher_comment, a.allow_reappeal,
              s.status AS submission_status, s.can_appeal, a.decided_at, a.created_at,
              u.username, u.display_name, u.avatar_url
         FROM learn_homework_appeals a
         JOIN learn_homework_submissions s ON s.id = a.submission_id
         JOIN learn_homeworks h ON h.id = a.homework_id
         JOIN users u ON u.id = a.student_id
        WHERE h.class_id = $1 AND a.student_id = $2 AND a.decision = 'pending' AND s.status = 'appealed'
        ORDER BY a.created_at DESC, a.round_number DESC`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_HW_WORKSPACE] Loading student workspace for user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Tab 1 (Homeworks): published homeworks the student has NOT submitted yet (null or pending)
  const openHomeworks: LearnHomeworkSummaryView[] = [];
  for (const hw of listed.homeworks) {
    if (hw.mySubmission === null || hw.mySubmission.status === "pending") {
      openHomeworks.push(hw);
    }
  }

  const submitted: LearnHomeworkSubmissionSummaryView[] = [];
  const graded: LearnHomeworkSubmissionSummaryView[] = [];

  for (const row of studentSubsRes.rows) {
    const showGrade = row.status === "released" || row.status === "appealed";
    const visibleStatus: LearnHomeworkSubmissionStatus = row.status === "graded" ? "submitted" : row.status;
    const view: LearnHomeworkSubmissionSummaryView = {
      id: row.id,
      homeworkId: row.homework_id,
      homeworkTitle: row.homework_title,
      student: {
        id: userId,
        username: row.username,
        displayName: row.display_name,
        profileImage: row.avatar_url,
      },
      status: visibleStatus,
      startedAt: row.started_at.toISOString(),
      expiresAt: row.expires_at === null ? null : row.expires_at.toISOString(),
      submittedAt: row.submitted_at === null ? null : row.submitted_at.toISOString(),
      autoSubmitted: row.auto_submitted,
      isLate: row.is_late,
      lateSeconds: row.late_seconds,
      totalScore: showGrade ? row.total_score : null,
      maxScore: row.max_score,
      gradedAt: showGrade && row.graded_at !== null ? row.graded_at.toISOString() : null,
      releasedAt: showGrade && row.released_at !== null ? row.released_at.toISOString() : null,
      canAppeal: row.can_appeal,
      appealRegradePending: row.appeal_regrade_pending,
      appealedAt: row.appealed_at === null ? null : row.appealed_at.toISOString(),
      resolvedAt: row.resolved_at === null ? null : row.resolved_at.toISOString(),
      latestAppealMessage: row.latest_appeal_message,
      latestTeacherComment: row.latest_teacher_comment,
      latestAppealDecision: row.latest_appeal_decision,
      aiDraft: null,
    };

    if (row.status === "submitted" || row.status === "graded") {
      // Includes approved appeals waiting for re-grade & re-release (marked via appealRegradePending)
      submitted.push(view);
    } else if (row.status === "released" || row.status === "appealed") {
      // Released marks (and pending appeals before approval) stay visible in Graded totals.
      graded.push(view);
    }
  }

  const appeals: LearnHomeworkAppealView[] = [];
  for (const row of studentAppealsRes.rows) {
    const visibleSubStatus: LearnHomeworkSubmissionStatus =
      row.submission_status === "graded" ? "submitted" : row.submission_status;
    appeals.push({
      id: row.id,
      submissionId: row.submission_id,
      homeworkId: row.homework_id,
      homeworkTitle: row.homework_title,
      student: {
        id: userId,
        username: row.username,
        displayName: row.display_name,
        profileImage: row.avatar_url,
      },
      roundNumber: row.round_number,
      studentMessage: row.student_message,
      previousScore: row.previous_score,
      newScore: row.new_score,
      maxScore: row.max_score,
      decision: row.decision,
      teacherComment: row.teacher_comment,
      allowReappeal: row.allow_reappeal,
      submissionStatus: visibleSubStatus,
      canAppealNow: row.submission_status === "released" && row.can_appeal,
      decidedAt: row.decided_at === null ? null : row.decided_at.toISOString(),
      createdAt: row.created_at.toISOString(),
    });
  }

  return {
    outcome: "ok",
    workspace: {
      role: "participant",
      homeworks: openHomeworks,
      submitted: submitted,
      graded: graded,
      appeals: appeals,
    },
  };
};
