// src/features/email/email.outbox.ts
//
// The background sender for topic emails (announcements, digests). server.ts calls
// runEmailOutbox every EMAIL_OUTBOX_INTERVAL_SECONDS. Each run:
//   1. puts rows stuck in "sending" (the process died mid-send) back to "pending";
//   2. takes up to EMAIL_OUTBOX_BATCH_SIZE due rows (FOR UPDATE SKIP LOCKED, so two API
//      processes never take the same row);
//   3. for each row checks again, at send time, that the person still wants it (still
//      subscribed, verified, active account, address not suppressed), fills in their
//      unsubscribe link and name, and sends it with the List-Unsubscribe headers and
//      the row id as Resend's idempotency key;
//   4. marks it sent, skipped (with the reason), or retries later (attempts^2 minutes),
//      giving up after EMAIL_OUTBOX_MAX_ATTEMPTS.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import {
  API_PUBLIC_URL,
  CLIENT_URL,
  EMAIL_OUTBOX_BATCH_SIZE,
  EMAIL_OUTBOX_MAX_ATTEMPTS,
  EMAIL_OUTBOX_RETENTION_DAYS,
} from "../../config/env.ts";
import { sendEmail } from "./email.service.ts";
import { createUnsubscribeToken } from "./email.topics.service.ts";
import {
  ACTIVITY_TOPICS,
  EMAIL_TOPIC_DEFAULTS,
  OUTBOX_DISPLAY_NAME_HTML,
  OUTBOX_DISPLAY_NAME_TEXT,
  OUTBOX_RETRY_BASE_MINUTES,
  OUTBOX_STUCK_AFTER_MINUTES,
  OUTBOX_UNSUBSCRIBE_URL,
} from "./email.types.ts";
import type { EmailKind, EmailTopic, OutboxTopic } from "./email.types.ts";

type ClaimedOutboxRow = {
  id: string;
  kind: EmailKind;
  topic: OutboxTopic;
  user_id: string;
  to_email: string;
  subject: string;
  html: string;
  text: string;
  attempts: number;
};

type RecipientRow = {
  email: string;
  display_name: string;
  email_verified_at: Date | null;
  status: string;
  banned_until: Date | null;
  delete_after: Date | null;
  suppressed: boolean;
};

export type EmailOutboxRunSummary = {
  recovered: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
};

export const runEmailOutbox = async (): Promise<EmailOutboxRunSummary> => {
  const summary: EmailOutboxRunSummary = { recovered: 0, sent: 0, skipped: 0, retried: 0, failed: 0 };

  // 1. Rows stuck in "sending".
  let recovered;
  try {
    recovered = await pool.query(
      `UPDATE email_outbox
          SET status = 'pending', locked_at = NULL, next_attempt_at = now()
        WHERE status = 'sending'
          AND locked_at < now() - make_interval(mins => $1)`,
      [OUTBOX_STUCK_AFTER_MINUTES],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_OUTBOX] Putting stuck rows back to pending failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  summary.recovered = recovered.rowCount ?? 0;
  if (summary.recovered > 0) {
    process.stdout.write(`[EMAIL_OUTBOX] ${summary.recovered} stuck email(s) will be tried again.\n`);
  }

  // 2. Take a batch.
  let claimed;
  try {
    claimed = await pool.query<ClaimedOutboxRow>(
      `UPDATE email_outbox o
          SET status = 'sending', locked_at = now(), attempts = o.attempts + 1
        WHERE o.id IN (
          SELECT id FROM email_outbox
           WHERE status = 'pending' AND next_attempt_at <= now()
           ORDER BY next_attempt_at, id
           LIMIT $1
           FOR UPDATE SKIP LOCKED
        )
        RETURNING o.id, o.kind, o.topic, o.user_id, o.to_email, o.subject, o.html, o.text, o.attempts`,
      [EMAIL_OUTBOX_BATCH_SIZE],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_OUTBOX] Taking a batch of emails failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // 3 and 4. One row at a time: one failure never stops the others.
  for (const row of claimed.rows) {
    let recipientResult;
    try {
      recipientResult = await pool.query<RecipientRow>(
        `SELECT u.email,
                u.display_name,
                u.email_verified_at,
                u.status,
                u.banned_until,
                u.delete_after,
                EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = lower(u.email)) AS suppressed
           FROM users u
          WHERE u.id = $1`,
        [row.user_id],
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_OUTBOX] Reading recipient ${row.user_id} of outbox ${row.id} failed, will retry: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await pool.query(
          `UPDATE email_outbox
              SET status = 'pending', locked_at = NULL, last_error = $2,
                  next_attempt_at = now() + make_interval(mins => $3)
            WHERE id = $1`,
          [row.id, "Reading the recipient failed", OUTBOX_RETRY_BASE_MINUTES],
        );
      } catch (releaseErr) {
        process.stderr.write(
          `[EMAIL_OUTBOX] Releasing outbox ${row.id} failed (it will be recovered as stuck): ${inspect(releaseErr, { depth: null })}\n`,
        );
      }
      summary.retried++;
      continue;
    }

    const recipient = recipientResult.rows[0];

    // Why not to send it now, if anything. The account deleted itself = the row is gone
    // (ON DELETE CASCADE), so recipient is only missing in a race.
    let skipReason: string | null = null;
    if (recipient === undefined) {
      skipReason = "account_inactive";
    } else if (recipient.email_verified_at === null) {
      skipReason = "not_verified";
    } else if (recipient.delete_after !== null) {
      skipReason = "account_inactive";
    } else if (
      recipient.status !== "active" &&
      !(recipient.banned_until !== null && recipient.banned_until <= new Date())
    ) {
      skipReason = "account_inactive";
    } else if (recipient.suppressed) {
      skipReason = "suppressed";
    }

    // Still subscribed? (They may have unsubscribed after it was written.)
    if (skipReason === null) {
      let topicsToCheck: EmailTopic[] = [];
      if (row.topic === "activity") {
        topicsToCheck = [...ACTIVITY_TOPICS];
      } else {
        topicsToCheck = [row.topic];
      }
      let subscriptionResult;
      try {
        subscriptionResult = await pool.query<{ topic: EmailTopic; subscribed: boolean }>(
          "SELECT topic, subscribed FROM email_subscriptions WHERE user_id = $1 AND topic = ANY($2::text[])",
          [row.user_id, topicsToCheck],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_OUTBOX] Reading the topics of ${row.user_id} for outbox ${row.id} failed, will retry: ${inspect(err, { depth: null })}\n`,
        );
        try {
          await pool.query(
            `UPDATE email_outbox
                SET status = 'pending', locked_at = NULL, last_error = $2,
                    next_attempt_at = now() + make_interval(mins => $3)
              WHERE id = $1`,
            [row.id, "Reading the subscription failed", OUTBOX_RETRY_BASE_MINUTES],
          );
        } catch (releaseErr) {
          process.stderr.write(
            `[EMAIL_OUTBOX] Releasing outbox ${row.id} failed (it will be recovered as stuck): ${inspect(releaseErr, { depth: null })}\n`,
          );
        }
        summary.retried++;
        continue;
      }
      let stillWanted = false;
      for (const topic of topicsToCheck) {
        let value = EMAIL_TOPIC_DEFAULTS[topic];
        for (const subscriptionRow of subscriptionResult.rows) {
          if (subscriptionRow.topic === topic) {
            value = subscriptionRow.subscribed;
          }
        }
        if (value) {
          stillWanted = true;
        }
      }
      if (!stillWanted) {
        skipReason = "unsubscribed";
      }
    }

    if (skipReason !== null || recipient === undefined) {
      try {
        await pool.query(
          `UPDATE email_outbox
              SET status = 'skipped', skip_reason = $2, locked_at = NULL
            WHERE id = $1`,
          [row.id, skipReason ?? "account_inactive"],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_OUTBOX] Marking outbox ${row.id} skipped (${skipReason}) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      summary.skipped++;
      continue;
    }

    // Fill in this person's parts. Their CURRENT address: they may have changed it since
    // the email was written.
    const token = createUnsubscribeToken(row.user_id, row.topic);
    const unsubscribePageUrl = `${CLIENT_URL}/unsubscribe?token=${encodeURIComponent(token)}`;
    const oneClickUrl = `${API_PUBLIC_URL}/api/v1/email/unsubscribe/one-click?token=${encodeURIComponent(token)}`;
    const safeDisplayName = recipient.display_name
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
    const html = row.html
      .replaceAll(OUTBOX_UNSUBSCRIBE_URL, unsubscribePageUrl)
      .replaceAll(OUTBOX_DISPLAY_NAME_HTML, safeDisplayName);
    const text = row.text
      .replaceAll(OUTBOX_UNSUBSCRIBE_URL, unsubscribePageUrl)
      .replaceAll(OUTBOX_DISPLAY_NAME_TEXT, recipient.display_name);

    let providerMessageId: string | null = null;
    try {
      providerMessageId = await sendEmail({
        kind: row.kind,
        to: recipient.email,
        subject: row.subject,
        html: html,
        text: text,
        headers: {
          "List-Unsubscribe": `<${oneClickUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        idempotencyKey: `outbox-${row.id}`,
      });
    } catch (err) {
      process.stderr.write(
        `[EMAIL_OUTBOX] Sending outbox ${row.id} (${row.kind}, attempt ${row.attempts}) failed: ${inspect(err, { depth: null })}\n`,
      );
      let errorText = "Send failed";
      if (err instanceof Error) {
        errorText = err.message.slice(0, 500);
      }
      if (row.attempts >= EMAIL_OUTBOX_MAX_ATTEMPTS) {
        try {
          await pool.query(
            `UPDATE email_outbox
                SET status = 'failed', locked_at = NULL, last_error = $2
              WHERE id = $1`,
            [row.id, errorText],
          );
        } catch (markErr) {
          process.stderr.write(
            `[EMAIL_OUTBOX] Marking outbox ${row.id} failed failed: ${inspect(markErr, { depth: null })}\n`,
          );
          throw markErr;
        }
        summary.failed++;
      } else {
        try {
          await pool.query(
            `UPDATE email_outbox
                SET status = 'pending', locked_at = NULL, last_error = $2,
                    next_attempt_at = now() + make_interval(mins => $3)
              WHERE id = $1`,
            [row.id, errorText, OUTBOX_RETRY_BASE_MINUTES * row.attempts * row.attempts],
          );
        } catch (markErr) {
          process.stderr.write(
            `[EMAIL_OUTBOX] Scheduling a retry of outbox ${row.id} failed: ${inspect(markErr, { depth: null })}\n`,
          );
          throw markErr;
        }
        summary.retried++;
      }
      continue;
    }

    try {
      await pool.query(
        `UPDATE email_outbox
            SET status = 'sent', sent_at = now(), locked_at = NULL, last_error = NULL,
                to_email = $2, provider_message_id = $3
          WHERE id = $1`,
        [row.id, recipient.email, providerMessageId],
      );
    } catch (err) {
      // The email went out; only the bookkeeping failed. The row is recovered as stuck
      // later and the idempotency key stops Resend from sending it again.
      process.stderr.write(
        `[EMAIL_OUTBOX] Marking outbox ${row.id} sent failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    summary.sent++;
  }

  if (summary.sent + summary.skipped + summary.retried + summary.failed > 0) {
    process.stdout.write(
      `[EMAIL_OUTBOX] Run done: sent=${summary.sent} skipped=${summary.skipped} retried=${summary.retried} failed=${summary.failed}.\n`,
    );
  }
  return summary;
};

// Hourly (server.ts, with the other cleanups): finished rows older than
// EMAIL_OUTBOX_RETENTION_DAYS are deleted. They hold whole emails; the count of what was
// sent for an update stays on app_updates.
export const runEmailOutboxCleanup = async (): Promise<number> => {
  let result;
  try {
    result = await pool.query(
      `DELETE FROM email_outbox
        WHERE status IN ('sent', 'failed', 'skipped')
          AND created_at < now() - make_interval(days => $1)`,
      [EMAIL_OUTBOX_RETENTION_DAYS],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_OUTBOX_CLEANUP] Deleting old outbox rows failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const deleted = result.rowCount ?? 0;
  if (deleted > 0) {
    process.stdout.write(`[EMAIL_OUTBOX_CLEANUP] Deleted ${deleted} old outbox row(s).\n`);
  }
  return deleted;
};
