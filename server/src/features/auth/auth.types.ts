// src/features/auth/auth.types.ts
// Shared DATA for the auth feature: types and constants only, no logic.
import argon2 from "argon2";
import type { HashOptions } from "argon2";

export const USER_ROLES = [
  "user",
  "content_creator",
  "developer_admin",
  "developer_super_admin",
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["active", "banned"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const OAUTH_PROVIDERS = ["google", "github"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export type RefreshRevokedReason =
  | "rotated"
  | "logout"
  | "logout_all"
  | "reuse_detected"
  | "password_reset"
  | "password_changed"
  | "banned"
  | "account_linked"
  | "account_deleted";

// What we put inside the access JWT. Kept small: it travels on every request.
export type AccessTokenClaims = {
  userId: string;
  role: UserRole;
  // The refresh token family this access token was issued with (one per login).
  sessionId: string;
};

// A row of the users table, as the service reads it.
// The colour theme a member picked in the header: always light, always dark, or
// follow the device. Stored in users.theme_preference (CHECK in the migration).
export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export type UserRow = {
  id: string;
  email: string;
  email_verified_at: Date | null;
  username: string;
  display_name: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  github_url: string | null;
  x_url: string | null;
  website_url: string | null;
  avatar_url: string | null;
  avatar_public_id: string | null;
  banner_url: string | null;
  banner_public_id: string | null;
  password_hash: string | null;
  password_changed_at: Date | null;
  role: UserRole;
  status: UserStatus;
  banned_until: Date | null;
  ban_reason: string | null;
  banned_at: Date | null;
  theme_preference: ThemePreference;
  last_login_at: Date | null;
  // Both set while a deletion is scheduled (add_account_deletion_grace_period).
  deletion_requested_at: Date | null;
  delete_after: Date | null;
  created_at: Date;
  updated_at: Date;
};

// What the API returns to the user about themselves. Never includes password_hash.
export type PublicProfile = {
  id: string;
  email: string;
  emailVerified: boolean;
  username: string;
  displayName: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  githubUrl: string | null;
  xUrl: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  role: UserRole;
  hasPassword: boolean;
  // The colour theme saved on the account (applied on every device after login).
  theme: ThemePreference;
  linkedProviders: OAuthProvider[];
  // A change of email waiting for its code (sent to this address). null if none.
  pendingEmail: string | null;
  createdAt: string;
};

// Cookie names. "__Host-" makes the browser refuse the cookie unless it is Secure,
// has Path=/ and no Domain, so no subdomain can plant or overwrite it.
// The refresh and OAuth cookies need a narrower Path, so they use "__Secure-".
export const ACCESS_TOKEN_COOKIE = "__Host-ffl_at";
export const REFRESH_TOKEN_COOKIE = "__Secure-ffl_rt";
export const REFRESH_TOKEN_COOKIE_PATH = "/api/v1/auth";
export const OAUTH_STATE_COOKIE = "__Secure-ffl_oauth";
export const OAUTH_STATE_COOKIE_PATH = "/api/v1/auth/oauth";
export const OAUTH_STATE_TTL_SECONDS = 600;

// JWT issuer and audience: a token minted for something else is never accepted here.
export const JWT_ISSUER = "far-farm-land-api";
export const JWT_AUDIENCE = "far-farm-land-web";

// argon2id cost. OWASP's recommended floor (19 MiB, 2 passes, 1 lane), about 50 ms per
// hash on this laptop. The library default (64 MiB) would let ~8 parallel logins eat a
// 512 MB Render instance, so we stay at the OWASP setting and scale out instead.
export const ARGON2_OPTIONS: HashOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

// A real argon2id hash of a random password nobody knows, with the options above.
// When a login names an account that does not exist (or has no password), we still
// verify against this, so the response takes the same time and does not reveal
// which emails / usernames are registered.
export const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$VF9JmSniSCuXQhltLX+afg$6tBKxSfDXdMpOxKEJb0aXLVaBfErVrk99SMh4ABptD4";

// ---------------------------------------------------------------------------
// Field rules. The same numbers are enforced in zod (auth.schema.ts,
// profile.schema.ts) and, as a safety net, in SQL CHECKs (create_users migration).
// ---------------------------------------------------------------------------
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;

// Counted in Unicode code points, so an emoji counts as 1, not 2.
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

// Counted in graphemes (what a person sees as one character).
export const DISPLAY_NAME_MAX_GRAPHEMES = 50;
export const BIO_MAX_GRAPHEMES = 160;
// Hard ceilings in code points, identical to the SQL CHECKs. They stop "Zalgo" text:
// one visible character with hundreds of stacked accent marks is 1 grapheme.
export const DISPLAY_NAME_MAX_CODE_POINTS = 200;
export const BIO_MAX_CODE_POINTS = 1000;

// Profile details (add_profile_details_to_users migration). Graphemes for the visible
// limit, code points for the hard ceiling, exactly like display name and bio.
export const TITLE_MAX_GRAPHEMES = 100;
export const TITLE_MAX_CODE_POINTS = 400;
export const LOCATION_MAX_GRAPHEMES = 100;
export const LOCATION_MAX_CODE_POINTS = 400;
// 2048 is the practical URL limit of browsers and search engines.
export const URL_MAX_LENGTH = 2048;

// Deleting an account without a password (Google/GitHub only): the session must have
// started (logged in) within this many minutes. Older sessions log in again first.
// This is the "recent login" re-authentication rule used by Firebase, AWS and others.
export const ACCOUNT_DELETE_RECENT_LOGIN_MINUTES = 10;

// "Delete my account" schedules the deletion this many days ahead. Until then the
// account is hidden and logged out everywhere, and logging in again offers to keep it.
// The hourly cleanup (auth.cleanup.ts) deletes it for good afterwards.
export const ACCOUNT_DELETION_GRACE_DAYS = 30;

// After a correct login on an account scheduled for deletion, no session is created.
// The client gets a one-time restore token instead, valid this long, and spends it on
// POST /auth/account/restore if the owner chooses to keep the account.
export const ACCOUNT_RESTORE_TOKEN_TTL_SECONDS = 600;

// Changing the email of a Google/GitHub-only account (no password to confirm with)
// needs a login this recent, like deleting the account.
export const EMAIL_CHANGE_RECENT_LOGIN_MINUTES = 10;

// Connecting Google/GitHub from Settings gives a lasting way into the account, so it
// is re-confirmed like changing the email: password, or a login this recent.
export const LINK_PROVIDER_RECENT_LOGIN_MINUTES = 10;

// One active session as GET /auth/sessions lists it. id = refresh token family id.
export type SessionInfo = {
  id: string;
  current: boolean;
  startedAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  ip: string | null;
};

// Invisible or text-direction characters used to fake names or hide text: zero-width
// space, LRM/RLM, bidi embeddings/overrides/isolates, word joiners, BOM, soft hyphen,
// combining grapheme joiner, Hangul fillers, braille blank. The zero-width joiner
// (U+200D) and non-joiner (U+200C) are allowed: emoji sequences and Persian/Indic
// scripts need them. Same list as the SQL CHECKs.
export const FORBIDDEN_INVISIBLE_CHARACTERS =
  /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u034F\u115F\u1160\u3164\uFFA0\u2800]/u;

// Usernames nobody may get, automatically or by choice. Written WITHOUT dots and
// underscores: a username is compared after removing those, so "a.d.m.i.n" and
// "admin_" are blocked too. Any username containing "farfarmland" is also blocked.
export const RESERVED_USERNAMES = [
  "about",
  "account",
  "accounts",
  "admin",
  "administrator",
  "api",
  "assets",
  "auth",
  "blog",
  "cdn",
  "contact",
  "dashboard",
  "docs",
  "explore",
  "farm",
  "farms",
  "feed",
  "help",
  "home",
  "images",
  "login",
  "logout",
  "mail",
  "me",
  "messages",
  "moderator",
  "notifications",
  "null",
  "oauth",
  "official",
  "openfarmland",
  "privacy",
  "profile",
  "register",
  "root",
  "search",
  "security",
  "settings",
  "signup",
  "staff",
  "static",
  "status",
  "support",
  "system",
  "terms",
  "undefined",
  "www",
];
export const RESERVED_USERNAME_FRAGMENT = "farfarmland";

// Registration / OAuth username generation: up to this many tries when the random number
// collides with an existing username.
export const USERNAME_GENERATION_ATTEMPTS = 8;

// Postgres error code for a unique constraint violation.
export const PG_UNIQUE_VIOLATION = "23505";
