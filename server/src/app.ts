// src/app.ts
//
// Builds the Express app: security headers, CORS, body parsing, global rate limit,
// feature routes, 404 and the single final error handler. No listening here,
// that is server.ts, so the app stays importable by tests.
import express from "express";
import type { Express, Request, Response, NextFunction } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { isIPv4, isIPv6 } from "node:net";
import {
  ALLOWED_ORIGINS,
  TRUST_PROXY_HOPS,
  REDIS_KEY_PREFIX,
  GLOBAL_LIMIT_PER_IP,
  GLOBAL_LIMIT_WINDOW_SECONDS,
} from "./config/env.ts";
import { redis } from "./db/redis.ts";
import { healthRouter } from "./features/health/health.routes.ts";
import { apiRouter } from "./features/api.routes.ts";

export const app: Express = express();

// Number of proxies in front of Node. With 1 (Render), req.ip is the address the
// Render proxy saw, not something a client can fake by sending X-Forwarded-For.
// 0 means "trust nobody" and req.ip is the socket address.
app.set("trust proxy", TRUST_PROXY_HOPS);

// Plain JSON API, no ETags needed and we never want a 304 on auth responses.
app.set("etag", false);

// --- 1. Request id and access log -------------------------------------------
app.use((req: Request, res: Response, next: NextFunction) => {
  try {
    req.requestId = randomUUID();
  } catch (err) {
    req.requestId = "unavailable";
    process.stderr.write(
      `[REQUEST_ID] Generating a request id failed for ${req.method} ${req.originalUrl.split("?")[0]}: ${inspect(err, { depth: null })}\n`,
    );
    next(err);
    return;
  }
  res.setHeader("X-Request-Id", req.requestId);
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const logLine = {
      time: new Date().toISOString(),
      requestId: req.requestId,
      method: req.method,
      // originalUrl without the query string, so tokens in a query never reach logs.
      path: req.originalUrl.split("?")[0],
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ip: req.ip,
    };
    process.stdout.write(`${JSON.stringify(logLine)}\n`);
  });

  next();
});

// --- 1b. Rate-limit address -------------------------------------------------------
// One IPv6 customer usually gets a whole /56 or /64 network (billions of addresses),
// so counting each IPv6 address separately would let one person dodge every per-IP
// limit by rotating addresses. IPv6 is therefore grouped by its /56 network (the
// default of express-rate-limit). IPv4 addresses written in IPv6 form
// ("::ffff:1.2.3.4", common on dual-stack servers) are turned back into plain IPv4
// first: otherwise every IPv4 user would share the same "::/56" bucket.
app.use((req: Request, _res: Response, next: NextFunction) => {
  const rawIp = req.ip ?? "";
  let rateLimitIp = rawIp;

  try {
    // Drop an interface zone like "%eth0".
    let address = rawIp;
    const zoneIndex = address.indexOf("%");
    if (zoneIndex !== -1) {
      address = address.slice(0, zoneIndex);
    }

    if (isIPv4(address)) {
      rateLimitIp = address;
    } else if (isIPv6(address)) {
      // Expand "::" so the address has exactly 8 groups of 16 bits.
      let headText = address;
      let tailText = "";
      const doubleColonIndex = address.indexOf("::");
      if (doubleColonIndex !== -1) {
        headText = address.slice(0, doubleColonIndex);
        tailText = address.slice(doubleColonIndex + 2);
      }

      const headParts: string[] = [];
      for (const part of headText.split(":")) {
        if (part !== "") {
          headParts.push(part);
        }
      }
      const tailParts: string[] = [];
      for (const part of tailText.split(":")) {
        if (part !== "") {
          tailParts.push(part);
        }
      }

      // A dotted IPv4 ending ("::ffff:1.2.3.4") stands for the last two groups.
      let embeddedIpv4 = "";
      const lastTail = tailParts[tailParts.length - 1];
      const lastHead = headParts[headParts.length - 1];
      if (lastTail !== undefined && lastTail.includes(".")) {
        embeddedIpv4 = lastTail;
        tailParts.pop();
      } else if (tailText === "" && lastHead !== undefined && lastHead.includes(".")) {
        embeddedIpv4 = lastHead;
        headParts.pop();
      }

      const groups: number[] = [];
      for (const part of headParts) {
        groups.push(parseInt(part, 16));
      }
      let groupsUsedByIpv4 = 0;
      if (embeddedIpv4 !== "") {
        groupsUsedByIpv4 = 2;
      }
      const missingGroups = 8 - headParts.length - tailParts.length - groupsUsedByIpv4;
      for (let k = 0; k < missingGroups; k++) {
        groups.push(0);
      }
      for (const part of tailParts) {
        groups.push(parseInt(part, 16));
      }
      if (embeddedIpv4 !== "") {
        const octets = embeddedIpv4.split(".");
        const octet0 = parseInt(octets[0] ?? "0", 10);
        const octet1 = parseInt(octets[1] ?? "0", 10);
        const octet2 = parseInt(octets[2] ?? "0", 10);
        const octet3 = parseInt(octets[3] ?? "0", 10);
        groups.push(octet0 * 256 + octet1);
        groups.push(octet2 * 256 + octet3);
      }

      const g0 = groups[0] ?? 0;
      const g1 = groups[1] ?? 0;
      const g2 = groups[2] ?? 0;
      const g3 = groups[3] ?? 0;
      const g4 = groups[4] ?? 0;
      const g5 = groups[5] ?? 0;
      const g6 = groups[6] ?? 0;
      const g7 = groups[7] ?? 0;

      const isIpv4Mapped =
        g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;

      if (groups.length === 8 && isIpv4Mapped) {
        rateLimitIp = `${Math.floor(g6 / 256)}.${g6 % 256}.${Math.floor(g7 / 256)}.${g7 % 256}`;
      } else if (groups.length === 8) {
        // /56 = the first 3 groups plus the high byte of the 4th.
        const g3HighByte = Math.floor(g3 / 256) * 256;
        rateLimitIp = `${g0.toString(16)}:${g1.toString(16)}:${g2.toString(16)}:${g3HighByte.toString(16)}::/56`;
      } else {
        process.stderr.write(
          `[RATE_LIMIT_IP] Could not expand IPv6 address ${JSON.stringify(rawIp)} (requestId=${req.requestId}), counting it as is.\n`,
        );
      }
    }
  } catch (err) {
    process.stderr.write(
      `[RATE_LIMIT_IP] Normalising the address ${JSON.stringify(rawIp)} failed (requestId=${req.requestId}), counting it as is: ${inspect(err, { depth: null })}\n`,
    );
    rateLimitIp = rawIp;
  }

  if (rateLimitIp === "") {
    rateLimitIp = "unknown";
  }
  req.rateLimitIp = rateLimitIp;
  next();
});

// --- 2. Security headers ------------------------------------------------------
// helmet's defaults: CSP, HSTS, nosniff, frameguard, no X-Powered-By, etc.
app.use(helmet());

// --- 3. CORS ----------------------------------------------------------------------
// Only our own frontends may call the API with cookies.
app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type"],
    exposedHeaders: ["X-Learn-Audio-Provider", "X-Learn-Audio-Model", "X-Learn-Audio-Voice"],
    maxAge: 600,
  }),
);

// --- 4. Origin check (CSRF defence for cookie auth) --------------------------------
// Browsers always send Origin on cross-site POST/PATCH/PUT/DELETE. If it is there and
// not one of ours, refuse. Requests without Origin (curl, server to server) carry no
// browser cookies by accident, so they are allowed through.
app.use((req: Request, res: Response, next: NextFunction) => {
  const method = req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (origin === undefined) {
    next();
    return;
  }

  if (!ALLOWED_ORIGINS.includes(origin)) {
    process.stderr.write(
      `[ORIGIN_CHECK] Blocked ${method} ${req.originalUrl.split("?")[0]} from origin ${JSON.stringify(origin)} (requestId=${req.requestId}, ip=${req.ip})\n`,
    );
    res.status(403).json({
      error: {
        code: "ORIGIN_NOT_ALLOWED",
        message: "This request was blocked for your security.",
      },
    });
    return;
  }

  next();
});

// --- 5. Body and cookies ----------------------------------------------------------
// Only application/json bodies are parsed; anything else leaves req.body undefined and
// fails the zod check in the controller. 100kb is plenty for auth payloads.
// The Resend webhook is signed over its exact bytes: keep them raw (express.json then
// skips it, the body is already read).
app.use("/api/v1/email/webhooks/resend", express.raw({ type: "*/*", limit: "256kb" }));
// Learn notes & editable copies support up to 300k HTML chars (~1 MB JSON payload).
app.use("/api/v1/learn", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

// --- 6. Health (before the rate limit so Render's checks are never throttled) ------
app.use("/api/v1/health", healthRouter);

// --- 7. Global per-IP rate limit ----------------------------------------------------
// A loose ceiling against floods. Feature routes add their own stricter, per-account
// limits. If Redis is down this one fails OPEN (logs and lets the request through)
// because blocking the whole site is worse than a short unthrottled window; the
// security-critical limits inside auth fail CLOSED instead.
app.use(async (req: Request, res: Response, next: NextFunction) => {
  const key = `${REDIS_KEY_PREFIX}rl:global:ip:${req.rateLimitIp}`;

  let count = 0;
  let ttlSeconds = 0;
  try {
    const result = await redis.incrementInFixedWindow(
      key,
      GLOBAL_LIMIT_WINDOW_SECONDS,
    );
    count = result.count;
    ttlSeconds = result.ttlSeconds;
  } catch (err) {
    process.stderr.write(
      `[GLOBAL_RATE_LIMIT] Redis check failed for ip=${req.ip} (requestId=${req.requestId}), letting the request through: ${inspect(err, { depth: null })}\n`,
    );
    next();
    return;
  }

  if (count > GLOBAL_LIMIT_PER_IP) {
    res.setHeader("Retry-After", String(ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You're going a bit fast. Please wait a moment and try again.",
        retryAfterSeconds: ttlSeconds,
      },
    });
    return;
  }

  next();
});

// --- 8. Feature routes ----------------------------------------------------------------
app.use("/api/v1", apiRouter);

// --- 9. 404 ------------------------------------------------------------------------------
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "We couldn't find what you were looking for.",
    },
  });
});

// --- 10. Final error handler -----------------------------------------------------------
// Catches anything passed to next(err) or thrown/rejected inside a route (Express 5
// forwards rejected promises here). Logs the whole error, answers with a friendly body.
// Express recognises an error handler by its 4 parameters, so _next must stay.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  process.stderr.write(
    `[EXPRESS_ERROR] Unhandled error on ${req.method} ${req.originalUrl.split("?")[0]} (requestId=${req.requestId}, ip=${req.ip}): ${inspect(err, { depth: null })}\n`,
  );

  if (res.headersSent) {
    // Too late to send a JSON body; close the connection so the client sees a failure.
    res.end();
    return;
  }

  // body-parser marks its own errors with a "type" field.
  let errorType = "";
  if (typeof err === "object" && err !== null && "type" in err) {
    errorType = String(err.type);
  }

  if (errorType === "entity.parse.failed") {
    res.status(400).json({
      error: {
        code: "INVALID_JSON",
        message: "We couldn't read that request. Please try again.",
      },
    });
    return;
  }

  if (errorType === "entity.too.large") {
    res.status(413).json({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "That request is too large.",
      },
    });
    return;
  }

  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "Something went wrong on our side. Please try again.",
      requestId: req.requestId,
    },
  });
});
