// src/features/auth/auth.turnstile.service.ts
//
// Server-side verification for Cloudflare Turnstile bot protection on public
// unauthenticated auth forms (registration and password reset).
//
// When TURNSTILE_SECRET_KEY is empty (local dev / automated tests), verification
// returns { outcome: "skipped" } so forms work without external calls. When set,
// verification fails closed: missing/invalid tokens return a typed failure outcome,
// and network/HTTP errors throw so the controller answers 503.
//
// Expected outcomes are RETURNED; only unexpected failures are THROWN.
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { TURNSTILE_ENABLED, TURNSTILE_SECRET_KEY } from "../../config/env.ts";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 8_000;
const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

export type TurnstileVerifyResult =
  | { outcome: "skipped" }
  | { outcome: "passed" }
  | { outcome: "missing_token" }
  | { outcome: "failed"; errorCodes: string[] };

type SiteverifyResponse = {
  success?: unknown;
  action?: unknown;
  "error-codes"?: unknown;
};

export const verifyTurnstileToken = async (
  token: string | undefined,
  remoteIp: string | null,
  expectedAction?: string,
): Promise<TurnstileVerifyResult> => {
  if (!TURNSTILE_ENABLED) {
    return { outcome: "skipped" };
  }

  const trimmed = token?.trim() ?? "";
  if (trimmed === "" || trimmed.length > TURNSTILE_TOKEN_MAX_LENGTH) {
    return { outcome: "missing_token" };
  }

  let idempotencyKey = "";
  try {
    idempotencyKey = randomUUID();
  } catch (err) {
    process.stderr.write(
      `[AUTH_TURNSTILE] Generating Turnstile idempotency key failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const form = new URLSearchParams();
  form.set("secret", TURNSTILE_SECRET_KEY);
  form.set("response", trimmed);
  form.set("idempotency_key", idempotencyKey);
  if (remoteIp !== null && remoteIp.trim() !== "") {
    form.set("remoteip", remoteIp.trim());
  }

  let response: Response;
  try {
    response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(TURNSTILE_SECRET_KEY, "[REDACTED]");
    process.stderr.write(`[AUTH_TURNSTILE] Calling Cloudflare Turnstile siteverify failed: ${detail}\n`);
    throw err;
  }

  if (!response.ok) {
    const httpErr = new Error(`Cloudflare Turnstile siteverify returned HTTP ${response.status}`);
    process.stderr.write(
      `[AUTH_TURNSTILE] Cloudflare Turnstile siteverify returned an error status: ${inspect(httpErr, { depth: null })}\n`,
    );
    throw httpErr;
  }

  let data: SiteverifyResponse;
  try {
    data = (await response.json()) as SiteverifyResponse;
  } catch (err) {
    const detail = inspect(err, { depth: null }).replaceAll(TURNSTILE_SECRET_KEY, "[REDACTED]");
    process.stderr.write(`[AUTH_TURNSTILE] Parsing Cloudflare Turnstile siteverify JSON failed: ${detail}\n`);
    throw err;
  }
  const rawCodes = Array.isArray(data["error-codes"]) ? data["error-codes"] : [];
  const errorCodes = rawCodes.filter((code): code is string => typeof code === "string");

  if (data.success !== true) {
    return { outcome: "failed", errorCodes };
  }

  // Real widgets bind the token to the configured action ("register", "forgot-password");
  // Cloudflare's dummy test keys omit `action`, so only fail when an action is present
  // and does not match.
  if (
    expectedAction !== undefined &&
    typeof data.action === "string" &&
    data.action !== "" &&
    data.action !== expectedAction
  ) {
    return { outcome: "failed", errorCodes: ["action-mismatch"] };
  }

  return { outcome: "passed" };
};
