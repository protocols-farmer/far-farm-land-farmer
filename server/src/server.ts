// src/server.ts
//
// Process entry point: connects Postgres and Redis, starts listening, and shuts down
// gracefully on SIGTERM (Render sends SIGTERM on every deploy and scale-down).
import http from "node:http";
import { inspect } from "node:util";
import {
  PORT,
  HOST,
  NODE_ENV,
  GOOGLE_ENABLED,
  GITHUB_ENABLED,
  EMAIL_DRIVER,
  EMAIL_OUTBOX_INTERVAL_SECONDS,
} from "./config/env.ts";
import { app } from "./app.ts";
import { pool, connectPostgresWithRetry } from "./db/psql.ts";
import { redis } from "./db/redis.ts";
import { verifyCloudinary } from "./db/cloudinary.ts";
import { verifyMailpit } from "./features/email/email.service.ts";
import { runAuthCleanup } from "./features/auth/auth.cleanup.ts";
import { runModerationCleanup } from "./features/admin/admin.cleanup.ts";
import { runEmailOutbox, runEmailOutboxCleanup } from "./features/email/email.outbox.ts";
import { runChatCleanup } from "./features/chat/chat.cleanup.ts";
import { runLearnCleanup } from "./features/learn/learn.cleanup.ts";
import { runHomeworkAutoSubmitSweep } from "./features/learn/learn.homework.service.ts";
import { runNotificationsCleanup } from "./features/notifications/notifications.service.ts";
import { connectChatEvents, closeChatEvents } from "./features/chat/chat.events.ts";
import { attachChatSocket, closeChatSocket } from "./features/chat/chat.socket.ts";
import { runActivityDigestIfDue, runOpportunityDigestIfDue } from "./features/email/email.digests.ts";

process.on("unhandledRejection", (reason: unknown) => {
  process.stderr.write(
    `[UNHANDLED_REJECTION] A promise rejected with nobody handling it: ${inspect(reason, { depth: null })}\n`,
  );
});

process.on("uncaughtException", (err: unknown) => {
  // The process state is unknown after this, so exit and let Render restart it.
  process.stderr.write(
    `[UNCAUGHT_EXCEPTION] Exiting after an uncaught exception: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
});

const server = http.createServer(app);

// Render's proxy keeps connections open for a while; Node must keep them longer than
// the proxy or the proxy reuses a socket Node already closed (random 502s).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
// Time allowed to RECEIVE a whole request. 120s so an 8 MB banner still finishes on
// a slow phone connection; slow-header attacks are still cut at headersTimeout.
server.requestTimeout = 120_000;

let isShuttingDown = false;

// Hourly deletion of expired codes, reset links and finished sessions. unref() so the
// timer never keeps the process alive on its own. authCleanupRunning stops a slow run
// from overlapping the next one on the same instance.
const AUTH_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let authCleanupTimer: NodeJS.Timeout | null = null;
let authCleanupRunning = false;

// Topic emails (email.outbox.ts): the sender runs every EMAIL_OUTBOX_INTERVAL_SECONDS,
// and every DIGEST_CHECK_INTERVAL_MS the daily digests check whether today's is due
// (each runs once a day, after EMAIL_DIGEST_HOUR_UTC). The *Running flags stop a slow
// run from overlapping the next one.
const DIGEST_CHECK_INTERVAL_MS = 10 * 60 * 1000;
let emailOutboxTimer: NodeJS.Timeout | null = null;
let emailOutboxRunning = false;
let emailDigestTimer: NodeJS.Timeout | null = null;
let emailDigestRunning = false;
const HOMEWORK_SWEEP_INTERVAL_MS = 60 * 1000;
let homeworkSweepTimer: NodeJS.Timeout | null = null;
let homeworkSweepRunning = false;

const shutDown = async (signal: string): Promise<void> => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  process.stdout.write(`[SHUTDOWN] Received ${signal}, shutting down gracefully.\n`);

  // If something hangs, do not keep the old instance alive forever.
  const forceExitTimer = setTimeout(() => {
    process.stderr.write("[SHUTDOWN] Timed out after 10s, forcing exit.\n");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  let exitCode = 0;

  if (authCleanupTimer !== null) {
    clearInterval(authCleanupTimer);
  }
  if (emailOutboxTimer !== null) {
    clearInterval(emailOutboxTimer);
  }
  if (emailDigestTimer !== null) {
    clearInterval(emailDigestTimer);
  }
  if (homeworkSweepTimer !== null) {
    clearInterval(homeworkSweepTimer);
  }

  // 0. Tell every open chat connection to reconnect (to another instance, or to this
  //    one once it's back): open WebSockets would otherwise hold server.close() open.
  try {
    await closeChatSocket();
    process.stdout.write("[SHUTDOWN] Chat connections closed.\n");
  } catch (err) {
    exitCode = 1;
    process.stderr.write(
      `[SHUTDOWN] Closing the chat connections failed: ${inspect(err, { depth: null })}\n`,
    );
  }

  // 1. Stop accepting new connections and wait for in-flight requests to finish.
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((closeError) => {
        if (closeError !== undefined) {
          reject(closeError);
          return;
        }
        resolve();
      });
      // Idle keep-alive sockets would otherwise hold close() open until they time out.
      server.closeIdleConnections();
    });
    process.stdout.write("[SHUTDOWN] HTTP server closed.\n");
  } catch (err) {
    exitCode = 1;
    process.stderr.write(
      `[SHUTDOWN] Closing the HTTP server failed: ${inspect(err, { depth: null })}\n`,
    );
  }

  // 2. Close the Postgres pool.
  try {
    await pool.end();
    process.stdout.write("[SHUTDOWN] Postgres pool closed.\n");
  } catch (err) {
    exitCode = 1;
    process.stderr.write(
      `[SHUTDOWN] Closing the Postgres pool failed: ${inspect(err, { depth: null })}\n`,
    );
  }

  // 3. Close the chat's Redis connections (events and presence), then the main Redis.
  await closeChatEvents();

  // Close Redis.
  try {
    await redis.quit();
    process.stdout.write("[SHUTDOWN] Redis closed.\n");
  } catch (err) {
    exitCode = 1;
    process.stderr.write(
      `[SHUTDOWN] Closing Redis failed: ${inspect(err, { depth: null })}\n`,
    );
  }

  process.exit(exitCode);
};

process.on("SIGTERM", () => {
  void shutDown("SIGTERM");
});
process.on("SIGINT", () => {
  void shutDown("SIGINT");
});

const startServer = async (): Promise<void> => {
  process.stdout.write(`[BOOT] Starting Far Farm Land API (NODE_ENV=${NODE_ENV}).\n`);

  try {
    await connectPostgresWithRetry(5);
  } catch (err) {
    process.stderr.write(
      `[BOOT] Postgres is unreachable, exiting: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  }

  try {
    await redis.connect();
    process.stdout.write(`[BOOT] Redis connected (driver=${redis.driverName}).\n`);
  } catch (err) {
    process.stderr.write(
      `[BOOT] Redis is unreachable (driver=${redis.driverName}), exiting: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  }

  // Live chat events go between instances over Redis publish/subscribe.
  try {
    await connectChatEvents();
    process.stdout.write("[BOOT] Chat events connected.\n");
  } catch (err) {
    process.stderr.write(
      `[BOOT] The chat's Redis connection failed, exiting: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  }

  try {
    await verifyCloudinary();
  } catch (err) {
    process.stderr.write(
      `[BOOT] Cloudinary check failed, exiting: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  }

  try {
    await verifyMailpit();
  } catch (err) {
    process.stderr.write(
      `[BOOT] Mailpit check failed (NODE_ENV=development sends every email to Mailpit; start it with "mailpit"), exiting: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  }

  if (EMAIL_DRIVER === "console") {
    process.stdout.write(
      "[BOOT] NODE_ENV=test: emails are printed to this terminal, not sent.\n",
    );
  }
  if (!GOOGLE_ENABLED) {
    process.stdout.write("[BOOT] Google login is off (GOOGLE_CLIENT_ID/SECRET empty).\n");
  }
  if (!GITHUB_ENABLED) {
    process.stdout.write("[BOOT] GitHub login is off (GITHUB_CLIENT_ID/SECRET empty).\n");
  }

  server.on("error", (err: unknown) => {
    process.stderr.write(
      `[BOOT] HTTP server error on ${HOST}:${PORT}: ${inspect(err, { depth: null })}\n`,
    );
    process.exit(1);
  });

  attachChatSocket(server);

  server.listen(PORT, HOST, () => {
    process.stdout.write(`[BOOT] Listening on http://${HOST}:${PORT}\n`);
  });

  // Also once shortly after boot: on hosts that sleep when idle or restart on every
  // deploy, the process may rarely live a full hour.
  const firstCleanupTimer = setTimeout(async () => {
    if (authCleanupRunning || isShuttingDown) {
      return;
    }
    authCleanupRunning = true;
    try {
      await runAuthCleanup();
    } catch (err) {
      process.stderr.write(
        `[AUTH_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    // Removed content past its 30 days (REMOVED_CONTENT_RETENTION_DAYS). Separate try: one
    // failing never stops the other.
    try {
      await runModerationCleanup();
    } catch (err) {
      process.stderr.write(
        `[MODERATION_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runEmailOutboxCleanup();
    } catch (err) {
      process.stderr.write(
        `[EMAIL_OUTBOX_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runChatCleanup();
    } catch (err) {
      process.stderr.write(
        `[CHAT_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runLearnCleanup();
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runNotificationsCleanup();
    } catch (err) {
      process.stderr.write(
        `[NOTIFICATIONS_CLEANUP] First cleanup after boot failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    authCleanupRunning = false;
  }, 60_000);
  firstCleanupTimer.unref();

  authCleanupTimer = setInterval(async () => {
    if (authCleanupRunning || isShuttingDown) {
      return;
    }
    authCleanupRunning = true;
    try {
      await runAuthCleanup();
    } catch (err) {
      process.stderr.write(
        `[AUTH_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    // Removed content past its 30 days (REMOVED_CONTENT_RETENTION_DAYS). Separate try: one
    // failing never stops the other.
    try {
      await runModerationCleanup();
    } catch (err) {
      process.stderr.write(
        `[MODERATION_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runEmailOutboxCleanup();
    } catch (err) {
      process.stderr.write(
        `[EMAIL_OUTBOX_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runChatCleanup();
    } catch (err) {
      process.stderr.write(
        `[CHAT_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runLearnCleanup();
    } catch (err) {
      process.stderr.write(
        `[LEARN_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runNotificationsCleanup();
    } catch (err) {
      process.stderr.write(
        `[NOTIFICATIONS_CLEANUP] Hourly cleanup failed, will try again next hour: ${inspect(err, { depth: null })}\n`,
      );
    }
    authCleanupRunning = false;
  }, AUTH_CLEANUP_INTERVAL_MS);
  authCleanupTimer.unref();

  emailOutboxTimer = setInterval(async () => {
    if (emailOutboxRunning || isShuttingDown) {
      return;
    }
    emailOutboxRunning = true;
    try {
      await runEmailOutbox();
    } catch (err) {
      process.stderr.write(
        `[EMAIL_OUTBOX] Run failed, will try again in ${EMAIL_OUTBOX_INTERVAL_SECONDS}s: ${inspect(err, { depth: null })}\n`,
      );
    }
    emailOutboxRunning = false;
  }, EMAIL_OUTBOX_INTERVAL_SECONDS * 1000);
  emailOutboxTimer.unref();

  emailDigestTimer = setInterval(async () => {
    if (emailDigestRunning || isShuttingDown) {
      return;
    }
    emailDigestRunning = true;
    // Separate tries: one digest failing never stops the other.
    try {
      await runOpportunityDigestIfDue(new Date());
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_OPPORTUNITIES] Check failed, will try again in 10 minutes: ${inspect(err, { depth: null })}\n`,
      );
    }
    try {
      await runActivityDigestIfDue(new Date());
    } catch (err) {
      process.stderr.write(
        `[EMAIL_DIGEST_ACTIVITY] Check failed, will try again in 10 minutes: ${inspect(err, { depth: null })}\n`,
      );
    }
    emailDigestRunning = false;
  }, DIGEST_CHECK_INTERVAL_MS);
  emailDigestTimer.unref();

  homeworkSweepTimer = setInterval(async () => {
    if (homeworkSweepRunning || isShuttingDown) {
      return;
    }
    homeworkSweepRunning = true;
    try {
      await runHomeworkAutoSubmitSweep();
    } catch (err) {
      process.stderr.write(
        `[LEARN_HW_SWEEP] Periodic auto-submit sweep failed: ${inspect(err, { depth: null })}\n`,
      );
    }
    homeworkSweepRunning = false;
  }, HOMEWORK_SWEEP_INTERVAL_MS);
  homeworkSweepTimer.unref();
};

void startServer();
