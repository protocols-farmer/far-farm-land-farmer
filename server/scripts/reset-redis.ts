// scripts/reset-redis.ts
// Deletes every key of this app (REDIS_KEY_PREFIX, "ffl:") from the LOCAL Redis:
// rate limits, login lockouts, email cooldowns, codes' attempt counters, OAuth state,
// logged-out-session markers. Nothing permanent lives in Redis, so nothing is lost.
// Run it through: pnpm redis:reset  (pnpm db:reset also runs it).
//
// It refuses to run unless ALL of these are true:
//   - NODE_ENV is "development" (never in production, so Upstash is never touched)
//   - REDIS_URL points at this machine (localhost / 127.0.0.1 / ::1)
//   - REDIS_KEY_PREFIX is set, so only this app's keys can match
//
// SCAN walks the keys in small batches instead of KEYS, which would block Redis.

import { inspect } from "node:util";
import { Redis } from "ioredis";

const localHosts = ["localhost", "127.0.0.1", "::1", "[::1]"];

const nodeEnv = process.env["NODE_ENV"]?.trim() || "";
if (nodeEnv !== "development") {
  process.stderr.write(
    `Refusing to reset Redis: NODE_ENV is "${nodeEnv}". This only runs when NODE_ENV=development.\n`,
  );
  process.exit(1);
}

const redisUrl = process.env["REDIS_URL"]?.trim() || "";
if (redisUrl === "") {
  process.stderr.write("REDIS_URL is not set. Add the local Redis URL to .env.\n");
  process.exit(1);
}

const keyPrefix = process.env["REDIS_KEY_PREFIX"]?.trim() || "";
if (keyPrefix === "") {
  process.stderr.write(
    "Refusing to reset Redis: REDIS_KEY_PREFIX is empty, so every key would match.\n",
  );
  process.exit(1);
}

let parsedUrl: URL;
try {
  parsedUrl = new URL(redisUrl);
} catch (err) {
  process.stderr.write(
    `[REDIS_RESET] REDIS_URL could not be read as a URL: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

if (!localHosts.includes(parsedUrl.hostname)) {
  process.stderr.write(
    `Refusing to reset Redis: it is on "${parsedUrl.hostname}", not on this machine.\n`,
  );
  process.exit(1);
}

let client: Redis;
try {
  client = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
} catch (err) {
  process.stderr.write(
    `[REDIS_RESET] Could not create the Redis client: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

// Without a listener ioredis prints every connection error as unhandled.
client.on("error", (err: unknown) => {
  process.stderr.write(
    `[REDIS_RESET] Redis client error: ${inspect(err, { depth: null })}\n`,
  );
});

try {
  await client.connect();
} catch (err) {
  process.stderr.write(
    `[REDIS_RESET] Could not connect to the local Redis. Is it running? ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

let deleted = 0;
let exitCode = 0;
let cursor = "0";
do {
  let batch: [string, string[]];
  try {
    batch = await client.scan(cursor, "MATCH", `${keyPrefix}*`, "COUNT", 500);
  } catch (err) {
    process.stderr.write(
      `[REDIS_RESET] Scanning for ${keyPrefix}* keys failed after deleting ${deleted}: ${inspect(err, { depth: null })}\n`,
    );
    exitCode = 1;
    break;
  }
  cursor = batch[0];
  const keys = batch[1];

  if (keys.length > 0) {
    try {
      deleted += await client.del(...keys);
    } catch (err) {
      process.stderr.write(
        `[REDIS_RESET] Deleting a batch of ${keys.length} keys failed after deleting ${deleted}: ${inspect(err, { depth: null })}\n`,
      );
      exitCode = 1;
      break;
    }
  }
} while (cursor !== "0");

if (exitCode === 0) {
  process.stdout.write(`Deleted ${deleted} ${keyPrefix}* keys from the local Redis.\n`);
}

try {
  await client.quit();
} catch (err) {
  process.stderr.write(
    `[REDIS_RESET] Could not close the Redis connection: ${inspect(err, { depth: null })}\n`,
  );
}

process.exit(exitCode);
