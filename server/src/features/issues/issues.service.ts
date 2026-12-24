// src/features/issues/issues.service.ts
//
// Members' side of bug and security reports: send one, list your own, read one of yours.
// Admins' side: admin.issues.service.ts.
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../db/psql.ts";
import { cloudinary, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../config/env.ts";
import { ISSUE_IMAGES_SUBFOLDER } from "./issues.types.ts";
import type {
  CreateIssueReportResult,
  IncomingIssueAttachment,
  IssueAttachmentSummary,
  IssueListCursor,
  IssueSeverity,
  IssueStatus,
  IssueType,
  MyIssueReport,
  NewIssueReportInput,
} from "./issues.types.ts";

// Deleting a private image: the type must match the upload's.
const PRIVATE_IMAGE_DESTROY_OPTIONS = {
  resource_type: "image" as const,
  type: "private",
  invalidate: true,
  agent: cloudinaryAgent,
};

type MyIssueReportRow = {
  id: string;
  type: IssueType;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  description: string;
  reproduction_steps: string | null;
  reporter_reply: string | null;
  handled_at: string | null;
  created_at: string;
  updated_at: string;
  attachments: IssueAttachmentSummary[];
};

// ===========================================================================
// POST /issue-reports
// ===========================================================================
export const createIssueReport = async (
  reporterId: string,
  input: NewIssueReportInput,
  attachments: IncomingIssueAttachment[],
): Promise<CreateIssueReportResult> => {
  // --- 1. Upload the images (private) to Cloudinary, in parallel -------------------
  const imageAttachments = [];
  for (const attachment of attachments) {
    if (attachment.kind === "image") {
      imageAttachments.push(attachment);
    }
  }

  const uploadPromises: Promise<UploadApiResponse>[] = [];
  for (const image of imageAttachments) {
    // Starting an upload can throw before any promise exists (bad options, SDK bug).
    try {
      const base64Image = image.buffer.toString("base64");
      uploadPromises.push(
        cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
          agent: cloudinaryAgent,
          folder: `${CLOUDINARY_FOLDER}/${ISSUE_IMAGES_SUBFOLDER}`,
          resource_type: "image",
          // Private: Cloudinary serves it only through a signed, expiring link.
          type: "private",
          allowed_formats: ["jpg", "png", "webp"],
        }),
      );
    } catch (err) {
      process.stderr.write(
        `[ISSUES_CREATE] Encoding or starting the upload of an image of user ${reporterId} (${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  let uploadResults;
  try {
    uploadResults = await Promise.allSettled(uploadPromises);
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Waiting for the image uploads of user ${reporterId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Index i of uploadedPublicIds belongs to imageAttachments[i].
  const uploadedPublicIds: string[] = [];
  let anyUploadFailed = false;
  let anyImageUnreadable = false;
  for (const uploadResult of uploadResults) {
    if (uploadResult.status === "fulfilled") {
      uploadedPublicIds.push(uploadResult.value.public_id);
    } else {
      anyUploadFailed = true;
      const reason: unknown = uploadResult.reason;
      process.stderr.write(
        `[ISSUES_CREATE] Cloudinary upload of an image of user ${reporterId} failed: ${inspect(reason, { depth: null })}\n`,
      );
      // Cloudinary answers 400 when the file is not a readable image.
      if (typeof reason === "object" && reason !== null && "http_code" in reason && reason.http_code === 400) {
        anyImageUnreadable = true;
      }
    }
  }

  if (anyUploadFailed) {
    // The report is not saved: remove the images that did upload.
    const cleanupPromises = [];
    for (const publicId of uploadedPublicIds) {
      cleanupPromises.push(cloudinary.uploader.destroy(publicId, PRIVATE_IMAGE_DESTROY_OPTIONS));
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (err) {
      process.stderr.write(
        `[ISSUES_CREATE] Waiting for the cleanup of partial uploads of user ${reporterId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[ISSUES_CREATE] Deleting the partial upload ${String(uploadedPublicIds[index])} of user ${reporterId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    if (anyImageUnreadable) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  // --- 2. The rows to insert, in the order the files were sent --------------------
  const positions: number[] = [];
  const kinds: string[] = [];
  const fileNames: string[] = [];
  const contentTypes: string[] = [];
  const sizes: number[] = [];
  const imagePublicIds: (string | null)[] = [];
  const textContents: (string | null)[] = [];
  let imageIndex = 0;
  for (let position = 0; position < attachments.length; position++) {
    const attachment = attachments[position];
    if (attachment === undefined) {
      continue;
    }
    positions.push(position);
    kinds.push(attachment.kind);
    fileNames.push(attachment.fileName);
    contentTypes.push(attachment.contentType);
    if (attachment.kind === "image") {
      sizes.push(attachment.buffer.length);
      imagePublicIds.push(uploadedPublicIds[imageIndex] ?? null);
      textContents.push(null);
      imageIndex = imageIndex + 1;
    } else {
      sizes.push(attachment.sizeBytes);
      imagePublicIds.push(null);
      textContents.push(attachment.text);
    }
  }

  // --- 3. Save the report and its files in one transaction ------------------------
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Getting a database connection to save the report of user ${reporterId} failed: ${inspect(err, { depth: null })}\n`,
    );
    // The uploads belong to a report that will never exist.
    const cleanupPromises = [];
    for (const publicId of uploadedPublicIds) {
      cleanupPromises.push(cloudinary.uploader.destroy(publicId, PRIVATE_IMAGE_DESTROY_OPTIONS));
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (cleanupErr) {
      process.stderr.write(
        `[ISSUES_CREATE] Waiting for the cleanup of the uploads of user ${reporterId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[ISSUES_CREATE] Deleting the upload ${String(uploadedPublicIds[index])} of user ${reporterId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let reportId = "";
  let reporterMissing = false;
  let saveError: unknown = null;
  try {
    try {
      await client.query("BEGIN");

      // The account can't be gone, banned or scheduled for deletion: requireAuth only
      // proves the token is valid, so this catches the last minutes of an old token.
      const reporter = await client.query(
        `SELECT 1 FROM users
          WHERE id = $1
            AND delete_after IS NULL
            AND NOT (status = 'banned' AND (banned_until IS NULL OR banned_until > now()))`,
        [reporterId],
      );
      if ((reporter.rowCount ?? 0) === 0) {
        reporterMissing = true;
        await client.query("ROLLBACK");
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO issue_reports (reporter_id, type, severity, title, description, reproduction_steps, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            reporterId,
            input.type,
            input.severity,
            input.title,
            input.description,
            input.reproductionSteps,
            input.userAgent,
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          throw new Error("INSERT INTO issue_reports returned no row.");
        }
        reportId = insertedRow.id;

        if (positions.length > 0) {
          await client.query(
            `INSERT INTO issue_report_attachments
               (report_id, position, kind, file_name, content_type, size_bytes, image_public_id, text_content)
             SELECT $1, a.position, a.kind, a.file_name, a.content_type, a.size_bytes, a.image_public_id, a.text_content
               FROM unnest($2::smallint[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[])
                    AS a(position, kind, file_name, content_type, size_bytes, image_public_id, text_content)`,
            [reportId, positions, kinds, fileNames, contentTypes, sizes, imagePublicIds, textContents],
          );
        }

        await client.query("COMMIT");
      }
    } catch (err) {
      process.stderr.write(
        `[ISSUES_CREATE] Saving the report of user ${reporterId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(`[ISSUES_CREATE] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`);
      }
      saveError = err;
    }
  } finally {
    client.release();
  }

  if (saveError !== null || reporterMissing) {
    // Nothing was saved: the uploads would be orphans.
    const cleanupPromises = [];
    for (const publicId of uploadedPublicIds) {
      cleanupPromises.push(cloudinary.uploader.destroy(publicId, PRIVATE_IMAGE_DESTROY_OPTIONS));
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (cleanupErr) {
      process.stderr.write(
        `[ISSUES_CREATE] Waiting for the cleanup of the uploads of user ${reporterId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
      );
      throw cleanupErr;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[ISSUES_CREATE] Deleting the upload ${String(uploadedPublicIds[index])} of user ${reporterId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    if (saveError !== null) {
      throw saveError;
    }
    return { outcome: "reporter_not_found" };
  }

  process.stdout.write(
    `[ISSUES_CREATE] User ${reporterId} sent ${input.type} report ${reportId} (severity ${input.severity}, ${positions.length} file(s)).\n`,
  );

  let report;
  try {
    report = await getMyIssueReport(reporterId, reportId);
  } catch (err) {
    process.stderr.write(
      `[ISSUES_CREATE] Reading report ${reportId} after saving it failed (it is saved): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (report === null) {
    throw new Error(`Issue report ${reportId} was saved but can't be read back.`);
  }
  return { outcome: "created", report: report };
};

// ===========================================================================
// GET /issue-reports/:issueId   (the reporter's own)
// ===========================================================================
export const getMyIssueReport = async (reporterId: string, reportId: string): Promise<MyIssueReport | null> => {
  let result;
  try {
    result = await pool.query<MyIssueReportRow>(
      `SELECT r.id, r.type, r.severity, r.status, r.title, r.description, r.reproduction_steps,
              r.reporter_reply,
              to_char(r.handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS handled_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              COALESCE(
                (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'fileName', a.file_name, 'sizeBytes', a.size_bytes)
                                  ORDER BY a.position)
                   FROM issue_report_attachments a
                  WHERE a.report_id = r.id),
                '[]'::jsonb
              ) AS attachments
         FROM issue_reports r
        WHERE r.id = $1 AND r.reporter_id = $2`,
      [reportId, reporterId],
    );
  } catch (err) {
    process.stderr.write(
      `[ISSUES_GET] Reading report ${reportId} of user ${reporterId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    type: row.type,
    severity: row.severity,
    status: row.status,
    title: row.title,
    description: row.description,
    reproductionSteps: row.reproduction_steps,
    attachments: row.attachments,
    reply: row.reporter_reply,
    handledAt: row.handled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

// ===========================================================================
// GET /issue-reports/mine   (newest first)
// ===========================================================================
export const listMyIssueReports = async (
  reporterId: string,
  cursor: IssueListCursor | null,
  limit: number,
): Promise<{ items: MyIssueReport[]; nextCursor: string | null }> => {
  let result;
  try {
    result = await pool.query<MyIssueReportRow>(
      `SELECT r.id, r.type, r.severity, r.status, r.title, r.description, r.reproduction_steps,
              r.reporter_reply,
              to_char(r.handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS handled_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              COALESCE(
                (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'fileName', a.file_name, 'sizeBytes', a.size_bytes)
                                  ORDER BY a.position)
                   FROM issue_report_attachments a
                  WHERE a.report_id = r.id),
                '[]'::jsonb
              ) AS attachments
         FROM issue_reports r
        WHERE r.reporter_id = $1
          AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $4`,
      [reporterId, cursor === null ? null : cursor.createdAt, cursor === null ? null : cursor.id, limit + 1],
    );
  } catch (err) {
    process.stderr.write(
      `[ISSUES_LIST_MINE] Listing the reports of user ${reporterId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const items: MyIssueReport[] = [];
  for (const row of result.rows.slice(0, limit)) {
    items.push({
      id: row.id,
      type: row.type,
      severity: row.severity,
      status: row.status,
      title: row.title,
      description: row.description,
      reproductionSteps: row.reproduction_steps,
      attachments: row.attachments,
      reply: row.reporter_reply,
      handledAt: row.handled_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  let nextCursor: string | null = null;
  const last = items[items.length - 1];
  if (result.rows.length > limit && last !== undefined) {
    nextCursor = Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id }), "utf8").toString("base64url");
  }
  return { items: items, nextCursor: nextCursor };
};
