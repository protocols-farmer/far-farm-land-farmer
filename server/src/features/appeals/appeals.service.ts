// src/features/appeals/appeals.service.ts
//
// The member's side of appeals. Only the SHA-256 of the appeal code is stored (in
// Redis, APPEAL_TOKEN_TTL_SECONDS), like the "keep my account" code.
import { createHash, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import { REDIS_KEY_PREFIX } from "../../config/env.ts";
import { sendAppealReceivedEmail } from "../email/email.service.ts";
import { APPEAL_TOKEN_TTL_SECONDS } from "./appeals.types.ts";
import type { AppealStatusResult, AppealStatusView, SubmitAppealResult } from "./appeals.types.ts";

// Called by the login paths when they refuse a suspended or banned account.
export const issueAppealToken = async (userId: string): Promise<string> => {
  let appealToken = "";
  let appealTokenHash = "";
  try {
    appealToken = randomBytes(32).toString("base64url");
    appealTokenHash = createHash("sha256").update(appealToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[APPEALS_TOKEN] Generating an appeal code for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  try {
    await redis.setWithExpiry(`${REDIS_KEY_PREFIX}appeal-token:${appealTokenHash}`, userId, APPEAL_TOKEN_TTL_SECONDS);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_TOKEN] Storing an appeal code for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return appealToken;
};

type StatusRow = {
  sanction_id: string | null;
  kind: "suspension" | "ban" | null;
  reason: string | null;
  ends_at: string | null;
  sanction_created_at: string | null;
  appeal_status: "pending" | "approved" | "rejected" | "closed" | null;
  appeal_message: string | null;
  appeal_created_at: string | null;
  appeal_decided_at: string | null;
  appeal_decision_note: string | null;
};

// ===========================================================================
// POST /appeals/status   { token }
// ===========================================================================
export const getAppealStatus = async (appealToken: string): Promise<AppealStatusResult> => {
  let appealTokenHash = "";
  try {
    appealTokenHash = createHash("sha256").update(appealToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[APPEALS_STATUS] Hashing an appeal code failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  let userId;
  try {
    userId = await redis.get(`${REDIS_KEY_PREFIX}appeal-token:${appealTokenHash}`);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_STATUS] Reading an appeal code failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (userId === null) {
    return { outcome: "invalid_token" };
  }
  // The sanction in force (newest) and the appeal against it, if any. When nothing is
  // in force, the latest appeal is shown (e.g. "approved": you can log in again).
  let status: AppealStatusView | null = null;
  let active;
  let latest;
  try {
    const both = await Promise.all([
      pool.query<StatusRow>(
        `SELECT s.id AS sanction_id,
                s.kind,
                s.reason,
                to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_at,
                to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_created_at,
                ap.status AS appeal_status,
                ap.message AS appeal_message,
                to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_created_at,
                to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_decided_at,
                ap.decision_note AS appeal_decision_note
           FROM user_sanctions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN user_appeals ap ON ap.sanction_id = s.id
          WHERE s.user_id = $1
            AND s.lifted_at IS NULL
            AND (s.ends_at IS NULL OR s.ends_at > now())
            AND u.status = 'banned'
            AND (u.banned_until IS NULL OR u.banned_until > now())
          ORDER BY s.created_at DESC
          LIMIT 1`,
        [userId],
      ),
      pool.query<StatusRow>(
        `SELECT NULL AS sanction_id, NULL AS kind, NULL AS reason, NULL AS ends_at, NULL AS sanction_created_at,
                ap.status AS appeal_status,
                ap.message AS appeal_message,
                to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_created_at,
                to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_decided_at,
                ap.decision_note AS appeal_decision_note
           FROM user_appeals ap
          WHERE ap.user_id = $1
          ORDER BY ap.created_at DESC
          LIMIT 1`,
        [userId],
      ),
    ]);
    active = both[0];
    latest = both[1];
  } catch (err) {
    process.stderr.write(
      `[APPEALS_STATUS] Reading the appeal state of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const activeRow = active.rows[0];
  if (
    activeRow !== undefined &&
    activeRow.kind !== null &&
    activeRow.reason !== null &&
    activeRow.sanction_created_at !== null
  ) {
    let appeal = null;
    if (activeRow.appeal_status !== null && activeRow.appeal_message !== null && activeRow.appeal_created_at !== null) {
      appeal = {
        status: activeRow.appeal_status,
        message: activeRow.appeal_message,
        createdAt: activeRow.appeal_created_at,
        decidedAt: activeRow.appeal_decided_at,
        decisionNote: activeRow.appeal_decision_note,
      };
    }
    status = {
      sanctioned: true,
      sanction: {
        kind: activeRow.kind,
        reason: activeRow.reason,
        endsAt: activeRow.ends_at,
        createdAt: activeRow.sanction_created_at,
      },
      appeal: appeal,
      canAppeal: appeal === null,
    };
  }


  let latestAppeal = null;
  const latestRow = latest.rows[0];
  if (
    latestRow !== undefined &&
    latestRow.appeal_status !== null &&
    latestRow.appeal_message !== null &&
    latestRow.appeal_created_at !== null
  ) {
    latestAppeal = {
      status: latestRow.appeal_status,
      message: latestRow.appeal_message,
      createdAt: latestRow.appeal_created_at,
      decidedAt: latestRow.appeal_decided_at,
      decisionNote: latestRow.appeal_decision_note,
    };
  }
  if (status === null) {
    status = { sanctioned: false, sanction: null, appeal: latestAppeal, canAppeal: false };
  }
  return { outcome: "done", status: status };
};

// ===========================================================================
// POST /appeals   { token, message }
// ===========================================================================
// The code is used up only when the appeal is saved, so a refused attempt (e.g. a typo
// caught by validation) can be fixed and sent again.
export const submitAppeal = async (appealToken: string, message: string): Promise<SubmitAppealResult> => {
  let appealTokenHash = "";
  try {
    appealTokenHash = createHash("sha256").update(appealToken).digest("hex");
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Hashing an appeal code failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const tokenKey = `${REDIS_KEY_PREFIX}appeal-token:${appealTokenHash}`;
  let userId;
  try {
    userId = await redis.get(tokenKey);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Reading an appeal code failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (userId === null) {
    return { outcome: "invalid_token" };
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Getting a database connection for the appeal of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "not_sanctioned" | "already_appealed" | null = null;
  let contact: { email: string; display_name: string; email_verified: boolean } | null = null;

  try {
    try {
      await client.query("BEGIN");

      // The member row locked: an admin lifting / replacing the sanction at the same
      // moment waits, so the appeal is never attached to a sanction that just ended.
      const userResult = await client.query<{
        email: string;
        display_name: string;
        email_verified: boolean;
        is_banned: boolean;
      }>(
        `SELECT email, display_name, email_verified_at IS NOT NULL AS email_verified,
                (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned
           FROM users
          WHERE id = $1
            FOR UPDATE`,
        [userId],
      );
      const userRow = userResult.rows[0];

      let sanctionId: string | null = null;
      if (userRow !== undefined && userRow.is_banned) {
        const sanction = await client.query<{ id: string }>(
          `SELECT id
             FROM user_sanctions
            WHERE user_id = $1
              AND lifted_at IS NULL
              AND (ends_at IS NULL OR ends_at > now())
            ORDER BY created_at DESC
            LIMIT 1`,
          [userId],
        );
        sanctionId = sanction.rows[0]?.id ?? null;
      }

      if (userRow === undefined || sanctionId === null) {
        abortOutcome = "not_sanctioned";
      } else {
        const existing = await client.query("SELECT 1 FROM user_appeals WHERE sanction_id = $1", [sanctionId]);
        if (existing.rows.length > 0) {
          abortOutcome = "already_appealed";
        }
      }

      if (abortOutcome === null && userRow !== undefined && sanctionId !== null) {
        contact = userRow;
        await client.query(
          "INSERT INTO user_appeals (user_id, sanction_id, message) VALUES ($1, $2, $3)",
          [userId, sanctionId, message],
        );
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[APPEALS_SUBMIT] Saving the appeal of user ${userId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[APPEALS_SUBMIT] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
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

  // Used up now. If this fails the code still expires on its own, and a second appeal
  // for the same sanction is refused by the database anyway.
  try {
    await redis.del(tokenKey);
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Deleting the used appeal code of user ${userId} failed, it expires on its own: ${inspect(err, { depth: null })}\n`,
    );
  }

  process.stdout.write(`[APPEALS_SUBMIT] User ${userId} sent an appeal.\n`);

  if (contact !== null && contact.email_verified) {
    sendAppealReceivedEmail(contact.email, contact.display_name).catch((err: unknown) => {
      process.stderr.write(
        `[APPEALS_SUBMIT] Background "appeal received" email to user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  // The sanction in force (newest) and the appeal against it, if any. When nothing is
  // in force, the latest appeal is shown (e.g. "approved": you can log in again).
  let status: AppealStatusView | null = null;
  let active;
  let latest;
  try {
    const both = await Promise.all([
      pool.query<StatusRow>(
        `SELECT s.id AS sanction_id,
                s.kind,
                s.reason,
                to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_at,
                to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sanction_created_at,
                ap.status AS appeal_status,
                ap.message AS appeal_message,
                to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_created_at,
                to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_decided_at,
                ap.decision_note AS appeal_decision_note
           FROM user_sanctions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN user_appeals ap ON ap.sanction_id = s.id
          WHERE s.user_id = $1
            AND s.lifted_at IS NULL
            AND (s.ends_at IS NULL OR s.ends_at > now())
            AND u.status = 'banned'
            AND (u.banned_until IS NULL OR u.banned_until > now())
          ORDER BY s.created_at DESC
          LIMIT 1`,
        [userId],
      ),
      pool.query<StatusRow>(
        `SELECT NULL AS sanction_id, NULL AS kind, NULL AS reason, NULL AS ends_at, NULL AS sanction_created_at,
                ap.status AS appeal_status,
                ap.message AS appeal_message,
                to_char(ap.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_created_at,
                to_char(ap.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS appeal_decided_at,
                ap.decision_note AS appeal_decision_note
           FROM user_appeals ap
          WHERE ap.user_id = $1
          ORDER BY ap.created_at DESC
          LIMIT 1`,
        [userId],
      ),
    ]);
    active = both[0];
    latest = both[1];
  } catch (err) {
    process.stderr.write(
      `[APPEALS_SUBMIT] Reading the appeal state of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const activeRow = active.rows[0];
  if (
    activeRow !== undefined &&
    activeRow.kind !== null &&
    activeRow.reason !== null &&
    activeRow.sanction_created_at !== null
  ) {
    let appeal = null;
    if (activeRow.appeal_status !== null && activeRow.appeal_message !== null && activeRow.appeal_created_at !== null) {
      appeal = {
        status: activeRow.appeal_status,
        message: activeRow.appeal_message,
        createdAt: activeRow.appeal_created_at,
        decidedAt: activeRow.appeal_decided_at,
        decisionNote: activeRow.appeal_decision_note,
      };
    }
    status = {
      sanctioned: true,
      sanction: {
        kind: activeRow.kind,
        reason: activeRow.reason,
        endsAt: activeRow.ends_at,
        createdAt: activeRow.sanction_created_at,
      },
      appeal: appeal,
      canAppeal: appeal === null,
    };
  }


  let latestAppeal = null;
  const latestRow = latest.rows[0];
  if (
    latestRow !== undefined &&
    latestRow.appeal_status !== null &&
    latestRow.appeal_message !== null &&
    latestRow.appeal_created_at !== null
  ) {
    latestAppeal = {
      status: latestRow.appeal_status,
      message: latestRow.appeal_message,
      createdAt: latestRow.appeal_created_at,
      decidedAt: latestRow.appeal_decided_at,
      decisionNote: latestRow.appeal_decision_note,
    };
  }
  if (status === null) {
    status = { sanctioned: false, sanction: null, appeal: latestAppeal, canAppeal: false };
  }
  return { outcome: "submitted", status: status };
};
