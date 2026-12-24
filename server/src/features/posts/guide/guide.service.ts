// src/features/posts/guide/guide.service.ts
//
// Database and Cloudinary work for the steps and sections of GUIDE posts. Expected
// outcomes are RETURNED as { outcome: "..." }; only unexpected failures are THROWN.
//
// Who may change them: the post's author, or a super admin (same rule as editing the
// post). Posts whose author deleted their account can only be changed by a super admin.
//
// Order: steps (per post) and sections (per step) have positions 1..n without gaps.
// Every write locks the POST row first (SELECT ... FOR UPDATE), so two changes to the
// same guide run one after the other and positions can't get mixed up; the unique
// (parent, position) constraints are checked at COMMIT, so shifting is safe.
//
// Reading is split so a long guide never loads at once: the OUTLINE (titles and
// positions only) and ONE STEP in full, when the reader opens it. Every write answers
// with the new outline (other items' positions may have moved) and the full step that
// changed.
//
// Section images: uploaded BEFORE the transaction, deleted again if it fails; replaced
// or removed images are deleted from Cloudinary AFTER the commit.
import { inspect } from "node:util";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../../db/psql.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS, cloudinaryAgent } from "../../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../../config/env.ts";
import type { UserRole } from "../../auth/auth.types.ts";
import {
  MAX_SECTIONS_PER_STEP,
  MAX_STEPS_PER_GUIDE,
  POST_IMAGE_MAX_DIMENSION,
  ROLES_THAT_CAN_EDIT_ANY_POST,
  SECTION_IMAGES_SUBFOLDER,
} from "../posts.types.ts";
import type {
  GetGuideOutlineResult,
  GetStepResult,
  GuideSection,
  GuideStepOutline,
  IncomingPostImage,
  NewSectionInput,
  NewStepInput,
  SectionChangesInput,
  SectionWriteResult,
  StepChangesInput,
  StepWriteResult,
} from "../posts.types.ts";

type StepRow = {
  id: string;
  title: string;
  description: string;
  position: number;
  created_at: string;
  updated_at: string;
  sections: {
    id: string;
    title: string | null;
    content: string;
    videoUrl: string | null;
    imageUrl: string | null;
    imageWidth: number | null;
    imageHeight: number | null;
    position: number;
    createdAt: string;
    updatedAt: string;
  }[];
};

// ===========================================================================
// GET /posts/:postId/steps   (the outline; also used to answer every write)
// ===========================================================================
// Titles and positions only (no descriptions, no section contents), so it stays small
// however long the guide is. A step's full content comes from getStep.
// viewerId: a draft guide exists only for its author.
export const getGuideOutline = async (
  postId: string,
  viewerId: string | null,
): Promise<GetGuideOutlineResult> => {
  let postResult;
  try {
    postResult = await pool.query<{ id: string }>(
      `SELECT p.id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.id = $1
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND (p.published_at IS NOT NULL OR p.author_id = $2::uuid)`,
      [postId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_OUTLINE_GET] Reading post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (postResult.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  let result;
  try {
    result = await pool.query<GuideStepOutline>(
      `SELECT s.id,
              s.title,
              s.position,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', g.id,
                            'title', g.title,
                            'position', g.position,
                            'hasImage', g.image_url IS NOT NULL,
                            'hasVideo', g.video_url IS NOT NULL
                          )
                          ORDER BY g.position
                        )
                   FROM guide_sections g
                  WHERE g.step_id = s.id),
                '[]'::json
              ) AS sections
         FROM guide_steps s
        WHERE s.post_id = $1
        ORDER BY s.position`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_OUTLINE_GET] Reading the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const steps: GuideStepOutline[] = [];
  for (const row of result.rows) {
    steps.push({
      id: row.id,
      title: row.title,
      position: row.position,
      sections: row.sections,
    });
  }

  return { outcome: "found", steps: steps };
};

// ===========================================================================
// GET /posts/:postId/steps/:stepId   (one step in full; also used to answer writes)
// ===========================================================================
// viewerId: a draft guide exists only for its author.
export const getStep = async (
  postId: string,
  stepId: string,
  viewerId: string | null,
): Promise<GetStepResult> => {
  let postResult;
  try {
    postResult = await pool.query<{ id: string }>(
      `SELECT p.id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.id = $1
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND (p.published_at IS NOT NULL OR p.author_id = $2::uuid)`,
      [postId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_GET] Reading post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (postResult.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  let result;
  try {
    result = await pool.query<StepRow>(
      `SELECT s.id,
              s.title,
              s.description,
              s.position,
              to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', g.id,
                            'title', g.title,
                            'content', g.content,
                            'videoUrl', g.video_url,
                            'imageUrl', g.image_url,
                            'imageWidth', g.image_width,
                            'imageHeight', g.image_height,
                            'position', g.position,
                            'createdAt', to_char(g.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                            'updatedAt', to_char(g.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                          )
                          ORDER BY g.position
                        )
                   FROM guide_sections g
                  WHERE g.step_id = s.id),
                '[]'::json
              ) AS sections
         FROM guide_steps s
        WHERE s.id = $1
          AND s.post_id = $2`,
      [stepId, postId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_GET] Reading step ${stepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "step_not_found" };
  }

  const sections: GuideSection[] = [];
  for (const sectionRow of row.sections) {
    let image = null;
    if (sectionRow.imageUrl !== null && sectionRow.imageWidth !== null && sectionRow.imageHeight !== null) {
      image = { url: sectionRow.imageUrl, width: sectionRow.imageWidth, height: sectionRow.imageHeight };
    }
    sections.push({
      id: sectionRow.id,
      title: sectionRow.title,
      content: sectionRow.content,
      videoUrl: sectionRow.videoUrl,
      image: image,
      position: sectionRow.position,
      createdAt: sectionRow.createdAt,
      updatedAt: sectionRow.updatedAt,
    });
  }

  return {
    outcome: "found",
    step: {
      id: row.id,
      title: row.title,
      description: row.description,
      position: row.position,
      sections: sections,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  };
};

// ===========================================================================
// POST /posts/:postId/steps
// ===========================================================================
export const createStep = async (
  userId: string,
  role: UserRole,
  postId: string,
  input: NewStepInput,
): Promise<StepWriteResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_CREATE] Getting a database connection for post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "too_many_steps" | null = null;
  let newStepId: string | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; category: string }>(
        "SELECT author_id, category FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else {
        let roleCanEditAny = false;
        for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
          if (allowedRole === role) {
            roleCanEditAny = true;
          }
        }
        if (lockedRow.author_id !== userId && !roleCanEditAny) {
          abortOutcome = "forbidden";
        } else if (lockedRow.category !== "GUIDE") {
          abortOutcome = "wrong_category";
        }
      }

      if (abortOutcome === null) {
        const counted = await client.query<{ steps_count: string }>(
          "SELECT count(*) AS steps_count FROM guide_steps WHERE post_id = $1",
          [postId],
        );
        const stepsCount = Number(counted.rows[0]?.steps_count ?? 0);

        if (stepsCount >= MAX_STEPS_PER_GUIDE) {
          abortOutcome = "too_many_steps";
        } else {
          // No position, or one past the end: append.
          let position = stepsCount + 1;
          if (input.position !== null && input.position <= stepsCount) {
            position = input.position;
          }

          // Make room: every step at or after the new position moves down by one.
          await client.query(
            "UPDATE guide_steps SET position = position + 1 WHERE post_id = $1 AND position >= $2",
            [postId, position],
          );
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO guide_steps (post_id, title, description, position)
             VALUES ($1, $2, $3, $4)
             RETURNING id`,
            [postId, input.title, input.description, position],
          );
          const insertedRow = inserted.rows[0];
          if (insertedRow !== undefined) {
            newStepId = insertedRow.id;
          }

          // The pictures the editor just uploaded into this step now belong to the guide's
          // post. Pictures uploaded by someone else, or hosted elsewhere, stay as they are.
          await client.query(
            `UPDATE post_content_images
                SET post_id = $1
              WHERE post_id IS NULL
                AND uploader_id = $2
                AND url = ANY ($3::text[])`,
            [postId, userId, input.contentImageUrls],
          );
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_STEP_CREATE] Adding a step to post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_STEP_CREATE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  if (newStepId === null) {
    // INSERT ... RETURNING always gives the id back; this only satisfies the types.
    throw new Error(`Step insert on post ${postId} returned no id`);
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_CREATE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }

  let changedStep;
  try {
    changedStep = await getStep(postId, newStepId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_CREATE] Reading back step ${newStepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (changedStep.outcome === "post_not_found") {
    return { outcome: "post_not_found" };
  }
  if (changedStep.outcome === "step_not_found") {
    return { outcome: "step_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: changedStep.step };
};

// ===========================================================================
// PATCH /posts/:postId/steps/:stepId
// ===========================================================================
export const updateStep = async (
  userId: string,
  role: UserRole,
  postId: string,
  stepId: string,
  changes: StepChangesInput,
): Promise<StepWriteResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_UPDATE] Getting a database connection for step ${stepId} of post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "step_not_found" | null = null;
  const droppedContentImagePublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; category: string }>(
        "SELECT author_id, category FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else {
        let roleCanEditAny = false;
        for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
          if (allowedRole === role) {
            roleCanEditAny = true;
          }
        }
        if (lockedRow.author_id !== userId && !roleCanEditAny) {
          abortOutcome = "forbidden";
        } else if (lockedRow.category !== "GUIDE") {
          abortOutcome = "wrong_category";
        }
      }

      let currentPosition = 0;
      if (abortOutcome === null) {
        const stepResult = await client.query<{ position: number }>(
          "SELECT position FROM guide_steps WHERE id = $1 AND post_id = $2",
          [stepId, postId],
        );
        const stepRow = stepResult.rows[0];
        if (stepRow === undefined) {
          abortOutcome = "step_not_found";
        } else {
          currentPosition = stepRow.position;
        }
      }

      if (abortOutcome === null) {
        if (changes.position !== undefined && changes.position !== currentPosition) {
          const counted = await client.query<{ steps_count: string }>(
            "SELECT count(*) AS steps_count FROM guide_steps WHERE post_id = $1",
            [postId],
          );
          const stepsCount = Number(counted.rows[0]?.steps_count ?? 0);

          // Past the end means "last".
          let newPosition = changes.position;
          if (newPosition > stepsCount) {
            newPosition = stepsCount;
          }

          if (newPosition < currentPosition) {
            // Moving up: the steps in between move down by one.
            await client.query(
              `UPDATE guide_steps SET position = position + 1
                WHERE post_id = $1 AND position >= $2 AND position < $3`,
              [postId, newPosition, currentPosition],
            );
          }
          if (newPosition > currentPosition) {
            // Moving down: the steps in between move up by one.
            await client.query(
              `UPDATE guide_steps SET position = position - 1
                WHERE post_id = $1 AND position > $2 AND position <= $3`,
              [postId, currentPosition, newPosition],
            );
          }
          if (newPosition !== currentPosition) {
            await client.query("UPDATE guide_steps SET position = $2 WHERE id = $1", [stepId, newPosition]);
          }
        }

        if (changes.title !== undefined || changes.description !== undefined) {
          await client.query(
            `UPDATE guide_steps
                SET title       = CASE WHEN $2::boolean THEN $3 ELSE title END,
                    description = CASE WHEN $4::boolean THEN $5 ELSE description END
              WHERE id = $1`,
            [
              stepId,
              changes.title !== undefined,
              changes.title ?? null,
              changes.description !== undefined,
              changes.description ?? null,
            ],
          );
        }

        if (changes.contentImageUrls !== undefined) {
          // The pictures the editor just uploaded into this step now belong to the guide's
          // post. Pictures uploaded by someone else, or hosted elsewhere, stay as they are.
          await client.query(
            `UPDATE post_content_images
                SET post_id = $1
              WHERE post_id IS NULL
                AND uploader_id = $2
                AND url = ANY ($3::text[])`,
            [postId, userId, changes.contentImageUrls],
          );

          // Pictures of this guide that no part of it shows any more (not the post, not a
          // step, not a section) are deleted; their files go after COMMIT. Checking the whole
          // guide keeps a picture copied into two parts until both stop showing it.
          const unusedContentImages = await client.query<{ public_id: string }>(
            `DELETE FROM post_content_images i
              WHERE i.post_id = $1
                AND NOT EXISTS (
                      SELECT 1 FROM posts p
                       WHERE p.id = $1 AND strpos(replace(p.content, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_steps s
                       WHERE s.post_id = $1 AND strpos(replace(s.description, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_sections g
                        JOIN guide_steps s ON s.id = g.step_id
                       WHERE s.post_id = $1 AND strpos(replace(g.content, '&amp;', '&'), i.url) > 0)
              RETURNING i.public_id`,
            [postId],
          );
          for (const unusedRow of unusedContentImages.rows) {
            droppedContentImagePublicIds.push(unusedRow.public_id);
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_STEP_UPDATE] Editing step ${stepId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_STEP_UPDATE] ROLLBACK failed for step ${stepId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  const contentImageDestroyPromises = [];
  for (const publicId of droppedContentImagePublicIds) {
    contentImageDestroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let contentImageDestroyResults: PromiseSettledResult<unknown>[];
  try {
    contentImageDestroyResults = await Promise.allSettled(contentImageDestroyPromises);
  } catch (err) {
    // The edit is saved; leftover files are not worth failing for.
    process.stderr.write(
      `[GUIDE_STEP_UPDATE] Waiting for the unused pictures of step ${stepId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    contentImageDestroyResults = [];
  }
  for (let index = 0; index < contentImageDestroyResults.length; index++) {
    const destroyResult = contentImageDestroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[GUIDE_STEP_UPDATE] Deleting the unused picture ${String(droppedContentImagePublicIds[index])} of step ${stepId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_UPDATE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }

  let changedStep;
  try {
    changedStep = await getStep(postId, stepId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_UPDATE] Reading back step ${stepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (changedStep.outcome === "post_not_found") {
    return { outcome: "post_not_found" };
  }
  if (changedStep.outcome === "step_not_found") {
    return { outcome: "step_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: changedStep.step };
};

// ===========================================================================
// DELETE /posts/:postId/steps/:stepId   (its sections go with it)
// ===========================================================================
export const deleteStep = async (
  userId: string,
  role: UserRole,
  postId: string,
  stepId: string,
): Promise<StepWriteResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_DELETE] Getting a database connection for step ${stepId} of post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "step_not_found" | null = null;
  const imagePublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null }>(
        "SELECT author_id FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else {
        let roleCanEditAny = false;
        for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
          if (allowedRole === role) {
            roleCanEditAny = true;
          }
        }
        if (lockedRow.author_id !== userId && !roleCanEditAny) {
          abortOutcome = "forbidden";
        }
      }

      if (abortOutcome === null) {
        // The section images must be deleted from Cloudinary after the commit.
        const images = await client.query<{ image_public_id: string }>(
          `SELECT g.image_public_id
             FROM guide_sections g
             JOIN guide_steps s ON s.id = g.step_id
            WHERE s.id = $1 AND s.post_id = $2 AND g.image_public_id IS NOT NULL`,
          [stepId, postId],
        );
        for (const imageRow of images.rows) {
          imagePublicIds.push(imageRow.image_public_id);
        }

        const deleted = await client.query<{ position: number }>(
          "DELETE FROM guide_steps WHERE id = $1 AND post_id = $2 RETURNING position",
          [stepId, postId],
        );
        const deletedRow = deleted.rows[0];
        if (deletedRow === undefined) {
          abortOutcome = "step_not_found";
        } else {
          // Close the gap.
          await client.query(
            "UPDATE guide_steps SET position = position - 1 WHERE post_id = $1 AND position > $2",
            [postId, deletedRow.position],
          );

          // Pictures of this guide that no part of it shows any more (not the post, not a
          // step, not a section) are deleted; their files go after COMMIT. Checking the whole
          // guide keeps a picture copied into two parts until both stop showing it.
          const unusedContentImages = await client.query<{ public_id: string }>(
            `DELETE FROM post_content_images i
              WHERE i.post_id = $1
                AND NOT EXISTS (
                      SELECT 1 FROM posts p
                       WHERE p.id = $1 AND strpos(replace(p.content, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_steps s
                       WHERE s.post_id = $1 AND strpos(replace(s.description, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_sections g
                        JOIN guide_steps s ON s.id = g.step_id
                       WHERE s.post_id = $1 AND strpos(replace(g.content, '&amp;', '&'), i.url) > 0)
              RETURNING i.public_id`,
            [postId],
          );
          for (const unusedRow of unusedContentImages.rows) {
            imagePublicIds.push(unusedRow.public_id);
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_STEP_DELETE] Deleting step ${stepId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_STEP_DELETE] ROLLBACK failed for step ${stepId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  const destroyPromises = [];
  for (const publicId of imagePublicIds) {
    destroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let destroyResults;
  try {
    destroyResults = await Promise.allSettled(destroyPromises);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_DELETE] Waiting for the section images of deleted step ${stepId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  for (let index = 0; index < destroyResults.length; index++) {
    const destroyResult = destroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[GUIDE_STEP_DELETE] Deleting image ${String(imagePublicIds[index])} of deleted step ${stepId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_DELETE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: null };
};

// ===========================================================================
// POST /posts/:postId/steps/:stepId/sections
// ===========================================================================
export const createSection = async (
  userId: string,
  role: UserRole,
  postId: string,
  stepId: string,
  input: NewSectionInput,
  image: IncomingPostImage | null,
): Promise<SectionWriteResult> => {
  // --- 1. Check BEFORE uploading anything -------------------------------------------
  let precheck;
  try {
    precheck = await pool.query<{ author_id: string | null; category: string; step_exists: boolean }>(
      `SELECT p.author_id,
              p.category,
              EXISTS (SELECT 1 FROM guide_steps s WHERE s.id = $2 AND s.post_id = p.id) AS step_exists
         FROM posts p
        WHERE p.id = $1
          AND p.removed_at IS NULL`,
      [postId, stepId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Reading post ${postId} / step ${stepId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const precheckRow = precheck.rows[0];
  if (precheckRow === undefined) {
    return { outcome: "post_not_found" };
  }
  let roleCanEditAny = false;
  for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
    if (allowedRole === role) {
      roleCanEditAny = true;
    }
  }
  if (precheckRow.author_id !== userId && !roleCanEditAny) {
    return { outcome: "forbidden" };
  }
  if (precheckRow.category !== "GUIDE") {
    return { outcome: "wrong_category" };
  }
  if (!precheckRow.step_exists) {
    return { outcome: "step_not_found" };
  }

  // --- 2. Upload the image ------------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (image !== null) {
    try {
      const base64Image = image.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${SECTION_IMAGES_SUBFOLDER}`,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: POST_IMAGE_MAX_DIMENSION,
            height: POST_IMAGE_MAX_DIMENSION,
            crop: "limit",
            quality: "auto",
          },
        ],
      });
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_CREATE] Cloudinary upload of a section image for step ${stepId} (user ${userId}, ${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      if (typeof err === "object" && err !== null && "http_code" in err && err.http_code === 400) {
        return { outcome: "invalid_image" };
      }
      return { outcome: "upload_failed" };
    }
  }

  // --- 3. Save ------------------------------------------------------------------------
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Getting a database connection for step ${stepId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[GUIDE_SECTION_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "step_not_found" | "too_many_sections" | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; category: string }>(
        "SELECT author_id, category FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else if (lockedRow.author_id !== userId && !roleCanEditAny) {
        abortOutcome = "forbidden";
      } else if (lockedRow.category !== "GUIDE") {
        abortOutcome = "wrong_category";
      }

      if (abortOutcome === null) {
        const stepResult = await client.query<{ id: string }>(
          "SELECT id FROM guide_steps WHERE id = $1 AND post_id = $2",
          [stepId, postId],
        );
        if (stepResult.rows[0] === undefined) {
          abortOutcome = "step_not_found";
        }
      }

      if (abortOutcome === null) {
        const counted = await client.query<{ sections_count: string }>(
          "SELECT count(*) AS sections_count FROM guide_sections WHERE step_id = $1",
          [stepId],
        );
        const sectionsCount = Number(counted.rows[0]?.sections_count ?? 0);

        if (sectionsCount >= MAX_SECTIONS_PER_STEP) {
          abortOutcome = "too_many_sections";
        } else {
          let position = sectionsCount + 1;
          if (input.position !== null && input.position <= sectionsCount) {
            position = input.position;
          }

          await client.query(
            "UPDATE guide_sections SET position = position + 1 WHERE step_id = $1 AND position >= $2",
            [stepId, position],
          );

          let imageUrl = null;
          let imagePublicId = null;
          let imageWidth = null;
          let imageHeight = null;
          if (uploaded !== null) {
            imageUrl = uploaded.secure_url;
            imagePublicId = uploaded.public_id;
            imageWidth = uploaded.width;
            imageHeight = uploaded.height;
          }

          await client.query(
            `INSERT INTO guide_sections
               (step_id, title, content, video_url, image_url, image_public_id, image_width, image_height, position)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              stepId,
              input.title,
              input.content,
              input.videoUrl,
              imageUrl,
              imagePublicId,
              imageWidth,
              imageHeight,
              position,
            ],
          );

          // The pictures the editor just uploaded into this section now belong to the guide's
          // post. Pictures uploaded by someone else, or hosted elsewhere, stay as they are.
          await client.query(
            `UPDATE post_content_images
                SET post_id = $1
              WHERE post_id IS NULL
                AND uploader_id = $2
                AND url = ANY ($3::text[])`,
            [postId, userId, input.contentImageUrls],
          );
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_CREATE] Adding a section to step ${stepId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_SECTION_CREATE] ROLLBACK failed for step ${stepId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[GUIDE_SECTION_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
          );
        }
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[GUIDE_SECTION_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    return { outcome: abortOutcome };
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }

  let changedStep;
  try {
    changedStep = await getStep(postId, stepId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Reading back step ${stepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (changedStep.outcome === "post_not_found") {
    return { outcome: "post_not_found" };
  }
  if (changedStep.outcome === "step_not_found") {
    return { outcome: "step_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: changedStep.step };
};

// ===========================================================================
// PATCH /posts/:postId/steps/:stepId/sections/:sectionId
// ===========================================================================
export const updateSection = async (
  userId: string,
  role: UserRole,
  postId: string,
  stepId: string,
  sectionId: string,
  changes: SectionChangesInput,
  image: IncomingPostImage | null,
): Promise<SectionWriteResult> => {
  // --- 1. Check BEFORE uploading anything -------------------------------------------
  let precheck;
  try {
    precheck = await pool.query<{ author_id: string | null; category: string; section_exists: boolean }>(
      `SELECT p.author_id,
              p.category,
              EXISTS (
                SELECT 1
                  FROM guide_sections g
                  JOIN guide_steps s ON s.id = g.step_id
                 WHERE g.id = $3 AND s.id = $2 AND s.post_id = p.id
              ) AS section_exists
         FROM posts p
        WHERE p.id = $1
          AND p.removed_at IS NULL`,
      [postId, stepId, sectionId],
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Reading post ${postId} / section ${sectionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const precheckRow = precheck.rows[0];
  if (precheckRow === undefined) {
    return { outcome: "post_not_found" };
  }
  let roleCanEditAny = false;
  for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
    if (allowedRole === role) {
      roleCanEditAny = true;
    }
  }
  if (precheckRow.author_id !== userId && !roleCanEditAny) {
    return { outcome: "forbidden" };
  }
  if (precheckRow.category !== "GUIDE") {
    return { outcome: "wrong_category" };
  }
  if (!precheckRow.section_exists) {
    return { outcome: "section_not_found" };
  }

  // --- 2. Upload the new image --------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (image !== null) {
    try {
      const base64Image = image.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${SECTION_IMAGES_SUBFOLDER}`,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: POST_IMAGE_MAX_DIMENSION,
            height: POST_IMAGE_MAX_DIMENSION,
            crop: "limit",
            quality: "auto",
          },
        ],
      });
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_UPDATE] Cloudinary upload of a section image for section ${sectionId} (user ${userId}, ${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      if (typeof err === "object" && err !== null && "http_code" in err && err.http_code === 400) {
        return { outcome: "invalid_image" };
      }
      return { outcome: "upload_failed" };
    }
  }

  // --- 3. Save ------------------------------------------------------------------------
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Getting a database connection for section ${sectionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[GUIDE_SECTION_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "section_not_found" | null = null;
  // The image that is replaced or removed: deleted from Cloudinary after the commit.
  let oldImagePublicId: string | null = null;
  const droppedContentImagePublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; category: string }>(
        "SELECT author_id, category FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else if (lockedRow.author_id !== userId && !roleCanEditAny) {
        abortOutcome = "forbidden";
      } else if (lockedRow.category !== "GUIDE") {
        abortOutcome = "wrong_category";
      }

      let currentPosition = 0;
      let currentImagePublicId: string | null = null;
      if (abortOutcome === null) {
        const sectionResult = await client.query<{ position: number; image_public_id: string | null }>(
          `SELECT g.position, g.image_public_id
             FROM guide_sections g
             JOIN guide_steps s ON s.id = g.step_id
            WHERE g.id = $1 AND s.id = $2 AND s.post_id = $3`,
          [sectionId, stepId, postId],
        );
        const sectionRow = sectionResult.rows[0];
        if (sectionRow === undefined) {
          abortOutcome = "section_not_found";
        } else {
          currentPosition = sectionRow.position;
          currentImagePublicId = sectionRow.image_public_id;
        }
      }

      if (abortOutcome === null) {
        if (changes.position !== undefined && changes.position !== currentPosition) {
          const counted = await client.query<{ sections_count: string }>(
            "SELECT count(*) AS sections_count FROM guide_sections WHERE step_id = $1",
            [stepId],
          );
          const sectionsCount = Number(counted.rows[0]?.sections_count ?? 0);

          let newPosition = changes.position;
          if (newPosition > sectionsCount) {
            newPosition = sectionsCount;
          }

          if (newPosition < currentPosition) {
            await client.query(
              `UPDATE guide_sections SET position = position + 1
                WHERE step_id = $1 AND position >= $2 AND position < $3`,
              [stepId, newPosition, currentPosition],
            );
          }
          if (newPosition > currentPosition) {
            await client.query(
              `UPDATE guide_sections SET position = position - 1
                WHERE step_id = $1 AND position > $2 AND position <= $3`,
              [stepId, currentPosition, newPosition],
            );
          }
          if (newPosition !== currentPosition) {
            await client.query("UPDATE guide_sections SET position = $2 WHERE id = $1", [sectionId, newPosition]);
          }
        }

        // A new image replaces the old one; removeImage clears it (without a new one).
        let imageChanges = false;
        let imageUrl = null;
        let imagePublicId = null;
        let imageWidth = null;
        let imageHeight = null;
        if (uploaded !== null) {
          imageChanges = true;
          imageUrl = uploaded.secure_url;
          imagePublicId = uploaded.public_id;
          imageWidth = uploaded.width;
          imageHeight = uploaded.height;
          oldImagePublicId = currentImagePublicId;
        } else if (changes.removeImage && currentImagePublicId !== null) {
          imageChanges = true;
          oldImagePublicId = currentImagePublicId;
        }

        await client.query(
          `UPDATE guide_sections
              SET title           = CASE WHEN $2::boolean THEN $3 ELSE title END,
                  content         = CASE WHEN $4::boolean THEN $5 ELSE content END,
                  video_url       = CASE WHEN $6::boolean THEN $7 ELSE video_url END,
                  image_url       = CASE WHEN $8::boolean THEN $9 ELSE image_url END,
                  image_public_id = CASE WHEN $8::boolean THEN $10 ELSE image_public_id END,
                  image_width     = CASE WHEN $8::boolean THEN $11::integer ELSE image_width END,
                  image_height    = CASE WHEN $8::boolean THEN $12::integer ELSE image_height END
            WHERE id = $1`,
          [
            sectionId,
            changes.title !== undefined,
            changes.title ?? null,
            changes.content !== undefined,
            changes.content ?? null,
            changes.videoUrl !== undefined,
            changes.videoUrl ?? null,
            imageChanges,
            imageUrl,
            imagePublicId,
            imageWidth,
            imageHeight,
          ],
        );

        if (changes.contentImageUrls !== undefined) {
          // The pictures the editor just uploaded into this section now belong to the guide's
          // post. Pictures uploaded by someone else, or hosted elsewhere, stay as they are.
          await client.query(
            `UPDATE post_content_images
                SET post_id = $1
              WHERE post_id IS NULL
                AND uploader_id = $2
                AND url = ANY ($3::text[])`,
            [postId, userId, changes.contentImageUrls],
          );

          // Pictures of this guide that no part of it shows any more (not the post, not a
          // step, not a section) are deleted; their files go after COMMIT. Checking the whole
          // guide keeps a picture copied into two parts until both stop showing it.
          const unusedContentImages = await client.query<{ public_id: string }>(
            `DELETE FROM post_content_images i
              WHERE i.post_id = $1
                AND NOT EXISTS (
                      SELECT 1 FROM posts p
                       WHERE p.id = $1 AND strpos(replace(p.content, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_steps s
                       WHERE s.post_id = $1 AND strpos(replace(s.description, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_sections g
                        JOIN guide_steps s ON s.id = g.step_id
                       WHERE s.post_id = $1 AND strpos(replace(g.content, '&amp;', '&'), i.url) > 0)
              RETURNING i.public_id`,
            [postId],
          );
          for (const unusedRow of unusedContentImages.rows) {
            droppedContentImagePublicIds.push(unusedRow.public_id);
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_UPDATE] Editing section ${sectionId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_SECTION_UPDATE] ROLLBACK failed for section ${sectionId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[GUIDE_SECTION_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
          );
        }
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[GUIDE_SECTION_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    return { outcome: abortOutcome };
  }

  if (oldImagePublicId !== null) {
    try {
      await cloudinary.uploader.destroy(oldImagePublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      // The edit is saved; a leftover file is not worth failing for.
      process.stderr.write(
        `[GUIDE_SECTION_UPDATE] Deleting the old image ${oldImagePublicId} of section ${sectionId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  const contentImageDestroyPromises = [];
  for (const publicId of droppedContentImagePublicIds) {
    contentImageDestroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let contentImageDestroyResults: PromiseSettledResult<unknown>[];
  try {
    contentImageDestroyResults = await Promise.allSettled(contentImageDestroyPromises);
  } catch (err) {
    // The edit is saved; leftover files are not worth failing for.
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Waiting for the unused pictures of section ${sectionId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    contentImageDestroyResults = [];
  }
  for (let index = 0; index < contentImageDestroyResults.length; index++) {
    const destroyResult = contentImageDestroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[GUIDE_SECTION_UPDATE] Deleting the unused picture ${String(droppedContentImagePublicIds[index])} of section ${sectionId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }

  let changedStep;
  try {
    changedStep = await getStep(postId, stepId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Reading back step ${stepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (changedStep.outcome === "post_not_found") {
    return { outcome: "post_not_found" };
  }
  if (changedStep.outcome === "step_not_found") {
    return { outcome: "step_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: changedStep.step };
};

// ===========================================================================
// DELETE /posts/:postId/steps/:stepId/sections/:sectionId
// ===========================================================================
export const deleteSection = async (
  userId: string,
  role: UserRole,
  postId: string,
  stepId: string,
  sectionId: string,
): Promise<SectionWriteResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Getting a database connection for section ${sectionId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "section_not_found" | null = null;
  let imagePublicId: string | null = null;
  const droppedContentImagePublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null }>(
        "SELECT author_id FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else {
        let roleCanEditAny = false;
        for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
          if (allowedRole === role) {
            roleCanEditAny = true;
          }
        }
        if (lockedRow.author_id !== userId && !roleCanEditAny) {
          abortOutcome = "forbidden";
        }
      }

      if (abortOutcome === null) {
        const deleted = await client.query<{ position: number; image_public_id: string | null }>(
          `DELETE FROM guide_sections g
            USING guide_steps s
            WHERE g.id = $1
              AND s.id = g.step_id
              AND s.id = $2
              AND s.post_id = $3
            RETURNING g.position, g.image_public_id`,
          [sectionId, stepId, postId],
        );
        const deletedRow = deleted.rows[0];
        if (deletedRow === undefined) {
          abortOutcome = "section_not_found";
        } else {
          imagePublicId = deletedRow.image_public_id;
          await client.query(
            "UPDATE guide_sections SET position = position - 1 WHERE step_id = $1 AND position > $2",
            [stepId, deletedRow.position],
          );

          // Pictures of this guide that no part of it shows any more (not the post, not a
          // step, not a section) are deleted; their files go after COMMIT. Checking the whole
          // guide keeps a picture copied into two parts until both stop showing it.
          const unusedContentImages = await client.query<{ public_id: string }>(
            `DELETE FROM post_content_images i
              WHERE i.post_id = $1
                AND NOT EXISTS (
                      SELECT 1 FROM posts p
                       WHERE p.id = $1 AND strpos(replace(p.content, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_steps s
                       WHERE s.post_id = $1 AND strpos(replace(s.description, '&amp;', '&'), i.url) > 0)
                AND NOT EXISTS (
                      SELECT 1 FROM guide_sections g
                        JOIN guide_steps s ON s.id = g.step_id
                       WHERE s.post_id = $1 AND strpos(replace(g.content, '&amp;', '&'), i.url) > 0)
              RETURNING i.public_id`,
            [postId],
          );
          for (const unusedRow of unusedContentImages.rows) {
            droppedContentImagePublicIds.push(unusedRow.public_id);
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_DELETE] Deleting section ${sectionId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[GUIDE_SECTION_DELETE] ROLLBACK failed for section ${sectionId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  if (imagePublicId !== null) {
    try {
      await cloudinary.uploader.destroy(imagePublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_DELETE] Deleting image ${imagePublicId} of deleted section ${sectionId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  const contentImageDestroyPromises = [];
  for (const publicId of droppedContentImagePublicIds) {
    contentImageDestroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let contentImageDestroyResults: PromiseSettledResult<unknown>[];
  try {
    contentImageDestroyResults = await Promise.allSettled(contentImageDestroyPromises);
  } catch (err) {
    // The edit is saved; leftover files are not worth failing for.
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Waiting for the unused pictures of deleted section ${sectionId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    contentImageDestroyResults = [];
  }
  for (let index = 0; index < contentImageDestroyResults.length; index++) {
    const destroyResult = contentImageDestroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[GUIDE_SECTION_DELETE] Deleting the unused picture ${String(droppedContentImagePublicIds[index])} of deleted section ${sectionId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  let outline;
  try {
    outline = await getGuideOutline(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Reading back the outline of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (outline.outcome !== "found") {
    return { outcome: "post_not_found" };
  }

  let changedStep;
  try {
    changedStep = await getStep(postId, stepId, userId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Reading back step ${stepId} of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (changedStep.outcome === "post_not_found") {
    return { outcome: "post_not_found" };
  }
  if (changedStep.outcome === "step_not_found") {
    return { outcome: "step_not_found" };
  }
  return { outcome: "done", steps: outline.steps, step: changedStep.step };
};
