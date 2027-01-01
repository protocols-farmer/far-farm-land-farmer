export const PORT = parseInt(process.env["PORT"]?.trim() || "", 10);
export const HOST = process.env["HOST"]?.trim() || "";
export const NODE_ENV = process.env["NODE_ENV"]?.trim() || "";
export const IS_PRODUCTION = NODE_ENV === "production";

export const CLIENT_URL = process.env["CLIENT_URL"]?.trim() || "";
export const API_PUBLIC_URL = process.env["API_PUBLIC_URL"]?.trim() || "";

const allowedOriginsRaw = process.env["ALLOWED_ORIGINS"]?.trim() || "";
export const ALLOWED_ORIGINS: string[] = [];
for (const part of allowedOriginsRaw.split(",")) {
  const origin = part.trim();
  if (origin !== "") {
    ALLOWED_ORIGINS.push(origin);
  }
}

export const TRUST_PROXY_HOPS = parseInt(
  process.env["TRUST_PROXY_HOPS"]?.trim() || "",
  10,
);

const cookieSameSiteRaw = process.env["COOKIE_SAME_SITE"]?.trim() || "";
let cookieSameSite: "strict" | "lax" | "none" = "lax";
if (cookieSameSiteRaw === "Strict") {
  cookieSameSite = "strict";
}
if (cookieSameSiteRaw === "None") {
  cookieSameSite = "none";
}
export const COOKIE_SAME_SITE = cookieSameSite;

export const DATABASE_URL = process.env["DATABASE_URL"]?.trim() || "";
export const PG_POOL_MAX = parseInt(process.env["PG_POOL_MAX"]?.trim() || "", 10);
export const PG_POOL_IDLE_TIMEOUT_MS = parseInt(
  process.env["PG_POOL_IDLE_TIMEOUT_MS"]?.trim() || "",
  10,
);
export const PG_CONNECTION_TIMEOUT_MS = parseInt(
  process.env["PG_CONNECTION_TIMEOUT_MS"]?.trim() || "",
  10,
);
export const PG_STATEMENT_TIMEOUT_MS = parseInt(
  process.env["PG_STATEMENT_TIMEOUT_MS"]?.trim() || "",
  10,
);

// NODE_ENV decides what differs between local and production:
//   Redis: development / test -> local Redis (REDIS_URL), production -> Upstash
//   Email: production -> Resend
//          development -> Mailpit, a mail catcher on this computer (MAILPIT_SMTP_*):
//          every email lands in its inbox (http://localhost:8025), whatever the
//          address, and nothing leaves the machine
//          test -> printed to the terminal: automated tests read the codes from the
//          log and use made-up @example.com addresses that must never be mailed
let redisDriver: "ioredis" | "upstash" = "ioredis";
if (IS_PRODUCTION) {
  redisDriver = "upstash";
}
export const REDIS_DRIVER = redisDriver;
export const REDIS_URL = process.env["REDIS_URL"]?.trim() || "";
export const UPSTASH_REDIS_REST_URL =
  process.env["UPSTASH_REDIS_REST_URL"]?.trim() || "";
export const UPSTASH_REDIS_REST_TOKEN =
  process.env["UPSTASH_REDIS_REST_TOKEN"]?.trim() || "";
export const REDIS_KEY_PREFIX = process.env["REDIS_KEY_PREFIX"]?.trim() || "";
// Live chat needs a real Redis connection (publish/subscribe between server copies,
// and who is online). Upstash's REST API can't subscribe, so production uses
// Upstash's own Redis address (rediss://...) for chat; development and test use the
// local Redis at REDIS_URL.
export const UPSTASH_REDIS_URL = process.env["UPSTASH_REDIS_URL"]?.trim() || "";
export const CHAT_REDIS_URL = IS_PRODUCTION ? UPSTASH_REDIS_URL : REDIS_URL;

let emailDriver: "console" | "mailpit" | "resend" = "resend";
if (NODE_ENV === "test") {
  emailDriver = "console";
}
if (NODE_ENV === "development") {
  emailDriver = "mailpit";
}
export const EMAIL_DRIVER = emailDriver;
export const RESEND_API_KEY = process.env["RESEND_API_KEY"]?.trim() || "";
export const MAILPIT_SMTP_HOST = process.env["MAILPIT_SMTP_HOST"]?.trim() || "";
export const MAILPIT_SMTP_PORT = parseInt(
  process.env["MAILPIT_SMTP_PORT"]?.trim() || "",
  10,
);
export const EMAIL_FROM = process.env["EMAIL_FROM"]?.trim() || "";

export const ACCESS_TOKEN_SECRET =
  process.env["ACCESS_TOKEN_SECRET"]?.trim() || "";
export const ACCESS_TOKEN_TTL_MINUTES = parseInt(
  process.env["ACCESS_TOKEN_TTL_MINUTES"]?.trim() || "",
  10,
);
export const REFRESH_TOKEN_TTL_DAYS = parseInt(
  process.env["REFRESH_TOKEN_TTL_DAYS"]?.trim() || "",
  10,
);
export const REFRESH_SESSION_MAX_DAYS = parseInt(
  process.env["REFRESH_SESSION_MAX_DAYS"]?.trim() || "",
  10,
);
export const REFRESH_REUSE_GRACE_SECONDS = parseInt(
  process.env["REFRESH_REUSE_GRACE_SECONDS"]?.trim() || "",
  10,
);
export const OTP_HMAC_SECRET = process.env["OTP_HMAC_SECRET"]?.trim() || "";
export const PWNED_PASSWORDS_CHECK =
  process.env["PWNED_PASSWORDS_CHECK"]?.trim() || "";
export const PWNED_PASSWORDS_CHECK_ENABLED = PWNED_PASSWORDS_CHECK === "on";

export const EMAIL_VERIFICATION_CODE_TTL_MINUTES = parseInt(
  process.env["EMAIL_VERIFICATION_CODE_TTL_MINUTES"]?.trim() || "",
  10,
);
export const EMAIL_VERIFICATION_MAX_ATTEMPTS = parseInt(
  process.env["EMAIL_VERIFICATION_MAX_ATTEMPTS"]?.trim() || "",
  10,
);
export const PASSWORD_RESET_TOKEN_TTL_MINUTES = parseInt(
  process.env["PASSWORD_RESET_TOKEN_TTL_MINUTES"]?.trim() || "",
  10,
);

const emailSendCooldownLadderRaw =
  process.env["EMAIL_SEND_COOLDOWN_LADDER_SECONDS"]?.trim() || "";
export const EMAIL_SEND_COOLDOWN_LADDER_SECONDS: number[] = [];
for (const part of emailSendCooldownLadderRaw.split(",")) {
  if (part.trim() !== "") {
    EMAIL_SEND_COOLDOWN_LADDER_SECONDS.push(parseInt(part.trim(), 10));
  }
}
export const EMAIL_SEND_COOLDOWN_RESET_HOURS = parseInt(
  process.env["EMAIL_SEND_COOLDOWN_RESET_HOURS"]?.trim() || "",
  10,
);

export const LOGIN_FAILURES_BEFORE_LOCK = parseInt(
  process.env["LOGIN_FAILURES_BEFORE_LOCK"]?.trim() || "",
  10,
);
export const LOGIN_FAILURE_WINDOW_MINUTES = parseInt(
  process.env["LOGIN_FAILURE_WINDOW_MINUTES"]?.trim() || "",
  10,
);
const loginLockoutLadderRaw =
  process.env["LOGIN_LOCKOUT_LADDER_SECONDS"]?.trim() || "";
export const LOGIN_LOCKOUT_LADDER_SECONDS: number[] = [];
for (const part of loginLockoutLadderRaw.split(",")) {
  if (part.trim() !== "") {
    LOGIN_LOCKOUT_LADDER_SECONDS.push(parseInt(part.trim(), 10));
  }
}
export const LOGIN_LOCKOUT_RESET_HOURS = parseInt(
  process.env["LOGIN_LOCKOUT_RESET_HOURS"]?.trim() || "",
  10,
);
export const LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK = parseInt(
  process.env["LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK"]?.trim() || "",
  10,
);
export const LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES = parseInt(
  process.env["LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES"]?.trim() || "",
  10,
);
export const LOGIN_ACCOUNT_LOCK_SECONDS = parseInt(
  process.env["LOGIN_ACCOUNT_LOCK_SECONDS"]?.trim() || "",
  10,
);

export const GLOBAL_LIMIT_PER_IP = parseInt(
  process.env["GLOBAL_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const GLOBAL_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["GLOBAL_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const REGISTER_LIMIT_PER_EMAIL = parseInt(
  process.env["REGISTER_LIMIT_PER_EMAIL"]?.trim() || "",
  10,
);
export const REGISTER_LIMIT_PER_IP = parseInt(
  process.env["REGISTER_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const REGISTER_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["REGISTER_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const LOGIN_LIMIT_PER_ACCOUNT = parseInt(
  process.env["LOGIN_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const LOGIN_LIMIT_PER_IP = parseInt(
  process.env["LOGIN_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const LOGIN_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["LOGIN_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const VERIFY_EMAIL_LIMIT_PER_ACCOUNT = parseInt(
  process.env["VERIFY_EMAIL_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const VERIFY_EMAIL_LIMIT_PER_IP = parseInt(
  process.env["VERIFY_EMAIL_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const VERIFY_EMAIL_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["VERIFY_EMAIL_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const EMAIL_SEND_LIMIT_PER_IP = parseInt(
  process.env["EMAIL_SEND_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const EMAIL_SEND_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["EMAIL_SEND_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const RESET_PASSWORD_LIMIT_PER_IP = parseInt(
  process.env["RESET_PASSWORD_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const RESET_PASSWORD_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["RESET_PASSWORD_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const REFRESH_LIMIT_PER_ACCOUNT = parseInt(
  process.env["REFRESH_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const REFRESH_LIMIT_PER_IP = parseInt(
  process.env["REFRESH_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const REFRESH_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["REFRESH_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const OAUTH_LIMIT_PER_IP = parseInt(
  process.env["OAUTH_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const OAUTH_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["OAUTH_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const PROFILE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["PROFILE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const PROFILE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["PROFILE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Email topics, outbox and digests (src/features/email).
export const EMAIL_UNSUBSCRIBE_SECRET =
  process.env["EMAIL_UNSUBSCRIBE_SECRET"]?.trim() || "";
// Resend's signing secret for its webhook (whsec_...), from the Resend dashboard.
export const RESEND_WEBHOOK_SECRET =
  process.env["RESEND_WEBHOOK_SECRET"]?.trim() || "";
export const EMAIL_OUTBOX_INTERVAL_SECONDS = parseInt(
  process.env["EMAIL_OUTBOX_INTERVAL_SECONDS"]?.trim() || "",
  10,
);
export const EMAIL_OUTBOX_BATCH_SIZE = parseInt(
  process.env["EMAIL_OUTBOX_BATCH_SIZE"]?.trim() || "",
  10,
);
export const EMAIL_OUTBOX_MAX_ATTEMPTS = parseInt(
  process.env["EMAIL_OUTBOX_MAX_ATTEMPTS"]?.trim() || "",
  10,
);
export const EMAIL_OUTBOX_RETENTION_DAYS = parseInt(
  process.env["EMAIL_OUTBOX_RETENTION_DAYS"]?.trim() || "",
  10,
);
export const EMAIL_DIGEST_HOUR_UTC = parseInt(
  process.env["EMAIL_DIGEST_HOUR_UTC"]?.trim() || "",
  10,
);
export const UNSUBSCRIBE_LIMIT_PER_IP = parseInt(
  process.env["UNSUBSCRIBE_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const UNSUBSCRIBE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["UNSUBSCRIBE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT = parseInt(
  process.env["EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const RESEND_WEBHOOK_LIMIT_PER_IP = parseInt(
  process.env["RESEND_WEBHOOK_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);

export const THEME_LIMIT_PER_ACCOUNT = parseInt(
  process.env["THEME_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const THEME_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["THEME_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const FOLLOW_LIMIT_PER_ACCOUNT = parseInt(
  process.env["FOLLOW_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const FOLLOW_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["FOLLOW_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Chat, per account: messages (and edits, reactions, commands), new rooms, file
// uploads, reports and friend requests.
export const CHAT_MESSAGE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CHAT_MESSAGE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CHAT_MESSAGE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CHAT_MESSAGE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const CHAT_UPLOAD_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CHAT_UPLOAD_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CHAT_UPLOAD_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CHAT_UPLOAD_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const CHAT_REPORT_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CHAT_REPORT_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CHAT_REPORT_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CHAT_REPORT_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const FRIEND_REQUEST_LIMIT_PER_ACCOUNT = parseInt(
  process.env["FRIEND_REQUEST_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const FRIEND_REQUEST_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["FRIEND_REQUEST_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const POST_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["POST_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const POST_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["POST_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const POST_REACTION_LIMIT_PER_ACCOUNT = parseInt(
  process.env["POST_REACTION_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const POST_REACTION_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["POST_REACTION_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const POST_PART_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["POST_PART_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const POST_PART_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["POST_PART_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT = parseInt(
  process.env["OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const UPDATE_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["UPDATE_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const UPDATE_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["UPDATE_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Reports on posts, comments and profiles, per reporting account.
export const CONTENT_REPORT_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CONTENT_REPORT_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CONTENT_REPORT_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CONTENT_REPORT_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Bug and security reports (/report-issue), per reporting account.
export const ISSUE_REPORT_LIMIT_PER_ACCOUNT = parseInt(
  process.env["ISSUE_REPORT_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const ISSUE_REPORT_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["ISSUE_REPORT_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Suspension/ban appeal status checks and submissions (/appeals), per IP.
export const APPEAL_LIMIT_PER_IP = parseInt(
  process.env["APPEAL_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const APPEAL_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["APPEAL_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Admin actions (suspend, ban, remove, restore, role change...), per admin account.
// Generous for real moderation work; it stops a stolen admin session from doing mass
// damage quickly.
export const ADMIN_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["ADMIN_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const ADMIN_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["ADMIN_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const COMMENT_WRITE_LIMIT_PER_ACCOUNT = parseInt(
  process.env["COMMENT_WRITE_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const COMMENT_WRITE_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["COMMENT_WRITE_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);

export const CLOUDINARY_CLOUD_NAME =
  process.env["CLOUDINARY_CLOUD_NAME"]?.trim() || "";
export const CLOUDINARY_API_KEY =
  process.env["CLOUDINARY_API_KEY"]?.trim() || "";
export const CLOUDINARY_API_SECRET =
  process.env["CLOUDINARY_API_SECRET"]?.trim() || "";
const cloudinaryBaseFolder = process.env["CLOUDINARY_FOLDER"]?.trim() || "";
// Single source of truth is NODE_ENV: production writes to <CLOUDINARY_FOLDER> (e.g.
// "far-farm-land"), development writes to "<CLOUDINARY_FOLDER>-dev", and test writes
// to "<CLOUDINARY_FOLDER>-test" so local/E2E uploads never mix with live user files.
let resolvedCloudinaryFolder = cloudinaryBaseFolder;
if (cloudinaryBaseFolder !== "") {
  if (NODE_ENV === "development" && !cloudinaryBaseFolder.endsWith("-dev")) {
    resolvedCloudinaryFolder = `${cloudinaryBaseFolder}-dev`;
  } else if (NODE_ENV === "test" && !cloudinaryBaseFolder.endsWith("-test")) {
    resolvedCloudinaryFolder = `${cloudinaryBaseFolder}-test`;
  }
}
export const CLOUDINARY_FOLDER = resolvedCloudinaryFolder;
export const CLOUDINARY_ENABLED =
  CLOUDINARY_CLOUD_NAME !== "" &&
  CLOUDINARY_API_KEY !== "" &&
  CLOUDINARY_API_SECRET !== "";

// Cloudflare TURN (chat calls): the relay used only when two people can't connect
// directly. The key stays here; browsers get short-lived passwords per call. Empty
// outside production = calls use Cloudflare's free STUN only (enough on most networks).
export const TURN_KEY_ID = process.env["TURN_KEY_ID"]?.trim() || "";
export const TURN_KEY_API_TOKEN = process.env["TURN_KEY_API_TOKEN"]?.trim() || "";
export const TURN_ENABLED = TURN_KEY_ID !== "" && TURN_KEY_API_TOKEN !== "";
export const CALL_LIMIT_PER_ACCOUNT = parseInt(
  process.env["CALL_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const CALL_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["CALL_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);

// Learn: how many files one account may upload to its library per window.
export const LEARN_UPLOAD_LIMIT_PER_ACCOUNT = parseInt(
  process.env["LEARN_UPLOAD_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const LEARN_UPLOAD_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["LEARN_UPLOAD_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
// Learn's AI: saving/verifying a member's own Gemini or Claude key, per account.
export const LEARN_AI_KEY_LIMIT_PER_ACCOUNT = parseInt(
  process.env["LEARN_AI_KEY_LIMIT_PER_ACCOUNT"]?.trim() || "",
  10,
);
export const LEARN_AI_KEY_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["LEARN_AI_KEY_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);

// Learn's AI runs on each member's own Gemini / Claude key (the app has none). Saved
// keys are encrypted with this secret (32 bytes, base64): changing it makes every saved
// key unreadable, and members must add them again. Under NODE_ENV=test a built-in test
// AI answers instead of the real ones (no network), like emails are printed.
export const LEARN_AI_KEY_SECRET = process.env["LEARN_AI_KEY_SECRET"]?.trim() || "";
export const LEARN_AI_TEST_MODE = NODE_ENV === "test";

export const GOOGLE_CLIENT_ID = process.env["GOOGLE_CLIENT_ID"]?.trim() || "";
export const GOOGLE_CLIENT_SECRET =
  process.env["GOOGLE_CLIENT_SECRET"]?.trim() || "";
export const GITHUB_CLIENT_ID = process.env["GITHUB_CLIENT_ID"]?.trim() || "";
export const GITHUB_CLIENT_SECRET =
  process.env["GITHUB_CLIENT_SECRET"]?.trim() || "";
// GitHub cards on project pages (repository stats, languages, latest commits).
// A fine-grained token with "Public repositories" access and NO permissions: it can only
// read what is already public. Empty = the cards answer 503 (GitHub's GraphQL API, which
// gives the language colours, needs a token).
export const GITHUB_TOKEN = process.env["GITHUB_TOKEN"]?.trim() || "";
export const GITHUB_CARDS_ENABLED = GITHUB_TOKEN !== "";
export const GITHUB_CARD_LIMIT_PER_IP = parseInt(
  process.env["GITHUB_CARD_LIMIT_PER_IP"]?.trim() || "",
  10,
);
export const GITHUB_CARD_LIMIT_WINDOW_SECONDS = parseInt(
  process.env["GITHUB_CARD_LIMIT_WINDOW_SECONDS"]?.trim() || "",
  10,
);
export const GOOGLE_ENABLED =
  GOOGLE_CLIENT_ID !== "" && GOOGLE_CLIENT_SECRET !== "";
export const GITHUB_ENABLED =
  GITHUB_CLIENT_ID !== "" && GITHUB_CLIENT_SECRET !== "";

// Cloudflare Turnstile (bot check on public auth forms: register, forgot-password).
// Leave empty in local dev / automated tests to skip verification; set to enforce
// server-side siteverify on every request (fails closed on missing/invalid tokens
// or Cloudflare outage).
export const TURNSTILE_SECRET_KEY =
  process.env["TURNSTILE_SECRET_KEY"]?.trim() || "";
export const TURNSTILE_ENABLED = TURNSTILE_SECRET_KEY !== "";

const missingVariables: string[] = [];

if (Number.isNaN(PORT) || PORT < 1 || PORT > 65535) {
  missingVariables.push("PORT (a port number, 1-65535)");
}
if (HOST === "") {
  missingVariables.push("HOST");
}
if (
  NODE_ENV !== "development" &&
  NODE_ENV !== "production" &&
  NODE_ENV !== "test"
) {
  missingVariables.push(
    'NODE_ENV (exactly "development", "production" or "test")',
  );
}

if (
  (!CLIENT_URL.startsWith("http://") && !CLIENT_URL.startsWith("https://")) ||
  CLIENT_URL.endsWith("/")
) {
  missingVariables.push(
    "CLIENT_URL (a full URL starting with http(s)://, without a trailing slash)",
  );
}
if (
  (!API_PUBLIC_URL.startsWith("http://") &&
    !API_PUBLIC_URL.startsWith("https://")) ||
  API_PUBLIC_URL.endsWith("/")
) {
  missingVariables.push(
    "API_PUBLIC_URL (a full URL starting with http(s)://, without a trailing slash)",
  );
}

if (ALLOWED_ORIGINS.length === 0) {
  missingVariables.push("ALLOWED_ORIGINS (comma separated list of origins)");
}
for (const origin of ALLOWED_ORIGINS) {
  if (
    (!origin.startsWith("http://") && !origin.startsWith("https://")) ||
    origin.endsWith("/")
  ) {
    missingVariables.push(
      `ALLOWED_ORIGINS entry "${origin}" (must start with http(s):// and have no trailing slash)`,
    );
  }
}

if (IS_PRODUCTION && !CLIENT_URL.startsWith("https://")) {
  missingVariables.push("CLIENT_URL (must start with https:// in production)");
}
if (IS_PRODUCTION && !API_PUBLIC_URL.startsWith("https://")) {
  missingVariables.push("API_PUBLIC_URL (must start with https:// in production)");
}
for (const origin of ALLOWED_ORIGINS) {
  if (IS_PRODUCTION && !origin.startsWith("https://")) {
    missingVariables.push(
      `ALLOWED_ORIGINS entry "${origin}" (must start with https:// in production)`,
    );
  }
}

if (Number.isNaN(TRUST_PROXY_HOPS) || TRUST_PROXY_HOPS < 0) {
  missingVariables.push("TRUST_PROXY_HOPS (whole number, 0 or more)");
}
if (IS_PRODUCTION && TRUST_PROXY_HOPS === 0) {
  missingVariables.push(
    "TRUST_PROXY_HOPS (must be 1 or more in production: behind Render's proxy, 0 makes every user share the proxy's IP, so one person's rate limit or lockout would block everyone)",
  );
}
if (
  cookieSameSiteRaw !== "Strict" &&
  cookieSameSiteRaw !== "Lax" &&
  cookieSameSiteRaw !== "None"
) {
  missingVariables.push('COOKIE_SAME_SITE (exactly "Strict", "Lax" or "None")');
}

if (DATABASE_URL === "") {
  missingVariables.push("DATABASE_URL");
}
if (Number.isNaN(PG_POOL_MAX) || PG_POOL_MAX < 1) {
  missingVariables.push("PG_POOL_MAX (whole number, 1 or more)");
}
if (Number.isNaN(PG_POOL_IDLE_TIMEOUT_MS) || PG_POOL_IDLE_TIMEOUT_MS < 1) {
  missingVariables.push("PG_POOL_IDLE_TIMEOUT_MS (whole number, 1 or more)");
}
if (Number.isNaN(PG_CONNECTION_TIMEOUT_MS) || PG_CONNECTION_TIMEOUT_MS < 1) {
  missingVariables.push("PG_CONNECTION_TIMEOUT_MS (whole number, 1 or more)");
}
if (Number.isNaN(PG_STATEMENT_TIMEOUT_MS) || PG_STATEMENT_TIMEOUT_MS < 1) {
  missingVariables.push("PG_STATEMENT_TIMEOUT_MS (whole number, 1 or more)");
}

if (!IS_PRODUCTION && REDIS_URL === "") {
  missingVariables.push(
    "REDIS_URL (local Redis, used when NODE_ENV is not production)",
  );
}
if (IS_PRODUCTION && UPSTASH_REDIS_REST_URL === "") {
  missingVariables.push("UPSTASH_REDIS_REST_URL (needed in production)");
}
if (IS_PRODUCTION && UPSTASH_REDIS_REST_TOKEN === "") {
  missingVariables.push("UPSTASH_REDIS_REST_TOKEN (needed in production)");
}
if (IS_PRODUCTION && !UPSTASH_REDIS_URL.startsWith("rediss://")) {
  missingVariables.push("UPSTASH_REDIS_URL (Upstash's rediss:// address, needed in production for live chat)");
}
if (REDIS_KEY_PREFIX === "") {
  missingVariables.push('REDIS_KEY_PREFIX (for example "ffl:")');
}

if (EMAIL_DRIVER === "resend" && RESEND_API_KEY === "") {
  missingVariables.push("RESEND_API_KEY (needed in production)");
}
if (EMAIL_DRIVER === "mailpit" && MAILPIT_SMTP_HOST === "") {
  missingVariables.push('MAILPIT_SMTP_HOST (needed in development, for example "127.0.0.1")');
}
if (
  EMAIL_DRIVER === "mailpit" &&
  (Number.isNaN(MAILPIT_SMTP_PORT) || MAILPIT_SMTP_PORT < 1 || MAILPIT_SMTP_PORT > 65535)
) {
  missingVariables.push("MAILPIT_SMTP_PORT (needed in development, Mailpit's SMTP port, usually 1025)");
}
if (EMAIL_FROM === "") {
  missingVariables.push(
    'EMAIL_FROM (for example "Far Farm Land <no-reply@your-domain>")',
  );
}

if (ACCESS_TOKEN_SECRET.length < 64) {
  missingVariables.push(
    "ACCESS_TOKEN_SECRET (missing or shorter than 64 characters, generate one with: openssl rand -hex 48)",
  );
}
if (OTP_HMAC_SECRET.length < 64) {
  missingVariables.push(
    "OTP_HMAC_SECRET (missing or shorter than 64 characters, generate one with: openssl rand -hex 48)",
  );
}
if (ACCESS_TOKEN_SECRET !== "" && ACCESS_TOKEN_SECRET === OTP_HMAC_SECRET) {
  missingVariables.push(
    "OTP_HMAC_SECRET (must be different from ACCESS_TOKEN_SECRET)",
  );
}
if (PWNED_PASSWORDS_CHECK !== "on" && PWNED_PASSWORDS_CHECK !== "off") {
  missingVariables.push('PWNED_PASSWORDS_CHECK (exactly "on" or "off")');
}
if (Number.isNaN(ACCESS_TOKEN_TTL_MINUTES) || ACCESS_TOKEN_TTL_MINUTES < 1) {
  missingVariables.push("ACCESS_TOKEN_TTL_MINUTES (whole number, 1 or more)");
}
if (Number.isNaN(REFRESH_TOKEN_TTL_DAYS) || REFRESH_TOKEN_TTL_DAYS < 1) {
  missingVariables.push("REFRESH_TOKEN_TTL_DAYS (whole number, 1 or more)");
}
if (
  Number.isNaN(REFRESH_SESSION_MAX_DAYS) ||
  REFRESH_SESSION_MAX_DAYS < REFRESH_TOKEN_TTL_DAYS
) {
  missingVariables.push(
    "REFRESH_SESSION_MAX_DAYS (whole number, at least REFRESH_TOKEN_TTL_DAYS)",
  );
}
if (
  Number.isNaN(REFRESH_REUSE_GRACE_SECONDS) ||
  REFRESH_REUSE_GRACE_SECONDS < 0
) {
  missingVariables.push(
    "REFRESH_REUSE_GRACE_SECONDS (whole number, 0 or more)",
  );
}

if (
  Number.isNaN(EMAIL_VERIFICATION_CODE_TTL_MINUTES) ||
  EMAIL_VERIFICATION_CODE_TTL_MINUTES < 1
) {
  missingVariables.push(
    "EMAIL_VERIFICATION_CODE_TTL_MINUTES (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(EMAIL_VERIFICATION_MAX_ATTEMPTS) ||
  EMAIL_VERIFICATION_MAX_ATTEMPTS < 1
) {
  missingVariables.push(
    "EMAIL_VERIFICATION_MAX_ATTEMPTS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(PASSWORD_RESET_TOKEN_TTL_MINUTES) ||
  PASSWORD_RESET_TOKEN_TTL_MINUTES < 1
) {
  missingVariables.push(
    "PASSWORD_RESET_TOKEN_TTL_MINUTES (whole number, 1 or more)",
  );
}
let emailLadderIsValid = EMAIL_SEND_COOLDOWN_LADDER_SECONDS.length > 0;
for (const seconds of EMAIL_SEND_COOLDOWN_LADDER_SECONDS) {
  if (Number.isNaN(seconds) || seconds < 1) {
    emailLadderIsValid = false;
  }
}
if (!emailLadderIsValid) {
  missingVariables.push(
    'EMAIL_SEND_COOLDOWN_LADDER_SECONDS (comma separated whole numbers, e.g. "60,120,300,900,3600")',
  );
}
if (
  Number.isNaN(EMAIL_SEND_COOLDOWN_RESET_HOURS) ||
  EMAIL_SEND_COOLDOWN_RESET_HOURS < 1
) {
  missingVariables.push(
    "EMAIL_SEND_COOLDOWN_RESET_HOURS (whole number, 1 or more)",
  );
}

if (
  Number.isNaN(LOGIN_FAILURES_BEFORE_LOCK) ||
  LOGIN_FAILURES_BEFORE_LOCK < 1
) {
  missingVariables.push("LOGIN_FAILURES_BEFORE_LOCK (whole number, 1 or more)");
}
if (
  Number.isNaN(LOGIN_FAILURE_WINDOW_MINUTES) ||
  LOGIN_FAILURE_WINDOW_MINUTES < 1
) {
  missingVariables.push(
    "LOGIN_FAILURE_WINDOW_MINUTES (whole number, 1 or more)",
  );
}
let lockoutLadderIsValid = LOGIN_LOCKOUT_LADDER_SECONDS.length > 0;
for (const seconds of LOGIN_LOCKOUT_LADDER_SECONDS) {
  if (Number.isNaN(seconds) || seconds < 1) {
    lockoutLadderIsValid = false;
  }
}
if (!lockoutLadderIsValid) {
  missingVariables.push(
    'LOGIN_LOCKOUT_LADDER_SECONDS (comma separated whole numbers, e.g. "60,300,900,3600,86400")',
  );
}
if (
  Number.isNaN(LOGIN_LOCKOUT_RESET_HOURS) ||
  LOGIN_LOCKOUT_RESET_HOURS < 1
) {
  missingVariables.push("LOGIN_LOCKOUT_RESET_HOURS (whole number, 1 or more)");
}

if (
  Number.isNaN(LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK) ||
  LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK < 1
) {
  missingVariables.push(
    "LOGIN_ACCOUNT_FAILURES_BEFORE_LOCK (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES) ||
  LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES < 1
) {
  missingVariables.push(
    "LOGIN_ACCOUNT_FAILURE_WINDOW_MINUTES (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(LOGIN_ACCOUNT_LOCK_SECONDS) ||
  LOGIN_ACCOUNT_LOCK_SECONDS < 1 ||
  LOGIN_ACCOUNT_LOCK_SECONDS > 3600
) {
  missingVariables.push(
    "LOGIN_ACCOUNT_LOCK_SECONDS (whole number, 1 to 3600)",
  );
}

if (Number.isNaN(GLOBAL_LIMIT_PER_IP) || GLOBAL_LIMIT_PER_IP < 1) {
  missingVariables.push("GLOBAL_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(GLOBAL_LIMIT_WINDOW_SECONDS) ||
  GLOBAL_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "GLOBAL_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(REGISTER_LIMIT_PER_EMAIL) || REGISTER_LIMIT_PER_EMAIL < 1) {
  missingVariables.push("REGISTER_LIMIT_PER_EMAIL (whole number, 1 or more)");
}
if (Number.isNaN(REGISTER_LIMIT_PER_IP) || REGISTER_LIMIT_PER_IP < 1) {
  missingVariables.push("REGISTER_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(REGISTER_LIMIT_WINDOW_SECONDS) ||
  REGISTER_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "REGISTER_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(LOGIN_LIMIT_PER_ACCOUNT) || LOGIN_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("LOGIN_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(LOGIN_LIMIT_PER_IP) || LOGIN_LIMIT_PER_IP < 1) {
  missingVariables.push("LOGIN_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(LOGIN_LIMIT_WINDOW_SECONDS) ||
  LOGIN_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push("LOGIN_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (
  Number.isNaN(VERIFY_EMAIL_LIMIT_PER_ACCOUNT) ||
  VERIFY_EMAIL_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "VERIFY_EMAIL_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (Number.isNaN(VERIFY_EMAIL_LIMIT_PER_IP) || VERIFY_EMAIL_LIMIT_PER_IP < 1) {
  missingVariables.push("VERIFY_EMAIL_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(VERIFY_EMAIL_LIMIT_WINDOW_SECONDS) ||
  VERIFY_EMAIL_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "VERIFY_EMAIL_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(EMAIL_SEND_LIMIT_PER_IP) || EMAIL_SEND_LIMIT_PER_IP < 1) {
  missingVariables.push("EMAIL_SEND_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(EMAIL_SEND_LIMIT_WINDOW_SECONDS) ||
  EMAIL_SEND_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "EMAIL_SEND_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(RESET_PASSWORD_LIMIT_PER_IP) ||
  RESET_PASSWORD_LIMIT_PER_IP < 1
) {
  missingVariables.push(
    "RESET_PASSWORD_LIMIT_PER_IP (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(RESET_PASSWORD_LIMIT_WINDOW_SECONDS) ||
  RESET_PASSWORD_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "RESET_PASSWORD_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(REFRESH_LIMIT_PER_ACCOUNT) || REFRESH_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("REFRESH_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(REFRESH_LIMIT_PER_IP) || REFRESH_LIMIT_PER_IP < 1) {
  missingVariables.push("REFRESH_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(REFRESH_LIMIT_WINDOW_SECONDS) ||
  REFRESH_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "REFRESH_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(OAUTH_LIMIT_PER_IP) || OAUTH_LIMIT_PER_IP < 1) {
  missingVariables.push("OAUTH_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(OAUTH_LIMIT_WINDOW_SECONDS) ||
  OAUTH_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push("OAUTH_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(PROFILE_LIMIT_PER_ACCOUNT) || PROFILE_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("PROFILE_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (
  Number.isNaN(PROFILE_LIMIT_WINDOW_SECONDS) ||
  PROFILE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "PROFILE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (EMAIL_UNSUBSCRIBE_SECRET.length < 64) {
  missingVariables.push(
    "EMAIL_UNSUBSCRIBE_SECRET (missing or shorter than 64 characters, generate one with: openssl rand -hex 48)",
  );
}
if (
  EMAIL_UNSUBSCRIBE_SECRET !== "" &&
  (EMAIL_UNSUBSCRIBE_SECRET === ACCESS_TOKEN_SECRET || EMAIL_UNSUBSCRIBE_SECRET === OTP_HMAC_SECRET)
) {
  missingVariables.push(
    "EMAIL_UNSUBSCRIBE_SECRET (must be different from ACCESS_TOKEN_SECRET and OTP_HMAC_SECRET)",
  );
}
if (IS_PRODUCTION && !RESEND_WEBHOOK_SECRET.startsWith("whsec_")) {
  missingVariables.push(
    "RESEND_WEBHOOK_SECRET (needed in production: the webhook signing secret from Resend, starts with whsec_)",
  );
}
if (RESEND_WEBHOOK_SECRET !== "" && !RESEND_WEBHOOK_SECRET.startsWith("whsec_")) {
  missingVariables.push("RESEND_WEBHOOK_SECRET (starts with whsec_, or leave it empty outside production)");
}
if (Number.isNaN(EMAIL_OUTBOX_INTERVAL_SECONDS) || EMAIL_OUTBOX_INTERVAL_SECONDS < 1) {
  missingVariables.push("EMAIL_OUTBOX_INTERVAL_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_OUTBOX_BATCH_SIZE) || EMAIL_OUTBOX_BATCH_SIZE < 1) {
  missingVariables.push("EMAIL_OUTBOX_BATCH_SIZE (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_OUTBOX_MAX_ATTEMPTS) || EMAIL_OUTBOX_MAX_ATTEMPTS < 1) {
  missingVariables.push("EMAIL_OUTBOX_MAX_ATTEMPTS (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_OUTBOX_RETENTION_DAYS) || EMAIL_OUTBOX_RETENTION_DAYS < 1) {
  missingVariables.push("EMAIL_OUTBOX_RETENTION_DAYS (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_DIGEST_HOUR_UTC) || EMAIL_DIGEST_HOUR_UTC < 0 || EMAIL_DIGEST_HOUR_UTC > 23) {
  missingVariables.push("EMAIL_DIGEST_HOUR_UTC (whole number from 0 to 23)");
}
if (Number.isNaN(UNSUBSCRIBE_LIMIT_PER_IP) || UNSUBSCRIBE_LIMIT_PER_IP < 1) {
  missingVariables.push("UNSUBSCRIBE_LIMIT_PER_IP (whole number, 1 or more)");
}
if (Number.isNaN(UNSUBSCRIBE_LIMIT_WINDOW_SECONDS) || UNSUBSCRIBE_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("UNSUBSCRIBE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT) || EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("EMAIL_TEST_SEND_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS) || EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("EMAIL_TEST_SEND_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(RESEND_WEBHOOK_LIMIT_PER_IP) || RESEND_WEBHOOK_LIMIT_PER_IP < 1) {
  missingVariables.push("RESEND_WEBHOOK_LIMIT_PER_IP (whole number, 1 or more)");
}
if (Number.isNaN(RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS) || RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("RESEND_WEBHOOK_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(THEME_LIMIT_PER_ACCOUNT) || THEME_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("THEME_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(THEME_LIMIT_WINDOW_SECONDS) || THEME_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("THEME_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_MESSAGE_LIMIT_PER_ACCOUNT) || CHAT_MESSAGE_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("CHAT_MESSAGE_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_MESSAGE_LIMIT_WINDOW_SECONDS) || CHAT_MESSAGE_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("CHAT_MESSAGE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT) || CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("CHAT_ROOM_CREATE_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS) || CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("CHAT_ROOM_CREATE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_UPLOAD_LIMIT_PER_ACCOUNT) || CHAT_UPLOAD_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("CHAT_UPLOAD_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_UPLOAD_LIMIT_WINDOW_SECONDS) || CHAT_UPLOAD_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("CHAT_UPLOAD_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_REPORT_LIMIT_PER_ACCOUNT) || CHAT_REPORT_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("CHAT_REPORT_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(CHAT_REPORT_LIMIT_WINDOW_SECONDS) || CHAT_REPORT_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("CHAT_REPORT_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(FRIEND_REQUEST_LIMIT_PER_ACCOUNT) || FRIEND_REQUEST_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("FRIEND_REQUEST_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(FRIEND_REQUEST_LIMIT_WINDOW_SECONDS) || FRIEND_REQUEST_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("FRIEND_REQUEST_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(FOLLOW_LIMIT_PER_ACCOUNT) || FOLLOW_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("FOLLOW_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (
  Number.isNaN(FOLLOW_LIMIT_WINDOW_SECONDS) ||
  FOLLOW_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "FOLLOW_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_WRITE_LIMIT_PER_ACCOUNT) ||
  POST_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "POST_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_WRITE_LIMIT_WINDOW_SECONDS) ||
  POST_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "POST_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_REACTION_LIMIT_PER_ACCOUNT) ||
  POST_REACTION_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "POST_REACTION_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_REACTION_LIMIT_WINDOW_SECONDS) ||
  POST_REACTION_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "POST_REACTION_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_PART_WRITE_LIMIT_PER_ACCOUNT) ||
  POST_PART_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "POST_PART_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(POST_PART_WRITE_LIMIT_WINDOW_SECONDS) ||
  POST_PART_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "POST_PART_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT) ||
  OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "OPPORTUNITY_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS) ||
  OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "OPPORTUNITY_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT) ||
  OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "OPPORTUNITY_REPORT_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS) ||
  OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "OPPORTUNITY_REPORT_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(UPDATE_WRITE_LIMIT_PER_ACCOUNT) ||
  UPDATE_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "UPDATE_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(UPDATE_WRITE_LIMIT_WINDOW_SECONDS) ||
  UPDATE_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "UPDATE_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(CONTENT_REPORT_LIMIT_PER_ACCOUNT) ||
  CONTENT_REPORT_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "CONTENT_REPORT_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(CONTENT_REPORT_LIMIT_WINDOW_SECONDS) ||
  CONTENT_REPORT_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "CONTENT_REPORT_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(ISSUE_REPORT_LIMIT_PER_ACCOUNT) ||
  ISSUE_REPORT_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "ISSUE_REPORT_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(ISSUE_REPORT_LIMIT_WINDOW_SECONDS) ||
  ISSUE_REPORT_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "ISSUE_REPORT_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (Number.isNaN(APPEAL_LIMIT_PER_IP) || APPEAL_LIMIT_PER_IP < 1) {
  missingVariables.push("APPEAL_LIMIT_PER_IP (whole number, 1 or more)");
}
if (Number.isNaN(APPEAL_LIMIT_WINDOW_SECONDS) || APPEAL_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("APPEAL_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (
  Number.isNaN(ADMIN_WRITE_LIMIT_PER_ACCOUNT) ||
  ADMIN_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "ADMIN_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(ADMIN_WRITE_LIMIT_WINDOW_SECONDS) ||
  ADMIN_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "ADMIN_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(COMMENT_WRITE_LIMIT_PER_ACCOUNT) ||
  COMMENT_WRITE_LIMIT_PER_ACCOUNT < 1
) {
  missingVariables.push(
    "COMMENT_WRITE_LIMIT_PER_ACCOUNT (whole number, 1 or more)",
  );
}
if (
  Number.isNaN(COMMENT_WRITE_LIMIT_WINDOW_SECONDS) ||
  COMMENT_WRITE_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "COMMENT_WRITE_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}

let cloudinaryFilledCount = 0;
if (CLOUDINARY_CLOUD_NAME !== "") {
  cloudinaryFilledCount = cloudinaryFilledCount + 1;
}
if (CLOUDINARY_API_KEY !== "") {
  cloudinaryFilledCount = cloudinaryFilledCount + 1;
}
if (CLOUDINARY_API_SECRET !== "") {
  cloudinaryFilledCount = cloudinaryFilledCount + 1;
}
if (cloudinaryFilledCount !== 0 && cloudinaryFilledCount !== 3) {
  missingVariables.push(
    "CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (set all three, or leave all three empty)",
  );
}
if ((TURN_KEY_ID === "") !== (TURN_KEY_API_TOKEN === "")) {
  missingVariables.push("TURN_KEY_ID and TURN_KEY_API_TOKEN (set both, or leave both empty)");
}
if (IS_PRODUCTION && !TURN_ENABLED) {
  missingVariables.push("TURN_KEY_ID and TURN_KEY_API_TOKEN (required in production: the Cloudflare TURN key)");
}
if (IS_PRODUCTION && !TURNSTILE_ENABLED) {
  missingVariables.push(
    "TURNSTILE_SECRET_KEY (required in production: the Cloudflare Turnstile secret key)",
  );
}
if (
  IS_PRODUCTION &&
  /^[123]x0000000000000000000000000000000AA$/.test(TURNSTILE_SECRET_KEY)
) {
  missingVariables.push(
    "TURNSTILE_SECRET_KEY (cannot use Cloudflare's dummy test key in production)",
  );
}
if (Number.isNaN(CALL_LIMIT_PER_ACCOUNT) || CALL_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("CALL_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(CALL_LIMIT_WINDOW_SECONDS) || CALL_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("CALL_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(LEARN_UPLOAD_LIMIT_PER_ACCOUNT) || LEARN_UPLOAD_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("LEARN_UPLOAD_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(LEARN_UPLOAD_LIMIT_WINDOW_SECONDS) || LEARN_UPLOAD_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("LEARN_UPLOAD_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Number.isNaN(LEARN_AI_KEY_LIMIT_PER_ACCOUNT) || LEARN_AI_KEY_LIMIT_PER_ACCOUNT < 1) {
  missingVariables.push("LEARN_AI_KEY_LIMIT_PER_ACCOUNT (whole number, 1 or more)");
}
if (Number.isNaN(LEARN_AI_KEY_LIMIT_WINDOW_SECONDS) || LEARN_AI_KEY_LIMIT_WINDOW_SECONDS < 1) {
  missingVariables.push("LEARN_AI_KEY_LIMIT_WINDOW_SECONDS (whole number, 1 or more)");
}
if (Buffer.from(LEARN_AI_KEY_SECRET, "base64").length !== 32) {
  missingVariables.push(
    'LEARN_AI_KEY_SECRET (32 random bytes in base64: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))")',
  );
}
if (IS_PRODUCTION && !CLOUDINARY_ENABLED) {
  missingVariables.push(
    "CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (required in production)",
  );
}
if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(cloudinaryBaseFolder)) {
  missingVariables.push(
    'CLOUDINARY_FOLDER (lowercase letters, numbers, "-", "_", "/" between parts, e.g. "far-farm-land")',
  );
}

if ((GOOGLE_CLIENT_ID === "") !== (GOOGLE_CLIENT_SECRET === "")) {
  missingVariables.push(
    "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (set both, or leave both empty outside production)",
  );
}
if (IS_PRODUCTION && !GOOGLE_ENABLED) {
  missingVariables.push(
    "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (required in production)",
  );
}
if (Number.isNaN(GITHUB_CARD_LIMIT_PER_IP) || GITHUB_CARD_LIMIT_PER_IP < 1) {
  missingVariables.push("GITHUB_CARD_LIMIT_PER_IP (whole number, 1 or more)");
}
if (
  Number.isNaN(GITHUB_CARD_LIMIT_WINDOW_SECONDS) ||
  GITHUB_CARD_LIMIT_WINDOW_SECONDS < 1
) {
  missingVariables.push(
    "GITHUB_CARD_LIMIT_WINDOW_SECONDS (whole number, 1 or more)",
  );
}
if ((GITHUB_CLIENT_ID === "") !== (GITHUB_CLIENT_SECRET === "")) {
  missingVariables.push(
    "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET (set both, or leave both empty outside production)",
  );
}
if (IS_PRODUCTION && !GITHUB_ENABLED) {
  missingVariables.push(
    "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET (required in production)",
  );
}
if (IS_PRODUCTION && !GITHUB_CARDS_ENABLED) {
  missingVariables.push(
    "GITHUB_TOKEN (required in production for GitHub cards on project pages)",
  );
}

if (missingVariables.length > 0) {
  process.stderr.write(
    `[ENV FATAL] Server failed to start. Missing or invalid environment variables:\n - ${missingVariables.join("\n - ")}\n`,
  );
  process.exit(1);
}
