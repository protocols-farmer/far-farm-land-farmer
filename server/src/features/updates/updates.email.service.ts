// src/features/updates/updates.email.service.ts
//
// Emailing an update to the people who asked for it. This is how campaigns work: a
// content creator or admin posts an update on /updates, then emails it.
//   APP_UPDATE           -> "Platform updates" subscribers
//   MARKETING, COMMUNITY -> "News and offers" subscribers
// Each update can be emailed once. The emails go through the outbox (email.outbox.ts),
// which checks each person again at send time and adds their unsubscribe link.
import { inspect } from "node:util";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/dist/cjs/linkify.js";
import sanitizeHtml from "sanitize-html";
import { pool } from "../../db/psql.ts";
import { CLIENT_URL } from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import { sendEmail } from "../email/email.service.ts";
import {
  EMAIL_TOPIC_DEFAULTS,
  OUTBOX_DISPLAY_NAME_HTML,
  OUTBOX_DISPLAY_NAME_TEXT,
  OUTBOX_UNSUBSCRIBE_URL,
} from "../email/email.types.ts";
import {
  ROLES_THAT_CAN_MANAGE_ANY_UPDATE,
  ROLES_THAT_POST_UPDATES,
} from "./updates.types.ts";
import type { UpdateCategory } from "./updates.types.ts";

export type UpdateEmailTopic = "platform_updates" | "news_and_offers";

// The same Markdown settings as the update page (client UpdateDetails.tsx): raw HTML
// in the Markdown is escaped, not rendered; bare links become links (the linkify
// plugin: remarkable 2 removed the old `linkify: true` option and warns about it).
const markdown = new Remarkable({ html: false, typographer: true }).use(linkify);

// What may survive in an email body. Inline styles only (email apps drop <style>).
const EMAIL_BODY_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ["p", "br", "h1", "h2", "h3", "h4", "strong", "em", "b", "i", "ul", "ol", "li", "a", "blockquote", "code", "pre", "hr"],
  // style only ever comes from transformTags below (the Markdown cannot write HTML).
  allowedAttributes: { a: ["href", "style"], blockquote: ["style"], code: ["style"] },
  allowedSchemes: ["http", "https", "mailto"],
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", { style: "color:#166534" }),
    blockquote: sanitizeHtml.simpleTransform("blockquote", {
      style: "margin:0 0 12px;padding-left:12px;border-left:3px solid #d1d5db;color:#4b5563",
    }),
    code: sanitizeHtml.simpleTransform("code", { style: "background:#f3f4f6;padding:1px 4px" }),
  },
  allowedStyles: {
    "*": {
      color: [/^#[0-9a-f]{6}$/i],
      margin: [/^[0-9 a-z]+$/i],
      padding: [/^[0-9 a-z]+$/i],
      "padding-left": [/^[0-9a-z]+$/i],
      "border-left": [/^[0-9a-z #]+$/i],
      background: [/^#[0-9a-f]{6}$/i],
    },
  },
};

// subject, html and text with the outbox placeholders (name, unsubscribe link) left in.
export type RenderedUpdateEmail = { subject: string; html: string; text: string };

export const renderUpdateEmail = (
  update: { id: string | null; title: string; content: string; category: UpdateCategory; version: string | null },
): RenderedUpdateEmail => {
  let bodyHtml;
  try {
    bodyHtml = sanitizeHtml(markdown.render(update.content), EMAIL_BODY_SANITIZE_OPTIONS);
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Rendering the Markdown of update ${String(update.id)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const safeTitle = update.title
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  let topicLabel = "News and offers";
  if (update.category === "APP_UPDATE") {
    topicLabel = "Platform updates";
  }
  let pageLink = `${CLIENT_URL}/updates`;
  if (update.id !== null) {
    pageLink = `${CLIENT_URL}/updates/${update.id}`;
  }
  const settingsLink = `${CLIENT_URL}/settings`;

  let subject = update.title;
  let versionLineHtml = "";
  let versionLineText = "";
  if (update.version !== null) {
    subject = `${update.title} (${update.version})`;
    versionLineHtml = `<p style="color:#6b7280;margin:0 0 16px">Version ${update.version}</p>`;
    versionLineText = `Version ${update.version}\n\n`;
  }

  const text =
    `Hi ${OUTBOX_DISPLAY_NAME_TEXT},\n\n` +
    `${update.title}\n` +
    versionLineText +
    `${update.content}\n\n` +
    `Read it on Far Farm Land: ${pageLink}\n\n` +
    `You get this because you subscribed to "${topicLabel}".\n` +
    `Unsubscribe: ${OUTBOX_UNSUBSCRIBE_URL}\n` +
    `All your email settings: ${settingsLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f2937;line-height:1.5">` +
    `<p style="margin:0 0 16px">Hi ${OUTBOX_DISPLAY_NAME_HTML},</p>` +
    `<h2 style="color:#166534;margin:0 0 8px">${safeTitle}</h2>` +
    versionLineHtml +
    `<div>${bodyHtml}</div>` +
    `<p style="margin:24px 0"><a href="${pageLink}" style="background:#166534;color:#ffffff;padding:10px 16px;text-decoration:none">Read it on Far Farm Land</a></p>` +
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">` +
    `<p style="color:#6b7280;font-size:12px">You get this because you subscribed to &ldquo;${topicLabel}&rdquo;. ` +
    `<a href="${OUTBOX_UNSUBSCRIBE_URL}" style="color:#6b7280">Unsubscribe</a> &middot; ` +
    `<a href="${settingsLink}" style="color:#6b7280">Email settings</a></p>` +
    `</div>`;

  return { subject: subject, html: html, text: text };
};

// ===========================================================================
// GET /updates/:updateId/email
// ===========================================================================
export type UpdateEmailStatusResult =
  | {
      outcome: "found";
      status: {
        topic: UpdateEmailTopic;
        // How many people would get it now.
        subscribers: number;
        emailed: { at: string; count: number; byUserId: string | null } | null;
        // Of what was queued: how far the sending got (null once cleaned up or never sent).
        delivery: { pending: number; sent: number; skipped: number; failed: number } | null;
      };
    }
  | { outcome: "not_found" }
  | { outcome: "forbidden" };

export const getUpdateEmailStatus = async (
  userId: string,
  role: UserRole,
  updateId: string,
): Promise<UpdateEmailStatusResult> => {
  let updateResult;
  try {
    updateResult = await pool.query<{
      author_id: string | null;
      category: UpdateCategory;
      emailed_at: Date | null;
      emailed_by: string | null;
      emailed_count: number | null;
    }>(
      `SELECT author_id, category, emailed_at, emailed_by, emailed_count
         FROM app_updates
        WHERE id = $1 AND removed_at IS NULL`,
      [updateId],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Reading update ${updateId} for its email status (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const update = updateResult.rows[0];
  if (update === undefined) {
    return { outcome: "not_found" };
  }
  if (!ROLES_THAT_POST_UPDATES.includes(role)) {
    return { outcome: "forbidden" };
  }
  if (!ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(role) && update.author_id !== userId) {
    return { outcome: "forbidden" };
  }

  let topic: UpdateEmailTopic = "news_and_offers";
  if (update.category === "APP_UPDATE") {
    topic = "platform_updates";
  }

  let countResult;
  try {
    countResult = await pool.query<{ subscribers: string }>(
      `SELECT count(*) AS subscribers
         FROM users u
         LEFT JOIN email_subscriptions s ON s.user_id = u.id AND s.topic = $1
        WHERE COALESCE(s.subscribed, $2)
          AND u.email_verified_at IS NOT NULL
          AND u.delete_after IS NULL
          AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND NOT EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = lower(u.email))`,
      [topic, EMAIL_TOPIC_DEFAULTS[topic]],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Counting ${topic} subscribers for update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let emailed = null;
  let delivery = null;
  if (update.emailed_at !== null && update.emailed_count !== null) {
    emailed = { at: update.emailed_at.toISOString(), count: update.emailed_count, byUserId: update.emailed_by };

    let deliveryResult;
    try {
      deliveryResult = await pool.query<{ status: string; count: string }>(
        `SELECT status, count(*) AS count
           FROM email_outbox
          WHERE dedupe_key LIKE $1
          GROUP BY status`,
        [`update:${updateId}:%`],
      );
    } catch (err) {
      process.stderr.write(
        `[UPDATES_EMAIL] Reading the delivery of update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    if (deliveryResult.rows.length > 0) {
      delivery = { pending: 0, sent: 0, skipped: 0, failed: 0 };
      for (const row of deliveryResult.rows) {
        if (row.status === "pending" || row.status === "sending") {
          delivery.pending += Number(row.count);
        }
        if (row.status === "sent") {
          delivery.sent += Number(row.count);
        }
        if (row.status === "skipped") {
          delivery.skipped += Number(row.count);
        }
        if (row.status === "failed") {
          delivery.failed += Number(row.count);
        }
      }
    }
  }

  return {
    outcome: "found",
    status: {
      topic: topic,
      subscribers: Number(countResult.rows[0]?.subscribers ?? 0),
      emailed: emailed,
      delivery: delivery,
    },
  };
};

// ===========================================================================
// POST /updates/:updateId/email
// ===========================================================================
export type EmailUpdateResult =
  | { outcome: "queued"; topic: UpdateEmailTopic; count: number }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "already_emailed"; at: string };

export const emailUpdateToSubscribers = async (
  userId: string,
  role: UserRole,
  updateId: string,
): Promise<EmailUpdateResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL] Getting a database connection to email update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let result: EmailUpdateResult;
  try {
    try {
      await client.query("BEGIN");
    } catch (err) {
      process.stderr.write(
        `[UPDATES_EMAIL] BEGIN for update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    // Locked: two clicks at once must not both send.
    let updateResult;
    try {
      updateResult = await client.query<{
        id: string;
        author_id: string | null;
        title: string;
        content: string;
        category: UpdateCategory;
        version: string | null;
        emailed_at: Date | null;
      }>(
        `SELECT id, author_id, title, content, category, version, emailed_at
           FROM app_updates
          WHERE id = $1 AND removed_at IS NULL
          FOR UPDATE`,
        [updateId],
      );
    } catch (err) {
      process.stderr.write(
        `[UPDATES_EMAIL] Locking update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    const update = updateResult.rows[0];
    if (update === undefined) {
      result = { outcome: "not_found" };
    } else if (!ROLES_THAT_POST_UPDATES.includes(role)) {
      result = { outcome: "forbidden" };
    } else if (!ROLES_THAT_CAN_MANAGE_ANY_UPDATE.includes(role) && update.author_id !== userId) {
      result = { outcome: "forbidden" };
    } else if (update.emailed_at !== null) {
      result = { outcome: "already_emailed", at: update.emailed_at.toISOString() };
    } else {
      let topic: UpdateEmailTopic = "news_and_offers";
      if (update.category === "APP_UPDATE") {
        topic = "platform_updates";
      }

      const rendered = renderUpdateEmail({
        id: update.id,
        title: update.title,
        content: update.content,
        category: update.category,
        version: update.version,
      });

      // One row per subscriber, written in one statement. The sender checks each one
      // again when it sends.
      let inserted;
      try {
        inserted = await client.query(
          `INSERT INTO email_outbox (kind, topic, user_id, to_email, subject, html, text, dedupe_key)
           SELECT 'update_announcement', $1, u.id, u.email, $3, $4, $5, 'update:' || $6 || ':' || u.id
             FROM users u
             LEFT JOIN email_subscriptions s ON s.user_id = u.id AND s.topic = $1
            WHERE COALESCE(s.subscribed, $2)
              AND u.email_verified_at IS NOT NULL
              AND u.delete_after IS NULL
              AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
              AND NOT EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = lower(u.email))
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [topic, EMAIL_TOPIC_DEFAULTS[topic], rendered.subject, rendered.html, rendered.text, update.id],
        );
      } catch (err) {
        process.stderr.write(
          `[UPDATES_EMAIL] Queueing the emails of update ${updateId} (${topic}) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
      const count = inserted.rowCount ?? 0;

      try {
        await client.query(
          `UPDATE app_updates
              SET emailed_at = now(), emailed_by = $2, emailed_topic = $3, emailed_count = $4
            WHERE id = $1`,
          [updateId, userId, topic, count],
        );
      } catch (err) {
        process.stderr.write(
          `[UPDATES_EMAIL] Recording that update ${updateId} was emailed failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      result = { outcome: "queued", topic: topic, count: count };
    }

    try {
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[UPDATES_EMAIL] COMMIT for update ${updateId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(
        `[UPDATES_EMAIL] ROLLBACK for update ${updateId} failed: ${inspect(rollbackErr, { depth: null })}\n`,
      );
    }
    client.release();
    throw err;
  }
  client.release();

  if (result.outcome === "queued") {
    process.stdout.write(
      `[UPDATES_EMAIL] Update ${updateId} queued for ${result.count} ${result.topic} subscriber(s) by user ${userId}.\n`,
    );
  }
  return result;
};

// ===========================================================================
// POST /updates/email-test
// ===========================================================================
// The email as subscribers would get it, sent straight to the staff member's own
// address, before or after publishing. The unsubscribe link points to the settings page
// (a test must never unsubscribe anyone).
export type UpdateEmailTestResult =
  | { outcome: "sent"; to: string }
  | { outcome: "user_not_found" }
  | { outcome: "email_not_verified" };

export const sendUpdateTestEmail = async (
  userId: string,
  draft: { title: string; content: string; category: UpdateCategory; version: string | null },
): Promise<UpdateEmailTestResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ email: string; display_name: string; email_verified_at: Date | null }>(
      "SELECT email, display_name, email_verified_at FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL_TEST] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const user = userResult.rows[0];
  if (user === undefined) {
    return { outcome: "user_not_found" };
  }
  if (user.email_verified_at === null) {
    return { outcome: "email_not_verified" };
  }

  const rendered = renderUpdateEmail({
    id: null,
    title: draft.title,
    content: draft.content,
    category: draft.category,
    version: draft.version,
  });

  const safeDisplayName = user.display_name
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const testUnsubscribeUrl = `${CLIENT_URL}/settings`;

  try {
    await sendEmail({
      kind: "update_test",
      to: user.email,
      subject: `[Test] ${rendered.subject}`,
      html: rendered.html
        .replaceAll(OUTBOX_UNSUBSCRIBE_URL, testUnsubscribeUrl)
        .replaceAll(OUTBOX_DISPLAY_NAME_HTML, safeDisplayName),
      text: rendered.text
        .replaceAll(OUTBOX_UNSUBSCRIBE_URL, testUnsubscribeUrl)
        .replaceAll(OUTBOX_DISPLAY_NAME_TEXT, user.display_name),
    });
  } catch (err) {
    process.stderr.write(
      `[UPDATES_EMAIL_TEST] Sending the test email to user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  return { outcome: "sent", to: user.email };
};
