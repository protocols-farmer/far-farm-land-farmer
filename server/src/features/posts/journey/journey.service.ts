// src/features/posts/journey/journey.service.ts
//
// Database and Cloudinary work for the journey (changelog) of PROJECT posts. Expected
// outcomes are RETURNED as { outcome: "..." }; only unexpected failures are THROWN.
//
// Who may change it: the post's author, or a super admin (same rule as editing the
// post). Posts whose author deleted their account can only be changed by a super admin.
//
// Entries are ordered by their date (newest first), not by a position, so a write only
// touches its own row. The post row is still locked (FOR UPDATE) so the entry cap and
// a category change of the post can't race with a new entry.
//
// Entry images: uploaded BEFORE the transaction, deleted again if it fails; replaced or
// removed images are deleted from Cloudinary AFTER the commit.
import { inspect } from "node:util";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../../db/psql.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS, cloudinaryAgent } from "../../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../../config/env.ts";
import type { UserRole } from "../../auth/auth.types.ts";
import {
  JOURNEY_IMAGES_SUBFOLDER,
  MAX_JOURNEY_ENTRIES_PER_PROJECT,
  POST_IMAGE_MAX_DIMENSION,
  ROLES_THAT_CAN_EDIT_ANY_POST,
} from "../posts.types.ts";
import type {
  GetJourneyResult,
  IncomingPostImage,
  JourneyCategory,
  JourneyDeleteResult,
  JourneyEntry,
  JourneyEntryChangesInput,
  JourneyWriteResult,
  NewJourneyEntryInput,
} from "../posts.types.ts";

type JourneyEntryRow = {
  id: string;
  version: string;
  entry_date: string;
  title: string;
  description: string;
  category: JourneyCategory;
  image_url: string | null;
  image_width: number | null;
  image_height: number | null;
  link_url: string | null;
  created_at: string;
  updated_at: string;
};

// ===========================================================================
// GET /posts/:postId/journey
// ===========================================================================
// viewerId: a draft project exists only for its author.
export const getJourney = async (
  postId: string,
  viewerId: string | null,
): Promise<GetJourneyResult> => {
  let postResult;
  try {
    postResult = await pool.query<{ category: string }>(
      `SELECT p.category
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
      `[JOURNEY_GET] Reading post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (postResult.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  let result;
  try {
    result = await pool.query<JourneyEntryRow>(
      `SELECT id,
              version,
              to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
              title,
              description,
              category,
              image_url,
              image_width,
              image_height,
              link_url,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
         FROM project_journey_entries
        WHERE post_id = $1
        ORDER BY entry_date DESC, created_at DESC, id DESC`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_GET] Reading the journey of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const entries: JourneyEntry[] = [];
  for (const row of result.rows) {
    let image = null;
    if (row.image_url !== null && row.image_width !== null && row.image_height !== null) {
      image = { url: row.image_url, width: row.image_width, height: row.image_height };
    }
    entries.push({
      id: row.id,
      version: row.version,
      date: row.entry_date,
      title: row.title,
      description: row.description,
      category: row.category,
      image: image,
      linkUrl: row.link_url,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  return { outcome: "found", entries: entries };
};

// ===========================================================================
// POST /posts/:postId/journey
// ===========================================================================
export const createJourneyEntry = async (
  userId: string,
  role: UserRole,
  postId: string,
  input: NewJourneyEntryInput,
  image: IncomingPostImage | null,
): Promise<JourneyWriteResult> => {
  // --- 1. Check BEFORE uploading anything -------------------------------------------
  let precheck;
  try {
    precheck = await pool.query<{ author_id: string | null; category: string }>(
      "SELECT author_id, category FROM posts WHERE id = $1 AND removed_at IS NULL",
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_CREATE] Reading post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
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
  if (precheckRow.category !== "PROJECT") {
    return { outcome: "wrong_category" };
  }

  // --- 2. Upload the image ------------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (image !== null) {
    try {
      const base64Image = image.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${JOURNEY_IMAGES_SUBFOLDER}`,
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
        `[JOURNEY_CREATE] Cloudinary upload of a journey image for post ${postId} (user ${userId}, ${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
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
      `[JOURNEY_CREATE] Getting a database connection for post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[JOURNEY_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "too_many_entries" | null = null;
  let savedRow: JourneyEntryRow | undefined = undefined;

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
      } else if (lockedRow.category !== "PROJECT") {
        abortOutcome = "wrong_category";
      }

      if (abortOutcome === null) {
        const counted = await client.query<{ entries_count: string }>(
          "SELECT count(*) AS entries_count FROM project_journey_entries WHERE post_id = $1",
          [postId],
        );
        const entriesCount = Number(counted.rows[0]?.entries_count ?? 0);

        if (entriesCount >= MAX_JOURNEY_ENTRIES_PER_PROJECT) {
          abortOutcome = "too_many_entries";
        } else {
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

          const inserted = await client.query<JourneyEntryRow>(
            `INSERT INTO project_journey_entries
               (post_id, version, entry_date, title, description, category,
                image_url, image_public_id, image_width, image_height, link_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id,
                       version,
                       to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
                       title,
                       description,
                       category,
                       image_url,
                       image_width,
                       image_height,
                       link_url,
                       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`,
            [
              postId,
              input.version,
              input.date,
              input.title,
              input.description,
              input.category,
              imageUrl,
              imagePublicId,
              imageWidth,
              imageHeight,
              input.linkUrl,
            ],
          );
          savedRow = inserted.rows[0];
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[JOURNEY_CREATE] Adding a journey entry to post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[JOURNEY_CREATE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[JOURNEY_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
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
          `[JOURNEY_CREATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    return { outcome: abortOutcome };
  }

  if (savedRow === undefined) {
    // INSERT ... RETURNING always gives the row back; this only satisfies the types.
    throw new Error(`Journey entry insert for post ${postId} returned no row`);
  }

  let savedImage = null;
  if (savedRow.image_url !== null && savedRow.image_width !== null && savedRow.image_height !== null) {
    savedImage = { url: savedRow.image_url, width: savedRow.image_width, height: savedRow.image_height };
  }
  return {
    outcome: "done",
    entry: {
      id: savedRow.id,
      version: savedRow.version,
      date: savedRow.entry_date,
      title: savedRow.title,
      description: savedRow.description,
      category: savedRow.category,
      image: savedImage,
      linkUrl: savedRow.link_url,
      createdAt: savedRow.created_at,
      updatedAt: savedRow.updated_at,
    },
  };
};

// ===========================================================================
// PATCH /posts/:postId/journey/:entryId
// ===========================================================================
export const updateJourneyEntry = async (
  userId: string,
  role: UserRole,
  postId: string,
  entryId: string,
  changes: JourneyEntryChangesInput,
  image: IncomingPostImage | null,
): Promise<JourneyWriteResult> => {
  // --- 1. Check BEFORE uploading anything -------------------------------------------
  let precheck;
  try {
    precheck = await pool.query<{ author_id: string | null; category: string; entry_exists: boolean }>(
      `SELECT p.author_id,
              p.category,
              EXISTS (SELECT 1 FROM project_journey_entries j WHERE j.id = $2 AND j.post_id = p.id) AS entry_exists
         FROM posts p
        WHERE p.id = $1
          AND p.removed_at IS NULL`,
      [postId, entryId],
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_UPDATE] Reading post ${postId} / journey entry ${entryId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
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
  if (precheckRow.category !== "PROJECT") {
    return { outcome: "wrong_category" };
  }
  if (!precheckRow.entry_exists) {
    return { outcome: "entry_not_found" };
  }

  // --- 2. Upload the new image --------------------------------------------------------
  let uploaded: UploadApiResponse | null = null;
  if (image !== null) {
    try {
      const base64Image = image.buffer.toString("base64");
      uploaded = await cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${JOURNEY_IMAGES_SUBFOLDER}`,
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
        `[JOURNEY_UPDATE] Cloudinary upload of a journey image for entry ${entryId} (user ${userId}, ${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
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
      `[JOURNEY_UPDATE] Getting a database connection for journey entry ${entryId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (uploaded !== null) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
      } catch (cleanupErr) {
        process.stderr.write(
          `[JOURNEY_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "wrong_category" | "entry_not_found" | null = null;
  let savedRow: JourneyEntryRow | undefined = undefined;
  // The image that is replaced or removed: deleted from Cloudinary after the commit.
  let oldImagePublicId: string | null = null;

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
      } else if (lockedRow.category !== "PROJECT") {
        abortOutcome = "wrong_category";
      }

      let currentImagePublicId: string | null = null;
      if (abortOutcome === null) {
        const entryResult = await client.query<{ image_public_id: string | null }>(
          "SELECT image_public_id FROM project_journey_entries WHERE id = $1 AND post_id = $2",
          [entryId, postId],
        );
        const entryRow = entryResult.rows[0];
        if (entryRow === undefined) {
          abortOutcome = "entry_not_found";
        } else {
          currentImagePublicId = entryRow.image_public_id;
        }
      }

      if (abortOutcome === null) {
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

        const updated = await client.query<JourneyEntryRow>(
          `UPDATE project_journey_entries
              SET version         = CASE WHEN $2::boolean THEN $3 ELSE version END,
                  entry_date      = CASE WHEN $4::boolean THEN $5::date ELSE entry_date END,
                  title           = CASE WHEN $6::boolean THEN $7 ELSE title END,
                  description     = CASE WHEN $8::boolean THEN $9 ELSE description END,
                  category        = CASE WHEN $10::boolean THEN $11 ELSE category END,
                  link_url        = CASE WHEN $12::boolean THEN $13 ELSE link_url END,
                  image_url       = CASE WHEN $14::boolean THEN $15 ELSE image_url END,
                  image_public_id = CASE WHEN $14::boolean THEN $16 ELSE image_public_id END,
                  image_width     = CASE WHEN $14::boolean THEN $17::integer ELSE image_width END,
                  image_height    = CASE WHEN $14::boolean THEN $18::integer ELSE image_height END
            WHERE id = $1
            RETURNING id,
                      version,
                      to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
                      title,
                      description,
                      category,
                      image_url,
                      image_width,
                      image_height,
                      link_url,
                      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`,
          [
            entryId,
            changes.version !== undefined,
            changes.version ?? null,
            changes.date !== undefined,
            changes.date ?? null,
            changes.title !== undefined,
            changes.title ?? null,
            changes.description !== undefined,
            changes.description ?? null,
            changes.category !== undefined,
            changes.category ?? null,
            changes.linkUrl !== undefined,
            changes.linkUrl ?? null,
            imageChanges,
            imageUrl,
            imagePublicId,
            imageWidth,
            imageHeight,
          ],
        );
        savedRow = updated.rows[0];
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[JOURNEY_UPDATE] Editing journey entry ${entryId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[JOURNEY_UPDATE] ROLLBACK failed for journey entry ${entryId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      if (uploaded !== null) {
        try {
          await cloudinary.uploader.destroy(uploaded.public_id, CLOUDINARY_DESTROY_OPTIONS);
        } catch (cleanupErr) {
          process.stderr.write(
            `[JOURNEY_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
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
          `[JOURNEY_UPDATE] Deleting the upload ${uploaded.public_id} failed, it is now an orphan in Cloudinary: ${inspect(cleanupErr, { depth: null })}\n`,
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
        `[JOURNEY_UPDATE] Deleting the old image ${oldImagePublicId} of journey entry ${entryId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  if (savedRow === undefined) {
    // The row was found and locked above, so UPDATE ... RETURNING gives it back.
    throw new Error(`Journey entry update ${entryId} returned no row`);
  }

  let savedImage = null;
  if (savedRow.image_url !== null && savedRow.image_width !== null && savedRow.image_height !== null) {
    savedImage = { url: savedRow.image_url, width: savedRow.image_width, height: savedRow.image_height };
  }
  return {
    outcome: "done",
    entry: {
      id: savedRow.id,
      version: savedRow.version,
      date: savedRow.entry_date,
      title: savedRow.title,
      description: savedRow.description,
      category: savedRow.category,
      image: savedImage,
      linkUrl: savedRow.link_url,
      createdAt: savedRow.created_at,
      updatedAt: savedRow.updated_at,
    },
  };
};

// ===========================================================================
// DELETE /posts/:postId/journey/:entryId
// ===========================================================================
export const deleteJourneyEntry = async (
  userId: string,
  role: UserRole,
  postId: string,
  entryId: string,
): Promise<JourneyDeleteResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_DELETE] Getting a database connection for journey entry ${entryId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | "entry_not_found" | null = null;
  let imagePublicId: string | null = null;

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
        const deleted = await client.query<{ image_public_id: string | null }>(
          "DELETE FROM project_journey_entries WHERE id = $1 AND post_id = $2 RETURNING image_public_id",
          [entryId, postId],
        );
        const deletedRow = deleted.rows[0];
        if (deletedRow === undefined) {
          abortOutcome = "entry_not_found";
        } else {
          imagePublicId = deletedRow.image_public_id;
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[JOURNEY_DELETE] Deleting journey entry ${entryId} of post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[JOURNEY_DELETE] ROLLBACK failed for journey entry ${entryId}: ${inspect(rollbackError, { depth: null })}\n`,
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
        `[JOURNEY_DELETE] Deleting image ${imagePublicId} of deleted journey entry ${entryId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  return { outcome: "deleted" };
};
