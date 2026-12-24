// src/db/redis.ts
//
// All shared state that must survive across server instances lives in Redis:
// rate limits, login lockouts, email cooldowns, OTP attempt counts, OAuth state.
//
// NODE_ENV picks the client (see REDIS_DRIVER in config/env.ts):
//   development / test -> "ioredis": TCP connection to the local Redis at REDIS_URL
//   production         -> "upstash": Upstash REST API (one HTTPS request per command)
//
// The app only ever calls the methods of `redis` below, so the rest of the code never
// knows which one is in use. Each method is written out twice, once per driver, on purpose: the two
// clients have different call shapes and we want each line to be plain to read.
//
// Keys are passed in full by the caller, already including REDIS_KEY_PREFIX.
import { inspect } from "node:util";
import { Redis as IORedis } from "ioredis";
import { Redis as UpstashRedis } from "@upstash/redis";
import {
  REDIS_DRIVER,
  REDIS_URL,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
} from "../config/env.ts";

// INCR the key. On the first hit start the window by setting the expiry.
// Also repairs a key that somehow has no expiry (TTL -1), so a counter can never
// get stuck forever. Returns { count, ttlSeconds } in one atomic round trip.
const INCREMENT_IN_FIXED_WINDOW_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if count == 1 or ttl == -1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

// INCR the key and push its expiry forward on every hit.
// Used for "escalation level" counters that reset after N quiet hours.
const INCREMENT_WITH_SLIDING_EXPIRY_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ARGV[1])
return count
`;

export type RedisWindowCount = {
  count: number;
  ttlSeconds: number;
};

export type RedisStore = {
  driverName: string;
  connect: () => Promise<void>;
  ping: () => Promise<string>;
  get: (key: string) => Promise<string | null>;
  // Several keys in ONE round trip (MGET). Answers in the same order as the keys.
  getMany: (keys: string[]) => Promise<(string | null)[]>;
  setWithExpiry: (key: string, value: string, seconds: number) => Promise<void>;
  setIfNotExistsWithExpiry: (
    key: string,
    value: string,
    seconds: number,
  ) => Promise<boolean>;
  getAndDelete: (key: string) => Promise<string | null>;
  del: (key: string) => Promise<void>;
  ttl: (key: string) => Promise<number>;
  incrementInFixedWindow: (
    key: string,
    windowSeconds: number,
  ) => Promise<RedisWindowCount>;
  incrementWithSlidingExpiry: (
    key: string,
    expirySeconds: number,
  ) => Promise<number>;
  quit: () => Promise<void>;
};

// ---------------------------------------------------------------------------
// ioredis driver
// ---------------------------------------------------------------------------
const buildIORedisStore = (): RedisStore => {
  let client: IORedis;
  try {
    client = new IORedis(REDIS_URL, {
      // Connect explicitly at startup so a bad URL fails the boot, not the first request.
      lazyConnect: true,
      // Fail a command fast instead of queueing it forever while Redis is down.
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      commandTimeout: 3000,
    });
  } catch (err) {
    // REDIS_URL is never logged: it can contain a password.
    process.stderr.write(
      `[REDIS_IOREDIS] Creating the ioredis client from REDIS_URL failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Without a listener ioredis prints every reconnect error as unhandled.
  client.on("error", (err: unknown) => {
    process.stderr.write(
      `[REDIS_IOREDIS_ERROR] ioredis client emitted an error: ${inspect(err, { depth: null })}\n`,
    );
  });

  const store: RedisStore = {
    driverName: "ioredis",

    connect: async () => {
      try {
        await client.connect();
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] connect failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    ping: async () => {
      try {
        const reply = await client.ping();
        return reply;
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] PING failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    get: async (key) => {
      try {
        const value = await client.get(key);
        return value;
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] GET ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    getMany: async (keys) => {
      try {
        const values = await client.mget(...keys);
        return values;
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] MGET ${keys.join(" ")} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    setWithExpiry: async (key, value, seconds) => {
      try {
        await client.set(key, value, "EX", seconds);
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] SET ${key} EX ${seconds} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    setIfNotExistsWithExpiry: async (key, value, seconds) => {
      try {
        const reply = await client.set(key, value, "EX", seconds, "NX");
        return reply === "OK";
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] SET ${key} EX ${seconds} NX failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    getAndDelete: async (key) => {
      try {
        const value = await client.getdel(key);
        return value;
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] GETDEL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    del: async (key) => {
      try {
        await client.del(key);
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] DEL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    ttl: async (key) => {
      try {
        const seconds = await client.ttl(key);
        return seconds;
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] TTL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    incrementInFixedWindow: async (key, windowSeconds) => {
      try {
        const reply = (await client.eval(
          INCREMENT_IN_FIXED_WINDOW_SCRIPT,
          1,
          key,
          String(windowSeconds),
        )) as [number, number];
        return { count: Number(reply[0]), ttlSeconds: Number(reply[1]) };
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] incrementInFixedWindow ${key} (window ${windowSeconds}s) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    incrementWithSlidingExpiry: async (key, expirySeconds) => {
      try {
        const reply = await client.eval(
          INCREMENT_WITH_SLIDING_EXPIRY_SCRIPT,
          1,
          key,
          String(expirySeconds),
        );
        return Number(reply);
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] incrementWithSlidingExpiry ${key} (expiry ${expirySeconds}s) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    quit: async () => {
      try {
        await client.quit();
      } catch (err) {
        process.stderr.write(
          `[REDIS_IOREDIS] QUIT failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },
  };

  return store;
};

// ---------------------------------------------------------------------------
// Upstash REST driver
// ---------------------------------------------------------------------------
const buildUpstashStore = (): RedisStore => {
  let client: UpstashRedis;
  try {
    client = new UpstashRedis({
      url: UPSTASH_REDIS_REST_URL,
      token: UPSTASH_REDIS_REST_TOKEN,
      // Keep values as the exact strings we stored, never JSON.parse them.
      automaticDeserialization: false,
      // Same budget as ioredis' commandTimeout: a hung HTTPS call must fail in 3s
      // (auth limits then answer 503) instead of holding the request open.
      // A fresh signal per command, because a used AbortSignal stays aborted.
      signal: () => AbortSignal.timeout(3000),
      // The SDK default is 5 retries with backoff (~several seconds). One quick retry
      // covers a dropped connection without making users wait.
      retry: {
        retries: 1,
        backoff: () => 100,
      },
    });
  } catch (err) {
    process.stderr.write(
      `[REDIS_UPSTASH] Creating the Upstash client failed (url ${UPSTASH_REDIS_REST_URL}): ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  };

  const store: RedisStore = {
    driverName: "upstash",

    // REST has no connection to open. PING at startup proves the URL and token work.
    connect: async () => {
      try {
        await client.ping();
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] startup PING failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    ping: async () => {
      try {
        const reply = await client.ping();
        return reply;
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] PING failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    get: async (key) => {
      try {
        const value = await client.get<string>(key);
        return value;
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] GET ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    getMany: async (keys) => {
      try {
        const values = await client.mget<(string | null)[]>(...keys);
        return values;
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] MGET ${keys.join(" ")} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    setWithExpiry: async (key, value, seconds) => {
      try {
        await client.set(key, value, { ex: seconds });
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] SET ${key} EX ${seconds} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    setIfNotExistsWithExpiry: async (key, value, seconds) => {
      try {
        const reply = await client.set(key, value, { ex: seconds, nx: true });
        return reply === "OK";
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] SET ${key} EX ${seconds} NX failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    getAndDelete: async (key) => {
      try {
        const value = await client.getdel<string>(key);
        return value;
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] GETDEL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    del: async (key) => {
      try {
        await client.del(key);
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] DEL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    ttl: async (key) => {
      try {
        const seconds = await client.ttl(key);
        return seconds;
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] TTL ${key} failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    incrementInFixedWindow: async (key, windowSeconds) => {
      try {
        const reply = (await client.eval(
          INCREMENT_IN_FIXED_WINDOW_SCRIPT,
          [key],
          [String(windowSeconds)],
        )) as [number, number];
        return { count: Number(reply[0]), ttlSeconds: Number(reply[1]) };
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] incrementInFixedWindow ${key} (window ${windowSeconds}s) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    incrementWithSlidingExpiry: async (key, expirySeconds) => {
      try {
        const reply = await client.eval(
          INCREMENT_WITH_SLIDING_EXPIRY_SCRIPT,
          [key],
          [String(expirySeconds)],
        );
        return Number(reply);
      } catch (err) {
        process.stderr.write(
          `[REDIS_UPSTASH] incrementWithSlidingExpiry ${key} (expiry ${expirySeconds}s) failed: ${inspect(err, { depth: null })}\n`,
        );
        throw err;
      }
    },

    // REST has no connection to close.
    quit: async () => {
      return;
    },
  };

  return store;
};

let selectedStore: RedisStore;
if (REDIS_DRIVER === "upstash") {
  selectedStore = buildUpstashStore();
} else {
  selectedStore = buildIORedisStore();
}

export const redis: RedisStore = selectedStore;
