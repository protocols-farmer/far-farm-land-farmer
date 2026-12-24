// src/features/email/email.topics.service.ts
//
// What each person chose to receive (topics), the unsubscribe links in topic emails,
// and the addresses we must never email again (suppressions, from the Resend webhook).
import { createHmac, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { EMAIL_UNSUBSCRIBE_SECRET } from "../../config/env.ts";
import {
  ACTIVITY_TOPICS,
  EMAIL_TOPIC_DEFAULTS,
  EMAIL_TOPICS,
  OUTBOX_TOPICS,
} from "./email.types.ts";
import type {
  EmailPreferences,
  EmailTopic,
  EmailTopicChangedVia,
  EmailTopicState,
  OutboxTopic,
} from "./email.types.ts";

// ===========================================================================
// GET /email/preferences
// ===========================================================================
export const getEmailPreferences = async (
  userId: string,
): Promise<EmailPreferences | null> => {
  let userResult;
  try {
    userResult = await pool.query<{ email_verified_at: Date | null }>(
      "SELECT email_verified_at FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Reading user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const userRow = userResult.rows[0];
  if (userRow === undefined) {
    return null;
  }

  let topicResult;
  try {
    topicResult = await pool.query<{ topic: EmailTopic; subscribed: boolean; changed_at: Date }>(
      "SELECT topic, subscribed, changed_at FROM email_subscriptions WHERE user_id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Reading the topics of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let filterResult;
  try {
    filterResult = await pool.query<{ employment_types: string[]; work_modes: string[] }>(
      "SELECT employment_types, work_modes FROM email_opportunity_filters WHERE user_id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Reading the opportunity filters of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Every topic, with its default where the person never chose.
  const topics = {} as Record<EmailTopic, EmailTopicState>;
  for (const topic of EMAIL_TOPICS) {
    topics[topic] = { subscribed: EMAIL_TOPIC_DEFAULTS[topic], changedAt: null };
  }
  for (const row of topicResult.rows) {
    topics[row.topic] = { subscribed: row.subscribed, changedAt: row.changed_at.toISOString() };
  }

  let employmentTypes: string[] = [];
  let workModes: string[] = [];
  const filterRow = filterResult.rows[0];
  if (filterRow !== undefined) {
    employmentTypes = filterRow.employment_types;
    workModes = filterRow.work_modes;
  }

  return {
    emailVerified: userRow.email_verified_at !== null,
    topics: topics,
    opportunityFilters: { employmentTypes: employmentTypes, workModes: workModes },
  };
};

// ===========================================================================
// PATCH /email/preferences
// ===========================================================================
export type UpdateEmailPreferencesResult =
  | { outcome: "updated"; preferences: EmailPreferences }
  | { outcome: "user_not_found" }
  | { outcome: "email_not_verified" };

export const updateEmailPreferences = async (
  userId: string,
  topics: Partial<Record<EmailTopic, boolean>> | undefined,
  opportunityFilters: { employmentTypes: string[]; workModes: string[] } | undefined,
): Promise<UpdateEmailPreferencesResult> => {
  let userResult;
  try {
    userResult = await pool.query<{ email_verified_at: Date | null }>(
      "SELECT email_verified_at FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Reading user ${userId} before changing preferences failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const userRow = userResult.rows[0];
  if (userRow === undefined) {
    return { outcome: "user_not_found" };
  }

  // Turning a topic ON needs a verified address (never email an address the person has
  // not proven is theirs). Turning OFF is always allowed.
  const topicEntries: [EmailTopic, boolean][] = [];
  if (topics !== undefined) {
    for (const topic of EMAIL_TOPICS) {
      const value = topics[topic];
      if (value !== undefined) {
        topicEntries.push([topic, value]);
      }
    }
  }
  let turnsSomethingOn = false;
  for (const [, value] of topicEntries) {
    if (value) {
      turnsSomethingOn = true;
    }
  }
  if (turnsSomethingOn && userRow.email_verified_at === null) {
    return { outcome: "email_not_verified" };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Getting a database connection for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  try {
    try {
      await client.query("BEGIN");
    } catch (err) {
      process.stderr.write(
        `[EMAIL_PREFERENCES] BEGIN for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }

    for (const [topic, value] of topicEntries) {
      try {
        // changed_at only moves when the value really changes, so it stays a true
        // record of when consent was given or withdrawn.
        await client.query(
          `INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_at, changed_via)
           VALUES ($1, $2, $3, now(), 'settings')
           ON CONFLICT (user_id, topic) DO UPDATE
              SET subscribed = EXCLUDED.subscribed,
                  changed_at = CASE
                    WHEN email_subscriptions.subscribed IS DISTINCT FROM EXCLUDED.subscribed THEN now()
                    ELSE email_subscriptions.changed_at
                  END,
                  changed_via = CASE
                    WHEN email_subscriptions.subscribed IS DISTINCT FROM EXCLUDED.subscribed THEN 'settings'
                    ELSE email_subscriptions.changed_via
                  END`,
          [userId, topic, value],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_PREFERENCES] Setting ${topic}=${value} for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    }

    if (opportunityFilters !== undefined) {
      // Sorted and without duplicates, so the stored value is the same however it was sent.
      const employmentTypes = [...new Set(opportunityFilters.employmentTypes)].sort();
      const workModes = [...new Set(opportunityFilters.workModes)].sort();
      try {
        await client.query(
          `INSERT INTO email_opportunity_filters (user_id, employment_types, work_modes)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id) DO UPDATE
              SET employment_types = EXCLUDED.employment_types,
                  work_modes = EXCLUDED.work_modes`,
          [userId, employmentTypes, workModes],
        );
      } catch (err) {
        process.stderr.write(
          `[EMAIL_PREFERENCES] Saving the opportunity filters of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    }

    try {
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[EMAIL_PREFERENCES] COMMIT for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      process.stderr.write(
        `[EMAIL_PREFERENCES] ROLLBACK for user ${userId} failed: ${inspect(rollbackErr, { depth: null })}\n`,
      );
    }
    client.release();
    throw err;
  }
  client.release();

  let preferences;
  try {
    preferences = await getEmailPreferences(userId);
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PREFERENCES] Reading the preferences of user ${userId} after saving failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (preferences === null) {
    return { outcome: "user_not_found" };
  }
  return { outcome: "updated", preferences: preferences };
};

// ===========================================================================
// Unsubscribe links
// ===========================================================================
// A token is "<user id>.<outbox topic>.<signature>". The signature is an HMAC of the
// user id and topic with EMAIL_UNSUBSCRIBE_SECRET, so the link works without logging in
// but cannot be made up for someone else. It never expires: a link in an old email must
// still work.
export const createUnsubscribeToken = (userId: string, topic: OutboxTopic): string => {
  let signature;
  try {
    signature = createHmac("sha256", EMAIL_UNSUBSCRIBE_SECRET)
      .update(`unsubscribe:${userId}:${topic}`)
      .digest("base64url");
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Signing the unsubscribe token for user ${userId} (${topic}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  return `${userId}.${topic}.${signature}`;
};

// null = not one of ours (malformed or wrong signature).
export const readUnsubscribeToken = (
  token: string,
): { userId: string; topic: OutboxTopic } | null => {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const userId = parts[0] ?? "";
  const topicText = parts[1] ?? "";
  const givenSignature = parts[2] ?? "";
  if (!/^[0-9a-f-]{36}$/.test(userId)) {
    return null;
  }
  let topic: OutboxTopic | null = null;
  for (const candidate of OUTBOX_TOPICS) {
    if (candidate === topicText) {
      topic = candidate;
    }
  }
  if (topic === null) {
    return null;
  }

  let expected;
  try {
    expected = createHmac("sha256", EMAIL_UNSUBSCRIBE_SECRET)
      .update(`unsubscribe:${userId}:${topic}`)
      .digest();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Checking an unsubscribe token for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const given = Buffer.from(givenSignature, "base64url");
  if (given.length !== expected.length) {
    return null;
  }
  if (!timingSafeEqual(given, expected)) {
    return null;
  }
  return { userId: userId, topic: topic };
};

export type UnsubscribeInfoResult =
  | { outcome: "found"; topic: OutboxTopic; email: string; subscribed: boolean }
  | { outcome: "invalid_token" };

// GET /email/unsubscribe: what the link is for, so our page can ask "Unsubscribe
// h****@example.com from Platform updates?". The address is masked: the link may be
// forwarded.
export const getUnsubscribeInfo = async (token: string): Promise<UnsubscribeInfoResult> => {
  const read = readUnsubscribeToken(token);
  if (read === null) {
    return { outcome: "invalid_token" };
  }

  let result;
  try {
    result = await pool.query<{ email: string }>(
      "SELECT email FROM users WHERE id = $1",
      [read.userId],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Reading user ${read.userId} for an unsubscribe link failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  const row = result.rows[0];
  if (row === undefined) {
    // The account is gone: nothing will be sent to it anyway.
    return { outcome: "invalid_token" };
  }

  let topicsToCheck: EmailTopic[] = [];
  if (read.topic === "activity") {
    topicsToCheck = [...ACTIVITY_TOPICS];
  } else {
    topicsToCheck = [read.topic];
  }

  let subscriptionResult;
  try {
    subscriptionResult = await pool.query<{ topic: EmailTopic; subscribed: boolean }>(
      "SELECT topic, subscribed FROM email_subscriptions WHERE user_id = $1 AND topic = ANY($2::text[])",
      [read.userId, topicsToCheck],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Reading the topics of user ${read.userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Subscribed if any of the topics the link covers is still on.
  let subscribed = false;
  for (const topic of topicsToCheck) {
    let value = EMAIL_TOPIC_DEFAULTS[topic];
    for (const subscriptionRow of subscriptionResult.rows) {
      if (subscriptionRow.topic === topic) {
        value = subscriptionRow.subscribed;
      }
    }
    if (value) {
      subscribed = true;
    }
  }

  const [localPart = "", domain = ""] = row.email.split("@");
  const maskedEmail = `${localPart.slice(0, 1)}${"*".repeat(Math.max(localPart.length - 1, 1))}@${domain}`;

  return { outcome: "found", topic: read.topic, email: maskedEmail, subscribed: subscribed };
};

export type UnsubscribeResult =
  | { outcome: "unsubscribed"; topic: OutboxTopic }
  | { outcome: "invalid_token" };

// POST /email/unsubscribe (our page) and POST /email/unsubscribe/one-click (the mail
// app's own button). Turns the topic off; "activity" turns off every activity topic.
export const unsubscribeWithToken = async (
  token: string,
  via: EmailTopicChangedVia,
): Promise<UnsubscribeResult> => {
  const read = readUnsubscribeToken(token);
  if (read === null) {
    return { outcome: "invalid_token" };
  }

  let topicsToTurnOff: EmailTopic[] = [];
  if (read.topic === "activity") {
    topicsToTurnOff = [...ACTIVITY_TOPICS];
  } else {
    topicsToTurnOff = [read.topic];
  }

  let result;
  try {
    // One statement for all topics; a deleted account inserts nothing (the user must
    // exist for the SELECT to return rows).
    result = await pool.query(
      `INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_at, changed_via)
       SELECT u.id, t.topic, false, now(), $3
         FROM users u
        CROSS JOIN unnest($2::text[]) AS t (topic)
        WHERE u.id = $1
       ON CONFLICT (user_id, topic) DO UPDATE
          SET subscribed = false,
              changed_at = CASE WHEN email_subscriptions.subscribed THEN now() ELSE email_subscriptions.changed_at END,
              changed_via = CASE WHEN email_subscriptions.subscribed THEN EXCLUDED.changed_via ELSE email_subscriptions.changed_via END`,
      [read.userId, topicsToTurnOff, via],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_UNSUBSCRIBE] Unsubscribing user ${read.userId} from ${read.topic} (${via}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (result.rowCount === 0) {
    return { outcome: "invalid_token" };
  }
  process.stdout.write(
    `[EMAIL_UNSUBSCRIBE] User ${read.userId} unsubscribed from ${read.topic} (${via}).\n`,
  );
  return { outcome: "unsubscribed", topic: read.topic };
};

// ===========================================================================
// Suppressions (Resend webhook: permanent bounce or spam complaint)
// ===========================================================================
// A complaint also turns off every topic for accounts on that address: the person said
// "this is spam", so we stop everything they can stop.
export const recordEmailSuppression = async (
  email: string,
  reason: "bounced" | "complained",
  providerEmailId: string,
  details: string,
): Promise<void> => {
  const normalizedEmail = email.trim().toLowerCase();

  try {
    await pool.query(
      `INSERT INTO email_suppressions (email, reason, provider_email_id, details)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
          SET reason = CASE WHEN EXCLUDED.reason = 'complained' THEN 'complained' ELSE email_suppressions.reason END,
              provider_email_id = EXCLUDED.provider_email_id,
              details = EXCLUDED.details`,
      [normalizedEmail, reason, providerEmailId, details],
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_SUPPRESSION] Recording ${reason} for ${normalizedEmail} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (reason === "complained") {
    try {
      await pool.query(
        `INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_at, changed_via)
         SELECT u.id, t.topic, false, now(), 'complaint'
           FROM users u
          CROSS JOIN unnest($2::text[]) AS t (topic)
          WHERE lower(u.email) = $1
         ON CONFLICT (user_id, topic) DO UPDATE
            SET subscribed = false,
                changed_at = CASE WHEN email_subscriptions.subscribed THEN now() ELSE email_subscriptions.changed_at END,
                changed_via = CASE WHEN email_subscriptions.subscribed THEN 'complaint' ELSE email_subscriptions.changed_via END`,
        [normalizedEmail, [...EMAIL_TOPICS]],
      );
    } catch (err) {
      process.stderr.write(
        `[EMAIL_SUPPRESSION] Turning off every topic for ${normalizedEmail} after a complaint failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  process.stdout.write(`[EMAIL_SUPPRESSION] ${normalizedEmail} suppressed (${reason}).\n`);
};
