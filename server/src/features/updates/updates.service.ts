// src/features/updates/updates.service.ts
//
// Moderation: a row with removed_at set was removed by an admin (see
// features/admin). Every public query here leaves it out, for its author too; only
// the /admin API shows it. Keep "removed_at IS NULL" in any new query.
//
// Database side of the updates feature. Every function logs its own failures (with
// what it was doing) and throws them on; the controllers turn them into 500s.
//
// Permissions are decided here from the role the controller passes in:
//   - ROLES_THAT_POST_UPDATES may post, and edit / delete their own updates;
//   - ROLES_THAT_CAN_MANAGE_ANY_UPDATE may edit / delete anyone's.
import { inspect } from "node:util";
import pg from "pg";
import { pool } from "../../db/psql.ts";
import { PG_UNIQUE_VIOLATION } from "../auth/auth.types.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  ROLES_THAT_CAN_MANAGE_ANY_UPDATE,
  ROLES_THAT_POST_UPDATES,
} from "./updates.types.ts";
import type {
  AppUpdate,
  CreateUpdateInput,
  CreateUpdateResult,
  DeleteUpdateResult,
  LatestVersion,
  UpdateCategory,
  UpdateListCursor,
  UpdateListPage,
  UpdateUpdateInput,
  UpdateUpdateResult,
} from "./updates.types.ts";

// One update as the queries below return it.
type UpdateRow = {
  id: string;
  title: string;
  content: string;
  category: UpdateCategory;
  version: string | null;
  published_at: string;
  edited_at: string | null;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
};

// ===========================================================================
// GET /updates
// ===========================================================================
export const listUpdates = async (
  viewerId: string | null,
  viewerRole: UserRole | null,
  category: UpdateCategory | null,
  cursor: UpdateListCursor | null,
  limit: number,
): Promise<UpdateListPage> => {
  let cursorPublishedAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorPublishedAt = cursor.publishedAt;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<UpdateRow>(
      `SELECT a.id,
              a.title,
              a.content,
              a.category,
              a.version,
              to_char(a.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(a.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url
         FROM app_updates a
         LEFT JOIN users u ON u.id = a.author_id AND u.delete_after IS NULL
        WHERE a.removed_at IS NULL
          AND ($1::text IS NULL OR a.category = $1::text)
          AND ($2::timestamptz IS NULL OR (a.published_at, a.id) < ($2::timestamptz, $3::uuid))
        ORDER BY a.published_at DESC, a.id DESC
        LIMIT $4`,
      [category, cursorPublishedAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_LIST] Listing updates (category ${String(category)}) for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let rows = result.rows;
  let hasMore = false;
  if (rows.length > limit) {
    hasMore = true;
    rows = rows.slice(0, limit);
  }

  let viewerCanPost = false;
  let viewerCanManageAny = false;
  if (viewerRole !== null && ROLES_THAT_POST_UPDATES.includes(viewerRole)) {
    viewerCanPost = true;
  }
  if (viewerRole !== null && ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(viewerRole)) {
    viewerCanManageAny = true;
  }

  const updates: AppUpdate[] = [];
  for (const row of rows) {
    let author = null;
    if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }

    let viewer = null;
    if (viewerId !== null) {
      let canChange = false;
      if (viewerCanManageAny) {
        canChange = true;
      } else if (viewerCanPost && row.author_id === viewerId) {
        canChange = true;
      }
      viewer = { canEdit: canChange, canDelete: canChange };
    }

    updates.push({
      id: row.id,
      title: row.title,
      content: row.content,
      category: row.category,
      version: row.version,
      publishedAt: row.published_at,
      editedAt: row.edited_at,
      author,
      viewer,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    const nextCursorData: UpdateListCursor = {
      category,
      publishedAt: lastRow.published_at,
      id: lastRow.id,
    };
    nextCursor = Buffer.from(JSON.stringify(nextCursorData), "utf8").toString("base64url");
  }

  return { updates, nextCursor };
};

// ===========================================================================
// GET /updates/latest-version
// ===========================================================================
export const getLatestVersion = async (): Promise<LatestVersion> => {
  let result;
  try {
    result = await pool.query<{ id: string; version: string }>(
      `SELECT a.id, a.version
         FROM app_updates a
        WHERE a.version IS NOT NULL
          AND a.removed_at IS NULL
        ORDER BY a.published_at DESC, a.id DESC
        LIMIT 1`,
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_LATEST_VERSION] Reading the latest version failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { version: null, updateId: null };
  }
  return { version: row.version, updateId: row.id };
};

// ===========================================================================
// GET /updates/:updateId
// ===========================================================================
export const getUpdate = async (
  updateId: string,
  viewerId: string | null,
  viewerRole: UserRole | null,
): Promise<AppUpdate | null> => {
  let result;
  try {
    result = await pool.query<UpdateRow>(
      `SELECT a.id,
              a.title,
              a.content,
              a.category,
              a.version,
              to_char(a.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(a.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url
         FROM app_updates a
         LEFT JOIN users u ON u.id = a.author_id AND u.delete_after IS NULL
        WHERE a.id = $1
          AND a.removed_at IS NULL`,
      [updateId],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_GET] Reading update ${updateId} for viewer ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  let author = null;
  if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }

  let viewer = null;
  if (viewerId !== null) {
    let canChange = false;
    if (viewerRole !== null && ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(viewerRole)) {
      canChange = true;
    } else if (viewerRole !== null && ROLES_THAT_POST_UPDATES.includes(viewerRole) && row.author_id === viewerId) {
      canChange = true;
    }
    viewer = { canEdit: canChange, canDelete: canChange };
  }

  return {
    id: row.id,
    title: row.title,
    content: row.content,
    category: row.category,
    version: row.version,
    publishedAt: row.published_at,
    editedAt: row.edited_at,
    author,
    viewer,
  };
};

// ===========================================================================
// POST /updates   (the controller already checked the role)
// ===========================================================================
export const createUpdate = async (
  userId: string,
  role: UserRole,
  input: CreateUpdateInput,
): Promise<CreateUpdateResult> => {
  let result;
  try {
    result = await pool.query<UpdateRow>(
      `WITH inserted AS (
         INSERT INTO app_updates (author_id, title, content, category, version)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, author_id, title, content, category, version, published_at, edited_at
       )
       SELECT i.id,
              i.title,
              i.content,
              i.category,
              i.version,
              to_char(i.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(i.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url
         FROM inserted i
         LEFT JOIN users u ON u.id = i.author_id AND u.delete_after IS NULL`,
      [userId, input.title, input.content, input.category, input.version],
    );
  } catch (err) {
    if (
      err instanceof pg.DatabaseError &&
      err.code === PG_UNIQUE_VIOLATION &&
      err.constraint === "app_updates_version_unique"
    ) {
      return { outcome: "version_taken" };
    }
    process.stderr.write(
      `[UPDATES_CREATE] Creating an update for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    const err = new Error(`Creating an update for user ${userId} returned no row.`);
    process.stderr.write(`[UPDATES_CREATE] ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let author = null;
  if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }

  // The author can always change what they just posted (their role allowed the post).
  let canChange = false;
  if (ROLES_THAT_POST_UPDATES.includes(role)) {
    canChange = true;
  }

  return {
    outcome: "created",
    update: {
      id: row.id,
      title: row.title,
      content: row.content,
      category: row.category,
      version: row.version,
      publishedAt: row.published_at,
      editedAt: row.edited_at,
      author,
      viewer: { canEdit: canChange, canDelete: canChange },
    },
  };
};

// ===========================================================================
// PATCH /updates/:updateId   (the controller already checked the role can post)
// ===========================================================================
export const updateUpdate = async (
  userId: string,
  role: UserRole,
  updateId: string,
  input: UpdateUpdateInput,
): Promise<UpdateUpdateResult> => {
  let canManageAny = false;
  if (ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(role)) {
    canManageAny = true;
  }

  // Each field: a "was it sent" flag and its value, so a field left out stays as it is
  // and version can be set to NULL on purpose.
  let setTitle = false;
  let newTitle = null;
  if (input.title !== undefined) {
    setTitle = true;
    newTitle = input.title;
  }
  let setContent = false;
  let newContent = null;
  if (input.content !== undefined) {
    setContent = true;
    newContent = input.content;
  }
  let setCategory = false;
  let newCategory = null;
  if (input.category !== undefined) {
    setCategory = true;
    newCategory = input.category;
  }
  let setVersion = false;
  let newVersion = null;
  if (input.version !== undefined) {
    setVersion = true;
    newVersion = input.version;
  }

  let result;
  try {
    result = await pool.query<UpdateRow & { found: boolean; changed: boolean }>(
      `WITH target AS (
         SELECT id, author_id
           FROM app_updates
          WHERE id = $1
            AND removed_at IS NULL
       ),
       changed AS (
         UPDATE app_updates a
            SET title = CASE WHEN $4::boolean THEN $5::text ELSE a.title END,
                content = CASE WHEN $6::boolean THEN $7::text ELSE a.content END,
                category = CASE WHEN $8::boolean THEN $9::text ELSE a.category END,
                version = CASE WHEN $10::boolean THEN $11::text ELSE a.version END,
                -- Only a real change marks it as edited (saving the same text does not).
                edited_at = CASE
                  WHEN (CASE WHEN $4::boolean THEN $5::text ELSE a.title END,
                        CASE WHEN $6::boolean THEN $7::text ELSE a.content END,
                        CASE WHEN $8::boolean THEN $9::text ELSE a.category END,
                        CASE WHEN $10::boolean THEN $11::text ELSE a.version END)
                       IS DISTINCT FROM (a.title, a.content, a.category, a.version)
                    THEN now()
                  ELSE a.edited_at
                END
           FROM target t
          WHERE a.id = t.id
            AND (t.author_id = $2::uuid OR $3::boolean)
          RETURNING a.id, a.author_id, a.title, a.content, a.category, a.version, a.published_at, a.edited_at
       )
       SELECT true AS found,
              c.id IS NOT NULL AS changed,
              c.id,
              c.title,
              c.content,
              c.category,
              c.version,
              to_char(c.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS edited_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url
         FROM target t
         LEFT JOIN changed c ON c.id = t.id
         LEFT JOIN users u ON u.id = c.author_id AND u.delete_after IS NULL`,
      [
        updateId,
        userId,
        canManageAny,
        setTitle,
        newTitle,
        setContent,
        newContent,
        setCategory,
        newCategory,
        setVersion,
        newVersion,
      ],
    );
  } catch (err) {
    if (
      err instanceof pg.DatabaseError &&
      err.code === PG_UNIQUE_VIOLATION &&
      err.constraint === "app_updates_version_unique"
    ) {
      return { outcome: "version_taken" };
    }
    process.stderr.write(
      `[UPDATES_UPDATE] Editing update ${updateId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  if (!row.changed) {
    return { outcome: "forbidden" };
  }

  let author = null;
  if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }

  return {
    outcome: "updated",
    update: {
      id: row.id,
      title: row.title,
      content: row.content,
      category: row.category,
      version: row.version,
      publishedAt: row.published_at,
      editedAt: row.edited_at,
      author,
      // Whoever could edit it can still edit and delete it.
      viewer: { canEdit: true, canDelete: true },
    },
  };
};

// ===========================================================================
// DELETE /updates/:updateId   (the controller already checked the role can post)
// ===========================================================================
export const deleteUpdate = async (
  userId: string,
  role: UserRole,
  updateId: string,
): Promise<DeleteUpdateResult> => {
  let canManageAny = false;
  if (ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(role)) {
    canManageAny = true;
  }

  let result;
  try {
    result = await pool.query<{ deleted: boolean }>(
      `WITH target AS (
         SELECT id, author_id
           FROM app_updates
          WHERE id = $1
            AND removed_at IS NULL
       ),
       deleted AS (
         DELETE FROM app_updates a
          USING target t
          WHERE a.id = t.id
            AND (t.author_id = $2::uuid OR $3::boolean)
          RETURNING a.id, a.title, a.category, a.version
       ),
       -- Deleted by someone other than the author: moderation, recorded in the same
       -- statement (so both happen or neither).
       logged AS (
         INSERT INTO moderation_actions
           (actor_id, actor_username, actor_role, action, target_type, target_id,
            subject_user_id, subject_username, details)
         SELECT a.id, a.username, $4, 'update.delete', 'update', d.id,
                t.author_id, su.username,
                jsonb_build_object('title', d.title, 'category', d.category, 'version', d.version)
           FROM deleted d
           JOIN target t ON t.id = d.id
           JOIN users a ON a.id = $2::uuid
           LEFT JOIN users su ON su.id = t.author_id
          WHERE t.author_id IS DISTINCT FROM $2::uuid
       )
       SELECT EXISTS (SELECT 1 FROM deleted) AS deleted
         FROM target t`,
      [updateId, userId, canManageAny, role],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_DELETE] Deleting update ${updateId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  if (!row.deleted) {
    return { outcome: "forbidden" };
  }
  return { outcome: "deleted" };
};
