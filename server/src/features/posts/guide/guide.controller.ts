// src/features/posts/guide/guide.controller.ts
//
// HTTP layer for the steps and sections of GUIDE posts.
//   GET    /posts/:postId/steps                                  the outline (titles)     (optionalAuth)
//   GET    /posts/:postId/steps/:stepId                          one step in full         (optionalAuth)
//   POST   /posts/:postId/steps                                  add a step, JSON         (requireAuth, requireVerifiedEmail)
//   PATCH  /posts/:postId/steps/:stepId                          edit / move a step, JSON (requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId/steps/:stepId                          delete a step            (requireAuth)
//   POST   /posts/:postId/steps/:stepId/sections                 add a section, multipart (requireAuth, requireVerifiedEmail)
//   PATCH  /posts/:postId/steps/:stepId/sections/:sectionId      edit a section, multipart(requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId/steps/:stepId/sections/:sectionId      delete a section         (requireAuth)
//
// A long guide is never sent at once: the outline has titles and positions only, and
// a step's description and sections come with GET .../steps/:stepId when it is opened.
// Every write answers with { steps, step }: the new outline (adding, moving or
// deleting one item moves the others) and the full step that changed (null after
// deleting a step).
//
// Step descriptions and section contents are rich text HTML and are SANITIZED here with
// the same rules as post content. A section may have one image (multipart field
// "image") and one YouTube video link.
//
// All writes count against the per-account POST_PART_WRITE limit (fails CLOSED, 503,
// when Redis is down).
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { CONTENT_SANITIZE_OPTIONS, TEXT_ONLY_OPTIONS } from "../posts.sanitize.ts";
import { redis } from "../../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  POST_PART_WRITE_LIMIT_PER_ACCOUNT,
  POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../../config/env.ts";
import {
  createSectionFieldsSchema,
  createStepSchema,
  partIdSchema,
  postIdSchema,
  updateSectionFieldsSchema,
  updateStepSchema,
} from "../posts.schema.ts";
import {
  createSection,
  createStep,
  deleteSection,
  deleteStep,
  getGuideOutline,
  getStep,
  updateSection,
  updateStep,
} from "./guide.service.ts";
import {
  MAX_SECTIONS_PER_STEP,
  MAX_STEPS_PER_GUIDE,
  PART_FIELDS_MAX_COUNT,
  PART_IMAGE_FIELD,
  PART_IMAGE_MAX_BYTES,
  POST_FIELD_MAX_BYTES,
  SECTION_CONTENT_IMAGES_MAX,
  SECTION_CONTENT_TEXT_MAX_LENGTH,
  STEP_DESCRIPTION_IMAGES_MAX,
  SECTION_CONTENT_TEXT_MIN_LENGTH,
  STEP_DESCRIPTION_HTML_MAX_LENGTH,
  STEP_DESCRIPTION_TEXT_MAX_LENGTH,
  STEP_DESCRIPTION_TEXT_MIN_LENGTH,
  SECTION_CONTENT_HTML_MAX_LENGTH,
} from "../posts.types.ts";
import type { AllowedPostImageType, IncomingPostImage } from "../posts.types.ts";

// Multipart parser for sections: text fields plus at most ONE image, in memory.
const sectionImageUpload = multer({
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
// GET /posts/:postId/steps   (optionalAuth)   the outline: titles and positions only
// ===========================================================================
export const getGuideOutlineController = async (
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
    result = await getGuideOutline(parsedPostId.data, viewerId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_OUTLINE_GET] Reading the outline of post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this guide. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ steps: result.steps });
};

// ===========================================================================
// GET /posts/:postId/steps/:stepId   (optionalAuth)   one step in full
// ===========================================================================
export const getStepController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }

  let result;
  try {
    let viewerId: string | null = null;
    if (req.authUser !== undefined) {
      viewerId = req.authUser.userId;
    }
    result = await getStep(parsedPostId.data, parsedStepId.data, viewerId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_GET] Reading step ${parsedStepId.data} of post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this step. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }

  res.status(200).json({ step: result.step });
};

// ===========================================================================
// POST /posts/:postId/steps   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createStepController = async (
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

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the step as JSON." },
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
      `[GUIDE_STEP_CREATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  const parsedBody = createStepSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }
  const body = parsedBody.data;

  let description;
  let descriptionText;
  try {
    description = sanitizeHtml(body.description, CONTENT_SANITIZE_OPTIONS);
    descriptionText = sanitizeHtml(description, TEXT_ONLY_OPTIONS).trim();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_CREATE] Sanitizing a step description from user ${authUser.userId} for post ${postId} (${body.description.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this step. Please try again." },
    });
    return;
  }
  if (descriptionText.length < STEP_DESCRIPTION_TEXT_MIN_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { description: [`The description must be at least ${STEP_DESCRIPTION_TEXT_MIN_LENGTH} characters.`] },
      },
    });
    return;
  }
  if (descriptionText.length > STEP_DESCRIPTION_TEXT_MAX_LENGTH || description.length > STEP_DESCRIPTION_HTML_MAX_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { description: [`The description can be at most ${STEP_DESCRIPTION_TEXT_MAX_LENGTH} characters.`] },
      },
    });
    return;
  }

  // The pictures inside the description, read from the SANITIZED HTML (sanitize-html
  // always writes src="..." with double quotes and & as &amp;).
  const descriptionImageUrls: string[] = [];
  const descriptionImageUrlsPattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
  let descriptionImageUrlsMatch = descriptionImageUrlsPattern.exec(description);
  while (descriptionImageUrlsMatch !== null) {
    const rawUrl = descriptionImageUrlsMatch[1];
    if (rawUrl !== undefined) {
      const imageUrl = rawUrl.replaceAll("&amp;", "&");
      if (!descriptionImageUrls.includes(imageUrl)) {
        descriptionImageUrls.push(imageUrl);
      }
    }
    descriptionImageUrlsMatch = descriptionImageUrlsPattern.exec(description);
  }
  if (descriptionImageUrls.length > STEP_DESCRIPTION_IMAGES_MAX) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { description: [`The description can show at most ${STEP_DESCRIPTION_IMAGES_MAX} pictures.`] },
      },
    });
    return;
  }

  let position = null;
  if (body.position !== undefined) {
    position = body.position;
  }

  let result;
  try {
    result = await createStep(authUser.userId, authUser.role, postId, {
      title: body.title,
      description: description,
      position: position,
      contentImageUrls: descriptionImageUrls,
    });
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_CREATE] Adding a step to post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this step. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_steps") {
    res.status(409).json({
      error: { code: "TOO_MANY_STEPS", message: `A guide can have at most ${MAX_STEPS_PER_GUIDE} steps.` },
    });
    return;
  }

  res.status(201).json({ steps: result.steps, step: result.step });
};

// ===========================================================================
// PATCH /posts/:postId/steps/:stepId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateStepController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  const stepId = parsedStepId.data;

  if (!req.is("application/json")) {
    res.status(415).json({
      error: { code: "JSON_REQUIRED", message: "Please send the step as JSON." },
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
      `[GUIDE_STEP_UPDATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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

  const parsedBody = updateStepSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }
  const body = parsedBody.data;

  if (body.title === undefined && body.description === undefined && body.position === undefined) {
    res.status(400).json({
      error: { code: "NOTHING_TO_UPDATE", message: "There's nothing to change." },
    });
    return;
  }

  let description: string | undefined = undefined;
  let descriptionImageUrls: string[] | undefined = undefined;
  if (body.description !== undefined) {
    let sanitizedDescription;
    let descriptionText;
    try {
      sanitizedDescription = sanitizeHtml(body.description, CONTENT_SANITIZE_OPTIONS);
      descriptionText = sanitizeHtml(sanitizedDescription, TEXT_ONLY_OPTIONS).trim();
    } catch (err) {
      process.stderr.write(
        `[GUIDE_STEP_UPDATE] Sanitizing the description of step ${stepId} from user ${authUser.userId} (${body.description.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "We couldn't save this step. Please try again." },
      });
      return;
    }
    if (descriptionText.length < STEP_DESCRIPTION_TEXT_MIN_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { description: [`The description must be at least ${STEP_DESCRIPTION_TEXT_MIN_LENGTH} characters.`] },
        },
      });
      return;
    }
    if (
      descriptionText.length > STEP_DESCRIPTION_TEXT_MAX_LENGTH ||
      sanitizedDescription.length > STEP_DESCRIPTION_HTML_MAX_LENGTH
    ) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { description: [`The description can be at most ${STEP_DESCRIPTION_TEXT_MAX_LENGTH} characters.`] },
        },
      });
      return;
    }
    // The pictures inside the description, read from the SANITIZED HTML (sanitize-html
    // always writes src="..." with double quotes and & as &amp;).
    const foundImageUrls: string[] = [];
    const foundImageUrlsPattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
    let foundImageUrlsMatch = foundImageUrlsPattern.exec(sanitizedDescription);
    while (foundImageUrlsMatch !== null) {
      const rawUrl = foundImageUrlsMatch[1];
      if (rawUrl !== undefined) {
        const imageUrl = rawUrl.replaceAll("&amp;", "&");
        if (!foundImageUrls.includes(imageUrl)) {
          foundImageUrls.push(imageUrl);
        }
      }
      foundImageUrlsMatch = foundImageUrlsPattern.exec(sanitizedDescription);
    }
    if (foundImageUrls.length > STEP_DESCRIPTION_IMAGES_MAX) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { description: [`The description can show at most ${STEP_DESCRIPTION_IMAGES_MAX} pictures.`] },
        },
      });
      return;
    }

    description = sanitizedDescription;
    descriptionImageUrls = foundImageUrls;
  }

  let result;
  try {
    result = await updateStep(authUser.userId, authUser.role, postId, stepId, {
      title: body.title,
      description: description,
      position: body.position,
      contentImageUrls: descriptionImageUrls,
    });
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_UPDATE] Editing step ${stepId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this step. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_steps") {
    res.status(409).json({
      error: { code: "TOO_MANY_STEPS", message: `A guide can have at most ${MAX_STEPS_PER_GUIDE} steps.` },
    });
    return;
  }

  res.status(200).json({ steps: result.steps, step: result.step });
};

// ===========================================================================
// DELETE /posts/:postId/steps/:stepId   (requireAuth)
// ===========================================================================
export const deleteStepController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  const stepId = parsedStepId.data;

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_DELETE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await deleteStep(authUser.userId, authUser.role, postId, stepId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_STEP_DELETE] Deleting step ${stepId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this step. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_steps") {
    res.status(409).json({
      error: { code: "TOO_MANY_STEPS", message: `A guide can have at most ${MAX_STEPS_PER_GUIDE} steps.` },
    });
    return;
  }

  res.status(200).json({ steps: result.steps, step: result.step });
};

// ===========================================================================
// POST /posts/:postId/steps/:stepId/sections   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createSectionController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  const stepId = parsedStepId.data;

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the section as a form." },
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
      `[GUIDE_SECTION_CREATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
      sectionImageUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Reading the multipart body of user ${authUser.userId} for step ${stepId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
          error: { code: "TOO_MANY_IMAGES", message: "A section can have one image." },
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
  const parsedFields = createSectionFieldsSchema.safeParse(req.body);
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

  let content;
  let contentText;
  try {
    content = sanitizeHtml(fields.content, CONTENT_SANITIZE_OPTIONS);
    contentText = sanitizeHtml(content, TEXT_ONLY_OPTIONS).trim();
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Sanitizing section content from user ${authUser.userId} for step ${stepId} (${fields.content.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this section. Please try again." },
    });
    return;
  }
  if (contentText.length < SECTION_CONTENT_TEXT_MIN_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content must be at least ${SECTION_CONTENT_TEXT_MIN_LENGTH} characters.`] },
      },
    });
    return;
  }
  if (contentText.length > SECTION_CONTENT_TEXT_MAX_LENGTH || content.length > SECTION_CONTENT_HTML_MAX_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content can be at most ${SECTION_CONTENT_TEXT_MAX_LENGTH} characters.`] },
      },
    });
    return;
  }

  // The pictures inside the content, read from the SANITIZED HTML (sanitize-html
  // always writes src="..." with double quotes and & as &amp;).
  const contentImageUrls: string[] = [];
  const contentImageUrlsPattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
  let contentImageUrlsMatch = contentImageUrlsPattern.exec(content);
  while (contentImageUrlsMatch !== null) {
    const rawUrl = contentImageUrlsMatch[1];
    if (rawUrl !== undefined) {
      const imageUrl = rawUrl.replaceAll("&amp;", "&");
      if (!contentImageUrls.includes(imageUrl)) {
        contentImageUrls.push(imageUrl);
      }
    }
    contentImageUrlsMatch = contentImageUrlsPattern.exec(content);
  }
  if (contentImageUrls.length > SECTION_CONTENT_IMAGES_MAX) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content can show at most ${SECTION_CONTENT_IMAGES_MAX} pictures.`] },
      },
    });
    return;
  }

  let title = null;
  if (fields.title !== undefined && fields.title !== "") {
    title = fields.title;
  }
  let videoUrl = null;
  if (fields.videoUrl !== undefined && fields.videoUrl !== "") {
    videoUrl = fields.videoUrl;
  }
  let position = null;
  if (fields.position !== undefined) {
    position = fields.position;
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
    result = await createSection(
      authUser.userId,
      authUser.role,
      postId,
      stepId,
      {
        title: title,
        content: content,
        videoUrl: videoUrl,
        position: position,
        contentImageUrls: contentImageUrls,
      },
      image,
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_CREATE] Adding a section to step ${stepId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this section. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  if (result.outcome === "section_not_found") {
    res.status(404).json({
      error: { code: "SECTION_NOT_FOUND", message: "We couldn't find that section." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_sections") {
    res.status(409).json({
      error: { code: "TOO_MANY_SECTIONS", message: `A step can have at most ${MAX_SECTIONS_PER_STEP} sections.` },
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

  res.status(201).json({ steps: result.steps, step: result.step });
};

// ===========================================================================
// PATCH /posts/:postId/steps/:stepId/sections/:sectionId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updateSectionController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  const stepId = parsedStepId.data;

  const parsedSectionId = partIdSchema.safeParse(req.params["sectionId"]);
  if (!parsedSectionId.success) {
    res.status(404).json({
      error: { code: "SECTION_NOT_FOUND", message: "We couldn't find that section." },
    });
    return;
  }
  const sectionId = parsedSectionId.data;

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the section as a form." },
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
      `[GUIDE_SECTION_UPDATE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
      sectionImageUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Reading the multipart body of user ${authUser.userId} for section ${sectionId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
          error: { code: "TOO_MANY_IMAGES", message: "A section can have one image." },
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
  const parsedFields = updateSectionFieldsSchema.safeParse(req.body);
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
    fields.title === undefined &&
    fields.content === undefined &&
    fields.videoUrl === undefined &&
    fields.position === undefined &&
    !removeImage &&
    req.file === undefined
  ) {
    res.status(400).json({
      error: { code: "NOTHING_TO_UPDATE", message: "There's nothing to change." },
    });
    return;
  }

  let content: string | undefined = undefined;
  let contentImageUrls: string[] | undefined = undefined;
  if (fields.content !== undefined) {
    let sanitizedContent;
    let contentText;
    try {
      sanitizedContent = sanitizeHtml(fields.content, CONTENT_SANITIZE_OPTIONS);
      contentText = sanitizeHtml(sanitizedContent, TEXT_ONLY_OPTIONS).trim();
    } catch (err) {
      process.stderr.write(
        `[GUIDE_SECTION_UPDATE] Sanitizing the content of section ${sectionId} from user ${authUser.userId} (${fields.content.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "We couldn't save this section. Please try again." },
      });
      return;
    }
    if (contentText.length < SECTION_CONTENT_TEXT_MIN_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content must be at least ${SECTION_CONTENT_TEXT_MIN_LENGTH} characters.`] },
        },
      });
      return;
    }
    if (
      contentText.length > SECTION_CONTENT_TEXT_MAX_LENGTH ||
      sanitizedContent.length > SECTION_CONTENT_HTML_MAX_LENGTH
    ) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content can be at most ${SECTION_CONTENT_TEXT_MAX_LENGTH} characters.`] },
        },
      });
      return;
    }
    // The pictures inside the content, read from the SANITIZED HTML (sanitize-html
    // always writes src="..." with double quotes and & as &amp;).
    const foundImageUrls: string[] = [];
    const foundImageUrlsPattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
    let foundImageUrlsMatch = foundImageUrlsPattern.exec(sanitizedContent);
    while (foundImageUrlsMatch !== null) {
      const rawUrl = foundImageUrlsMatch[1];
      if (rawUrl !== undefined) {
        const imageUrl = rawUrl.replaceAll("&amp;", "&");
        if (!foundImageUrls.includes(imageUrl)) {
          foundImageUrls.push(imageUrl);
        }
      }
      foundImageUrlsMatch = foundImageUrlsPattern.exec(sanitizedContent);
    }
    if (foundImageUrls.length > SECTION_CONTENT_IMAGES_MAX) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content can show at most ${SECTION_CONTENT_IMAGES_MAX} pictures.`] },
        },
      });
      return;
    }

    content = sanitizedContent;
    contentImageUrls = foundImageUrls;
  }

  // "" clears the title / the video.
  let title: string | null | undefined = undefined;
  if (fields.title !== undefined) {
    if (fields.title === "") {
      title = null;
    } else {
      title = fields.title;
    }
  }
  let videoUrl: string | null | undefined = undefined;
  if (fields.videoUrl !== undefined) {
    if (fields.videoUrl === "") {
      videoUrl = null;
    } else {
      videoUrl = fields.videoUrl;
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
    result = await updateSection(
      authUser.userId,
      authUser.role,
      postId,
      stepId,
      sectionId,
      {
        title: title,
        content: content,
        videoUrl: videoUrl,
        position: fields.position,
        removeImage: removeImage,
        contentImageUrls: contentImageUrls,
      },
      image,
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_UPDATE] Editing section ${sectionId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this section. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  if (result.outcome === "section_not_found") {
    res.status(404).json({
      error: { code: "SECTION_NOT_FOUND", message: "We couldn't find that section." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_sections") {
    res.status(409).json({
      error: { code: "TOO_MANY_SECTIONS", message: `A step can have at most ${MAX_SECTIONS_PER_STEP} sections.` },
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

  res.status(200).json({ steps: result.steps, step: result.step });
};

// ===========================================================================
// DELETE /posts/:postId/steps/:stepId/sections/:sectionId   (requireAuth)
// ===========================================================================
export const deleteSectionController = async (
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

  const parsedStepId = partIdSchema.safeParse(req.params["stepId"]);
  if (!parsedStepId.success) {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  const stepId = parsedStepId.data;

  const parsedSectionId = partIdSchema.safeParse(req.params["sectionId"]);
  if (!parsedSectionId.success) {
    res.status(404).json({
      error: { code: "SECTION_NOT_FOUND", message: "We couldn't find that section." },
    });
    return;
  }
  const sectionId = parsedSectionId.data;

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
    result = await deleteSection(authUser.userId, authUser.role, postId, stepId, sectionId);
  } catch (err) {
    process.stderr.write(
      `[GUIDE_SECTION_DELETE] Deleting section ${sectionId} of post ${postId} for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this section. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "step_not_found") {
    res.status(404).json({
      error: { code: "STEP_NOT_FOUND", message: "We couldn't find that step." },
    });
    return;
  }
  if (result.outcome === "section_not_found") {
    res.status(404).json({
      error: { code: "SECTION_NOT_FOUND", message: "We couldn't find that section." },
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
      error: { code: "WRONG_CATEGORY", message: "Only guides have steps." },
    });
    return;
  }
  if (result.outcome === "too_many_sections") {
    res.status(409).json({
      error: { code: "TOO_MANY_SECTIONS", message: `A step can have at most ${MAX_SECTIONS_PER_STEP} sections.` },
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

  res.status(200).json({ steps: result.steps, step: result.step });
};
