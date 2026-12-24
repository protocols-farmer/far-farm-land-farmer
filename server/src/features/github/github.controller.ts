// src/features/github/github.controller.ts
//
// HTTP layer of the GitHub cards.
//   GET /github/card?url=https://github.com/owner/repo   repository card
//   GET /github/card?url=https://github.com/owner        profile card
//
// Public (no login): project pages are public. Order of work:
//   1. the link is checked and reduced to owner (+ repo),
//   2. the Redis cache answers when it can (10 min for cards, 5 min for "not found"),
//   3. only cache misses count against the per-IP GITHUB_CARD limit (it guards the
//      server's GitHub budget: 5000 requests an hour for the whole site); like the other
//      limits it fails CLOSED (503) when Redis is down,
//   4. GitHub is asked. "GitHub unavailable" is never cached, so it heals by itself.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  GITHUB_CARDS_ENABLED,
  GITHUB_CARD_LIMIT_PER_IP,
  GITHUB_CARD_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { githubCardQuerySchema } from "./github.schema.ts";
import { getProfileCard, getRepoCard } from "./github.service.ts";
import {
  GITHUB_CARD_CACHE_SECONDS,
  GITHUB_NOT_FOUND_CACHE_SECONDS,
} from "./github.types.ts";
import type { CachedGitHubCard, GitHubCardResult } from "./github.types.ts";

// ===========================================================================
// GET /github/card?url=...
// ===========================================================================
export const getGitHubCardController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!GITHUB_CARDS_ENABLED) {
    res.status(503).json({
      error: {
        code: "GITHUB_NOT_CONFIGURED",
        message: "GitHub cards aren't set up on this server yet.",
      },
    });
    return;
  }

  const parsedQuery = githubCardQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "INVALID_GITHUB_LINK",
        message: parsedQuery.error.issues[0]?.message ?? "That doesn't look like a GitHub link.",
        details: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const target = parsedQuery.data.url;

  // GitHub names are case-insensitive: one cache entry per repository or account.
  let cacheKey = `${REDIS_KEY_PREFIX}cache:github-card:profile:${target.owner.toLowerCase()}`;
  let targetLabel = target.owner;
  if (target.kind === "repo") {
    cacheKey = `${REDIS_KEY_PREFIX}cache:github-card:repo:${target.owner.toLowerCase()}/${target.repo.toLowerCase()}`;
    targetLabel = `${target.owner}/${target.repo}`;
  }

  // ---- 1. Cache (optional: if Redis can't be read, GitHub is asked instead) ----
  let cachedRaw: string | null = null;
  try {
    cachedRaw = await redis.get(cacheKey);
  } catch (err) {
    process.stderr.write(
      `[GITHUB_CARD] Reading the cache ${cacheKey} failed, asking GitHub instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (cachedRaw !== null) {
    let cached: CachedGitHubCard | null = null;
    try {
      cached = JSON.parse(cachedRaw) as CachedGitHubCard;
    } catch (err) {
      process.stderr.write(
        `[GITHUB_CARD] Unreadable cache entry ${cacheKey}, asking GitHub instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    if (cached !== null && cached.outcome === "found") {
      res.setHeader("Cache-Control", "public, max-age=300");
      res.status(200).json({ card: cached.card });
      return;
    }
    if (cached !== null && cached.outcome === "not_found") {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).json({
        error: {
          code: "GITHUB_NOT_FOUND",
          message: "We couldn't find this on GitHub. It may be private, renamed or deleted.",
        },
      });
      return;
    }
  }

  // ---- 2. Rate limit (only lookups that reach GitHub count) ----
  let ipLimit;
  try {
    ipLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:github-card:ip:${req.rateLimitIp}`,
      GITHUB_CARD_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[GITHUB_CARD] GitHub card rate limit unavailable for ip ${req.rateLimitIp} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (ipLimit.count > GITHUB_CARD_LIMIT_PER_IP) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", String(ipLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many GitHub lookups in a short time. Please try again later.",
        retryAfterSeconds: ipLimit.ttlSeconds,
      },
    });
    return;
  }

  // ---- 3. GitHub ----
  let result: GitHubCardResult;
  try {
    if (target.kind === "repo") {
      result = await getRepoCard(target.owner, target.repo);
    } else {
      result = await getProfileCard(target.owner);
    }
  } catch (err) {
    process.stderr.write(
      `[GITHUB_CARD] Building the GitHub card for ${targetLabel} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the GitHub details. Please try again." },
    });
    return;
  }

  if (result.outcome === "github_unavailable") {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({
      error: {
        code: "GITHUB_UNAVAILABLE",
        message: "GitHub details are unavailable right now. Please try again later.",
      },
    });
    return;
  }

  // ---- 4. Remember the answer (a cache that can't be written only costs speed) ----
  let toCache: CachedGitHubCard = { outcome: "not_found" };
  let cacheSeconds = GITHUB_NOT_FOUND_CACHE_SECONDS;
  if (result.outcome === "found") {
    toCache = { outcome: "found", card: result.card };
    cacheSeconds = GITHUB_CARD_CACHE_SECONDS;
  }
  try {
    await redis.setWithExpiry(cacheKey, JSON.stringify(toCache), cacheSeconds);
  } catch (err) {
    process.stderr.write(
      `[GITHUB_CARD] Writing the cache ${cacheKey} failed, the next visit asks GitHub again (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (result.outcome === "not_found") {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).json({
      error: {
        code: "GITHUB_NOT_FOUND",
        message: "We couldn't find this on GitHub. It may be private, renamed or deleted.",
      },
    });
    return;
  }

  res.setHeader("Cache-Control", "public, max-age=300");
  res.status(200).json({ card: result.card });
};
