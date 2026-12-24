// src/features/profile/profile.controller.ts
//
// HTTP layer of the profile feature. Every change needs a logged-in user with a
// verified email (requireAuth + requireVerifiedEmail in profile.routes.ts) and counts
// against the per-account PROFILE rate limit, shared with password changes.
// The rate limit fails CLOSED (503) like the other auth limits.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  PROFILE_LIMIT_PER_ACCOUNT,
  PROFILE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
  THEME_LIMIT_PER_ACCOUNT,
  THEME_LIMIT_WINDOW_SECONDS,
} from "../../config/env.ts";
import { updateProfileSchema, updateThemeSchema } from "./profile.schema.ts";
import {
  getPublicProfileByUsername,
  removeAvatar,
  removeBanner,
  replaceAvatar,
  replaceBanner,
  updateProfile,
  updateTheme,
} from "./profile.service.ts";
import type { AllowedImageContentType } from "./profile.types.ts";

// ===========================================================================
// GET /profile/u/:username   (public)
// ===========================================================================
export const getPublicProfileController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const rawUsername = req.params["username"];

  // Anything that can't be a username can't exist: answer 404 without a query.
  if (
    typeof rawUsername !== "string" ||
    !/^[A-Za-z0-9._]{1,20}$/.test(rawUsername)
  ) {
    res.status(404).json({
      error: { code: "PROFILE_NOT_FOUND", message: "We couldn't find that profile." },
    });
    return;
  }

  let profile;
  try {
    profile = await getPublicProfileByUsername(rawUsername);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_PUBLIC] Loading the public profile "${rawUsername}" failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this profile. Please try again." },
    });
    return;
  }

  if (profile === null) {
    res.status(404).json({
      error: { code: "PROFILE_NOT_FOUND", message: "We couldn't find that profile." },
    });
    return;
  }

  res.status(200).json({ profile: profile });
};

// ===========================================================================
// PATCH /profile   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateProfileController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_UPDATE] Profile rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await updateProfile(authUser.userId, {
      username: parsed.data.username,
      displayName: parsed.data.displayName,
      bio: parsed.data.bio,
      title: parsed.data.title,
      location: parsed.data.location,
      githubUrl: parsed.data.githubUrl,
      xUrl: parsed.data.xUrl,
      websiteUrl: parsed.data.websiteUrl,
    });
  } catch (err) {
    process.stderr.write(
      `[PROFILE_UPDATE] Updating the profile of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your profile. Please try again." },
    });
    return;
  }

  if (result.outcome === "username_taken") {
    res.status(409).json({
      error: {
        code: "USERNAME_TAKEN",
        message: "That username is already taken. Please choose another one.",
        fields: { username: ["That username is already taken."] },
      },
    });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};

// ===========================================================================
// PUT /profile/theme   (requireAuth)
// Body: { theme: "light" | "dark" | "system" }. No verified email needed: it only
// changes how the site looks for this member. Its own rate limit, so switching
// themes never uses up the profile limit (shared with password changes).
// ===========================================================================
export const updateThemeController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const parsed = updateThemeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please choose light, dark or system.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:theme:account:${authUser.userId}`,
      THEME_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_THEME] Theme rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > THEME_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many theme changes in a short time. Your choice still applies on this device.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await updateTheme(authUser.userId, parsed.data.theme);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_THEME] Saving the theme of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your theme. It still applies on this device." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};

// ===========================================================================
// PUT /profile/avatar   (requireAuth, requireVerifiedEmail, express.raw)
// Body: the image file itself, Content-Type image/jpeg | image/png | image/webp.
// ===========================================================================
export const uploadAvatarController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  if (!CLOUDINARY_ENABLED) {
    res.status(503).json({
      error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
    });
    return;
  }

  // express.raw only fills req.body with a Buffer for the allowed Content-Types.
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body)) {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
    });
    return;
  }
  if (body.length === 0) {
    res.status(400).json({
      error: { code: "EMPTY_IMAGE", message: "Please choose an image to upload." },
    });
    return;
  }

  // Never trust the Content-Type header: read the file's first bytes ("magic
  // numbers") to see what it really is.
  let detectedType: AllowedImageContentType | null = null;
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    detectedType = "image/jpeg";
  }
  if (
    body.length >= 8 &&
    body[0] === 0x89 &&
    body[1] === 0x50 &&
    body[2] === 0x4e &&
    body[3] === 0x47 &&
    body[4] === 0x0d &&
    body[5] === 0x0a &&
    body[6] === 0x1a &&
    body[7] === 0x0a
  ) {
    detectedType = "image/png";
  }
  if (
    body.length >= 12 &&
    body[0] === 0x52 &&
    body[1] === 0x49 &&
    body[2] === 0x46 &&
    body[3] === 0x46 &&
    body[8] === 0x57 &&
    body[9] === 0x45 &&
    body[10] === 0x42 &&
    body[11] === 0x50
  ) {
    detectedType = "image/webp";
  }
  if (detectedType === null) {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Profile rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await replaceAvatar(authUser.userId, body, detectedType);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR] Replacing the avatar of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your profile picture. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "We couldn't read this image. Please try a different file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your picture right now. Please try again in a moment." },
    });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};

// ===========================================================================
// PUT /profile/banner   (requireAuth, requireVerifiedEmail, express.raw)
// ===========================================================================
export const uploadBannerController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  if (!CLOUDINARY_ENABLED) {
    res.status(503).json({
      error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
    });
    return;
  }

  const body: unknown = req.body;
  if (!Buffer.isBuffer(body)) {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
    });
    return;
  }
  if (body.length === 0) {
    res.status(400).json({
      error: { code: "EMPTY_IMAGE", message: "Please choose an image to upload." },
    });
    return;
  }

  let detectedType: AllowedImageContentType | null = null;
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    detectedType = "image/jpeg";
  }
  if (
    body.length >= 8 &&
    body[0] === 0x89 &&
    body[1] === 0x50 &&
    body[2] === 0x4e &&
    body[3] === 0x47 &&
    body[4] === 0x0d &&
    body[5] === 0x0a &&
    body[6] === 0x1a &&
    body[7] === 0x0a
  ) {
    detectedType = "image/png";
  }
  if (
    body.length >= 12 &&
    body[0] === 0x52 &&
    body[1] === 0x49 &&
    body[2] === 0x46 &&
    body[3] === 0x46 &&
    body[8] === 0x57 &&
    body[9] === 0x45 &&
    body[10] === 0x42 &&
    body[11] === 0x50
  ) {
    detectedType = "image/webp";
  }
  if (detectedType === null) {
    res.status(415).json({
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Profile rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await replaceBanner(authUser.userId, body, detectedType);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER] Replacing the banner of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your banner. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "We couldn't read this image. Please try a different file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your banner right now. Please try again in a moment." },
    });
    return;
  }
  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};

// ===========================================================================
// DELETE /profile/avatar   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const deleteAvatarController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR_REMOVE] Profile rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await removeAvatar(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_AVATAR_REMOVE] Removing the avatar of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove your profile picture. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};

// ===========================================================================
// DELETE /profile/banner   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const deleteBannerController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:profile:account:${authUser.userId}`,
      PROFILE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER_REMOVE] Profile rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > PROFILE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await removeBanner(authUser.userId);
  } catch (err) {
    process.stderr.write(
      `[PROFILE_BANNER_REMOVE] Removing the banner of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove your banner. Please try again." },
    });
    return;
  }

  if (result.outcome === "user_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(200).json({ user: result.profile });
};
