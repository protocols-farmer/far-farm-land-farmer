// src/features/auth/auth.oauth.service.ts
//
// Google and GitHub login (authorization code flow + PKCE).
//
//   1. /oauth/:provider/start     -> random state, PKCE verifier (and a nonce for Google)
//                                    saved in Redis for 10 minutes; the state is also put
//                                    in a short-lived cookie; redirect to the provider.
//   2. /oauth/:provider/callback  -> state must match BOTH the cookie (stops login CSRF:
//                                    an attacker can't make your browser finish *their*
//                                    login) and Redis (single use, GETDEL).
//                                 -> exchange the code server-side with our client secret.
//                                 -> identity comes only from the provider: Google's
//                                    signed ID token, GitHub's API. Never from the request.
//   3. Find or create the user, link automatically only on a provider-verified email.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";
import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";
import type { PoolClient } from "pg";
import { pool } from "../../db/psql.ts";
import { redis } from "../../db/redis.ts";
import {
  ACCESS_TOKEN_TTL_MINUTES,
  API_PUBLIC_URL,
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import { sendWelcomeEmail } from "../email/email.service.ts";
import {
  OAUTH_STATE_TTL_SECONDS,
  PG_UNIQUE_VIOLATION,
  RESERVED_USERNAME_FRAGMENT,
  RESERVED_USERNAMES,
  USERNAME_GENERATION_ATTEMPTS,
  USERNAME_MAX_LENGTH,
} from "./auth.types.ts";
import type { OAuthProvider, UserRole } from "./auth.types.ts";

// jose caches Google's signing keys and refetches them when Google rotates them.
let googleJwks: ReturnType<typeof createRemoteJWKSet>;
try {
  googleJwks = createRemoteJWKSet(
    new URL("https://www.googleapis.com/oauth2/v3/certs"),
  );
} catch (err) {
  process.stderr.write(
    `[AUTH_OAUTH_GOOGLE] Building Google's key set URL failed at startup: ${inspect(err, { depth: null })}\n`,
  );
  throw err;
}

const PROVIDER_HTTP_TIMEOUT_MS = 8000;

type StoredOAuthState = {
  provider: OAuthProvider;
  codeVerifier: string;
  nonce: string;
  // Set when a logged-in user connects this provider to their account (settings),
  // null for a normal "log in with". Older states saved before this field existed
  // read as undefined and are treated as null.
  linkUserId?: string | null;
};

export type OAuthIdentity = {
  provider: OAuthProvider;
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  usernameHint: string | null;
};

// ===========================================================================
// 1. Start
// ===========================================================================

export const startOAuth = async (
  provider: OAuthProvider,
  linkUserId: string | null,
): Promise<{ authorizationUrl: string; state: string }> => {
  let state = "";
  let codeVerifier = "";
  let codeChallenge = "";
  let nonce = "";
  try {
    state = randomBytes(32).toString("base64url");
    codeVerifier = randomBytes(32).toString("base64url");
    codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
    nonce = randomBytes(16).toString("base64url");
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_START] Generating state/PKCE values for ${provider} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const stored: StoredOAuthState = {
    provider: provider,
    codeVerifier: codeVerifier,
    nonce: nonce,
    linkUserId: linkUserId,
  };

  try {
    await redis.setWithExpiry(
      `${REDIS_KEY_PREFIX}oauth:state:${state}`,
      JSON.stringify(stored),
      OAUTH_STATE_TTL_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_START] Saving the OAuth state for ${provider} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const redirectUri = `${API_PUBLIC_URL}/api/v1/auth/oauth/${provider}/callback`;

  if (provider === "google") {
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state: state,
      nonce: nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return {
      authorizationUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state: state,
    };
  }

  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: "read:user user:email",
    state: state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    allow_signup: "true",
  });
  return {
    authorizationUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
    state: state,
  };
};

// ===========================================================================
// 2. Callback: state check
// ===========================================================================

export type ConsumeStateResult =
  | { outcome: "valid"; codeVerifier: string; nonce: string; linkUserId: string | null }
  | { outcome: "invalid" };

export const consumeOAuthState = async (
  provider: OAuthProvider,
  stateFromQuery: string,
  stateFromCookie: string,
): Promise<ConsumeStateResult> => {
  let cookieMatches = false;
  try {
    const queryBuffer = Buffer.from(stateFromQuery, "utf8");
    const cookieBuffer = Buffer.from(stateFromCookie, "utf8");
    if (queryBuffer.length === cookieBuffer.length) {
      cookieMatches = timingSafeEqual(queryBuffer, cookieBuffer);
    }
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_STATE] Comparing the ${provider} state with the cookie failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (!cookieMatches) {
    return { outcome: "invalid" };
  }

  let storedText: string | null = null;
  try {
    storedText = await redis.getAndDelete(
      `${REDIS_KEY_PREFIX}oauth:state:${stateFromQuery}`,
    );
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_STATE] Reading the ${provider} state from Redis failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (storedText === null) {
    return { outcome: "invalid" };
  }

  let stored: StoredOAuthState;
  try {
    stored = JSON.parse(storedText) as StoredOAuthState;
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_STATE] The stored ${provider} state is not valid JSON: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // A state created for GitHub must not be accepted on the Google callback.
  if (stored.provider !== provider) {
    return { outcome: "invalid" };
  }

  let linkUserId: string | null = null;
  if (typeof stored.linkUserId === "string") {
    linkUserId = stored.linkUserId;
  }

  return {
    outcome: "valid",
    codeVerifier: stored.codeVerifier,
    nonce: stored.nonce,
    linkUserId: linkUserId,
  };
};

// ===========================================================================
// 2. Callback: talk to the provider
// ===========================================================================

export const fetchGoogleIdentity = async (
  code: string,
  codeVerifier: string,
  nonce: string,
): Promise<OAuthIdentity> => {
  const redirectUri = `${API_PUBLIC_URL}/api/v1/auth/oauth/google/callback`;

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(PROVIDER_HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GOOGLE] Calling Google's token endpoint failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let tokenBody: { id_token?: unknown; error?: unknown; error_description?: unknown };
  try {
    tokenBody = (await tokenResponse.json()) as typeof tokenBody;
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GOOGLE] Google's token response (status ${tokenResponse.status}) is not JSON: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (!tokenResponse.ok || typeof tokenBody.id_token !== "string") {
    throw new Error(
      `Google token exchange failed (status ${tokenResponse.status}, error ${String(tokenBody.error)}: ${String(tokenBody.error_description)}).`,
    );
  }

  let claims;
  try {
    const verified = await jwtVerify(tokenBody.id_token, googleJwks, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: GOOGLE_CLIENT_ID,
    });
    claims = verified.payload;
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GOOGLE] Google's ID token failed verification: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (claims["nonce"] !== nonce) {
    throw new Error("Google ID token nonce does not match the one we sent.");
  }
  if (typeof claims.sub !== "string" || claims.sub === "") {
    throw new Error("Google ID token has no subject.");
  }

  let email: string | null = null;
  if (typeof claims["email"] === "string") {
    email = claims["email"].trim().toLowerCase();
  }

  return {
    provider: "google",
    providerUserId: claims.sub,
    email: email,
    // Strictly true: anything else ("true" string, missing) counts as unverified.
    emailVerified: claims["email_verified"] === true,
    usernameHint: null,
  };
};

export const fetchGithubIdentity = async (
  code: string,
  codeVerifier: string,
): Promise<OAuthIdentity> => {
  const redirectUri = `${API_PUBLIC_URL}/api/v1/auth/oauth/github/callback`;

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code: code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(PROVIDER_HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] Calling GitHub's token endpoint failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let tokenBody: { access_token?: unknown; error?: unknown; error_description?: unknown };
  try {
    tokenBody = (await tokenResponse.json()) as typeof tokenBody;
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] GitHub's token response (status ${tokenResponse.status}) is not JSON: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // GitHub answers 200 with an "error" field when the code is bad.
  if (!tokenResponse.ok || typeof tokenBody.access_token !== "string") {
    throw new Error(
      `GitHub token exchange failed (status ${tokenResponse.status}, error ${String(tokenBody.error)}: ${String(tokenBody.error_description)}).`,
    );
  }

  const githubHeaders = {
    Authorization: `Bearer ${tokenBody.access_token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "far-farm-land-api",
  };

  let userResponse: Response;
  try {
    userResponse = await fetch("https://api.github.com/user", {
      headers: githubHeaders,
      signal: AbortSignal.timeout(PROVIDER_HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] Calling GitHub /user failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let userBody: { id?: unknown; login?: unknown };
  try {
    userBody = (await userResponse.json()) as typeof userBody;
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] GitHub /user response (status ${userResponse.status}) is not JSON: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (!userResponse.ok || typeof userBody.id !== "number") {
    throw new Error(`GitHub /user failed (status ${userResponse.status}).`);
  }

  let emailsResponse: Response;
  try {
    emailsResponse = await fetch("https://api.github.com/user/emails", {
      headers: githubHeaders,
      signal: AbortSignal.timeout(PROVIDER_HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] Calling GitHub /user/emails failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let emailsBody: unknown;
  try {
    emailsBody = await emailsResponse.json();
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_GITHUB] GitHub /user/emails response (status ${emailsResponse.status}) is not JSON: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (!emailsResponse.ok || !Array.isArray(emailsBody)) {
    throw new Error(`GitHub /user/emails failed (status ${emailsResponse.status}).`);
  }

  // Only the PRIMARY address, and only if GitHub says it is VERIFIED.
  let verifiedPrimaryEmail: string | null = null;
  for (const entry of emailsBody) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      entry.primary === true &&
      entry.verified === true &&
      typeof entry.email === "string"
    ) {
      verifiedPrimaryEmail = entry.email.trim().toLowerCase();
    }
  }

  let usernameHint: string | null = null;
  if (typeof userBody.login === "string") {
    usernameHint = userBody.login;
  }

  return {
    provider: "github",
    providerUserId: String(userBody.id),
    email: verifiedPrimaryEmail,
    emailVerified: verifiedPrimaryEmail !== null,
    usernameHint: usernameHint,
  };
};

// ===========================================================================
// 3. Find, link or create the user
// ===========================================================================

export type OAuthLoginResult =
  | { outcome: "logged_in"; userId: string; role: UserRole; created: boolean }
  | { outcome: "email_not_verified" }
  | { outcome: "provider_disconnected" }
  | { outcome: "banned"; userId: string; bannedUntil: Date | null; banReason: string | null }
  | { outcome: "pending_deletion"; userId: string; deleteAfter: Date }
  | { outcome: "account_gone" }
  | { outcome: "registrations_closed" };

// One transaction:
//   a) provider account already linked          -> that user.
//   b) else, provider email verified + a user with that email exists -> link to it.
//      If that existing account had NOT verified its email, whoever set its password
//      never proved they own the inbox (could be an attacker who pre-registered the
//      victim's email). So we remove that password and log out its sessions.
//   c) else, provider email verified            -> create a new verified user, unless
//      registrations are closed or the site is under maintenance (site_settings).
//   d) no verified email                         -> refuse.
export const loginWithOAuthIdentity = async (
  identity: OAuthIdentity,
): Promise<OAuthLoginResult> => {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[AUTH_OAUTH_LOGIN] Getting a database connection for ${identity.provider} login failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let userId = "";
  let role: UserRole = "user";
  let created = false;
  let firstVerification = false;
  let welcomeEmail = "";
  let welcomeName = "";
  let isBanned = false;
  let revokedSessionsOnLink = false;
  let bannedUntil: Date | null = null;
  let banReason: string | null = null;
  let deleteAfter: Date | null = null;

  try {
    try {
      await client.query("BEGIN");

      // a) Already linked?
      const linked = await client.query<{
        user_id: string;
        role: UserRole;
        is_banned: boolean;
        banned_until: Date | null;
        ban_reason: string | null;
        delete_after: Date | null;
      }>(
        `SELECT u.id AS user_id,
                u.role,
                (u.status = 'banned' AND (u.banned_until IS NULL OR u.banned_until > now())) AS is_banned,
                u.banned_until,
                u.ban_reason,
                u.delete_after
           FROM oauth_accounts o
           JOIN users u ON u.id = o.user_id
          WHERE o.provider = $1 AND o.provider_user_id = $2
            FOR UPDATE OF o`,
        [identity.provider, identity.providerUserId],
      );
      const linkedRow = linked.rows[0];

      if (linkedRow !== undefined) {
        await client.query(
          "UPDATE oauth_accounts SET last_used_at = now() WHERE provider = $1 AND provider_user_id = $2",
          [identity.provider, identity.providerUserId],
        );
        userId = linkedRow.user_id;
        role = linkedRow.role;
        isBanned = linkedRow.is_banned;
        bannedUntil = linkedRow.banned_until;
        banReason = linkedRow.ban_reason;
        deleteAfter = linkedRow.delete_after;
      } else {
        // d) Without a provider-verified email we neither link nor create.
        if (!identity.emailVerified || identity.email === null) {
          await client.query("ROLLBACK");
          return { outcome: "email_not_verified" };
        }

        const existing = await client.query<{
          id: string;
          role: UserRole;
          display_name: string;
          email_verified_at: Date | null;
          is_banned: boolean;
          banned_until: Date | null;
          ban_reason: string | null;
          delete_after: Date | null;
        }>(
          `SELECT id, role, display_name, email_verified_at,
                  (status = 'banned' AND (banned_until IS NULL OR banned_until > now())) AS is_banned,
                  banned_until, ban_reason, delete_after
             FROM users
            WHERE lower(email) = lower($1)
              FOR UPDATE`,
          [identity.email],
        );
        const existingRow = existing.rows[0];

        if (existingRow !== undefined) {
          // The owner disconnected this provider in Settings: matching by email is off
          // for it, or "Disconnect" would be undone by the next login. They connect it
          // again from Settings when they want it back.
          const disconnected = await client.query(
            "SELECT 1 FROM oauth_disconnected_providers WHERE user_id = $1 AND provider = $2",
            [existingRow.id, identity.provider],
          );
          if ((disconnected.rowCount ?? 0) > 0) {
            await client.query("ROLLBACK");
            process.stdout.write(
              `[AUTH_OAUTH_LOGIN] Refused ${identity.provider} login by email match for user ${existingRow.id}: the user disconnected this provider.\n`,
            );
            return { outcome: "provider_disconnected" };
          }

          // b) Link to the existing account.
          userId = existingRow.id;
          role = existingRow.role;
          isBanned = existingRow.is_banned;
          bannedUntil = existingRow.banned_until;
          banReason = existingRow.ban_reason;
          deleteAfter = existingRow.delete_after;

          if (existingRow.email_verified_at === null) {
            await client.query(
              `UPDATE users
                  SET email_verified_at = now(), password_hash = NULL, password_changed_at = NULL
                WHERE id = $1`,
              [userId],
            );
            await client.query(
              `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'account_linked'
                WHERE user_id = $1 AND revoked_at IS NULL`,
              [userId],
            );
            await client.query(
              "DELETE FROM email_verification_codes WHERE user_id = $1",
              [userId],
            );
            await client.query(
              "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
              [userId],
            );
            firstVerification = true;
            revokedSessionsOnLink = true;
            welcomeEmail = identity.email;
            welcomeName = existingRow.display_name;
            process.stdout.write(
              `[AUTH_OAUTH_LOGIN] Linked ${identity.provider} to UNVERIFIED user ${userId}: password removed and sessions revoked.\n`,
            );
          }

          await client.query(
            `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, provider_email, last_used_at)
             VALUES ($1, $2, $3, $4, now())`,
            [userId, identity.provider, identity.providerUserId, identity.email],
          );
        } else {
          // c) No account yet. Creating one needs registrations open and no maintenance
          //    (Settings in the admin area). Existing members above log in either way.
          const siteSettings = await client.query<{ registrations_open: boolean; maintenance_enabled: boolean }>(
            "SELECT registrations_open, maintenance_enabled FROM site_settings WHERE singleton",
          );
          const siteSettingsRow = siteSettings.rows[0];
          if (siteSettingsRow !== undefined && (!siteSettingsRow.registrations_open || siteSettingsRow.maintenance_enabled)) {
            await client.query("ROLLBACK");
            process.stdout.write(
              `[AUTH_OAUTH_LOGIN] Refused to create an account from ${identity.provider}: registrations are closed or the site is under maintenance.\n`,
            );
            return { outcome: "registrations_closed" };
          }

          // Create a new user. Same username scheme as password registration; the
          //    SAVEPOINT lets us retry a username collision without losing the transaction.
          let usernameSource = identity.email.slice(0, identity.email.indexOf("@"));
          if (identity.usernameHint !== null) {
            usernameSource = identity.usernameHint;
          }
          const plusIndex = usernameSource.indexOf("+");
          if (plusIndex !== -1) {
            usernameSource = usernameSource.slice(0, plusIndex);
          }
          // Keep only what usernames allow (a-z 0-9 _ .), collapse ".." and drop
          // leading dots. GitHub logins may contain "-", which is removed.
          let usernameBase = usernameSource.toLowerCase().replace(/[^a-z0-9._]/g, "");
          usernameBase = usernameBase.replace(/\.{2,}/g, ".");
          usernameBase = usernameBase.replace(/^\.+/, "");
          if (usernameBase.length < 2) {
            usernameBase = "farmer";
          }
          if (!/[a-z]/.test(usernameBase)) {
            usernameBase = "farmer";
          }
          const squashedBase = usernameBase.replaceAll(".", "").replaceAll("_", "");
          if (RESERVED_USERNAMES.includes(squashedBase)) {
            usernameBase = "farmer";
          }
          if (squashedBase.includes(RESERVED_USERNAME_FRAGMENT)) {
            usernameBase = "farmer";
          }

          let newUserId: string | null = null;
          let newUserRole: UserRole = "user";
          let newUsername = "";

          for (let attempt = 1; attempt <= USERNAME_GENERATION_ATTEMPTS; attempt++) {
            let suffix = "";
            if (attempt <= 4) {
              suffix = String(randomInt(1000, 10000));
            } else {
              suffix = String(randomInt(100000, 1000000));
            }
            // base + digits must fit USERNAME_MAX_LENGTH.
            const baseForThisAttempt = usernameBase.slice(
              0,
              USERNAME_MAX_LENGTH - suffix.length,
            );
            const username = `${baseForThisAttempt}${suffix}`;

            await client.query("SAVEPOINT create_oauth_user");
            try {
              const inserted = await client.query<{ id: string; role: UserRole }>(
                `INSERT INTO users (email, email_verified_at, username, display_name, last_login_at)
                 VALUES ($1, now(), $2, $3, now())
                 RETURNING id, role`,
                [identity.email, username, username],
              );
              const insertedRow = inserted.rows[0];
              if (insertedRow === undefined) {
                throw new Error("INSERT INTO users returned no row.");
              }
              await client.query("RELEASE SAVEPOINT create_oauth_user");
              newUserId = insertedRow.id;
              newUserRole = insertedRow.role;
              newUsername = username;
              break;
            } catch (err) {
              try {
                await client.query("ROLLBACK TO SAVEPOINT create_oauth_user");
              } catch (rollbackErr) {
                process.stderr.write(
                  `[AUTH_OAUTH_LOGIN] ROLLBACK TO SAVEPOINT create_oauth_user failed: ${inspect(rollbackErr, { depth: null })}\n`,
                );
                throw rollbackErr;
              }
              if (
                err instanceof pg.DatabaseError &&
                err.code === PG_UNIQUE_VIOLATION &&
                err.constraint === "users_username_lower_key"
              ) {
                process.stdout.write(
                  `[AUTH_OAUTH_LOGIN] Username ${username} already taken, retrying (attempt ${attempt} of ${USERNAME_GENERATION_ATTEMPTS}): ${inspect(err, { depth: null })}\n`,
                );
                continue;
              }
              process.stderr.write(
                `[AUTH_OAUTH_LOGIN] Creating a ${identity.provider} user with username ${username} failed: ${inspect(err, { depth: null })}\n`,
              );
              throw err;
            }
          }

          if (newUserId === null) {
            throw new Error(
              `Could not generate a unique username from base "${usernameBase}" after ${USERNAME_GENERATION_ATTEMPTS} attempts.`,
            );
          }

          await client.query(
            `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, provider_email, last_used_at)
             VALUES ($1, $2, $3, $4, now())`,
            [newUserId, identity.provider, identity.providerUserId, identity.email],
          );

          userId = newUserId;
          role = newUserRole;
          created = true;
          firstVerification = true;
          welcomeEmail = identity.email;
          welcomeName = newUsername;
        }
      }

      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_LOGIN] ${identity.provider} login for provider user ${identity.providerUserId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[AUTH_OAUTH_LOGIN] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  // The pre-registered (unverified) account's sessions were revoked: their access
  // tokens die now. Tokens issued from this second on (the session we create next)
  // stay valid, because the check is "issued BEFORE this second".
  if (revokedSessionsOnLink) {
    try {
      await redis.setWithExpiry(
        `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
        String(Date.now()),
        ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_LOGIN] Marking old access tokens of linked user ${userId} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  if (firstVerification) {
    sendWelcomeEmail(welcomeEmail, welcomeName).catch((err: unknown) => {
      process.stderr.write(
        `[AUTH_OAUTH_LOGIN] Welcome email for user ${userId} failed (login still succeeded): ${inspect(err, { depth: null })}\n`,
      );
    });
  }

  if (isBanned) {
    try {
      await pool.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'banned'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_LOGIN] Revoking sessions of banned user ${userId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    try {
      await redis.setWithExpiry(
        `${REDIS_KEY_PREFIX}revoked:user-before:${userId}`,
        String(Date.now()),
        ACCESS_TOKEN_TTL_MINUTES * 60 + 60,
      );
    } catch (err) {
      process.stderr.write(
        `[AUTH_OAUTH_LOGIN] Marking access tokens of banned user ${userId} revoked failed, they expire on their own within ${ACCESS_TOKEN_TTL_MINUTES} min: ${inspect(err, { depth: null })}\n`,
      );
    }
    return { outcome: "banned", userId: userId, bannedUntil: bannedUntil, banReason: banReason };
  }

  // Scheduled for deletion: no session, the controller offers to keep the account.
  // Past delete_after it is gone (the hourly cleanup just hasn't removed the row).
  if (deleteAfter !== null) {
    if (deleteAfter.getTime() <= Date.now()) {
      return { outcome: "account_gone" };
    }
    return { outcome: "pending_deletion", userId: userId, deleteAfter: deleteAfter };
  }

  return { outcome: "logged_in", userId: userId, role: role, created: created };
};
