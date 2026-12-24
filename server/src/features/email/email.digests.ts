// src/features/email/email.digests.ts
//
// The two daily digest emails, written to the outbox once a day at EMAIL_DIGEST_HOUR_UTC:
//   opportunities  new opportunities since the last digest, for people subscribed to
//                  "opportunity_digest", filtered by their job types and work modes
//   activity       what happened to the person's own content since the last digest:
//                  new followers, likes / comments / saves on their posts, replies to
//                  their comments, likes on their comments, mentions. Each kind has its
//                  own topic; one email covers the ones they kept on.
// Each run covers (covered_until of the last run, now]. The run row is locked while it
// works, so two API processes never both write a digest, and a run after downtime picks
// up where the last one stopped (at most DIGEST_MAX_LOOKBACK_DAYS back).
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { CLIENT_URL, EMAIL_DIGEST_HOUR_UTC } from "../../config/env.ts";
import {
  ACTIVITY_TOPICS,
  DIGEST_MAX_ITEMS_PER_SECTION,
  EMAIL_TOPIC_DEFAULTS,
  OUTBOX_DISPLAY_NAME_HTML,
  OUTBOX_DISPLAY_NAME_TEXT,
  OUTBOX_UNSUBSCRIBE_URL,
} from "./email.types.ts";
import type { EmailTopic } from "./email.types.ts";

// After a long downtime, a digest still only covers the last week.
const DIGEST_MAX_LOOKBACK_DAYS = 7;

const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  CONTRACT: "Contract",
  INTERNSHIP: "Internship",
  SEASONAL: "Seasonal",
  VOLUNTEER: "Volunteer",
};
const WORK_MODE_LABELS: Record<string, string> = {
  ON_SITE: "On site",
  HYBRID: "Hybrid",
  REMOTE: "Remote",
};

export type DigestRunSummary = { ran: boolean; queued: number };

// ===========================================================================
// Opportunity digest
// ===========================================================================
type OpportunityDigestItem = {
  id: string;
  title: string;
  company_name: string;
  location: string;
  employment_type: string;
  work_mode: string;
  closes_at: string;
};

type OpportunityDigestRecipientRow = {
  user_id: string;
  email: string;
  items: OpportunityDigestItem[] | null;
  total: string;
};

// now: passed in by tests; the scheduler passes the real time.
export const runOpportunityDigestIfDue = async (now: Date): Promise<DigestRunSummary> => {
  const todayDigestTime = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), EMAIL_DIGEST_HOUR_UTC),
  );
  if (now < todayDigestTime) {
    return { ran: false, queued: 0 };
  }
  const dayKey = todayDigestTime.toISOString().slice(0, 10);

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_DIGEST_OPPORTUNITIES] Getting a database connection failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let summary: DigestRunSummary = { ran: false, queued: 0 };
  try {
    try {
      await client.query("BEGIN");
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] BEGIN failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    // The first run ever covers the last day.
    try {
      await client.query(
        `INSERT INTO email_digest_runs (digest, covered_until)
         VALUES ('opportunities', $1::timestamptz - interval '1 day')
         ON CONFLICT (digest) DO NOTHING`,
        [todayDigestTime],
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] Creating the run row failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    let runResult;
    try {
      runResult = await client.query<{ covered_until: Date }>(
        "SELECT covered_until FROM email_digest_runs WHERE digest = 'opportunities' FOR UPDATE",
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] Locking the run row failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const coveredUntil = runResult.rows[0]?.covered_until;

    if (coveredUntil !== undefined && coveredUntil < todayDigestTime) {
      const lookbackLimit = new Date(now.getTime() - DIGEST_MAX_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
      let since = coveredUntil;
      if (since < lookbackLimit) {
        since = lookbackLimit;
      }
      const until = now;

      // Who gets one, and their list (filters applied, their own opportunities left out).
      let recipients;
      try {
        recipients = await client.query<OpportunityDigestRecipientRow>(
          `WITH fresh AS (
             SELECT o.id, o.poster_id, o.title, o.company_name, o.location, o.employment_type,
                    o.work_mode, o.published_at,
                    to_char(o.closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closes_at
               FROM opportunities o
               LEFT JOIN users p ON p.id = o.poster_id AND p.delete_after IS NULL
              WHERE o.status = 'published'
                AND o.removed_at IS NULL
                AND o.held_for_reports_at IS NULL
                AND o.closes_at > $2
                AND o.published_at > $1
                AND o.published_at <= $2
                AND (p.id IS NULL OR p.status = 'active' OR (p.banned_until IS NOT NULL AND p.banned_until <= now()))
           ),
           matched AS (
             SELECT u.id AS user_id, u.email, f.*
               FROM users u
               LEFT JOIN email_subscriptions s ON s.user_id = u.id AND s.topic = 'opportunity_digest'
               LEFT JOIN email_opportunity_filters ef ON ef.user_id = u.id
               JOIN fresh f
                 ON f.poster_id IS DISTINCT FROM u.id
                AND (ef.user_id IS NULL OR cardinality(ef.employment_types) = 0 OR f.employment_type = ANY (ef.employment_types))
                AND (ef.user_id IS NULL OR cardinality(ef.work_modes) = 0 OR f.work_mode = ANY (ef.work_modes))
              WHERE COALESCE(s.subscribed, $3)
                AND u.email_verified_at IS NOT NULL
                AND u.delete_after IS NULL
                AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
                AND NOT EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = lower(u.email))
           )
           SELECT m.user_id,
                  m.email,
                  (SELECT json_agg(json_build_object(
                            'id', x.id, 'title', x.title, 'company_name', x.company_name,
                            'location', x.location, 'employment_type', x.employment_type,
                            'work_mode', x.work_mode, 'closes_at', x.closes_at))
                     FROM (SELECT * FROM matched m2 WHERE m2.user_id = m.user_id
                            ORDER BY m2.published_at DESC, m2.id DESC LIMIT $4) x) AS items,
                  count(*) AS total
             FROM matched m
            GROUP BY m.user_id, m.email`,
          [since, until, EMAIL_TOPIC_DEFAULTS.opportunity_digest, DIGEST_MAX_ITEMS_PER_SECTION],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_OPPORTUNITIES] Building the digests failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      const userIds: string[] = [];
      const emails: string[] = [];
      const subjects: string[] = [];
      const htmls: string[] = [];
      const texts: string[] = [];
      const dedupeKeys: string[] = [];

      for (const recipient of recipients.rows) {
        const items = recipient.items ?? [];
        const total = Number(recipient.total);
        if (total === 0) {
          continue;
        }

        let subject = `${total} new opportunities on Far Farm Land`;
        if (total === 1) {
          subject = "1 new opportunity on Far Farm Land";
        }

        let itemsHtml = "";
        let itemsText = "";
        for (const item of items) {
          const safeTitle = item.title
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
          const safeCompany = item.company_name
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
          const safeLocation = item.location
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
          const typeLabel = EMPLOYMENT_TYPE_LABELS[item.employment_type] ?? item.employment_type;
          const modeLabel = WORK_MODE_LABELS[item.work_mode] ?? item.work_mode;
          const closes = item.closes_at.slice(0, 10);
          const link = `${CLIENT_URL}/opportunities/${item.id}`;
          itemsHtml +=
            `<li style="margin:0 0 12px"><a href="${link}" style="color:#166534;font-weight:bold">${safeTitle}</a><br>` +
            `<span style="color:#4b5563">${safeCompany} &middot; ${safeLocation} &middot; ${typeLabel} &middot; ${modeLabel} &middot; closes ${closes}</span></li>`;
          itemsText += `- ${item.title} (${item.company_name}, ${item.location}, ${typeLabel}, ${modeLabel}, closes ${closes})\n  ${link}\n`;
        }

        let moreHtml = "";
        let moreText = "";
        if (total > items.length) {
          moreHtml = `<p>And ${total - items.length} more.</p>`;
          moreText = `And ${total - items.length} more.\n`;
        }

        const allLink = `${CLIENT_URL}/opportunities`;
        const settingsLink = `${CLIENT_URL}/settings`;

        const text =
          `Hi ${OUTBOX_DISPLAY_NAME_TEXT},\n\n` +
          `New opportunities since yesterday:\n\n` +
          itemsText +
          moreText +
          `\nSee them all: ${allLink}\n\n` +
          `You get this because you subscribed to "Opportunity alerts".\n` +
          `Unsubscribe: ${OUTBOX_UNSUBSCRIBE_URL}\n` +
          `Change job types and work modes: ${settingsLink}`;

        const html =
          `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f2937;line-height:1.5">` +
          `<p style="margin:0 0 16px">Hi ${OUTBOX_DISPLAY_NAME_HTML},</p>` +
          `<h2 style="color:#166534;margin:0 0 16px">New opportunities</h2>` +
          `<ul style="padding-left:18px;margin:0 0 16px">${itemsHtml}</ul>` +
          moreHtml +
          `<p style="margin:24px 0"><a href="${allLink}" style="background:#166534;color:#ffffff;padding:10px 16px;text-decoration:none">See all opportunities</a></p>` +
          `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">` +
          `<p style="color:#6b7280;font-size:12px">You get this because you subscribed to &ldquo;Opportunity alerts&rdquo;. ` +
          `<a href="${OUTBOX_UNSUBSCRIBE_URL}" style="color:#6b7280">Unsubscribe</a> &middot; ` +
          `<a href="${settingsLink}" style="color:#6b7280">Change job types and work modes</a></p>` +
          `</div>`;

        userIds.push(recipient.user_id);
        emails.push(recipient.email);
        subjects.push(subject);
        htmls.push(html);
        texts.push(text);
        dedupeKeys.push(`opportunity-digest:${recipient.user_id}:${dayKey}`);
      }

      let inserted = null;
      if (userIds.length > 0) {
        try {
          inserted = await client.query(
            `INSERT INTO email_outbox (kind, topic, user_id, to_email, subject, html, text, dedupe_key)
             SELECT 'opportunity_digest', 'opportunity_digest', t.user_id, t.email, t.subject, t.html, t.text, t.dedupe_key
               FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
                 AS t (user_id, email, subject, html, text, dedupe_key)
             ON CONFLICT (dedupe_key) DO NOTHING`,
            [userIds, emails, subjects, htmls, texts, dedupeKeys],
          );
        } catch (err) {
          process.stderr.write(
            `[EMAIL_DIGEST_OPPORTUNITIES] Queueing ${userIds.length} digest(s) failed: ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
      }

      try {
        await client.query(
          "UPDATE email_digest_runs SET covered_until = $1, ran_at = now() WHERE digest = 'opportunities'",
          [until],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_OPPORTUNITIES] Moving the run row forward failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      summary = { ran: true, queued: inserted?.rowCount ?? 0 };
    }

    try {
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] COMMIT failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] ROLLBACK failed: ${inspect(rollbackErr, { depth: null })}\n`,
      );
    }
    client.release();
    throw err;
  }
  client.release();

  if (summary.ran) {
    process.stdout.write(`[EMAIL_DIGEST_OPPORTUNITIES] Queued ${summary.queued} digest(s) for ${dayKey}.\n`);
  }
  return summary;
};

// ===========================================================================
// Activity digest
// ===========================================================================
// One row per (person, kind, post or follower): what to say in their email.
type ActivityEventRow = {
  user_id: string;
  kind:
    | "followers"
    | "post_likes"
    | "post_comments"
    | "post_saves"
    | "comment_replies"
    | "comment_likes"
    | "mentions"
    | "unread_direct_messages"
    | "unread_room_mentions";
  // The post it is about (null for followers). For the two chat kinds: the room (and
  // its name; NULL for a direct message).
  post_id: string | null;
  post_title: string | null;
  count: string;
  // Up to a few display names of who did it (never for saves: saves are private).
  names: string[] | null;
};

const ACTIVITY_KIND_TOPIC: Record<ActivityEventRow["kind"], EmailTopic> = {
  followers: "activity_followers",
  post_likes: "activity_post_likes",
  post_comments: "activity_post_comments",
  post_saves: "activity_post_saves",
  comment_replies: "activity_comment_replies",
  comment_likes: "activity_comment_likes",
  mentions: "activity_mentions",
  unread_direct_messages: "activity_unread_messages",
  unread_room_mentions: "activity_unread_messages",
};

export const runActivityDigestIfDue = async (now: Date): Promise<DigestRunSummary> => {
  const todayDigestTime = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), EMAIL_DIGEST_HOUR_UTC),
  );
  if (now < todayDigestTime) {
    return { ran: false, queued: 0 };
  }
  const dayKey = todayDigestTime.toISOString().slice(0, 10);

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_DIGEST_ACTIVITY] Getting a database connection failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let summary: DigestRunSummary = { ran: false, queued: 0 };
  try {
    try {
      await client.query("BEGIN");
    } catch (err) {
      process.stderr.write(`[EMAIL_DIGEST_ACTIVITY] BEGIN failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }

    try {
      await client.query(
        `INSERT INTO email_digest_runs (digest, covered_until)
         VALUES ('activity', $1::timestamptz - interval '1 day')
         ON CONFLICT (digest) DO NOTHING`,
        [todayDigestTime],
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_ACTIVITY] Creating the run row failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    let runResult;
    try {
      runResult = await client.query<{ covered_until: Date }>(
        "SELECT covered_until FROM email_digest_runs WHERE digest = 'activity' FOR UPDATE",
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_ACTIVITY] Locking the run row failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const coveredUntil = runResult.rows[0]?.covered_until;

    if (coveredUntil !== undefined && coveredUntil < todayDigestTime) {
      const lookbackLimit = new Date(now.getTime() - DIGEST_MAX_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
      let since = coveredUntil;
      if (since < lookbackLimit) {
        since = lookbackLimit;
      }
      const until = now;

      // Everything that happened in the window, by someone else, on content that is still
      // visible, by accounts that are not being deleted. Grouped per person and post.
      let events;
      try {
        events = await client.query<ActivityEventRow>(
          `SELECT f.followee_id AS user_id, 'followers' AS kind, NULL::uuid AS post_id, NULL AS post_title,
                  count(*) AS count,
                  (array_agg(a.display_name ORDER BY f.created_at DESC))[1:3] AS names
             FROM follows f
             JOIN users a ON a.id = f.follower_id AND a.delete_after IS NULL
            WHERE f.created_at > $1 AND f.created_at <= $2
            GROUP BY f.followee_id

           UNION ALL
           SELECT p.author_id, 'post_likes', p.id, p.title, count(*),
                  (array_agg(a.display_name ORDER BY l.created_at DESC))[1:3]
             FROM post_likes l
             JOIN posts p ON p.id = l.post_id
             JOIN users a ON a.id = l.user_id AND a.delete_after IS NULL
            WHERE l.created_at > $1 AND l.created_at <= $2
              AND p.author_id IS NOT NULL AND l.user_id <> p.author_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
            GROUP BY p.author_id, p.id, p.title

           UNION ALL
           SELECT p.author_id, 'post_saves', p.id, p.title, count(*), NULL::text[]
             FROM post_saves sv
             JOIN posts p ON p.id = sv.post_id
            WHERE sv.created_at > $1 AND sv.created_at <= $2
              AND p.author_id IS NOT NULL AND sv.user_id <> p.author_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
            GROUP BY p.author_id, p.id, p.title

           UNION ALL
           -- Comments on their post, except replies to their own comments (those are
           -- "replies" below, so nothing is counted twice).
           SELECT p.author_id, 'post_comments', p.id, p.title, count(*),
                  (array_agg(a.display_name ORDER BY c.created_at DESC))[1:3]
             FROM comments c
             JOIN posts p ON p.id = c.post_id
             JOIN users a ON a.id = c.author_id AND a.delete_after IS NULL
             LEFT JOIN comments parent ON parent.id = c.parent_id
            WHERE c.created_at > $1 AND c.created_at <= $2
              AND c.deleted_at IS NULL AND c.removed_at IS NULL
              AND p.author_id IS NOT NULL AND c.author_id <> p.author_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
              AND parent.author_id IS DISTINCT FROM p.author_id
            GROUP BY p.author_id, p.id, p.title

           UNION ALL
           SELECT parent.author_id, 'comment_replies', p.id, p.title, count(*),
                  (array_agg(a.display_name ORDER BY c.created_at DESC))[1:3]
             FROM comments c
             JOIN comments parent ON parent.id = c.parent_id
             JOIN posts p ON p.id = c.post_id
             JOIN users a ON a.id = c.author_id AND a.delete_after IS NULL
            WHERE c.created_at > $1 AND c.created_at <= $2
              AND c.deleted_at IS NULL AND c.removed_at IS NULL
              AND parent.deleted_at IS NULL AND parent.removed_at IS NULL
              AND parent.author_id IS NOT NULL AND c.author_id <> parent.author_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
            GROUP BY parent.author_id, p.id, p.title

           UNION ALL
           SELECT c.author_id, 'comment_likes', p.id, p.title, count(*),
                  (array_agg(a.display_name ORDER BY cl.created_at DESC))[1:3]
             FROM comment_likes cl
             JOIN comments c ON c.id = cl.comment_id
             JOIN posts p ON p.id = c.post_id
             JOIN users a ON a.id = cl.user_id AND a.delete_after IS NULL
            WHERE cl.created_at > $1 AND cl.created_at <= $2
              AND c.deleted_at IS NULL AND c.removed_at IS NULL
              AND c.author_id IS NOT NULL AND cl.user_id <> c.author_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
            GROUP BY c.author_id, p.id, p.title

           UNION ALL
           SELECT m.user_id, 'mentions', p.id, p.title, count(*),
                  (array_agg(a.display_name ORDER BY c.created_at DESC))[1:3]
             FROM comment_mentions m
             JOIN comments c ON c.id = m.comment_id
             JOIN posts p ON p.id = c.post_id
             JOIN users a ON a.id = c.author_id AND a.delete_after IS NULL
            WHERE c.created_at > $1 AND c.created_at <= $2
              AND c.deleted_at IS NULL AND c.removed_at IS NULL
              AND c.author_id <> m.user_id
              AND p.removed_at IS NULL AND p.published_at IS NOT NULL
            GROUP BY m.user_id, p.id, p.title

           UNION ALL
           -- Chat: direct messages from the window still unread, never from muted chats.
           SELECT mem.user_id, 'unread_direct_messages', r.id, NULL, count(*),
                  (array_agg(DISTINCT a.display_name))[1:3]
             FROM chat_messages msg
             JOIN chat_rooms r ON r.id = msg.room_id AND r.is_direct_message
             JOIN chat_members mem ON mem.room_id = r.id AND mem.user_id IS DISTINCT FROM msg.sender_id
             JOIN users a ON a.id = msg.sender_id AND a.delete_after IS NULL
            WHERE msg.created_at > $1 AND msg.created_at <= $2
              AND (msg.type IN ('TEXT', 'POLL') OR (msg.type = 'CALL' AND msg.call_outcome = 'missed')) AND NOT msg.is_deleted
              AND msg.created_at > mem.last_read_at
              AND (mem.alerts_muted_until IS NULL OR mem.alerts_muted_until <= now())
            GROUP BY mem.user_id, r.id

           UNION ALL
           -- Chat: room messages for them (@name, @everyone, replies) still unread.
           SELECT mem.user_id, 'unread_room_mentions', r.id, r.name, count(*),
                  (array_agg(DISTINCT a.display_name))[1:3]
             FROM chat_messages msg
             JOIN chat_rooms r ON r.id = msg.room_id AND NOT r.is_direct_message
             JOIN chat_members mem ON mem.room_id = r.id AND mem.user_id IS DISTINCT FROM msg.sender_id
             JOIN users a ON a.id = msg.sender_id AND a.delete_after IS NULL
            WHERE msg.created_at > $1 AND msg.created_at <= $2
              AND (msg.type IN ('TEXT', 'POLL') OR (msg.type = 'CALL' AND msg.call_outcome = 'missed')) AND NOT msg.is_deleted
              AND msg.created_at > mem.last_read_at
              AND (mem.alerts_muted_until IS NULL OR mem.alerts_muted_until <= now())
              AND (msg.mentions_everyone
                   OR EXISTS (SELECT 1 FROM chat_mentions cm WHERE cm.message_id = msg.id AND cm.user_id = mem.user_id))
            GROUP BY mem.user_id, r.id, r.name`,
          [since, until],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_ACTIVITY] Collecting the activity failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      const userIdsWithActivity = [...new Set(events.rows.map((row) => row.user_id))];

      // Who of them may get it, and which activity topics they turned off.
      let recipients;
      try {
        recipients = await client.query<{ id: string; email: string; topics_off: string[] }>(
          `SELECT u.id,
                  u.email,
                  COALESCE(
                    (SELECT array_agg(s.topic) FROM email_subscriptions s
                      WHERE s.user_id = u.id AND s.subscribed = false),
                    ARRAY[]::text[]
                  ) AS topics_off
             FROM users u
            WHERE u.id = ANY ($1::uuid[])
              AND u.email_verified_at IS NOT NULL
              AND u.delete_after IS NULL
              AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
              AND NOT EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = lower(u.email))`,
          [userIdsWithActivity],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_ACTIVITY] Reading the recipients failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      let topicsOnResult;
      try {
        topicsOnResult = await client.query<{ user_id: string; topic: string }>(
          `SELECT user_id, topic FROM email_subscriptions
            WHERE user_id = ANY ($1::uuid[]) AND subscribed = true`,
          [userIdsWithActivity],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_ACTIVITY] Reading the topics turned on failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      const userIds: string[] = [];
      const emails: string[] = [];
      const subjects: string[] = [];
      const htmls: string[] = [];
      const texts: string[] = [];
      const dedupeKeys: string[] = [];

      for (const recipient of recipients.rows) {
        // On = default (on for every activity topic) unless turned off, or explicitly on.
        const topicsOn = new Set<string>();
        for (const topic of ACTIVITY_TOPICS) {
          if (EMAIL_TOPIC_DEFAULTS[topic] && !recipient.topics_off.includes(topic)) {
            topicsOn.add(topic);
          }
        }
        for (const row of topicsOnResult.rows) {
          if (row.user_id === recipient.id) {
            topicsOn.add(row.topic);
          }
        }

        const mine = events.rows.filter(
          (row) => row.user_id === recipient.id && topicsOn.has(ACTIVITY_KIND_TOPIC[row.kind]),
        );
        if (mine.length === 0) {
          continue;
        }

        let sectionsHtml = "";
        let sectionsText = "";
        let totalEvents = 0;
        const kinds: ActivityEventRow["kind"][] = [
          "followers",
          "comment_replies",
          "mentions",
          "post_comments",
          "post_likes",
          "comment_likes",
          "post_saves",
          "unread_direct_messages",
          "unread_room_mentions",
        ];
        for (const kind of kinds) {
          const rows = mine.filter((row) => row.kind === kind);
          if (rows.length === 0) {
            continue;
          }
          let kindTotal = 0;
          for (const row of rows) {
            kindTotal += Number(row.count);
          }
          totalEvents += kindTotal;

          let heading = "";
          if (kind === "followers") {
            heading = kindTotal === 1 ? "1 new follower" : `${kindTotal} new followers`;
          }
          if (kind === "comment_replies") {
            heading = kindTotal === 1 ? "1 reply to your comments" : `${kindTotal} replies to your comments`;
          }
          if (kind === "mentions") {
            heading = kindTotal === 1 ? "You were mentioned once" : `You were mentioned ${kindTotal} times`;
          }
          if (kind === "post_comments") {
            heading = kindTotal === 1 ? "1 comment on your posts" : `${kindTotal} comments on your posts`;
          }
          if (kind === "post_likes") {
            heading = kindTotal === 1 ? "1 like on your posts" : `${kindTotal} likes on your posts`;
          }
          if (kind === "comment_likes") {
            heading = kindTotal === 1 ? "1 like on your comments" : `${kindTotal} likes on your comments`;
          }
          if (kind === "post_saves") {
            heading = kindTotal === 1 ? "Your posts were saved once" : `Your posts were saved ${kindTotal} times`;
          }
          if (kind === "unread_direct_messages") {
            heading = kindTotal === 1 ? "1 unread direct message" : `${kindTotal} unread direct messages`;
          }
          if (kind === "unread_room_mentions") {
            heading = kindTotal === 1 ? "1 unread message for you in chat rooms" : `${kindTotal} unread messages for you in chat rooms`;
          }

          let linesHtml = "";
          let linesText = "";
          const shown = rows
            .slice()
            .sort((a, b) => Number(b.count) - Number(a.count))
            .slice(0, DIGEST_MAX_ITEMS_PER_SECTION);
          for (const row of shown) {
            const names = row.names ?? [];
            const safeNames = names.map((name) =>
              name
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;")
                .replaceAll('"', "&quot;")
                .replaceAll("'", "&#39;"),
            );
            const count = Number(row.count);
            let whoHtml = safeNames.join(", ");
            let whoText = names.join(", ");
            if (count > names.length && names.length > 0) {
              whoHtml += ` and ${count - names.length} more`;
              whoText += ` and ${count - names.length} more`;
            }

            if (kind === "followers") {
              linesHtml += `<li>${whoHtml}</li>`;
              linesText += `- ${whoText}\n`;
              continue;
            }

            if (kind === "unread_direct_messages") {
              const dmLink = `${CLIENT_URL}/chat/dm/${row.post_id}`;
              linesHtml += `<li><a href="${dmLink}" style="color:#166534">${whoHtml}</a>: ${count} message${count === 1 ? "" : "s"}</li>`;
              linesText += `- ${whoText}: ${count} message${count === 1 ? "" : "s"}\n  ${dmLink}\n`;
              continue;
            }
            if (kind === "unread_room_mentions") {
              const roomName = row.post_title ?? "a room";
              const safeRoomName = roomName
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;")
                .replaceAll('"', "&quot;")
                .replaceAll("'", "&#39;");
              const roomLink = `${CLIENT_URL}/chat/pub/${row.post_id}`;
              linesHtml += `<li><a href="${roomLink}" style="color:#166534">${safeRoomName}</a>: ${whoHtml}</li>`;
              linesText += `- ${roomName}: ${whoText}\n  ${roomLink}\n`;
              continue;
            }

            const title = row.post_title ?? "your post";
            const safeTitle = title
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;")
              .replaceAll('"', "&quot;")
              .replaceAll("'", "&#39;");
            const link = `${CLIENT_URL}/posts/${row.post_id}`;
            if (kind === "post_saves") {
              linesHtml += `<li><a href="${link}" style="color:#166534">${safeTitle}</a>: saved ${count} time${count === 1 ? "" : "s"}</li>`;
              linesText += `- ${title}: saved ${count} time${count === 1 ? "" : "s"}\n  ${link}\n`;
            } else {
              linesHtml += `<li><a href="${link}" style="color:#166534">${safeTitle}</a>: ${whoHtml}</li>`;
              linesText += `- ${title}: ${whoText}\n  ${link}\n`;
            }
          }
          if (rows.length > shown.length) {
            let moreWhat = "posts";
            if (kind === "unread_direct_messages" || kind === "unread_room_mentions") {
              moreWhat = "chats";
            }
            linesHtml += `<li>and ${rows.length - shown.length} more ${moreWhat}</li>`;
            linesText += `- and ${rows.length - shown.length} more ${moreWhat}\n`;
          }

          sectionsHtml +=
            `<h3 style="color:#166534;margin:20px 0 6px;font-size:16px">${heading}</h3>` +
            `<ul style="padding-left:18px;margin:0">${linesHtml}</ul>`;
          sectionsText += `${heading}\n${linesText}\n`;
        }

        let subject = `${totalEvents} new things on Far Farm Land`;
        if (totalEvents === 1) {
          subject = "Something new on Far Farm Land";
        }
        const settingsLink = `${CLIENT_URL}/settings`;

        const text =
          `Hi ${OUTBOX_DISPLAY_NAME_TEXT},\n\n` +
          `Here's what happened since yesterday:\n\n` +
          sectionsText +
          `You get this because "Activity on your posts and comments" emails are on.\n` +
          `Unsubscribe from all of them: ${OUTBOX_UNSUBSCRIBE_URL}\n` +
          `Choose which ones: ${settingsLink}`;

        const html =
          `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f2937;line-height:1.5">` +
          `<p style="margin:0 0 8px">Hi ${OUTBOX_DISPLAY_NAME_HTML},</p>` +
          `<p style="margin:0 0 8px">Here's what happened since yesterday:</p>` +
          sectionsHtml +
          `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">` +
          `<p style="color:#6b7280;font-size:12px">You get this because activity emails are on. ` +
          `<a href="${OUTBOX_UNSUBSCRIBE_URL}" style="color:#6b7280">Unsubscribe from all of them</a> &middot; ` +
          `<a href="${settingsLink}" style="color:#6b7280">Choose which ones</a></p>` +
          `</div>`;

        userIds.push(recipient.id);
        emails.push(recipient.email);
        subjects.push(subject);
        htmls.push(html);
        texts.push(text);
        dedupeKeys.push(`activity-digest:${recipient.id}:${dayKey}`);
      }

      let inserted = null;
      if (userIds.length > 0) {
        try {
          inserted = await client.query(
            `INSERT INTO email_outbox (kind, topic, user_id, to_email, subject, html, text, dedupe_key)
             SELECT 'activity_digest', 'activity', t.user_id, t.email, t.subject, t.html, t.text, t.dedupe_key
               FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
                 AS t (user_id, email, subject, html, text, dedupe_key)
             ON CONFLICT (dedupe_key) DO NOTHING`,
            [userIds, emails, subjects, htmls, texts, dedupeKeys],
          );
        } catch (err) {
          process.stderr.write(
            `[EMAIL_DIGEST_ACTIVITY] Queueing ${userIds.length} digest(s) failed: ${inspect(err, { depth: null })}\n`,
          );
          throw err;
        }
      }

      try {
        await client.query(
          "UPDATE email_digest_runs SET covered_until = $1, ran_at = now() WHERE digest = 'activity'",
          [until],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_DIGEST_ACTIVITY] Moving the run row forward failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }

      summary = { ran: true, queued: inserted?.rowCount ?? 0 };
    }

    try {
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(`[EMAIL_DIGEST_ACTIVITY] COMMIT failed: ${inspect(err, { depth: null })}\n`);
      throw err;
    }
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(
        `[EMAIL_DIGEST_ACTIVITY] ROLLBACK failed: ${inspect(rollbackErr, { depth: null })}\n`,
      );
    }
    client.release();
    throw err;
  }
  client.release();

  if (summary.ran) {
    process.stdout.write(`[EMAIL_DIGEST_ACTIVITY] Queued ${summary.queued} digest(s) for ${dayKey}.\n`);
  }
  return summary;
};
