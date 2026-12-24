// src/features/admin/admin.issues.service.ts
//
// Admins sort bug and security reports (see admin.types.ts, "Issue reports").
//   list / detail        any admin
//   update               status, severity, internal notes, reply to the reporter
//                        fixed / dismissed -> handled_by / handled_at set, reporter emailed
//                        open / triaged    -> handled_* and the reply cleared (reopened)
//   delete               spam or duplicates; the private images are deleted from
//                        Cloudinary after the commit
//   attachment           an image -> a private Cloudinary link that expires;
//                        a text file -> its content, served as a download
import { notifyNotice } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { sendIssueReportHandledEmail } from "../email/email.service.ts";
import { ISSUE_IMAGE_LINK_TTL_SECONDS } from "../issues/issues.types.ts";
import type { IssueSeverity, IssueStatus, IssueType } from "../issues/issues.types.ts";
import type {
  AdminIssueAttachment,
  AdminIssueFilters,
  AdminIssueReportDetail,
  AdminIssueReportRow,
  AdminListCursor,
  AdminPage,
  AdminPerson,
  DeleteIssueReportResult,
  IssueAttachmentFile,
  IssueReportChanges,
  UpdateIssueReportResult,
} from "./admin.types.ts";

// Deleting a private image: the type must match the upload's.
const PRIVATE_IMAGE_DESTROY_OPTIONS = {
  resource_type: "image" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

type AdminIssueListRow = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_display_name: string | null;
  reporter_avatar_url: string | null;
  attachments_count: string;
  created_at: string;
  updated_at: string;
  handled_at: string | null;
  sort_at: string;
};

// ===========================================================================
// GET /admin/issue-reports   (newest first)
// ===========================================================================
export const listAdminIssueReports = async (
  filters: AdminIssueFilters,
  cursor: AdminListCursor | null,
  limit: number,
): Promise<AdminPage<AdminIssueReportRow>> => {
  let pattern = null;
  if (filters.q !== null) {
    pattern = `%${filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  }
  let cursorAt = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorAt = cursor.at;
    cursorId = cursor.id;
  }

  let result;
  try {
    result = await pool.query<AdminIssueListRow>(
      `SELECT r.id, r.type, r.severity, r.status, r.title,
              u.id AS reporter_id,
              u.username AS reporter_username,
              u.display_name AS reporter_display_name,
              u.avatar_url AS reporter_avatar_url,
              (SELECT count(*) FROM issue_report_attachments a WHERE a.report_id = r.id) AS attachments_count,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(r.handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS handled_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
         FROM issue_reports r
         LEFT JOIN users u ON u.id = r.reporter_id
        WHERE ($1::text IS NULL OR r.status = $1::text)
          AND ($2::text IS NULL OR r.type = $2::text)
          AND ($3::text IS NULL OR r.severity = $3::text)
          AND ($4::text IS NULL
               OR lower(r.title) LIKE $4::text
               OR lower(r.description) LIKE $4::text
               OR lower(u.username) LIKE $4::text)
          AND ($5::timestamptz IS NULL OR (r.created_at, r.id) < ($5::timestamptz, $6::uuid))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $7`,
      [filters.status, filters.type, filters.severity, pattern, cursorAt, cursorId, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_LIST] Listing issue reports (filters ${JSON.stringify(filters)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const hasMore = result.rows.length > limit;
  const rows = result.rows.slice(0, limit);
  const items: AdminIssueReportRow[] = [];
  for (const row of rows) {
    let reporter: AdminPerson | null = null;
    if (row.reporter_id !== null && row.reporter_username !== null && row.reporter_display_name !== null) {
      reporter = {
        id: row.reporter_id,
        username: row.reporter_username,
        displayName: row.reporter_display_name,
        avatarUrl: row.reporter_avatar_url,
      };
    }
    items.push({
      id: row.id,
      type: row.type,
      severity: row.severity,
      status: row.status,
      title: row.title,
      reporter: reporter,
      attachmentsCount: Number(row.attachments_count),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      handledAt: row.handled_at,
    });
  }

  let nextCursor = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    nextCursor = Buffer.from(JSON.stringify({ at: lastRow.sort_at, id: lastRow.id }), "utf8").toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};

// ===========================================================================
// GET /admin/issue-reports/:issueId
// ===========================================================================

type AdminIssueDetailRow = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  description: string;
  reproduction_steps: string | null;
  user_agent: string | null;
  admin_notes: string | null;
  reporter_reply: string | null;
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_display_name: string | null;
  reporter_avatar_url: string | null;
  handled_by_id: string | null;
  handled_by_username: string | null;
  handled_by_display_name: string | null;
  handled_by_avatar_url: string | null;
  created_at: string;
  updated_at: string;
  handled_at: string | null;
  attachments: { id: string; kind: "image" | "text"; fileName: string; contentType: string; sizeBytes: number }[];
};

export const getAdminIssueReport = async (reportId: string): Promise<AdminIssueReportDetail | null> => {
  let result;
  try {
    result = await pool.query<AdminIssueDetailRow>(
      `SELECT r.id, r.type, r.severity, r.status, r.title, r.description, r.reproduction_steps,
              r.user_agent, r.admin_notes, r.reporter_reply,
              u.id AS reporter_id,
              u.username AS reporter_username,
              u.display_name AS reporter_display_name,
              u.avatar_url AS reporter_avatar_url,
              hb.id AS handled_by_id,
              hb.username AS handled_by_username,
              hb.display_name AS handled_by_display_name,
              hb.avatar_url AS handled_by_avatar_url,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(r.handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS handled_at,
              COALESCE(
                (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'fileName', a.file_name,
                                                     'contentType', a.content_type, 'sizeBytes', a.size_bytes)
                                  ORDER BY a.position)
                   FROM issue_report_attachments a
                  WHERE a.report_id = r.id),
                '[]'::jsonb
              ) AS attachments
         FROM issue_reports r
         LEFT JOIN users u ON u.id = r.reporter_id
         LEFT JOIN users hb ON hb.id = r.handled_by
        WHERE r.id = $1`,
      [reportId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_GET] Reading issue report ${reportId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  let reporter: AdminPerson | null = null;
  if (row.reporter_id !== null && row.reporter_username !== null && row.reporter_display_name !== null) {
    reporter = {
      id: row.reporter_id,
      username: row.reporter_username,
      displayName: row.reporter_display_name,
      avatarUrl: row.reporter_avatar_url,
    };
  }
  let handledBy: AdminPerson | null = null;
  if (row.handled_by_id !== null && row.handled_by_username !== null && row.handled_by_display_name !== null) {
    handledBy = {
      id: row.handled_by_id,
      username: row.handled_by_username,
      displayName: row.handled_by_display_name,
      avatarUrl: row.handled_by_avatar_url,
    };
  }

  const attachments: AdminIssueAttachment[] = [];
  for (const attachment of row.attachments) {
    attachments.push({
      id: attachment.id,
      kind: attachment.kind,
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes,
      path: `/admin/issue-reports/${row.id}/attachments/${attachment.id}`,
    });
  }

  return {
    id: row.id,
    type: row.type,
    severity: row.severity,
    status: row.status,
    title: row.title,
    reporter: reporter,
    attachmentsCount: attachments.length,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    handledAt: row.handled_at,
    description: row.description,
    reproductionSteps: row.reproduction_steps,
    userAgent: row.user_agent,
    adminNotes: row.admin_notes,
    reply: row.reporter_reply,
    handledBy: handledBy,
    attachments: attachments,
  };
};

// ===========================================================================
// PATCH /admin/issue-reports/:issueId
// ===========================================================================

type LockedIssueRow = {
  id: string;
  title: string;
  status: IssueStatus;
  severity: IssueSeverity;
  admin_notes: string | null;
  reporter_reply: string | null;
  reporter_id: string | null;
  reporter_username: string | null;
  reporter_email: string | null;
  reporter_display_name: string | null;
  reporter_email_verified: boolean | null;
};

export const updateIssueReport = async (
  actorId: string,
  actorRole: UserRole,
  reportId: string,
  changes: IssueReportChanges,
): Promise<UpdateIssueReportResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_UPDATE] Getting a database connection to change issue report ${reportId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let notFound = false;
  let replyRefused = false;
  const changed: string[] = [];
  let emailStatus: "fixed" | "dismissed" | null = null;
  let contact: {
    reporterId: string;
    email: string;
    displayName: string;
    title: string;
    reply: string | null;
  } | null = null;
  // The bell tells the reporter even when they can't be emailed.
  let bellNotice: { reporterId: string; title: string; status: "fixed" | "dismissed"; reply: string | null } | null = null;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<LockedIssueRow>(
        `SELECT r.id, r.title, r.status, r.severity, r.admin_notes, r.reporter_reply,
                u.id AS reporter_id,
                u.username AS reporter_username,
                u.email AS reporter_email,
                u.display_name AS reporter_display_name,
                (u.email_verified_at IS NOT NULL) AS reporter_email_verified
           FROM issue_reports r
           LEFT JOIN users u ON u.id = r.reporter_id
          WHERE r.id = $1
            FOR UPDATE OF r`,
        [reportId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        notFound = true;
        await client.query("ROLLBACK");
      } else {
        // --- The new values ------------------------------------------------------
        let status = lockedRow.status;
        if (changes.status !== undefined && changes.status !== lockedRow.status) {
          status = changes.status;
          changed.push("status");
        }
        let severity = lockedRow.severity;
        if (changes.severity !== undefined && changes.severity !== lockedRow.severity) {
          severity = changes.severity;
          changed.push("severity");
        }
        let adminNotes = lockedRow.admin_notes;
        if (changes.adminNotes !== undefined && changes.adminNotes !== lockedRow.admin_notes) {
          adminNotes = changes.adminNotes;
          changed.push("adminNotes");
        }

        const isHandled = status === "fixed" || status === "dismissed";
        const wasHandled = lockedRow.status === "fixed" || lockedRow.status === "dismissed";

        let reply = lockedRow.reporter_reply;
        if (changes.reply !== undefined && changes.reply !== lockedRow.reporter_reply) {
          if (!isHandled && changes.reply !== null) {
            replyRefused = true;
          } else {
            reply = changes.reply;
            changed.push("reply");
          }
        }
        // Reopened: the reply belonged to the old outcome.
        if (!isHandled && reply !== null) {
          reply = null;
          if (!changed.includes("reply")) {
            changed.push("reply");
          }
        }

        if (replyRefused) {
          await client.query("ROLLBACK");
        } else if (changed.length === 0) {
          await client.query("ROLLBACK");
        } else {
          await client.query(
            `UPDATE issue_reports
                SET status = $2,
                    severity = $3,
                    admin_notes = $4,
                    reporter_reply = $5,
                    handled_by = CASE
                      WHEN NOT $6 THEN NULL
                      WHEN $7 THEN handled_by
                      ELSE $8::uuid
                    END,
                    handled_at = CASE
                      WHEN NOT $6 THEN NULL
                      WHEN $7 THEN handled_at
                      ELSE now()
                    END,
                    updated_at = now()
              WHERE id = $1`,
            [reportId, status, severity, adminNotes, reply, isHandled, isHandled && wasHandled, actorId],
          );

          // The notes can hold security details: the log only says they changed.
          const before: Record<string, unknown> = {};
          const after: Record<string, unknown> = {};
          if (changed.includes("status")) {
            before["status"] = lockedRow.status;
            after["status"] = status;
          }
          if (changed.includes("severity")) {
            before["severity"] = lockedRow.severity;
            after["severity"] = severity;
          }
          if (changed.includes("reply")) {
            after["reply"] = reply;
          }
          const details = JSON.stringify({
            title: lockedRow.title,
            changed: changed,
            before: before,
            after: after,
          });
          await client.query(
            `INSERT INTO moderation_actions
               (actor_id, actor_username, actor_role, action, target_type, target_id,
                subject_user_id, subject_username, reason, details)
             SELECT a.id, a.username, $2, 'issue.update', 'issue', $3,
                    $4, $5, NULL, $6::jsonb
               FROM users a
              WHERE a.id = $1`,
            [actorId, actorRole, reportId, lockedRow.reporter_id, lockedRow.reporter_username, details],
          );

          await client.query("COMMIT");

          // Newly fixed or dismissed (or switched between the two): tell the reporter.
          const statusChangedToHandled = changed.includes("status") && isHandled;
          if (statusChangedToHandled && lockedRow.reporter_id !== null && lockedRow.reporter_id !== actorId) {
            let bellStatus: "fixed" | "dismissed" = "dismissed";
            if (status === "fixed") {
              bellStatus = "fixed";
            }
            bellNotice = { reporterId: lockedRow.reporter_id, title: lockedRow.title, status: bellStatus, reply: reply };
          }
          if (
            statusChangedToHandled &&
            lockedRow.reporter_id !== null &&
            lockedRow.reporter_email !== null &&
            lockedRow.reporter_display_name !== null &&
            lockedRow.reporter_email_verified === true
          ) {
            if (status === "fixed") {
              emailStatus = "fixed";
            } else {
              emailStatus = "dismissed";
            }
            contact = {
              reporterId: lockedRow.reporter_id,
              email: lockedRow.reporter_email,
              displayName: lockedRow.reporter_display_name,
              title: lockedRow.title,
              reply: reply,
            };
          }
        }
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_ISSUES_UPDATE] Changing issue report ${reportId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(`[ADMIN_ISSUES_UPDATE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`);
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (notFound) {
    return { outcome: "not_found" };
  }
  if (replyRefused) {
    return { outcome: "reply_needs_handled_status" };
  }

  if (changed.length > 0) {
    process.stdout.write(
      `[ADMIN_ISSUES_UPDATE] Admin ${actorId} (${actorRole}) changed issue report ${reportId}: ${changed.join(", ")}.\n`,
    );
  }

  if (bellNotice !== null) {
    let noticeTitle = `Your issue report "${bellNotice.title}" was marked as not needing a fix.`;
    if (bellNotice.status === "fixed") {
      noticeTitle = `Your issue report "${bellNotice.title}" was fixed. Thank you!`;
    }
    try {
      await notifyNotice({
        recipientId: bellNotice.reporterId,
        type: "ISSUE_REPORT_HANDLED",
        title: noticeTitle,
        body: bellNotice.reply,
        link: null,
        postId: null,
        opportunityId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[ADMIN_ISSUES_UPDATE] Notifying the reporter of issue report ${reportId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  if (contact !== null && emailStatus !== null) {
    const reportContact = contact;
    const handledStatus = emailStatus;
    sendIssueReportHandledEmail(
      reportContact.email,
      reportContact.displayName,
      reportContact.title,
      handledStatus,
      reportContact.reply,
    ).catch((err: unknown) => {
      process.stderr.write(
        `[ADMIN_ISSUES_UPDATE] Background "report ${handledStatus}" email to user ${reportContact.reporterId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  let report;
  try {
    report = await getAdminIssueReport(reportId);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_UPDATE] Reading issue report ${reportId} after the change failed (the change is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (report === null) {
    return { outcome: "not_found" };
  }
  return { outcome: "done", report: report, changed: changed };
};

// ===========================================================================
// POST /admin/issue-reports/:issueId/delete   { reason }
// ===========================================================================
export const deleteIssueReport = async (
  actorId: string,
  actorRole: UserRole,
  reportId: string,
  reason: string,
): Promise<DeleteIssueReportResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_DELETE] Getting a database connection to delete issue report ${reportId} (admin ${actorId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let notFound = false;
  const imagePublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{
        id: string;
        title: string;
        type: IssueType;
        status: IssueStatus;
        reporter_id: string | null;
        reporter_username: string | null;
      }>(
        `SELECT r.id, r.title, r.type, r.status,
                u.id AS reporter_id,
                u.username AS reporter_username
           FROM issue_reports r
           LEFT JOIN users u ON u.id = r.reporter_id
          WHERE r.id = $1
            FOR UPDATE OF r`,
        [reportId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        notFound = true;
        await client.query("ROLLBACK");
      } else {
        const images = await client.query<{ image_public_id: string }>(
          `SELECT image_public_id FROM issue_report_attachments
            WHERE report_id = $1 AND image_public_id IS NOT NULL`,
          [reportId],
        );
        for (const image of images.rows) {
          imagePublicIds.push(image.image_public_id);
        }

        // The files' rows go with it (ON DELETE CASCADE).
        await client.query("DELETE FROM issue_reports WHERE id = $1", [reportId]);

        await client.query(
          `INSERT INTO moderation_actions
             (actor_id, actor_username, actor_role, action, target_type, target_id,
              subject_user_id, subject_username, reason, details)
           SELECT a.id, a.username, $2, 'issue.delete', 'issue', $3,
                  $4, $5, $6,
                  jsonb_build_object('title', $7::text, 'type', $8::text, 'status', $9::text)
             FROM users a
            WHERE a.id = $1`,
          [
            actorId,
            actorRole,
            reportId,
            lockedRow.reporter_id,
            lockedRow.reporter_username,
            reason,
            lockedRow.title,
            lockedRow.type,
            lockedRow.status,
          ],
        );

        await client.query("COMMIT");
      }
    } catch (err) {
      process.stderr.write(
        `[ADMIN_ISSUES_DELETE] Deleting issue report ${reportId} (admin ${actorId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(`[ADMIN_ISSUES_DELETE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`);
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (notFound) {
    return { outcome: "not_found" };
  }

  // After the commit: a Cloudinary failure must not bring the report back. A failed
  // delete leaves a private orphan (no public link), logged for a manual clean-up.
  const destroyPromises = [];
  for (const publicId of imagePublicIds) {
    destroyPromises.push(cloudinary.uploader.destroy(publicId, PRIVATE_IMAGE_DESTROY_OPTIONS));
  }
  let destroyResults;
  try {
    destroyResults = await Promise.allSettled(destroyPromises);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_DELETE] Waiting for the images of deleted issue report ${reportId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  for (let index = 0; index < destroyResults.length; index++) {
    const destroyResult = destroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[ADMIN_ISSUES_DELETE] Deleting image ${String(imagePublicIds[index])} of issue report ${reportId} failed, it is now a private orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  process.stdout.write(
    `[ADMIN_ISSUES_DELETE] Admin ${actorId} (${actorRole}) deleted issue report ${reportId} (${imagePublicIds.length} image(s)).\n`,
  );
  return { outcome: "deleted" };
};

// ===========================================================================
// GET /admin/issue-reports/:issueId/attachments/:attachmentId
// ===========================================================================
export const getIssueAttachmentFile = async (
  reportId: string,
  attachmentId: string,
): Promise<IssueAttachmentFile | null> => {
  let result;
  try {
    result = await pool.query<{
      kind: "image" | "text";
      file_name: string;
      content_type: string;
      image_public_id: string | null;
      text_content: string | null;
    }>(
      `SELECT kind, file_name, content_type, image_public_id, text_content
         FROM issue_report_attachments
        WHERE id = $1 AND report_id = $2`,
      [attachmentId, reportId],
    );
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_FILE] Reading file ${attachmentId} of issue report ${reportId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  if (row.kind === "text") {
    if (row.text_content === null) {
      return null;
    }
    return { kind: "text", fileName: row.file_name, contentType: row.content_type, text: row.text_content };
  }

  if (row.image_public_id === null) {
    return null;
  }
  let format = "jpg";
  if (row.content_type === "image/png") {
    format = "png";
  }
  if (row.content_type === "image/webp") {
    format = "webp";
  }

  // A signed link to the private image, valid for ISSUE_IMAGE_LINK_TTL_SECONDS.
  let url = "";
  try {
    url = cloudinary.utils.private_download_url(row.image_public_id, format, {
      resource_type: "image",
      type: "private",
      expires_at: Math.floor(Date.now() / 1000) + ISSUE_IMAGE_LINK_TTL_SECONDS,
    });
  } catch (err) {
    process.stderr.write(
      `[ADMIN_ISSUES_FILE] Signing the link of image ${attachmentId} of issue report ${reportId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return { kind: "image", url: url };
};
