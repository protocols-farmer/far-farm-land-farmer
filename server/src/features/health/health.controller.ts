// src/features/health/health.controller.ts
//
// Two checks, on purpose:
//   GET /api/v1/health        liveness: "is this Node process up?" No dependencies.
//                             Point Render's health check here, so a short Postgres or
//                             Redis blip does not make Render restart healthy instances.
//   GET /api/v1/health/ready  readiness: "can this instance serve real traffic?"
//                             Pings Postgres and Redis, 503 if either is down.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";

export const getLiveness = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
  });
};

export const getReadiness = async (
  req: Request,
  res: Response,
): Promise<void> => {
  let postgresStatus = "ok";
  let redisStatus = "ok";

  try {
    await pool.query("SELECT 1 AS ok");
  } catch (err) {
    postgresStatus = "down";
    process.stderr.write(
      `[HEALTH_READY] Postgres check failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  try {
    await redis.ping();
  } catch (err) {
    redisStatus = "down";
    process.stderr.write(
      `[HEALTH_READY] Redis check failed (requestId=${req.requestId}, driver=${redis.driverName}): ${inspect(err, { depth: null })}\n`,
    );
  }

  let statusCode = 200;
  let overall = "ok";
  if (postgresStatus !== "ok" || redisStatus !== "ok") {
    statusCode = 503;
    overall = "degraded";
  }

  res.status(statusCode).json({
    status: overall,
    postgres: postgresStatus,
    redis: redisStatus,
  });
};
