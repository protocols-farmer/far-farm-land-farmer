// src/features/learn/learn.classes.service.ts
//
// Learn, phase 3: classes, membership, join links, in-app invites, and join requests.
// Every class owns one private shelf (learn_shelves.class_id) and one private chat room
// inside Chat (chat_rooms.learn_class_id). Chat membership is kept in sync inside the
// same database transaction whenever someone joins, leaves, or is removed, and when a
// class is created, renamed, or deleted.
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { readMessageViews, readRosterEntry } from "../chat/chat.rooms.service.ts";
import { DEFAULT_TEXT_COLOR, ROOM_DESCRIPTION_MAX_LENGTH, ROOM_PERMISSIONS } from "../chat/chat.types.ts";
import type { ChatMessageView, RosterMember } from "../chat/chat.types.ts";
import {
  LEARN_CLASS_JOIN_TOKEN_BYTES,
  LEARN_CLASS_MAX_MEMBERS,
  LEARN_CLASSES_MAX_OWNED_PER_USER,
  LEARN_SHELF_DESCRIPTION_MAX_LENGTH,
} from "./learn.types.ts";
import type {
  LearnClassBanView,
  LearnClassDetailView,
  LearnClassHistoryAction,
  LearnClassHistoryItemView,
  LearnClassInviteKind,
  LearnClassInviteView,
  LearnClassJoinPreview,
  LearnClassMemberView,
  LearnClassPendingItem,
  LearnClassRole,
  LearnClassView,
  LearnShelfDecoration,
  LearnShelfWoodTone,
} from "./learn.types.ts";

// The JSON shape of a class summary (expects learn_classes c, learn_class_members me,
// users o, learn_shelves s, chat_rooms r). Shared SQL text only; no logic.
const CLASS_VIEW_JSON = `json_build_object(
  'id', c.id,
  'name', c.name,
  'description', c.description,
  'role', me.role,
  'owner', json_build_object(
    'id', o.id, 'username', o.username, 'displayName', o.display_name, 'profileImage', o.avatar_url
  ),
  'shelfId', s.id,
  'shelfWoodTone', s.wood_tone,
  'shelfDecoration', s.decoration,
  'chatRoomId', r.id,
  'memberCount', (SELECT count(*)::int FROM learn_class_members m WHERE m.class_id = c.id),
  'documentCount', (SELECT count(*)::int FROM learn_documents d WHERE d.shelf_id = s.id),
  'homeworkCount', (SELECT count(*)::int FROM learn_homeworks hw
                     WHERE hw.class_id = c.id
                       AND (me.role = 'owner' OR hw.status = 'published')),
  'joinToken', CASE WHEN me.role = 'owner' THEN c.join_token ELSE NULL END,
  'joinLinkRequiresApproval', c.join_link_requires_approval,
  'pendingRequestCount', CASE WHEN me.role = 'owner'
    THEN (SELECT count(*)::int FROM learn_class_invites i
           WHERE i.class_id = c.id AND i.kind = 'request' AND i.status = 'pending')
    ELSE 0 END,
  'joinedAt', me.joined_at,
  'createdAt', c.created_at,
  'updatedAt', c.updated_at)`;

// ===========================================================================
// GET /learn/classes
// ===========================================================================
export const listClasses = async (userId: string): Promise<LearnClassView[]> => {
  let found;
  try {
    found = await pool.query<{ learn_class: LearnClassView }>(
      `SELECT ${CLASS_VIEW_JSON} AS learn_class
         FROM learn_class_members me
         JOIN learn_classes c ON c.id = me.class_id
         JOIN users o ON o.id = c.owner_id
         JOIN learn_shelves s ON s.class_id = c.id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE me.user_id = $1
        ORDER BY c.updated_at DESC, c.id DESC`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASSES_LIST] Listing classes of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const classes: LearnClassView[] = [];
  for (const row of found.rows) {
    classes.push(row.learn_class);
  }
  return classes;
};

// ===========================================================================
// POST /learn/classes
// ===========================================================================
export type CreateClassResult =
  | { outcome: "created"; learnClass: LearnClassView; chatRoomId: string }
  | { outcome: "too_many" };

export const createClass = async (
  userId: string,
  input: {
    name: string;
    description: string;
    joinLinkEnabled: boolean;
    joinLinkRequiresApproval: boolean;
  },
): Promise<CreateClassResult> => {
  let joinToken: string | null = null;
  if (input.joinLinkEnabled) {
    try {
      joinToken = randomBytes(LEARN_CLASS_JOIN_TOKEN_BYTES).toString("base64url");
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_CREATE] Generating a join token for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }

  const shelfDescription = input.description.slice(0, LEARN_SHELF_DESCRIPTION_MAX_LENGTH);
  let chatDescription: string | null = null;
  if (input.description !== "") {
    chatDescription = input.description.slice(0, ROOM_DESCRIPTION_MAX_LENGTH);
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_CREATE] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let abortTooMany = false;
  let createdClass: LearnClassView | null = null;
  let chatRoomId = "";
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const count = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM learn_classes WHERE owner_id = $1`,
      [userId],
    );
    if ((count.rows[0]?.count ?? 0) >= LEARN_CLASSES_MAX_OWNED_PER_USER) {
      abortTooMany = true;
      await client.query("ROLLBACK");
    } else {
      const insertedClass = await client.query<{ id: string }>(
        `INSERT INTO learn_classes (owner_id, name, description, join_token, join_link_requires_approval)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [userId, input.name, input.description, joinToken, input.joinLinkRequiresApproval],
      );
      const classId = insertedClass.rows[0]?.id;
      if (classId === undefined) {
        throw new Error("INSERT INTO learn_classes RETURNING gave no row");
      }

      await client.query(
        `INSERT INTO learn_class_members (class_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [classId, userId],
      );
      await client.query(
        `INSERT INTO learn_shelves (owner_id, class_id, name, description) VALUES ($1, $2, $3, $4)`,
        [userId, classId, input.name, shelfDescription],
      );
      const insertedRoom = await client.query<{ id: string }>(
        `INSERT INTO chat_rooms (name, description, category, is_private, learn_class_id, owner_id)
         VALUES ($1, $2, 'general', true, $3, $4)
         RETURNING id`,
        [input.name, chatDescription, classId, userId],
      );
      const roomId = insertedRoom.rows[0]?.id;
      if (roomId === undefined) {
        throw new Error("INSERT INTO chat_rooms RETURNING gave no row");
      }
      chatRoomId = roomId;

      await client.query(
        `INSERT INTO chat_members (room_id, user_id, permissions, text_color) VALUES ($1, $2, $3, $4)`,
        [roomId, userId, [...ROOM_PERMISSIONS], DEFAULT_TEXT_COLOR],
      );
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'class_created', $3)`,
        [classId, userId, input.name.slice(0, 500)],
      );

      const loaded = await client.query<{ learn_class: LearnClassView }>(
        `SELECT ${CLASS_VIEW_JSON} AS learn_class
           FROM learn_class_members me
           JOIN learn_classes c ON c.id = me.class_id
           JOIN users o ON o.id = c.owner_id
           JOIN learn_shelves s ON s.class_id = c.id
           JOIN chat_rooms r ON r.learn_class_id = c.id
          WHERE me.class_id = $1 AND me.user_id = $2`,
        [classId, userId],
      );
      createdClass = loaded.rows[0]?.learn_class ?? null;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_CREATE] Creating class ${JSON.stringify(input.name)} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_CREATE] Rolling back class creation for user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (abortTooMany) {
    return { outcome: "too_many" };
  }
  if (createdClass === null) {
    throw new Error("Class creation succeeded with no row");
  }
  return { outcome: "created", learnClass: createdClass, chatRoomId: chatRoomId };
};

// ===========================================================================
// GET /learn/classes/:classId
// ===========================================================================
export const getClassDetail = async (
  userId: string,
  classId: string,
): Promise<{ outcome: "found"; learnClass: LearnClassDetailView } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{ learn_class: LearnClassView }>(
      `SELECT ${CLASS_VIEW_JSON} AS learn_class
         FROM learn_class_members me
         JOIN learn_classes c ON c.id = me.class_id
         JOIN users o ON o.id = c.owner_id
         JOIN learn_shelves s ON s.class_id = c.id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE me.class_id = $1 AND me.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_GET] Reading class ${classId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const summary = found.rows[0]?.learn_class;
  if (summary === undefined) {
    return { outcome: "not_found" };
  }

  let membersResult;
  try {
    membersResult = await pool.query<{
      user_id: string;
      role: LearnClassRole;
      joined_at: Date;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT m.user_id, m.role, m.joined_at, u.username, u.display_name, u.avatar_url
         FROM learn_class_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.class_id = $1
        ORDER BY (m.role = 'owner') DESC, m.joined_at ASC, m.user_id ASC`,
      [classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_GET] Reading members of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const members: LearnClassMemberView[] = [];
  for (const row of membersResult.rows) {
    members.push({
      userId: row.user_id,
      role: row.role,
      joinedAt: row.joined_at.toISOString(),
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        profileImage: row.avatar_url,
      },
    });
  }

  const pendingInvites: LearnClassInviteView[] = [];
  const pendingRequests: LearnClassInviteView[] = [];
  const bannedMembers: LearnClassBanView[] = [];
  if (summary.role === "owner") {
    let invitesResult;
    try {
      invitesResult = await pool.query<{
        id: string;
        kind: LearnClassInviteKind;
        created_at: Date;
        user_id: string;
        username: string;
        display_name: string;
        avatar_url: string | null;
      }>(
        `SELECT i.id, i.kind, i.created_at, u.id AS user_id, u.username, u.display_name, u.avatar_url
           FROM learn_class_invites i
           JOIN users u ON u.id = i.user_id
          WHERE i.class_id = $1 AND i.status = 'pending'
          ORDER BY i.created_at DESC, i.id DESC`,
        [classId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_GET] Reading invites of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const row of invitesResult.rows) {
      const item: LearnClassInviteView = {
        id: row.id,
        classId: classId,
        kind: row.kind,
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          profileImage: row.avatar_url,
        },
        createdAt: row.created_at.toISOString(),
      };
      if (row.kind === "invite") {
        pendingInvites.push(item);
      } else {
        pendingRequests.push(item);
      }
    }

    let bansResult;
    try {
      bansResult = await pool.query<{
        user_id: string;
        reason: string;
        created_at: Date;
        username: string;
        display_name: string;
        avatar_url: string | null;
      }>(
        `SELECT b.user_id, b.reason, b.created_at, u.username, u.display_name, u.avatar_url
           FROM learn_class_bans b
           JOIN users u ON u.id = b.user_id
          WHERE b.class_id = $1
          ORDER BY b.created_at DESC, b.user_id ASC`,
        [classId],
      );
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_GET] Reading bans of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
    for (const row of bansResult.rows) {
      bannedMembers.push({
        userId: row.user_id,
        reason: row.reason,
        createdAt: row.created_at.toISOString(),
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          profileImage: row.avatar_url,
        },
      });
    }
  }

  return {
    outcome: "found",
    learnClass: {
      ...summary,
      members: members,
      pendingInvites: pendingInvites,
      pendingRequests: pendingRequests,
      bannedMembers: bannedMembers,
    },
  };
};

// ===========================================================================
// PATCH /learn/classes/:classId
// ===========================================================================
export type UpdateClassResult =
  | { outcome: "updated"; learnClass: LearnClassView; chatRoomId: string; chatChanged: boolean }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const updateClass = async (
  userId: string,
  classId: string,
  input: {
    name?: string | undefined;
    description?: string | undefined;
    joinLinkRequiresApproval?: boolean | undefined;
    shelfWoodTone?: LearnShelfWoodTone | undefined;
    shelfDecoration?: LearnShelfDecoration | undefined;
  },
): Promise<UpdateClassResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; name: string; description: string; chat_room_id: string }>(
      `SELECT m.role, c.name, c.description, r.id AS chat_room_id
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UPDATE] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_CLASS_UPDATE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let updatedClass: LearnClassView | null = null;
  let chatChanged = false;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ name: string; description: string; join_link_requires_approval: boolean }>(
      `SELECT name, description, join_link_requires_approval FROM learn_classes WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [classId, userId],
    );
    const lockedRow = locked.rows[0];
    if (lockedRow === undefined) {
      await client.query("ROLLBACK");
      client.release();
      return { outcome: "not_found" };
    }
    let nextName = lockedRow.name;
    if (input.name !== undefined) {
      nextName = input.name;
    }
    let nextDescription = lockedRow.description;
    if (input.description !== undefined) {
      nextDescription = input.description;
    }
    chatChanged = nextName !== lockedRow.name || nextDescription !== lockedRow.description;
    const approvalChanged =
      input.joinLinkRequiresApproval !== undefined &&
      input.joinLinkRequiresApproval !== lockedRow.join_link_requires_approval;
    const shelfDescription = nextDescription.slice(0, LEARN_SHELF_DESCRIPTION_MAX_LENGTH);
    let chatDescription: string | null = null;
    if (nextDescription !== "") {
      chatDescription = nextDescription.slice(0, ROOM_DESCRIPTION_MAX_LENGTH);
    }

    await client.query(
      `UPDATE learn_classes
          SET name = $2,
              description = $3,
              join_link_requires_approval = coalesce($4, join_link_requires_approval),
              updated_at = now()
        WHERE id = $1 AND owner_id = $5`,
      [classId, nextName, nextDescription, input.joinLinkRequiresApproval ?? null, userId],
    );
    if (chatChanged) {
      const changedParts: string[] = [];
      if (nextName !== lockedRow.name) {
        changedParts.push(`Renamed to "${nextName}"`);
      }
      if (nextDescription !== lockedRow.description) {
        changedParts.push("Updated description");
      }
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'class_updated', $3)`,
        [classId, userId, changedParts.join(" · ").slice(0, 500)],
      );
    }
    if (approvalChanged) {
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'join_link_approval_changed', $3)`,
        [classId, userId, input.joinLinkRequiresApproval ? "Approval required for join link" : "Instant join via link"],
      );
    }
    if (chatChanged || input.shelfWoodTone !== undefined || input.shelfDecoration !== undefined) {
      await client.query(
        `UPDATE learn_shelves
            SET name = $2,
                description = $3,
                wood_tone = coalesce($4, wood_tone),
                decoration = coalesce($5, decoration),
                updated_at = now()
          WHERE class_id = $1`,
        [classId, nextName, shelfDescription, input.shelfWoodTone ?? null, input.shelfDecoration ?? null],
      );
    }
    if (chatChanged) {
      await client.query(
        `UPDATE chat_rooms SET name = $2, description = $3 WHERE learn_class_id = $1`,
        [classId, nextName, chatDescription],
      );
    }
    const loaded = await client.query<{ learn_class: LearnClassView }>(
      `SELECT ${CLASS_VIEW_JSON} AS learn_class
         FROM learn_class_members me
         JOIN learn_classes c ON c.id = me.class_id
         JOIN users o ON o.id = c.owner_id
         JOIN learn_shelves s ON s.class_id = c.id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE me.class_id = $1 AND me.user_id = $2`,
      [classId, userId],
    );
    updatedClass = loaded.rows[0]?.learn_class ?? null;
    await client.query("COMMIT");
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UPDATE] Updating class ${classId} by user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_UPDATE] Rolling back update of class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (updatedClass === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "updated", learnClass: updatedClass, chatRoomId: memberRow.chat_room_id, chatChanged: chatChanged };
};

// ===========================================================================
// DELETE /learn/classes/:classId
// ===========================================================================
export type DeleteClassResult =
  | { outcome: "deleted"; chatRoomId: string; chatRoomName: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const deleteClass = async (userId: string, classId: string): Promise<DeleteClassResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DELETE] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_CLASS_DELETE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let chatRoomId = "";
  let chatRoomName = "";
  let chatFiles: { public_id: string; resource_type: "image" | "video" | "raw" }[] = [];
  let deleted = false;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ id: string }>(
      `SELECT id FROM learn_classes WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [classId, userId],
    );
    if (locked.rows.length === 0) {
      await client.query("ROLLBACK");
    } else {
      const roomResult = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM chat_rooms WHERE learn_class_id = $1`,
        [classId],
      );
      const roomRow = roomResult.rows[0];
      if (roomRow !== undefined) {
        chatRoomId = roomRow.id;
        chatRoomName = roomRow.name;
        const filesResult = await client.query<{ public_id: string; resource_type: "image" | "video" | "raw" }>(
          `SELECT public_id, resource_type FROM chat_attachments WHERE room_id = $1`,
          [roomRow.id],
        );
        chatFiles = filesResult.rows;
      }
      // Cascades to learn_class_members, learn_class_invites, learn_shelves (and its
      // learn_documents, which trigger ref-counted file trash), and chat_rooms.
      await client.query(`DELETE FROM learn_classes WHERE id = $1`, [classId]);
      deleted = true;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_DELETE] Deleting class ${classId} by user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_DELETE] Rolling back delete of class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (!deleted) {
    return { outcome: "not_found" };
  }

  for (const file of chatFiles) {
    const destroyOptions = { resource_type: file.resource_type, invalidate: true, agent: cloudinaryAgent };
    try {
      await cloudinary.uploader.destroy(file.public_id, destroyOptions);
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLASS_DELETE] Removing chat file ${file.public_id} of deleted class ${classId} from Cloudinary failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
  return { outcome: "deleted", chatRoomId: chatRoomId, chatRoomName: chatRoomName };
};

// ===========================================================================
// POST /learn/classes/:classId/join-link
// ===========================================================================
export type UpdateJoinLinkResult =
  | { outcome: "updated"; joinToken: string | null; joinLinkRequiresApproval: boolean }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const updateClassJoinLink = async (
  userId: string,
  classId: string,
  input: { enabled?: boolean | undefined; regenerate?: boolean | undefined; requiresApproval?: boolean | undefined },
): Promise<UpdateJoinLinkResult> => {
  let membership;
  try {
    membership = await pool.query<{
      role: LearnClassRole;
      join_token: string | null;
      join_link_requires_approval: boolean;
    }>(
      `SELECT m.role, c.join_token, c.join_link_requires_approval
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_LINK] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let nextToken: string | null = memberRow.join_token;
  if (input.enabled === false) {
    nextToken = null;
  } else if (input.regenerate === true || (input.enabled === true && nextToken === null)) {
    try {
      nextToken = randomBytes(LEARN_CLASS_JOIN_TOKEN_BYTES).toString("base64url");
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_LINK] Generating a join token for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  }

  let updated;
  try {
    updated = await pool.query<{ join_token: string | null; join_link_requires_approval: boolean }>(
      `UPDATE learn_classes
          SET join_token = $2,
              join_link_requires_approval = coalesce($3, join_link_requires_approval)
        WHERE id = $1 AND owner_id = $4
        RETURNING join_token, join_link_requires_approval`,
      [classId, nextToken, input.requiresApproval ?? null, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_LINK] Updating join link of class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }

  try {
    if (input.enabled === false && memberRow.join_token !== null) {
      await pool.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'join_link_disabled', '')`,
        [classId, userId],
      );
    } else if (input.regenerate === true) {
      await pool.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'join_link_replaced', 'Old join link stopped working')`,
        [classId, userId],
      );
    } else if (input.enabled === true && memberRow.join_token === null) {
      await pool.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'join_link_enabled', '')`,
        [classId, userId],
      );
    }
    if (
      input.requiresApproval !== undefined &&
      input.requiresApproval !== memberRow.join_link_requires_approval
    ) {
      await pool.query(
        `INSERT INTO learn_class_history (class_id, actor_id, action, details)
         VALUES ($1, $2, 'join_link_approval_changed', $3)`,
        [classId, userId, input.requiresApproval ? "Approval required for join link" : "Instant join via link"],
      );
    }
  } catch (histErr) {
    process.stderr.write(
      `[LEARN_CLASS_LINK] Recording join link history for class ${classId} failed: ${inspect(histErr, { depth: null })}\n`,
    );
  }
  return {
    outcome: "updated",
    joinToken: row.join_token,
    joinLinkRequiresApproval: row.join_link_requires_approval,
  };
};

// ===========================================================================
// GET /learn/classes/join/:token
// ===========================================================================
export const previewClassByJoinToken = async (
  userId: string,
  token: string,
): Promise<{ outcome: "found"; preview: LearnClassJoinPreview } | { outcome: "not_found" }> => {
  let found;
  try {
    found = await pool.query<{
      id: string;
      name: string;
      description: string;
      join_link_requires_approval: boolean;
      owner_id: string;
      owner_username: string;
      owner_display_name: string;
      owner_avatar_url: string | null;
      member_count: number;
      already_member: boolean;
      is_banned: boolean;
      pending_kind: LearnClassInviteKind | null;
    }>(
      `SELECT c.id, c.name, c.description, c.join_link_requires_approval,
              o.id AS owner_id, o.username AS owner_username, o.display_name AS owner_display_name,
              o.avatar_url AS owner_avatar_url,
              (SELECT count(*)::int FROM learn_class_members m WHERE m.class_id = c.id) AS member_count,
              EXISTS (SELECT 1 FROM learn_class_members me WHERE me.class_id = c.id AND me.user_id = $2) AS already_member,
              EXISTS (SELECT 1 FROM learn_class_bans b WHERE b.class_id = c.id AND b.user_id = $2) AS is_banned,
              (SELECT i.kind FROM learn_class_invites i
                WHERE i.class_id = c.id AND i.user_id = $2 AND i.status = 'pending'
                LIMIT 1) AS pending_kind
         FROM learn_classes c
         JOIN users o ON o.id = c.owner_id
        WHERE c.join_token = $1
          AND o.delete_after IS NULL
          AND NOT (o.status = 'banned' AND (o.banned_until IS NULL OR o.banned_until > now()))`,
      [token, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_PREVIEW] Previewing join link for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = found.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "found",
    preview: {
      id: row.id,
      name: row.name,
      description: row.description,
      owner: {
        id: row.owner_id,
        username: row.owner_username,
        displayName: row.owner_display_name,
        profileImage: row.owner_avatar_url,
      },
      memberCount: row.member_count,
      requiresApproval: row.join_link_requires_approval,
      alreadyMember: row.already_member,
      isBanned: row.is_banned,
      pendingStatus: row.pending_kind,
    },
  };
};

// ===========================================================================
// POST /learn/classes/join/:token
// ===========================================================================
export type JoinClassByTokenResult =
  | {
      outcome: "joined";
      learnClass: LearnClassView;
      classId: string;
      className: string;
      ownerId: string;
      memberUsername: string;
      chatRoomId: string;
      joinMessage: ChatMessageView | null;
      rosterEntry: RosterMember | null;
    }
  | { outcome: "already_member"; learnClass: LearnClassView }
  | {
      outcome: "requested";
      requestId: string;
      classId: string;
      className: string;
      ownerId: string;
      requesterUsername: string;
    }
  | { outcome: "already_requested"; requestId: string; classId: string }
  | { outcome: "not_found" }
  | { outcome: "banned" }
  | { outcome: "class_full" };

export const joinClassByToken = async (userId: string, token: string): Promise<JoinClassByTokenResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_JOIN] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let status: "not_found" | "banned" | "already_member" | "class_full" | "requested" | "already_requested" | "joined" =
    "not_found";
  let classId = "";
  let className = "";
  let ownerId = "";
  let requesterUsername = "";
  let chatRoomId = "";
  let requestId = "";
  let joinMessageId: string | null = null;
  let learnClass: LearnClassView | null = null;

  try {
    await client.query("BEGIN");
    const found = await client.query<{
      id: string;
      name: string;
      owner_id: string;
      join_link_requires_approval: boolean;
      chat_room_id: string;
    }>(
      `SELECT c.id, c.name, c.owner_id, c.join_link_requires_approval, r.id AS chat_room_id
         FROM learn_classes c
         JOIN users o ON o.id = c.owner_id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE c.join_token = $1
          AND o.delete_after IS NULL
          AND NOT (o.status = 'banned' AND (o.banned_until IS NULL OR o.banned_until > now()))
        FOR UPDATE OF c`,
      [token],
    );
    const classRow = found.rows[0];
    if (classRow === undefined) {
      await client.query("ROLLBACK");
    } else {
      classId = classRow.id;
      className = classRow.name;
      ownerId = classRow.owner_id;
      chatRoomId = classRow.chat_room_id;

      const banCheck = await client.query(
        `SELECT 1 FROM learn_class_bans WHERE class_id = $1 AND user_id = $2`,
        [classId, userId],
      );
      if (banCheck.rows.length > 0) {
        status = "banned";
        await client.query("ROLLBACK");
      } else {
      const existingMember = await client.query<{ learn_class: LearnClassView }>(
        `SELECT ${CLASS_VIEW_JSON} AS learn_class
           FROM learn_class_members me
           JOIN learn_classes c ON c.id = me.class_id
           JOIN users o ON o.id = c.owner_id
           JOIN learn_shelves s ON s.class_id = c.id
           JOIN chat_rooms r ON r.learn_class_id = c.id
          WHERE me.class_id = $1 AND me.user_id = $2`,
        [classId, userId],
      );
      const alreadyRow = existingMember.rows[0];
      if (alreadyRow !== undefined) {
        status = "already_member";
        learnClass = alreadyRow.learn_class;
        await client.query("ROLLBACK");
      } else {
        const pending = await client.query<{ id: string; kind: LearnClassInviteKind }>(
          `SELECT id, kind FROM learn_class_invites
            WHERE class_id = $1 AND user_id = $2 AND status = 'pending'
            LIMIT 1`,
          [classId, userId],
        );
        const pendingRow = pending.rows[0];
        // An existing invite from the owner bypasses the approval gate.
        const mustRequest = classRow.join_link_requires_approval && pendingRow?.kind !== "invite";

        if (mustRequest) {
          if (pendingRow !== undefined && pendingRow.kind === "request") {
            status = "already_requested";
            requestId = pendingRow.id;
            await client.query("ROLLBACK");
          } else {
            const insertedReq = await client.query<{ id: string }>(
              `INSERT INTO learn_class_invites (class_id, user_id, invited_by, kind, status)
               VALUES ($1, $2, NULL, 'request', 'pending')
               RETURNING id`,
              [classId, userId],
            );
            const newReqId = insertedReq.rows[0]?.id;
            if (newReqId === undefined) {
              throw new Error("INSERT INTO learn_class_invites RETURNING gave no row");
            }
            const userRes = await client.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [userId]);
            requesterUsername = userRes.rows[0]?.username ?? "";
            requestId = newReqId;
            await client.query(
              `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
               VALUES ($1, $2, $2, 'join_request_submitted', '')`,
              [classId, userId],
            );
            status = "requested";
            await client.query("COMMIT");
          }
        } else {
          const memberCountRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM learn_class_members WHERE class_id = $1`,
            [classId],
          );
          if ((memberCountRes.rows[0]?.count ?? 0) >= LEARN_CLASS_MAX_MEMBERS) {
            status = "class_full";
            await client.query("ROLLBACK");
          } else {
            await client.query(
              `INSERT INTO learn_class_members (class_id, user_id, role) VALUES ($1, $2, 'participant')`,
              [classId, userId],
            );
            await client.query(
              `UPDATE learn_class_invites
                  SET status = 'accepted', responded_at = now()
                WHERE class_id = $1 AND user_id = $2 AND status = 'pending'`,
              [classId, userId],
            );
            const joinedChat = await client.query<{ user_id: string }>(
              `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
               VALUES ($1, $2, '{}', $3)
               ON CONFLICT (room_id, user_id) DO NOTHING
               RETURNING user_id`,
              [chatRoomId, userId, DEFAULT_TEXT_COLOR],
            );
            if (joinedChat.rows.length > 0) {
              const msgRes = await client.query<{ id: string }>(
                `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'JOIN', '') RETURNING id`,
                [chatRoomId, userId],
              );
              joinMessageId = msgRes.rows[0]?.id ?? null;
              await client.query(
                `INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'JOIN', $2)`,
                [chatRoomId, userId],
              );
            }
            const userRes = await client.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [userId]);
            requesterUsername = userRes.rows[0]?.username ?? "";
            await client.query(
              `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
               VALUES ($1, $2, $2, 'member_joined_link', '')`,
              [classId, userId],
            );
            const loaded = await client.query<{ learn_class: LearnClassView }>(
              `SELECT ${CLASS_VIEW_JSON} AS learn_class
                 FROM learn_class_members me
                 JOIN learn_classes c ON c.id = me.class_id
                 JOIN users o ON o.id = c.owner_id
                 JOIN learn_shelves s ON s.class_id = c.id
                 JOIN chat_rooms r ON r.learn_class_id = c.id
                WHERE me.class_id = $1 AND me.user_id = $2`,
              [classId, userId],
            );
            learnClass = loaded.rows[0]?.learn_class ?? null;
            status = "joined";
            await client.query("COMMIT");
          }
        }
      }
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_JOIN] User ${userId} joining via link failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_JOIN] Rolling back join for user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (status === "not_found") {
    return { outcome: "not_found" };
  }
  if (status === "banned") {
    return { outcome: "banned" };
  }
  if (status === "class_full") {
    return { outcome: "class_full" };
  }
  if (status === "already_member") {
    if (learnClass === null) {
      return { outcome: "not_found" };
    }
    return { outcome: "already_member", learnClass: learnClass };
  }
  if (status === "already_requested") {
    return { outcome: "already_requested", requestId: requestId, classId: classId };
  }
  if (status === "requested") {
    return {
      outcome: "requested",
      requestId: requestId,
      classId: classId,
      className: className,
      ownerId: ownerId,
      requesterUsername: requesterUsername,
    };
  }
  if (learnClass === null) {
    throw new Error("Joining class succeeded with no class row");
  }

  let joinMessage: ChatMessageView | null = null;
  if (joinMessageId !== null) {
    try {
      const views = await readMessageViews([joinMessageId]);
      joinMessage = views.get(joinMessageId) ?? null;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_JOIN] Reading join message ${joinMessageId} failed: ${inspect(err, { depth: null })}\n`);
    }
  }
  let rosterEntry: RosterMember | null = null;
  try {
    rosterEntry = await readRosterEntry(chatRoomId, userId);
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_JOIN] Reading roster entry for ${userId} in room ${chatRoomId} failed: ${inspect(err, { depth: null })}\n`);
  }
  return {
    outcome: "joined",
    learnClass: learnClass,
    classId: classId,
    className: className,
    ownerId: ownerId,
    memberUsername: requesterUsername,
    chatRoomId: chatRoomId,
    joinMessage: joinMessage,
    rosterEntry: rosterEntry,
  };
};

// ===========================================================================
// GET /learn/classes/invites
// ===========================================================================
export const listUserClassInvites = async (
  userId: string,
): Promise<{ invites: LearnClassPendingItem[]; requests: LearnClassPendingItem[] }> => {
  let found;
  try {
    found = await pool.query<{
      id: string;
      class_id: string;
      class_name: string;
      class_description: string;
      kind: LearnClassInviteKind;
      owner_id: string;
      owner_username: string;
      owner_display_name: string;
      owner_avatar_url: string | null;
      member_count: number;
      created_at: Date;
    }>(
      `SELECT i.id, i.class_id, c.name AS class_name, c.description AS class_description, i.kind,
              o.id AS owner_id, o.username AS owner_username, o.display_name AS owner_display_name,
              o.avatar_url AS owner_avatar_url,
              (SELECT count(*)::int FROM learn_class_members m WHERE m.class_id = c.id) AS member_count,
              i.created_at
         FROM learn_class_invites i
         JOIN learn_classes c ON c.id = i.class_id
         JOIN users o ON o.id = c.owner_id
        WHERE i.user_id = $1 AND i.status = 'pending'
          AND o.delete_after IS NULL
          AND NOT (o.status = 'banned' AND (o.banned_until IS NULL OR o.banned_until > now()))
        ORDER BY i.created_at DESC, i.id DESC`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITES] Listing pending invites for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const invites: LearnClassPendingItem[] = [];
  const requests: LearnClassPendingItem[] = [];
  for (const row of found.rows) {
    const item: LearnClassPendingItem = {
      id: row.id,
      classId: row.class_id,
      className: row.class_name,
      classDescription: row.class_description,
      kind: row.kind,
      owner: {
        id: row.owner_id,
        username: row.owner_username,
        displayName: row.owner_display_name,
        profileImage: row.owner_avatar_url,
      },
      memberCount: row.member_count,
      createdAt: row.created_at.toISOString(),
    };
    if (row.kind === "invite") {
      invites.push(item);
    } else {
      requests.push(item);
    }
  }
  return { invites: invites, requests: requests };
};

// ===========================================================================
// POST /learn/classes/:classId/invites
// ===========================================================================
export type InviteToClassResult =
  | {
      outcome: "invited";
      invite: LearnClassInviteView;
      className: string;
      ownerUsername: string;
    }
  | {
      // The target had already requested to join, so inviting them approves them immediately.
      outcome: "joined";
      member: LearnClassMemberView;
      className: string;
      chatRoomId: string;
      joinMessage: ChatMessageView | null;
      rosterEntry: RosterMember | null;
    }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "user_not_found" }
  | { outcome: "cannot_invite" }
  | { outcome: "banned" }
  | { outcome: "already_member" }
  | { outcome: "already_invited" }
  | { outcome: "class_full" };

export const inviteToClass = async (
  ownerId: string,
  classId: string,
  username: string,
): Promise<InviteToClassResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; class_name: string; owner_username: string; chat_room_id: string }>(
      `SELECT m.role, c.name AS class_name, u.username AS owner_username, r.id AS chat_room_id
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN users u ON u.id = m.user_id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE] Checking ownership of user ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }

  let targetResult;
  try {
    targetResult = await pool.query<{ id: string; username: string; display_name: string; avatar_url: string | null }>(
      `SELECT id, username, display_name, avatar_url
         FROM users
        WHERE lower(username) = $1
          AND delete_after IS NULL
          AND NOT (status = 'banned' AND (banned_until IS NULL OR banned_until > now()))`,
      [username.toLowerCase()],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE] Looking up user ${JSON.stringify(username)} for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const target = targetResult.rows[0];
  if (target === undefined) {
    return { outcome: "user_not_found" };
  }
  if (target.id === ownerId) {
    return { outcome: "already_member" };
  }

  let blockCheck;
  try {
    blockCheck = await pool.query(
      `SELECT 1 FROM user_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)
        LIMIT 1`,
      [ownerId, target.id],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE] Checking blocks between ${ownerId} and ${target.id} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (blockCheck.rows.length > 0) {
    return { outcome: "cannot_invite" };
  }

  let banCheck;
  try {
    banCheck = await pool.query(
      `SELECT 1 FROM learn_class_bans WHERE class_id = $1 AND user_id = $2`,
      [classId, target.id],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE] Checking class ban for ${target.id} in ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if (banCheck.rows.length > 0) {
    return { outcome: "banned" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let status: "not_found" | "already_member" | "already_invited" | "class_full" | "joined" | "invited" = "not_found";
  let createdInvite: LearnClassInviteView | null = null;
  let joinedMember: LearnClassMemberView | null = null;
  let joinMessageId: string | null = null;

  try {
    await client.query("BEGIN");
    const locked = await client.query(`SELECT 1 FROM learn_classes WHERE id = $1 AND owner_id = $2 FOR UPDATE`, [
      classId,
      ownerId,
    ]);
    if (locked.rows.length === 0) {
      await client.query("ROLLBACK");
    } else {
      const existingMember = await client.query(
        `SELECT 1 FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
        [classId, target.id],
      );
      if (existingMember.rows.length > 0) {
        status = "already_member";
        await client.query("ROLLBACK");
      } else {
        const pending = await client.query<{ id: string; kind: LearnClassInviteKind }>(
          `SELECT id, kind FROM learn_class_invites
            WHERE class_id = $1 AND user_id = $2 AND status = 'pending'
            LIMIT 1`,
          [classId, target.id],
        );
        const pendingRow = pending.rows[0];
        if (pendingRow !== undefined && pendingRow.kind === "invite") {
          status = "already_invited";
          await client.query("ROLLBACK");
        } else if (pendingRow !== undefined && pendingRow.kind === "request") {
          const memberCountRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM learn_class_members WHERE class_id = $1`,
            [classId],
          );
          if ((memberCountRes.rows[0]?.count ?? 0) >= LEARN_CLASS_MAX_MEMBERS) {
            status = "class_full";
            await client.query("ROLLBACK");
          } else {
            const addedMember = await client.query<{ joined_at: Date }>(
              `INSERT INTO learn_class_members (class_id, user_id, role)
               VALUES ($1, $2, 'participant')
               RETURNING joined_at`,
              [classId, target.id],
            );
            await client.query(
              `UPDATE learn_class_invites SET status = 'accepted', responded_at = now() WHERE id = $1`,
              [pendingRow.id],
            );
            const joinedChat = await client.query<{ user_id: string }>(
              `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
               VALUES ($1, $2, '{}', $3)
               ON CONFLICT (room_id, user_id) DO NOTHING
               RETURNING user_id`,
              [memberRow.chat_room_id, target.id, DEFAULT_TEXT_COLOR],
            );
            if (joinedChat.rows.length > 0) {
              const msgRes = await client.query<{ id: string }>(
                `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'JOIN', '') RETURNING id`,
                [memberRow.chat_room_id, target.id],
              );
              joinMessageId = msgRes.rows[0]?.id ?? null;
              await client.query(
                `INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'JOIN', $2)`,
                [memberRow.chat_room_id, target.id],
              );
            }
            await client.query(
              `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
               VALUES ($1, $2, $3, 'join_request_approved', 'Approved via invite')`,
              [classId, ownerId, target.id],
            );
            const joinedAt = addedMember.rows[0]?.joined_at ?? new Date();
            joinedMember = {
              userId: target.id,
              role: "participant",
              joinedAt: joinedAt.toISOString(),
              user: {
                id: target.id,
                username: target.username,
                displayName: target.display_name,
                profileImage: target.avatar_url,
              },
            };
            status = "joined";
            await client.query("COMMIT");
          }
        } else {
          const inserted = await client.query<{ id: string; created_at: Date }>(
            `INSERT INTO learn_class_invites (class_id, user_id, invited_by, kind, status)
             VALUES ($1, $2, $3, 'invite', 'pending')
             RETURNING id, created_at`,
            [classId, target.id, ownerId],
          );
          const row = inserted.rows[0];
          if (row === undefined) {
            throw new Error("INSERT INTO learn_class_invites RETURNING gave no row");
          }
          await client.query(
            `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
             VALUES ($1, $2, $3, 'invite_sent', '')`,
            [classId, ownerId, target.id],
          );
          createdInvite = {
            id: row.id,
            classId: classId,
            kind: "invite",
            user: {
              id: target.id,
              username: target.username,
              displayName: target.display_name,
              profileImage: target.avatar_url,
            },
            createdAt: row.created_at.toISOString(),
          };
          status = "invited";
          await client.query("COMMIT");
        }
      }
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE] Inviting user ${target.id} to class ${classId} by ${ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_INVITE] Rolling back invite for class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (status === "not_found") {
    return { outcome: "not_found" };
  }
  if (status === "already_member") {
    return { outcome: "already_member" };
  }
  if (status === "already_invited") {
    return { outcome: "already_invited" };
  }
  if (status === "class_full") {
    return { outcome: "class_full" };
  }
  if (status === "invited") {
    if (createdInvite === null) {
      throw new Error("Invite creation succeeded with no row");
    }
    return {
      outcome: "invited",
      invite: createdInvite,
      className: memberRow.class_name,
      ownerUsername: memberRow.owner_username,
    };
  }
  if (joinedMember === null) {
    throw new Error("Auto-approving join request succeeded with no member");
  }

  let joinMessage: ChatMessageView | null = null;
  if (joinMessageId !== null) {
    try {
      const views = await readMessageViews([joinMessageId]);
      joinMessage = views.get(joinMessageId) ?? null;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_INVITE] Reading join message ${joinMessageId} failed: ${inspect(err, { depth: null })}\n`);
    }
  }
  let rosterEntry: RosterMember | null = null;
  try {
    rosterEntry = await readRosterEntry(memberRow.chat_room_id, target.id);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_INVITE] Reading roster entry for ${target.id} in room ${memberRow.chat_room_id} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  return {
    outcome: "joined",
    member: joinedMember,
    className: memberRow.class_name,
    chatRoomId: memberRow.chat_room_id,
    joinMessage: joinMessage,
    rosterEntry: rosterEntry,
  };
};

// ===========================================================================
// DELETE /learn/classes/:classId/invites/:inviteId
// ===========================================================================
export const cancelClassInvite = async (
  ownerId: string,
  classId: string,
  inviteId: string,
): Promise<
  | { outcome: "cancelled"; invitedUserId: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "invite_not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_CANCEL] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    deleted = await pool.query<{ user_id: string }>(
      `DELETE FROM learn_class_invites
        WHERE id = $1 AND class_id = $2 AND kind = 'invite' AND status = 'pending'
        RETURNING user_id`,
      [inviteId, classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_CANCEL] Cancelling invite ${inviteId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const cancelledRow = deleted.rows[0];
  if (cancelledRow === undefined) {
    return { outcome: "invite_not_found" };
  }
  try {
    await pool.query(
      `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
       VALUES ($1, $2, $3, 'invite_cancelled', '')`,
      [classId, ownerId, cancelledRow.user_id],
    );
  } catch (histErr) {
    process.stderr.write(`[LEARN_CLASS_INVITE_CANCEL] Recording history in class ${classId} failed: ${inspect(histErr, { depth: null })}\n`);
  }
  return { outcome: "cancelled", invitedUserId: cancelledRow.user_id };
};

// ===========================================================================
// POST /learn/classes/invites/:inviteId/accept
// ===========================================================================
export type AcceptClassInviteResult =
  | {
      outcome: "accepted";
      learnClass: LearnClassView;
      classId: string;
      className: string;
      ownerId: string;
      memberUsername: string;
      chatRoomId: string;
      joinMessage: ChatMessageView | null;
      rosterEntry: RosterMember | null;
    }
  | { outcome: "not_found" }
  | { outcome: "banned" }
  | { outcome: "class_full" };

export const acceptClassInvite = async (userId: string, inviteId: string): Promise<AcceptClassInviteResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_ACCEPT] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let status: "not_found" | "banned" | "class_full" | "accepted" = "not_found";
  let classId = "";
  let className = "";
  let ownerId = "";
  let memberUsername = "";
  let chatRoomId = "";
  let joinMessageId: string | null = null;
  let learnClass: LearnClassView | null = null;

  try {
    await client.query("BEGIN");
    const found = await client.query<{
      class_id: string;
      class_name: string;
      owner_id: string;
      chat_room_id: string;
      member_username: string;
    }>(
      `SELECT i.class_id, c.name AS class_name, c.owner_id, r.id AS chat_room_id, u.username AS member_username
         FROM learn_class_invites i
         JOIN learn_classes c ON c.id = i.class_id
         JOIN users o ON o.id = c.owner_id
         JOIN users u ON u.id = i.user_id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE i.id = $1 AND i.user_id = $2 AND i.kind = 'invite' AND i.status = 'pending'
          AND o.delete_after IS NULL
          AND NOT (o.status = 'banned' AND (o.banned_until IS NULL OR o.banned_until > now()))
        FOR UPDATE OF c`,
      [inviteId, userId],
    );
    const row = found.rows[0];
    if (row === undefined) {
      await client.query("ROLLBACK");
    } else {
      classId = row.class_id;
      className = row.class_name;
      ownerId = row.owner_id;
      memberUsername = row.member_username;
      chatRoomId = row.chat_room_id;
      const banCheck = await client.query(
        `SELECT 1 FROM learn_class_bans WHERE class_id = $1 AND user_id = $2`,
        [row.class_id, userId],
      );
      if (banCheck.rows.length > 0) {
        status = "banned";
        await client.query("ROLLBACK");
      } else {
      const memberCountRes = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM learn_class_members WHERE class_id = $1`,
        [row.class_id],
      );
      const alreadyIn = await client.query(
        `SELECT 1 FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
        [row.class_id, userId],
      );
      if (alreadyIn.rows.length === 0 && (memberCountRes.rows[0]?.count ?? 0) >= LEARN_CLASS_MAX_MEMBERS) {
        status = "class_full";
        await client.query("ROLLBACK");
      } else {
        await client.query(
          `INSERT INTO learn_class_members (class_id, user_id, role)
           VALUES ($1, $2, 'participant')
           ON CONFLICT (class_id, user_id) DO NOTHING`,
          [row.class_id, userId],
        );
        await client.query(
          `UPDATE learn_class_invites SET status = 'accepted', responded_at = now() WHERE id = $1`,
          [inviteId],
        );
        const joinedChat = await client.query<{ user_id: string }>(
          `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
           VALUES ($1, $2, '{}', $3)
           ON CONFLICT (room_id, user_id) DO NOTHING
           RETURNING user_id`,
          [chatRoomId, userId, DEFAULT_TEXT_COLOR],
        );
        if (joinedChat.rows.length > 0) {
          const msgRes = await client.query<{ id: string }>(
            `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'JOIN', '') RETURNING id`,
            [chatRoomId, userId],
          );
          joinMessageId = msgRes.rows[0]?.id ?? null;
          await client.query(
            `INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'JOIN', $2)`,
            [chatRoomId, userId],
          );
        }
        await client.query(
          `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
           VALUES ($1, $2, $2, 'member_joined_invite', '')`,
          [row.class_id, userId],
        );
        const loaded = await client.query<{ learn_class: LearnClassView }>(
          `SELECT ${CLASS_VIEW_JSON} AS learn_class
             FROM learn_class_members me
             JOIN learn_classes c ON c.id = me.class_id
             JOIN users o ON o.id = c.owner_id
             JOIN learn_shelves s ON s.class_id = c.id
             JOIN chat_rooms r ON r.learn_class_id = c.id
            WHERE me.class_id = $1 AND me.user_id = $2`,
          [row.class_id, userId],
        );
        learnClass = loaded.rows[0]?.learn_class ?? null;
        status = "accepted";
        await client.query("COMMIT");
      }
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_ACCEPT] Accepting invite ${inviteId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_INVITE_ACCEPT] Rolling back invite accept ${inviteId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (status === "not_found") {
    return { outcome: "not_found" };
  }
  if (status === "banned") {
    return { outcome: "banned" };
  }
  if (status === "class_full") {
    return { outcome: "class_full" };
  }
  if (learnClass === null) {
    throw new Error("Accepting class invite succeeded with no class row");
  }

  let joinMessage: ChatMessageView | null = null;
  if (joinMessageId !== null) {
    try {
      const views = await readMessageViews([joinMessageId]);
      joinMessage = views.get(joinMessageId) ?? null;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_INVITE_ACCEPT] Reading join message ${joinMessageId} failed: ${inspect(err, { depth: null })}\n`);
    }
  }
  let rosterEntry: RosterMember | null = null;
  try {
    rosterEntry = await readRosterEntry(chatRoomId, userId);
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_ACCEPT] Reading roster entry for ${userId} in room ${chatRoomId} failed: ${inspect(err, { depth: null })}\n`);
  }
  return {
    outcome: "accepted",
    learnClass: learnClass,
    classId: classId,
    className: className,
    ownerId: ownerId,
    memberUsername: memberUsername,
    chatRoomId: chatRoomId,
    joinMessage: joinMessage,
    rosterEntry: rosterEntry,
  };
};

// ===========================================================================
// POST /learn/classes/invites/:inviteId/decline
// ===========================================================================
export const declineClassInvite = async (
  userId: string,
  inviteId: string,
): Promise<
  | { outcome: "declined"; classId: string; className: string; ownerId: string; declinerUsername: string }
  | { outcome: "not_found" }
> => {
  let updated;
  try {
    updated = await pool.query<{ class_id: string; class_name: string; owner_id: string; decliner_username: string }>(
      `UPDATE learn_class_invites i
          SET status = 'declined', responded_at = now()
         FROM learn_classes c, users u
        WHERE i.id = $1 AND i.user_id = $2 AND i.kind = 'invite' AND i.status = 'pending'
          AND c.id = i.class_id AND u.id = i.user_id
        RETURNING i.class_id, c.name AS class_name, c.owner_id, u.username AS decliner_username`,
      [inviteId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_INVITE_DECLINE] Declining invite ${inviteId} for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "not_found" };
  }
  try {
    await pool.query(
      `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
       VALUES ($1, $2, $2, 'invite_declined', '')`,
      [row.class_id, userId],
    );
  } catch (histErr) {
    process.stderr.write(`[LEARN_CLASS_INVITE_DECLINE] Recording history in class ${row.class_id} failed: ${inspect(histErr, { depth: null })}\n`);
  }
  return {
    outcome: "declined",
    classId: row.class_id,
    className: row.class_name,
    ownerId: row.owner_id,
    declinerUsername: row.decliner_username,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/requests/:requestId/approve
// ===========================================================================
export type ApproveJoinRequestResult =
  | {
      outcome: "approved";
      member: LearnClassMemberView;
      className: string;
      chatRoomId: string;
      joinMessage: ChatMessageView | null;
      rosterEntry: RosterMember | null;
    }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "request_not_found" }
  | { outcome: "banned" }
  | { outcome: "class_full" };

export const approveClassJoinRequest = async (
  ownerId: string,
  classId: string,
  requestId: string,
): Promise<ApproveJoinRequestResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; class_name: string; chat_room_id: string }>(
      `SELECT m.role, c.name AS class_name, r.id AS chat_room_id
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN chat_rooms r ON r.learn_class_id = c.id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REQ_APPROVE] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    process.stderr.write(`[LEARN_CLASS_REQ_APPROVE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let status: "request_not_found" | "banned" | "class_full" | "approved" = "request_not_found";
  let approvedMember: LearnClassMemberView | null = null;
  let joinMessageId: string | null = null;
  let targetUserId = "";

  try {
    await client.query("BEGIN");
    const locked = await client.query(`SELECT 1 FROM learn_classes WHERE id = $1 AND owner_id = $2 FOR UPDATE`, [
      classId,
      ownerId,
    ]);
    if (locked.rows.length === 0) {
      await client.query("ROLLBACK");
    } else {
      const reqRes = await client.query<{
        user_id: string;
        username: string;
        display_name: string;
        avatar_url: string | null;
      }>(
        `SELECT u.id AS user_id, u.username, u.display_name, u.avatar_url
           FROM learn_class_invites i
           JOIN users u ON u.id = i.user_id
          WHERE i.id = $1 AND i.class_id = $2 AND i.kind = 'request' AND i.status = 'pending'
            AND u.delete_after IS NULL
            AND NOT (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now()))`,
        [requestId, classId],
      );
      const reqRow = reqRes.rows[0];
      if (reqRow === undefined) {
        await client.query("ROLLBACK");
      } else {
        targetUserId = reqRow.user_id;
        const banCheck = await client.query(
          `SELECT 1 FROM learn_class_bans WHERE class_id = $1 AND user_id = $2`,
          [classId, reqRow.user_id],
        );
        if (banCheck.rows.length > 0) {
          status = "banned";
          await client.query("ROLLBACK");
        } else {
        const memberCountRes = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM learn_class_members WHERE class_id = $1`,
          [classId],
        );
        const alreadyIn = await client.query(
          `SELECT 1 FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
          [classId, reqRow.user_id],
        );
        if (alreadyIn.rows.length === 0 && (memberCountRes.rows[0]?.count ?? 0) >= LEARN_CLASS_MAX_MEMBERS) {
          status = "class_full";
          await client.query("ROLLBACK");
        } else {
          const insertedMember = await client.query<{ joined_at: Date }>(
            `INSERT INTO learn_class_members (class_id, user_id, role)
             VALUES ($1, $2, 'participant')
             ON CONFLICT (class_id, user_id) DO UPDATE SET role = learn_class_members.role
             RETURNING joined_at`,
            [classId, reqRow.user_id],
          );
          await client.query(
            `UPDATE learn_class_invites SET status = 'accepted', responded_at = now() WHERE id = $1`,
            [requestId],
          );
          const joinedChat = await client.query<{ user_id: string }>(
            `INSERT INTO chat_members (room_id, user_id, permissions, text_color)
             VALUES ($1, $2, '{}', $3)
             ON CONFLICT (room_id, user_id) DO NOTHING
             RETURNING user_id`,
            [memberRow.chat_room_id, reqRow.user_id, DEFAULT_TEXT_COLOR],
          );
          if (joinedChat.rows.length > 0) {
            const msgRes = await client.query<{ id: string }>(
              `INSERT INTO chat_messages (room_id, sender_id, type, content) VALUES ($1, $2, 'JOIN', '') RETURNING id`,
              [memberRow.chat_room_id, reqRow.user_id],
            );
            joinMessageId = msgRes.rows[0]?.id ?? null;
            await client.query(
              `INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'JOIN', $2)`,
              [memberRow.chat_room_id, reqRow.user_id],
            );
          }
          await client.query(
            `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
             VALUES ($1, $2, $3, 'join_request_approved', '')`,
            [classId, ownerId, reqRow.user_id],
          );
          const joinedAt = insertedMember.rows[0]?.joined_at ?? new Date();
          approvedMember = {
            userId: reqRow.user_id,
            role: "participant",
            joinedAt: joinedAt.toISOString(),
            user: {
              id: reqRow.user_id,
              username: reqRow.username,
              displayName: reqRow.display_name,
              profileImage: reqRow.avatar_url,
            },
          };
          status = "approved";
          await client.query("COMMIT");
        }
        }
      }
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REQ_APPROVE] Approving request ${requestId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_REQ_APPROVE] Rolling back approve ${requestId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (status === "request_not_found") {
    return { outcome: "request_not_found" };
  }
  if (status === "banned") {
    return { outcome: "banned" };
  }
  if (status === "class_full") {
    return { outcome: "class_full" };
  }
  if (approvedMember === null) {
    throw new Error("Approving join request succeeded with no member");
  }

  let joinMessage: ChatMessageView | null = null;
  if (joinMessageId !== null) {
    try {
      const views = await readMessageViews([joinMessageId]);
      joinMessage = views.get(joinMessageId) ?? null;
    } catch (err) {
      process.stderr.write(`[LEARN_CLASS_REQ_APPROVE] Reading join message ${joinMessageId} failed: ${inspect(err, { depth: null })}\n`);
    }
  }
  let rosterEntry: RosterMember | null = null;
  try {
    rosterEntry = await readRosterEntry(memberRow.chat_room_id, targetUserId);
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REQ_APPROVE] Reading roster entry for ${targetUserId} in room ${memberRow.chat_room_id} failed: ${inspect(err, { depth: null })}\n`,
    );
  }
  return {
    outcome: "approved",
    member: approvedMember,
    className: memberRow.class_name,
    chatRoomId: memberRow.chat_room_id,
    joinMessage: joinMessage,
    rosterEntry: rosterEntry,
  };
};

// ===========================================================================
// POST /learn/classes/:classId/requests/:requestId/decline
// ===========================================================================
export const declineClassJoinRequest = async (
  ownerId: string,
  classId: string,
  requestId: string,
): Promise<
  | { outcome: "declined"; requesterId: string; className: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "request_not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; class_name: string }>(
      `SELECT m.role, c.name AS class_name
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REQ_DECLINE] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    updated = await pool.query<{ user_id: string }>(
      `UPDATE learn_class_invites
          SET status = 'declined', responded_at = now()
        WHERE id = $1 AND class_id = $2 AND kind = 'request' AND status = 'pending'
        RETURNING user_id`,
      [requestId, classId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REQ_DECLINE] Declining request ${requestId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const row = updated.rows[0];
  if (row === undefined) {
    return { outcome: "request_not_found" };
  }
  try {
    await pool.query(
      `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
       VALUES ($1, $2, $3, 'join_request_declined', '')`,
      [classId, ownerId, row.user_id],
    );
  } catch (histErr) {
    process.stderr.write(`[LEARN_CLASS_REQ_DECLINE] Recording history in class ${classId} failed: ${inspect(histErr, { depth: null })}\n`);
  }
  return { outcome: "declined", requesterId: row.user_id, className: memberRow.class_name };
};

// ===========================================================================
// POST /learn/classes/:classId/leave
// ===========================================================================
export const leaveClass = async (
  userId: string,
  classId: string,
): Promise<
  | { outcome: "left"; chatRoomId: string; ownerId: string; className: string; memberUsername: string }
  | { outcome: "not_found" }
  | { outcome: "is_owner" }
> => {
  let membership;
  try {
    membership = await pool.query<{
      role: LearnClassRole;
      chat_room_id: string;
      owner_id: string;
      class_name: string;
      member_username: string;
    }>(
      `SELECT m.role, r.id AS chat_room_id, c.owner_id, c.name AS class_name, u.username AS member_username
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN users u ON u.id = m.user_id
         JOIN chat_rooms r ON r.learn_class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, userId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_LEAVE] Checking membership of user ${userId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role === "owner") {
    return { outcome: "is_owner" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_LEAVE] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let removed = false;
  try {
    await client.query("BEGIN");
    const deleted = await client.query(
      `DELETE FROM learn_class_members WHERE class_id = $1 AND user_id = $2 AND role = 'participant'`,
      [classId, userId],
    );
    if ((deleted.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
    } else {
      await client.query(`DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2`, [memberRow.chat_room_id, userId]);
      await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
        [memberRow.chat_room_id, userId],
      );
      await client.query(
        `INSERT INTO chat_activity (room_id, kind, target_id) VALUES ($1, 'LEAVE', $2)`,
        [memberRow.chat_room_id, userId],
      );
      // Drop any context-document links from this user's AI chats to documents in this class.
      await client.query(
        `DELETE FROM learn_ai_chat_documents x
          USING learn_ai_chats ch, learn_documents d, learn_shelves s
          WHERE x.chat_id = ch.id AND x.document_id = d.id AND d.shelf_id = s.id
            AND ch.owner_id = $1 AND s.class_id = $2`,
        [userId, classId],
      );
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
         VALUES ($1, $2, $2, 'member_left', '')`,
        [classId, userId],
      );
      removed = true;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_LEAVE] User ${userId} leaving class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_LEAVE] Rolling back leave of class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (!removed) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "left",
    chatRoomId: memberRow.chat_room_id,
    ownerId: memberRow.owner_id,
    className: memberRow.class_name,
    memberUsername: memberRow.member_username,
  };
};

// ===========================================================================
// DELETE /learn/classes/:classId/members/:userId
// ===========================================================================
export const removeClassMember = async (
  ownerId: string,
  classId: string,
  targetUserId: string,
): Promise<
  | { outcome: "removed"; chatRoomId: string; className: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "cannot_remove_owner" }
  | { outcome: "member_not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; chat_room_id: string; class_name: string }>(
      `SELECT m.role, r.id AS chat_room_id, c.name AS class_name
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN chat_rooms r ON r.learn_class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REMOVE] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }
  if (targetUserId === ownerId) {
    return { outcome: "cannot_remove_owner" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_REMOVE] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let removed = false;
  try {
    await client.query("BEGIN");
    const deleted = await client.query(
      `DELETE FROM learn_class_members WHERE class_id = $1 AND user_id = $2 AND role = 'participant'`,
      [classId, targetUserId],
    );
    if ((deleted.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
    } else {
      await client.query(`DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2`, [
        memberRow.chat_room_id,
        targetUserId,
      ]);
      await client.query(
        `UPDATE chat_sanctions SET ended_at = now()
          WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
        [memberRow.chat_room_id, targetUserId],
      );
      await client.query(
        `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail)
         VALUES ($1, 'KICK', $2, $3, 'Removed from class')`,
        [memberRow.chat_room_id, ownerId, targetUserId],
      );
      await client.query(
        `DELETE FROM learn_ai_chat_documents x
          USING learn_ai_chats ch, learn_documents d, learn_shelves s
          WHERE x.chat_id = ch.id AND x.document_id = d.id AND d.shelf_id = s.id
            AND ch.owner_id = $1 AND s.class_id = $2`,
        [targetUserId, classId],
      );
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
         VALUES ($1, $2, $3, 'member_kicked', '')`,
        [classId, ownerId, targetUserId],
      );
      removed = true;
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_REMOVE] Removing user ${targetUserId} from class ${classId} by ${ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_REMOVE] Rolling back member removal from class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (!removed) {
    return { outcome: "member_not_found" };
  }
  return { outcome: "removed", chatRoomId: memberRow.chat_room_id, className: memberRow.class_name };
};

// ===========================================================================
// POST /learn/classes/:classId/bans/:userId
// ===========================================================================
export type BanClassMemberResult =
  | { outcome: "banned"; ban: LearnClassBanView; chatRoomId: string; className: string; wasMember: boolean }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "cannot_ban_owner" }
  | { outcome: "user_not_found" };

export const banClassMember = async (
  ownerId: string,
  classId: string,
  targetUserId: string,
  reason: string,
): Promise<BanClassMemberResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; chat_room_id: string; class_name: string }>(
      `SELECT m.role, r.id AS chat_room_id, c.name AS class_name
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN chat_rooms r ON r.learn_class_id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_BAN] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const memberRow = membership.rows[0];
  if (memberRow === undefined) {
    return { outcome: "not_found" };
  }
  if (memberRow.role !== "owner") {
    return { outcome: "not_owner" };
  }
  if (targetUserId === ownerId) {
    return { outcome: "cannot_ban_owner" };
  }

  let targetResult;
  try {
    targetResult = await pool.query<{ id: string; username: string; display_name: string; avatar_url: string | null }>(
      `SELECT id, username, display_name, avatar_url FROM users WHERE id = $1`,
      [targetUserId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_BAN] Reading target user ${targetUserId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  const target = targetResult.rows[0];
  if (target === undefined) {
    return { outcome: "user_not_found" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_BAN] Getting a database connection for class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }

  let banView: LearnClassBanView | null = null;
  let wasMember = false;
  try {
    await client.query("BEGIN");
    const locked = await client.query(`SELECT 1 FROM learn_classes WHERE id = $1 AND owner_id = $2 FOR UPDATE`, [
      classId,
      ownerId,
    ]);
    if (locked.rows.length === 0) {
      await client.query("ROLLBACK");
    } else {
      const banRes = await client.query<{ created_at: Date }>(
        `INSERT INTO learn_class_bans (class_id, user_id, banned_by, reason)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (class_id, user_id)
         DO UPDATE SET banned_by = $3, reason = $4, created_at = now()
         RETURNING created_at`,
        [classId, targetUserId, ownerId, reason],
      );
      const deletedMember = await client.query(
        `DELETE FROM learn_class_members WHERE class_id = $1 AND user_id = $2 AND role = 'participant'`,
        [classId, targetUserId],
      );
      wasMember = (deletedMember.rowCount ?? 0) > 0;
      await client.query(
        `UPDATE learn_class_invites
            SET status = 'declined', responded_at = now()
          WHERE class_id = $1 AND user_id = $2 AND status = 'pending'`,
        [classId, targetUserId],
      );
      if (wasMember) {
        await client.query(`DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2`, [
          memberRow.chat_room_id,
          targetUserId,
        ]);
        await client.query(
          `UPDATE chat_sanctions SET ended_at = now()
            WHERE room_id = $1 AND target_id = $2 AND type = 'TIMEOUT' AND ended_at IS NULL`,
          [memberRow.chat_room_id, targetUserId],
        );
        await client.query(
          `INSERT INTO chat_activity (room_id, kind, actor_id, target_id, detail)
           VALUES ($1, 'BAN', $2, $3, $4)`,
          [memberRow.chat_room_id, ownerId, targetUserId, reason || "Banned from class"],
        );
      }
      await client.query(
        `DELETE FROM learn_ai_chat_documents x
          USING learn_ai_chats ch, learn_documents d, learn_shelves s
          WHERE x.chat_id = ch.id AND x.document_id = d.id AND d.shelf_id = s.id
            AND ch.owner_id = $1 AND s.class_id = $2`,
        [targetUserId, classId],
      );
      await client.query(
        `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
         VALUES ($1, $2, $3, 'member_banned', $4)`,
        [classId, ownerId, targetUserId, reason.slice(0, 500)],
      );
      banView = {
        userId: target.id,
        reason: reason,
        createdAt: (banRes.rows[0]?.created_at ?? new Date()).toISOString(),
        user: {
          id: target.id,
          username: target.username,
          displayName: target.display_name,
          profileImage: target.avatar_url,
        },
      };
      await client.query("COMMIT");
    }
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_BAN] Banning user ${targetUserId} from class ${classId} by ${ownerId} failed: ${inspect(err, { depth: null })}\n`,
    );
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(`[LEARN_CLASS_BAN] Rolling back ban in class ${classId} failed: ${inspect(rollbackErr, { depth: null })}\n`);
    }
    throw err;
  } finally {
    client.release();
  }

  if (banView === null) {
    return { outcome: "not_found" };
  }
  return {
    outcome: "banned",
    ban: banView,
    chatRoomId: memberRow.chat_room_id,
    className: memberRow.class_name,
    wasMember: wasMember,
  };
};

// ===========================================================================
// DELETE /learn/classes/:classId/bans/:userId
// ===========================================================================
export const unbanClassMember = async (
  ownerId: string,
  classId: string,
  targetUserId: string,
): Promise<
  | { outcome: "unbanned"; className: string }
  | { outcome: "not_found" }
  | { outcome: "not_owner" }
  | { outcome: "ban_not_found" }
> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole; class_name: string }>(
      `SELECT m.role, c.name AS class_name
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
        WHERE m.class_id = $1 AND m.user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UNBAN] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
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
    deleted = await pool.query(
      `DELETE FROM learn_class_bans WHERE class_id = $1 AND user_id = $2`,
      [classId, targetUserId],
    );
  } catch (err) {
    process.stderr.write(`[LEARN_CLASS_UNBAN] Unbanning user ${targetUserId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`);
    throw err;
  }
  if ((deleted.rowCount ?? 0) === 0) {
    return { outcome: "ban_not_found" };
  }
  try {
    await pool.query(
      `INSERT INTO learn_class_history (class_id, actor_id, target_user_id, action, details)
       VALUES ($1, $2, $3, 'member_unbanned', '')`,
      [classId, ownerId, targetUserId],
    );
  } catch (histErr) {
    process.stderr.write(`[LEARN_CLASS_UNBAN] Recording unban history in class ${classId} failed: ${inspect(histErr, { depth: null })}\n`);
  }
  return { outcome: "unbanned", className: memberRow.class_name };
};

// ===========================================================================
// GET /learn/classes/:classId/history (owner only, 90-day audit log)
// ===========================================================================
export type ListClassHistoryResult =
  | { outcome: "listed"; items: LearnClassHistoryItemView[]; nextCursor: string | null }
  | { outcome: "not_found" }
  | { outcome: "not_owner" };

export const listClassHistory = async (
  ownerId: string,
  classId: string,
  input: { cursor?: string | undefined; limit: number },
): Promise<ListClassHistoryResult> => {
  let membership;
  try {
    membership = await pool.query<{ role: LearnClassRole }>(
      `SELECT role FROM learn_class_members WHERE class_id = $1 AND user_id = $2`,
      [classId, ownerId],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_HISTORY] Checking ownership of ${ownerId} in class ${classId} failed: ${inspect(err, { depth: null })}\n`,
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

  let cursorTime: Date | null = null;
  let cursorId: string | null = null;
  if (input.cursor !== undefined) {
    const parts = input.cursor.split("|");
    if (parts[0] && parts[1]) {
      cursorTime = new Date(parts[0]);
      cursorId = parts[1];
    }
  }

  let res;
  try {
    res = await pool.query<{
      id: string;
      class_id: string;
      action: LearnClassHistoryAction;
      details: string;
      created_at: Date;
      actor_id: string | null;
      actor_username: string | null;
      actor_display_name: string | null;
      actor_avatar_url: string | null;
      target_id: string | null;
      target_username: string | null;
      target_display_name: string | null;
      target_avatar_url: string | null;
    }>(
      `SELECT h.id, h.class_id, h.action, h.details, h.created_at,
              a.id AS actor_id, a.username AS actor_username, a.display_name AS actor_display_name, a.avatar_url AS actor_avatar_url,
              t.id AS target_id, t.username AS target_username, t.display_name AS target_display_name, t.avatar_url AS target_avatar_url
         FROM learn_class_history h
         LEFT JOIN users a ON a.id = h.actor_id
         LEFT JOIN users t ON t.id = h.target_user_id
        WHERE h.class_id = $1
          AND ($2::timestamptz IS NULL OR (h.created_at, h.id) < ($2::timestamptz, $3::uuid))
        ORDER BY h.created_at DESC, h.id DESC
        LIMIT $4`,
      [classId, cursorTime, cursorId, input.limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[LEARN_CLASS_HISTORY] Listing history of class ${classId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = res.rows.length > input.limit;
  const pageRows = hasMore ? res.rows.slice(0, input.limit) : res.rows;
  const items: LearnClassHistoryItemView[] = [];
  for (const row of pageRows) {
    items.push({
      id: row.id,
      classId: row.class_id,
      action: row.action,
      details: row.details,
      actor:
        row.actor_id !== null && row.actor_username !== null && row.actor_display_name !== null
          ? {
              id: row.actor_id,
              username: row.actor_username,
              displayName: row.actor_display_name,
              profileImage: row.actor_avatar_url,
            }
          : null,
      target:
        row.target_id !== null && row.target_username !== null && row.target_display_name !== null
          ? {
              id: row.target_id,
              username: row.target_username,
              displayName: row.target_display_name,
              profileImage: row.target_avatar_url,
            }
          : null,
      createdAt: row.created_at.toISOString(),
    });
  }

  let nextCursor: string | null = null;
  if (hasMore) {
    const last = pageRows[pageRows.length - 1];
    if (last !== undefined) {
      nextCursor = `${last.created_at.toISOString()}|${last.id}`;
    }
  }
  return { outcome: "listed", items: items, nextCursor: nextCursor };
};

