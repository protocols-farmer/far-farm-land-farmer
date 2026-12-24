// src/features/profile/profile.service.ts
//
// Database and Cloudinary work of the profile feature. Expected outcomes are
// RETURNED as { outcome: "..." }; only unexpected failures are THROWN.
import { inspect } from "node:util";
import pg from "pg";
import { pool } from "../../db/psql.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../config/env.ts";
import { getPublicProfile } from "../auth/auth.service.ts";
import { PG_UNIQUE_VIOLATION } from "../auth/auth.types.ts";
import type { PublicProfile, ThemePreference, UserRow } from "../auth/auth.types.ts";
import {
  AVATAR_HEIGHT,
  AVATAR_SUBFOLDER,
  AVATAR_WIDTH,
  BANNER_HEIGHT,
  BANNER_SUBFOLDER,
  BANNER_WIDTH,
} from "./profile.types.ts";
import type {
  AllowedImageContentType,
  PublicUserProfile,
} from "./profile.types.ts";

// ===========================================================================
// GET /profile/u/:username
// ===========================================================================

// Banned accounts (ban still running) are hidden: they answer "not found", and they
// don't count as followers or followed.
export const getPublicProfileByUsername = async (
  username: string,
): Promise<PublicUserProfile | null> => {
  let result;
  try {
    result = await pool.query<UserRow & { followers_count: string; following_count: string; posts_count: string }>(
      `SELECT users.*,
              (SELECT count(*)
                 FROM follows f
                 JOIN users fu ON fu.id = f.follower_id AND fu.delete_after IS NULL
                WHERE f.followee_id = users.id
                  AND (fu.status = 'active' OR (fu.banned_until IS NOT NULL AND fu.banned_until <= now()))
              ) AS followers_count,
              (SELECT count(*)
                 FROM follows f
                 JOIN users fu ON fu.id = f.followee_id AND fu.delete_after IS NULL
                WHERE f.follower_id = users.id
                  AND (fu.status = 'active' OR (fu.banned_until IS NOT NULL AND fu.banned_until <= now()))
              ) AS following_count,
              (SELECT count(*)
                 FROM posts p
                WHERE p.author_id = users.id
                  AND p.published_at IS NOT NULL
                  AND p.removed_at IS NULL
              ) AS posts_count
         FROM users
        WHERE lower(username) = lower($1)
          AND (status = 'active' OR (banned_until IS NOT NULL AND banned_until <= now()))
          AND delete_after IS NULL`,
      [username],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_PUBLIC] Reading the public profile of username "${username}" failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    title: row.title,
    location: row.location,
    githubUrl: row.github_url,
    xUrl: row.x_url,
    websiteUrl: row.website_url,
    avatarUrl: row.avatar_url,
    bannerUrl: row.banner_url,
    role: row.role,
    followersCount: Number(row.followers_count),
    followingCount: Number(row.following_count),
    postsCount: Number(row.posts_count),
    createdAt: row.created_at.toISOString(),
  };
};

// ===========================================================================
// PATCH /profile   (username, display name, bio, title, location, links)
// ===========================================================================

export type UpdateProfileInput = {
  username: string | undefined;
  displayName: string | undefined;
  // For every optional field: undefined = leave as is. null or "" = remove it.
  bio: string | null | undefined;
  title: string | null | undefined;
  location: string | null | undefined;
  githubUrl: string | null | undefined;
  xUrl: string | null | undefined;
  websiteUrl: string | null | undefined;
};

export type UpdateProfileResult =
  | { outcome: "updated"; profile: PublicProfile }
  | { outcome: "username_taken" }
  | { outcome: "user_not_found" };

export const updateProfile = async (
  userId: string,
  input: UpdateProfileInput,
): Promise<UpdateProfileResult> => {
  // Each column has a "change it?" flag, so one fixed SQL statement handles every
  // combination: no SQL built from strings.
  let changeUsername = false;
  let newUsername: string | null = null;
  if (input.username !== undefined) {
    changeUsername = true;
    newUsername = input.username;
  }

  let changeDisplayName = false;
  let newDisplayName: string | null = null;
  if (input.displayName !== undefined) {
    changeDisplayName = true;
    newDisplayName = input.displayName;
  }

  let changeBio = false;
  let newBio: string | null = null;
  if (input.bio !== undefined) {
    changeBio = true;
    if (input.bio === null || input.bio === "") {
      newBio = null;
    } else {
      newBio = input.bio;
    }
  }

  let changeTitle = false;
  let newTitle: string | null = null;
  if (input.title !== undefined) {
    changeTitle = true;
    if (input.title === null || input.title === "") {
      newTitle = null;
    } else {
      newTitle = input.title;
    }
  }

  let changeLocation = false;
  let newLocation: string | null = null;
  if (input.location !== undefined) {
    changeLocation = true;
    if (input.location === null || input.location === "") {
      newLocation = null;
    } else {
      newLocation = input.location;
    }
  }

  let changeGithubUrl = false;
  let newGithubUrl: string | null = null;
  if (input.githubUrl !== undefined) {
    changeGithubUrl = true;
    if (input.githubUrl === null || input.githubUrl === "") {
      newGithubUrl = null;
    } else {
      newGithubUrl = input.githubUrl;
    }
  }

  let changeXUrl = false;
  let newXUrl: string | null = null;
  if (input.xUrl !== undefined) {
    changeXUrl = true;
    if (input.xUrl === null || input.xUrl === "") {
      newXUrl = null;
    } else {
      newXUrl = input.xUrl;
    }
  }

  let changeWebsiteUrl = false;
  let newWebsiteUrl: string | null = null;
  if (input.websiteUrl !== undefined) {
    changeWebsiteUrl = true;
    if (input.websiteUrl === null || input.websiteUrl === "") {
      newWebsiteUrl = null;
    } else {
      newWebsiteUrl = input.websiteUrl;
    }
  }

  let result;
  try {
    result = await pool.query<{ id: string }>(
      `UPDATE users
          SET username     = CASE WHEN $2::boolean THEN $3::text ELSE username END,
              display_name = CASE WHEN $4::boolean THEN $5::text ELSE display_name END,
              bio          = CASE WHEN $6::boolean THEN $7::text ELSE bio END,
              title        = CASE WHEN $8::boolean THEN $9::text ELSE title END,
              location     = CASE WHEN $10::boolean THEN $11::text ELSE location END,
              github_url   = CASE WHEN $12::boolean THEN $13::text ELSE github_url END,
              x_url        = CASE WHEN $14::boolean THEN $15::text ELSE x_url END,
              website_url  = CASE WHEN $16::boolean THEN $17::text ELSE website_url END
        WHERE id = $1
        RETURNING id`,
      [
        userId,
        changeUsername,
        newUsername,
        changeDisplayName,
        newDisplayName,
        changeBio,
        newBio,
        changeTitle,
        newTitle,
        changeLocation,
        newLocation,
        changeGithubUrl,
        newGithubUrl,
        changeXUrl,
        newXUrl,
        changeWebsiteUrl,
        newWebsiteUrl,
      ],
    );
  } catch (err) {
    if (
      err instanceof pg.DatabaseError &&
      err.code === PG_UNIQUE_VIOLATION &&
      err.constraint === "users_username_lower_key"
    ) {
      return { outcome: "username_taken" };
    }
    process.stderr.write(
      `[PROFILE_UPDATE] Updating the profile of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (result.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_UPDATE] Reading back the profile of user ${userId} after the update failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "updated", profile: profile };
};

// ===========================================================================
// PUT /profile/theme
// ===========================================================================
// Saves the colour theme on the account. Only the one column changes; the answer is
// the whole profile (what /auth/me returns), so the frontend replaces its copy.
export type UpdateThemeResult =
  | { outcome: "updated"; profile: PublicProfile }
  | { outcome: "user_not_found" };

export const updateTheme = async (
  userId: string,
  theme: ThemePreference,
): Promise<UpdateThemeResult> => {
  let result;
  try {
    result = await pool.query<{ id: string }>(
      "UPDATE users SET theme_preference = $2 WHERE id = $1 RETURNING id",
      [userId, theme],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_THEME] Saving theme "${theme}" for user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (result.rows[0] === undefined) {
    return { outcome: "user_not_found" };
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_THEME] Reading back the profile of user ${userId} after saving the theme failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "updated", profile: profile };
};

// ===========================================================================
// PUT /profile/avatar
// ===========================================================================

export type ReplaceImageResult =
  | { outcome: "updated"; profile: PublicProfile }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" }
  | { outcome: "user_not_found" };

export const replaceAvatar = async (
  userId: string,
  image: Buffer,
  contentType: AllowedImageContentType,
): Promise<ReplaceImageResult> => {
  let previous;
  try {
    previous = await pool.query<{ avatar_public_id: string | null }>(
      "SELECT avatar_public_id FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Reading the current avatar of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const previousRow = previous.rows[0];
  if (previousRow === undefined) {
    return { outcome: "user_not_found" };
  }

  let base64Image;
  try {
    base64Image = image.toString("base64");
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Encoding the uploaded avatar of user ${userId} (${image.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let uploaded;
  try {
    uploaded = await cloudinary.uploader.upload(
      `data:${contentType};base64,${base64Image}`,
      {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${AVATAR_SUBFOLDER}`,
        public_id: userId,
        overwrite: true,
        invalidate: true,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: AVATAR_WIDTH,
            height: AVATAR_HEIGHT,
            crop: "fill",
            gravity: "auto",
            quality: "auto",
          },
        ],
      },
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Cloudinary upload of the avatar of user ${userId} (${image.length} bytes, ${contentType}) failed: ${inspect(err, { depth: null })}\n`,
    );
    // Cloudinary answers 400 when the file is not a readable image.
    if (
      typeof err === "object" &&
      err !== null &&
      "http_code" in err &&
      err.http_code === 400
    ) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  try {
    await pool.query(
      "UPDATE users SET avatar_url = $2, avatar_public_id = $3 WHERE id = $1",
      [userId, uploaded.secure_url, uploaded.public_id],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Saving the new avatar (public_id ${uploaded.public_id}) of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // Only happens if CLOUDINARY_FOLDER was changed since the last upload: the old
  // file has a different public_id and would otherwise stay in Cloudinary forever.
  const previousPublicId = previousRow.avatar_public_id;
  if (previousPublicId !== null && previousPublicId !== uploaded.public_id) {
    try {
      await cloudinary.uploader.destroy(previousPublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      // The new avatar is saved; a leftover old file is not worth failing for.
      process.stderr.write(
        `[PROFILE_AVATAR] Deleting the old avatar ${previousPublicId} of user ${userId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Reading back the profile of user ${userId} after the avatar upload failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "updated", profile: profile };
};

// ===========================================================================
// PUT /profile/banner
// ===========================================================================

export const replaceBanner = async (
  userId: string,
  image: Buffer,
  contentType: AllowedImageContentType,
): Promise<ReplaceImageResult> => {
  let previous;
  try {
    previous = await pool.query<{ banner_public_id: string | null }>(
      "SELECT banner_public_id FROM users WHERE id = $1",
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Reading the current banner of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const previousRow = previous.rows[0];
  if (previousRow === undefined) {
    return { outcome: "user_not_found" };
  }

  let base64Image;
  try {
    base64Image = image.toString("base64");
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Encoding the uploaded banner of user ${userId} (${image.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let uploaded;
  try {
    uploaded = await cloudinary.uploader.upload(
      `data:${contentType};base64,${base64Image}`,
      {
        agent: cloudinaryAgent,
        folder: `${CLOUDINARY_FOLDER}/${BANNER_SUBFOLDER}`,
        public_id: userId,
        overwrite: true,
        invalidate: true,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        transformation: [
          {
            width: BANNER_WIDTH,
            height: BANNER_HEIGHT,
            crop: "fill",
            gravity: "auto",
            quality: "auto",
          },
        ],
      },
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Cloudinary upload of the banner of user ${userId} (${image.length} bytes, ${contentType}) failed: ${inspect(err, { depth: null })}\n`,
    );
    if (
      typeof err === "object" &&
      err !== null &&
      "http_code" in err &&
      err.http_code === 400
    ) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  try {
    await pool.query(
      "UPDATE users SET banner_url = $2, banner_public_id = $3 WHERE id = $1",
      [userId, uploaded.secure_url, uploaded.public_id],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Saving the new banner (public_id ${uploaded.public_id}) of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const previousPublicId = previousRow.banner_public_id;
  if (previousPublicId !== null && previousPublicId !== uploaded.public_id) {
    try {
      await cloudinary.uploader.destroy(previousPublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      process.stderr.write(
        `[PROFILE_BANNER] Deleting the old banner ${previousPublicId} of user ${userId} failed, it is now an orphan in Cloudinary: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Reading back the profile of user ${userId} after the banner upload failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "updated", profile: profile };
};

// ===========================================================================
// DELETE /profile/avatar
// ===========================================================================

export type RemoveImageResult =
  | { outcome: "removed"; profile: PublicProfile }
  | { outcome: "user_not_found" };

// RETURNING old.* (Postgres 18+, same requirement as uuidv7()) gives the value from
// before this UPDATE, read atomically, so two parallel deletes can't both miss it.
// The database is cleared first, so the user sees the change even if Cloudinary is
// down. A failed Cloudinary delete is logged with the public_id for manual cleanup.
export const removeAvatar = async (
  userId: string,
): Promise<RemoveImageResult> => {
  let previous;
  try {
    previous = await pool.query<{ avatar_public_id: string | null }>(
      `UPDATE users
          SET avatar_url = NULL, avatar_public_id = NULL
        WHERE id = $1
        RETURNING old.avatar_public_id AS avatar_public_id`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR_REMOVE] Clearing the avatar of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const previousRow = previous.rows[0];
  if (previousRow === undefined) {
    return { outcome: "user_not_found" };
  }

  const previousPublicId = previousRow.avatar_public_id;
  if (previousPublicId !== null) {
    try {
      await cloudinary.uploader.destroy(previousPublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      process.stderr.write(
        `[PROFILE_AVATAR_REMOVE] Deleting avatar ${previousPublicId} of user ${userId} from Cloudinary failed, it is now an orphan: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR_REMOVE] Reading back the profile of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "removed", profile: profile };
};

// ===========================================================================
// DELETE /profile/banner
// ===========================================================================

export const removeBanner = async (
  userId: string,
): Promise<RemoveImageResult> => {
  let previous;
  try {
    previous = await pool.query<{ banner_public_id: string | null }>(
      `UPDATE users
          SET banner_url = NULL, banner_public_id = NULL
        WHERE id = $1
        RETURNING old.banner_public_id AS banner_public_id`,
      [userId],
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER_REMOVE] Clearing the banner of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const previousRow = previous.rows[0];
  if (previousRow === undefined) {
    return { outcome: "user_not_found" };
  }

  const previousPublicId = previousRow.banner_public_id;
  if (previousPublicId !== null) {
    try {
      await cloudinary.uploader.destroy(previousPublicId, CLOUDINARY_DESTROY_OPTIONS);
    } catch (err) {
      process.stderr.write(
        `[PROFILE_BANNER_REMOVE] Deleting banner ${previousPublicId} of user ${userId} from Cloudinary failed, it is now an orphan: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let profile;
  try {
    profile = await getPublicProfile(userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER_REMOVE] Reading back the profile of user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (profile === null) {
    return { outcome: "user_not_found" };
  }

  return { outcome: "removed", profile: profile };
};
