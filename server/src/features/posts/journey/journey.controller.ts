// src/features/posts/journey/journey.controller.ts
//
// HTTP layer for the journey (changelog) of PROJECT posts.
//   GET    /posts/:postId/journey              all entries, newest first  (optionalAuth)
//   POST   /posts/:postId/journey              add an entry, multipart    (requireAuth, requireVerifiedEmail)
//   PATCH  /posts/:postId/journey/:entryId     edit an entry, multipart   (requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId/journey/:entryId     delete an entry            (requireAuth)
//
// An entry may have one image (multipart field "image") and one link. Its description
// is plain text (no HTML).
//
// All writes count against the per-account POST_PART_WRITE limit (fails CLOSED, 503,
// when Redis is down).
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import { z } from "zod";
import { redis } from "../../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  POST_PART_WRITE_LIMIT_PER_ACCOUNT,
  POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../../config/env.ts";
import {
  createJourneyFieldsSchema,
  partIdSchema,
  postIdSchema,
  updateJourneyFieldsSchema,
} from "../posts.schema.ts";
import {
  createJourneyEntry,
  deleteJourneyEntry,
  getJourney,
  updateJourneyEntry,
} from "./journey.service.ts";
import {
  MAX_JOURNEY_ENTRIES_PER_PROJECT,
  PART_FIELDS_MAX_COUNT,
  PART_IMAGE_FIELD,
  PART_IMAGE_MAX_BYTES,
  POST_FIELD_MAX_BYTES,
} from "../posts.types.ts";
import type { AllowedPostImageType, IncomingPostImage } from "../posts.types.ts";

// Multipart parser for journey entries: text fields plus at most ONE image, in memory.
const journeyImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: PART_IMAGE_MAX_BYTES,
    files: 1,
    fields: PART_FIELDS_MAX_COUNT,
    fieldSize: POST_FIELD_MAX_BYTES,
    parts: 1 + PART_FIELDS_MAX_COUNT,
  },
}).single(PART_IMAGE_FIELD);

// ===========================================================================
// GET /posts/:postId/journey   (optionalAuth)
// ===========================================================================
export const getJourneyController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  let result;
  try {
    let viewerId: string | null = null;
    if (req.authUser !== undefined) {
      viewerId = req.authUser.userId;
    }
    result = await getJourney(parsedPostId.data, viewerId);
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_GET] Reading the journey of post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this project's journey. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ entries: result.entries });
};

// ===========================================================================
// POST /posts/:postId/journey   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createJourneyEntryController = async (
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

  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  const postId = parsedPostId.data;

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the entry as a form." },
    });
    return;
  }

  // Counted BEFORE the upload is read.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_CREATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_PART_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've made a lot of changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      journeyImageUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_CREATE] Reading the multipart body of user ${authUser.userId} for post ${postId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "The image can be at most 8 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: "A journey entry can have one image." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FIELD_VALUE") {
        res.status(413).json({
          error: { code: "FIELD_TOO_LARGE", message: "Some of the text is too long." },
        });
        return;
      }
    }
    res.status(400).json({
      error: { code: "INVALID_UPLOAD", message: "We couldn't read that form. Please try again." },
    });
    return;
  }

  // --- Text fields --------------------------------------------------------------------
  const parsedFields = createJourneyFieldsSchema.safeParse(req.body);
  if (!parsedFields.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedFields.error).fieldErrors,
      },
    });
    return;
  }
  const fields = parsedFields.data;

  let linkUrl = null;
  if (fields.linkUrl !== undefined && fields.linkUrl !== "") {
    linkUrl = fields.linkUrl;
  }

  // --- Image file (optional) -----------------------------------------------------------
  let image: IncomingPostImage | null = null;
  if (req.file !== undefined) {
    if (!CLOUDINARY_ENABLED) {
      res.status(503).json({
        error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
      });
      return;
    }

    const fileBody = req.file.buffer;
    if (fileBody.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "The image is empty. Please choose another file." },
      });
      return;
    }

    // Never trust the declared type: read the file's first bytes ("magic numbers").
    let detectedType: AllowedPostImageType | null = null;
    if (fileBody.length >= 3 && fileBody[0] === 0xff && fileBody[1] === 0xd8 && fileBody[2] === 0xff) {
      detectedType = "image/jpeg";
    }
    if (
      fileBody.length >= 8 &&
      fileBody[0] === 0x89 &&
      fileBody[1] === 0x50 &&
      fileBody[2] === 0x4e &&
      fileBody[3] === 0x47 &&
      fileBody[4] === 0x0d &&
      fileBody[5] === 0x0a &&
      fileBody[6] === 0x1a &&
      fileBody[7] === 0x0a
    ) {
      detectedType = "image/png";
    }
    if (
      fileBody.length >= 12 &&
      fileBody[0] === 0x52 &&
      fileBody[1] === 0x49 &&
      fileBody[2] === 0x46 &&
      fileBody[3] === 0x46 &&
      fileBody[8] === 0x57 &&
      fileBody[9] === 0x45 &&
      fileBody[10] === 0x42 &&
      fileBody[11] === 0x50
    ) {
      detectedType = "image/webp";
    }

    if (detectedType === null) {
      res.status(415).json({
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
      });
      return;
    }
    image = { buffer: fileBody, contentType: detectedType };
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await createJourneyEntry(
      authUser.userId,
      authUser.role,
      postId,
      {
        version: fields.version,
        date: fields.date,
        title: fields.title,
        description: fields.description,
        category: fields.category,
        linkUrl: linkUrl,
      },
      image,
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_CREATE] Adding a journey entry to post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this entry. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "entry_not_found") {
    res.status(404).json({
      error: { code: "ENTRY_NOT_FOUND", message: "We couldn't find that journey entry." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only change your own posts." },
    });
    return;
  }
  if (result.outcome === "wrong_category") {
    res.status(409).json({
      error: { code: "WRONG_CATEGORY", message: "Only projects have a journey." },
    });
    return;
  }
  if (result.outcome === "too_many_entries") {
    res.status(409).json({
      error: {
        code: "TOO_MANY_ENTRIES",
        message: `A project can have at most ${MAX_JOURNEY_ENTRIES_PER_PROJECT} journey entries.`,
      },
    });
    return;
  }
  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "The image couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your image. Please try again." },
    });
    return;
  }

  res.status(201).json({ entry: result.entry });
};

// ===========================================================================
// PATCH /posts/:postId/journey/:entryId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateJourneyEntryController = async (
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

  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  const postId = parsedPostId.data;

  const parsedEntryId = partIdSchema.safeParse(req.params["entryId"]);
  if (!parsedEntryId.success) {
    res.status(404).json({
      error: { code: "ENTRY_NOT_FOUND", message: "We couldn't find that journey entry." },
    });
    return;
  }
  const entryId = parsedEntryId.data;

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the entry as a form." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_UPDATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_PART_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've made a lot of changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      journeyImageUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_UPDATE] Reading the multipart body of user ${authUser.userId} for journey entry ${entryId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "The image can be at most 8 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: "A journey entry can have one image." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FIELD_VALUE") {
        res.status(413).json({
          error: { code: "FIELD_TOO_LARGE", message: "Some of the text is too long." },
        });
        return;
      }
    }
    res.status(400).json({
      error: { code: "INVALID_UPLOAD", message: "We couldn't read that form. Please try again." },
    });
    return;
  }

  // --- Text fields --------------------------------------------------------------------
  const parsedFields = updateJourneyFieldsSchema.safeParse(req.body);
  if (!parsedFields.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedFields.error).fieldErrors,
      },
    });
    return;
  }
  const fields = parsedFields.data;

  let removeImage = false;
  if (fields.removeImage === "true") {
    removeImage = true;
  }

  if (
    fields.version === undefined &&
    fields.date === undefined &&
    fields.title === undefined &&
    fields.description === undefined &&
    fields.category === undefined &&
    fields.linkUrl === undefined &&
    !removeImage &&
    req.file === undefined
  ) {
    res.status(400).json({
      error: { code: "NOTHING_TO_UPDATE", message: "There's nothing to change." },
    });
    return;
  }

  // "" clears the link.
  let linkUrl: string | null | undefined = undefined;
  if (fields.linkUrl !== undefined) {
    if (fields.linkUrl === "") {
      linkUrl = null;
    } else {
      linkUrl = fields.linkUrl;
    }
  }

  // --- Image file (optional) -----------------------------------------------------------
  let image: IncomingPostImage | null = null;
  if (req.file !== undefined) {
    if (!CLOUDINARY_ENABLED) {
      res.status(503).json({
        error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
      });
      return;
    }

    const fileBody = req.file.buffer;
    if (fileBody.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "The image is empty. Please choose another file." },
      });
      return;
    }

    let detectedType: AllowedPostImageType | null = null;
    if (fileBody.length >= 3 && fileBody[0] === 0xff && fileBody[1] === 0xd8 && fileBody[2] === 0xff) {
      detectedType = "image/jpeg";
    }
    if (
      fileBody.length >= 8 &&
      fileBody[0] === 0x89 &&
      fileBody[1] === 0x50 &&
      fileBody[2] === 0x4e &&
      fileBody[3] === 0x47 &&
      fileBody[4] === 0x0d &&
      fileBody[5] === 0x0a &&
      fileBody[6] === 0x1a &&
      fileBody[7] === 0x0a
    ) {
      detectedType = "image/png";
    }
    if (
      fileBody.length >= 12 &&
      fileBody[0] === 0x52 &&
      fileBody[1] === 0x49 &&
      fileBody[2] === 0x46 &&
      fileBody[3] === 0x46 &&
      fileBody[8] === 0x57 &&
      fileBody[9] === 0x45 &&
      fileBody[10] === 0x42 &&
      fileBody[11] === 0x50
    ) {
      detectedType = "image/webp";
    }

    if (detectedType === null) {
      res.status(415).json({
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP image." },
      });
      return;
    }
    image = { buffer: fileBody, contentType: detectedType };
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await updateJourneyEntry(
      authUser.userId,
      authUser.role,
      postId,
      entryId,
      {
        version: fields.version,
        date: fields.date,
        title: fields.title,
        description: fields.description,
        category: fields.category,
        linkUrl: linkUrl,
        removeImage: removeImage,
      },
      image,
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_UPDATE] Editing journey entry ${entryId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this entry. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "entry_not_found") {
    res.status(404).json({
      error: { code: "ENTRY_NOT_FOUND", message: "We couldn't find that journey entry." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only change your own posts." },
    });
    return;
  }
  if (result.outcome === "wrong_category") {
    res.status(409).json({
      error: { code: "WRONG_CATEGORY", message: "Only projects have a journey." },
    });
    return;
  }
  if (result.outcome === "too_many_entries") {
    res.status(409).json({
      error: {
        code: "TOO_MANY_ENTRIES",
        message: `A project can have at most ${MAX_JOURNEY_ENTRIES_PER_PROJECT} journey entries.`,
      },
    });
    return;
  }
  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "The image couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your image. Please try again." },
    });
    return;
  }

  res.status(200).json({ entry: result.entry });
};

// ===========================================================================
// DELETE /posts/:postId/journey/:entryId   (requireAuth)
// ===========================================================================
export const deleteJourneyEntryController = async (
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

  const parsedPostId = postIdSchema.safeParse(req.params["postId"]);
  if (!parsedPostId.success) {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  const postId = parsedPostId.data;

  const parsedEntryId = partIdSchema.safeParse(req.params["entryId"]);
  if (!parsedEntryId.success) {
    res.status(404).json({
      error: { code: "ENTRY_NOT_FOUND", message: "We couldn't find that journey entry." },
    });
    return;
  }
  const entryId = parsedEntryId.data;

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_DELETE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_PART_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've made a lot of changes in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await deleteJourneyEntry(authUser.userId, authUser.role, postId, entryId);
  } catch (err) {
    process.stderr.write(
      `[JOURNEY_DELETE] Deleting journey entry ${entryId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this entry. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "entry_not_found") {
    res.status(404).json({
      error: { code: "ENTRY_NOT_FOUND", message: "We couldn't find that journey entry." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only change your own posts." },
    });
    return;
  }

  res.status(200).json({ deleted: true });
};
