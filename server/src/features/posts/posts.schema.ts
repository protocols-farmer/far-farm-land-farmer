// src/features/posts/posts.schema.ts
//
// Input rules of the posts feature. The same text limits are CHECK constraints in the
// posts migration.
import { z } from "zod";
import {
  JOURNEY_CATEGORIES,
  JOURNEY_DESCRIPTION_MAX_LENGTH,
  JOURNEY_DESCRIPTION_MIN_LENGTH,
  JOURNEY_TITLE_MAX_LENGTH,
  JOURNEY_TITLE_MIN_LENGTH,
  JOURNEY_VERSION_MAX_LENGTH,
  SECTION_CONTENT_HTML_MAX_LENGTH,
  SECTION_TITLE_MAX_LENGTH,
  SECTION_TITLE_MIN_LENGTH,
  STEP_DESCRIPTION_HTML_MAX_LENGTH,
  STEP_TITLE_MAX_LENGTH,
  STEP_TITLE_MIN_LENGTH,
  YOUTUBE_VIDEO_URL_PATTERN,
  CONTENT_HTML_MAX_LENGTH,
  DESCRIPTION_MAX_LENGTH,
  DESCRIPTION_MIN_LENGTH,
  LINK_MAX_LENGTH,
  POST_CATEGORIES,
  POST_IMAGES_MAX_COUNT,
  POST_LIST_DEFAULT_PAGE_SIZE,
  POST_LIST_MAX_PAGE_SIZE,
  POST_SCOPES,
  POST_SORTS,
  TAG_MODES,
  POST_STATUSES,
  SEARCH_QUERY_MAX_LENGTH,
  SHARE_PLATFORMS,
  TAG_MAX_LENGTH,
  TAGS_MAX_COUNT,
  TAGS_MIN_COUNT,
  TITLE_MAX_LENGTH,
  TITLE_MIN_LENGTH,
} from "./posts.types.ts";

// :postId in the URL. Posts have uuid ids.
export const postIdSchema = z.uuid();

// One tag: lowercase letters, numbers and "-".
export const tagNameSchema = z
  .string({ error: "Each tag must be text." })
  .trim()
  .toLowerCase()
  .min(1, { error: "Tags can't be empty." })
  .max(TAG_MAX_LENGTH, { error: `Each tag can be at most ${TAG_MAX_LENGTH} characters.` })
  .regex(/^[a-z0-9-]+$/, { error: "Tags can only use letters, numbers and hyphens." });

// The "tags" field arrives as a JSON array in a multipart text field; it is parsed
// with JSON.parse in the controller and then checked with this.
export const tagListSchema = z
  .array(tagNameSchema, { error: "Tags must be a list." })
  .min(TAGS_MIN_COUNT, { error: "Please add at least one tag." })
  .max(TAGS_MAX_COUNT, { error: `You can add up to ${TAGS_MAX_COUNT} tags.` });

// The "keptImageIds" field (edit only) arrives as a JSON array too.
export const keptImageIdsSchema = z
  .array(z.uuid({ error: "That image isn't part of this post." }), {
    error: "keptImageIds must be a list.",
  })
  .max(POST_IMAGES_MAX_COUNT, { error: `A post can have at most ${POST_IMAGES_MAX_COUNT} images.` });

const titleSchema = z
  .string({ error: "Please enter a title." })
  .trim()
  .min(TITLE_MIN_LENGTH, { error: `The title must be at least ${TITLE_MIN_LENGTH} characters.` })
  .max(TITLE_MAX_LENGTH, { error: `The title can be at most ${TITLE_MAX_LENGTH} characters.` });

const descriptionSchema = z
  .string({ error: "Please enter a description." })
  .trim()
  .min(DESCRIPTION_MIN_LENGTH, {
    error: `The description must be at least ${DESCRIPTION_MIN_LENGTH} characters.`,
  })
  .max(DESCRIPTION_MAX_LENGTH, {
    error: `The description can be at most ${DESCRIPTION_MAX_LENGTH} characters.`,
  });

// The raw HTML before sanitizing. Its text length is checked after sanitizing, in the
// controller.
const contentSchema = z
  .string({ error: "Please write the content of your post." })
  .min(1, { error: "Please write the content of your post." })
  .max(CONTENT_HTML_MAX_LENGTH, { error: "The content is too long." });

const categorySchema = z.enum(POST_CATEGORIES, { error: "Please choose a valid category." });

// "" = no link. Only http and https.
const externalLinkSchema = z.union([
  z.literal(""),
  z
    .url({ protocol: /^https?$/, error: "Please enter a full link starting with https://" })
    .max(LINK_MAX_LENGTH, { error: "That link is too long." }),
]);

// "" = no link. Only github.com (and its subdomains, such as gist.github.com).
const githubLinkSchema = z.union([
  z.literal(""),
  z
    .url({
      protocol: /^https?$/,
      hostname: /^([a-z0-9-]+\.)*github\.com$/,
      error: "Please enter a link to github.com.",
    })
    .max(LINK_MAX_LENGTH, { error: "That link is too long." }),
]);

// POST /posts multipart text fields. tags is a JSON array as text.
export const createPostFieldsSchema = z.strictObject({
  category: categorySchema,
  title: titleSchema,
  description: descriptionSchema,
  content: contentSchema,
  tags: z.string({ error: "Please add at least one tag." }),
  externalLink: externalLinkSchema.optional(),
  githubLink: githubLinkSchema.optional(),
  // Left out = published (public right away).
  status: z.enum(POST_STATUSES, { error: "status must be draft or published." }).optional(),
});

// PATCH /posts/:postId multipart text fields. Every field is optional: a missing field
// stays as it is. tags and keptImageIds are JSON arrays as text.
export const updatePostFieldsSchema = z.strictObject({
  category: categorySchema.optional(),
  title: titleSchema.optional(),
  description: descriptionSchema.optional(),
  content: contentSchema.optional(),
  tags: z.string().optional(),
  externalLink: externalLinkSchema.optional(),
  githubLink: githubLinkSchema.optional(),
  keptImageIds: z.string().optional(),
  // "published" publishes a draft together with this edit. A published post can't be
  // turned back into a draft, so "draft" isn't accepted here.
  status: z.literal("published", { error: "A post can only be changed to published." }).optional(),
});

// GET /posts and GET /posts/tags query strings.
export const postListQuerySchema = z.strictObject({
  scope: z.enum(POST_SCOPES, { error: "scope must be all, liked, saved or drafts." }).default("all"),
  category: categorySchema.optional(),
  authorId: z.uuid({ error: "That author isn't valid." }).optional(),
  q: z
    .string()
    .trim()
    .max(SEARCH_QUERY_MAX_LENGTH, { error: "That search is too long." })
    .optional(),
  // Comma separated: ?tags=react,nextjs. tagMode says whether a post needs any of them
  // (the default) or all of them.
  tags: z.string().max(TAGS_MAX_COUNT * (TAG_MAX_LENGTH + 1), { error: "Too many tags." }).optional(),
  tagMode: z.enum(TAG_MODES, { error: "tagMode must be any or all." }).default("any"),
  sort: z.enum(POST_SORTS, { error: "That sort order isn't valid." }).default("newest"),
  cursor: z.string().max(1500, { error: "That page link isn't valid." }).optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(POST_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${POST_LIST_MAX_PAGE_SIZE}.` })
    .default(POST_LIST_DEFAULT_PAGE_SIZE),
});

export const tagListQuerySchema = z.strictObject({
  scope: z.enum(POST_SCOPES, { error: "scope must be all, liked, saved or drafts." }).default("all"),
  category: categorySchema.optional(),
  authorId: z.uuid({ error: "That author isn't valid." }).optional(),
});

// The decoded cursor (base64url JSON). Written by the server, but it comes back from
// the client, so it is checked like any other input.
export const postListCursorSchema = z.strictObject({
  sort: z.enum(POST_SORTS),
  sortDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  title: z.string().max(TITLE_MAX_LENGTH),
  id: z.uuid(),
  score: z.number().finite().nullable(),
  rankedAt: z.iso.datetime().nullable(),
});

// POST /posts/:postId/shares JSON body.
export const sharePostSchema = z.strictObject({
  platform: z.enum(SHARE_PLATFORMS, { error: "Please choose where you shared it." }),
});

// ===========================================================================
// Guide steps and sections
// ===========================================================================

// :stepId, :sectionId, :entryId in the URL.
export const partIdSchema = z.uuid();

const stepTitleSchema = z
  .string({ error: "Please enter a step title." })
  .trim()
  .min(STEP_TITLE_MIN_LENGTH, { error: `The step title must be at least ${STEP_TITLE_MIN_LENGTH} characters.` })
  .max(STEP_TITLE_MAX_LENGTH, { error: `The step title can be at most ${STEP_TITLE_MAX_LENGTH} characters.` });

// Raw HTML before sanitizing; its text length is checked after sanitizing.
const stepDescriptionSchema = z
  .string({ error: "Please describe this step." })
  .min(1, { error: "Please describe this step." })
  .max(STEP_DESCRIPTION_HTML_MAX_LENGTH, { error: "The description is too long." });

// 1-based position. JSON sends a number, multipart sends text: both are accepted.
const positionSchema = z.coerce
  .number({ error: "The position must be a number." })
  .int({ error: "The position must be a whole number." })
  .min(1, { error: "The position must be 1 or more." })
  .max(1000, { error: "That position is too large." });

// POST /posts/:postId/steps JSON body.
export const createStepSchema = z.strictObject({
  title: stepTitleSchema,
  description: stepDescriptionSchema,
  position: positionSchema.optional(),
});

// PATCH /posts/:postId/steps/:stepId JSON body. A missing field stays as it is.
export const updateStepSchema = z.strictObject({
  title: stepTitleSchema.optional(),
  description: stepDescriptionSchema.optional(),
  position: positionSchema.optional(),
});

// "" = no title.
const sectionTitleSchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .min(SECTION_TITLE_MIN_LENGTH, {
      error: `The section title must be at least ${SECTION_TITLE_MIN_LENGTH} characters.`,
    })
    .max(SECTION_TITLE_MAX_LENGTH, {
      error: `The section title can be at most ${SECTION_TITLE_MAX_LENGTH} characters.`,
    }),
]);

const sectionContentSchema = z
  .string({ error: "Please write the content of this section." })
  .min(1, { error: "Please write the content of this section." })
  .max(SECTION_CONTENT_HTML_MAX_LENGTH, { error: "The content is too long." });

// "" = no video.
const videoUrlSchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .max(LINK_MAX_LENGTH, { error: "That link is too long." })
    .regex(YOUTUBE_VIDEO_URL_PATTERN, { error: "Please paste a YouTube video link." }),
]);

const removeImageSchema = z.enum(["true", "false"], { error: "removeImage must be true or false." });

// POST /posts/:postId/steps/:stepId/sections multipart text fields.
export const createSectionFieldsSchema = z.strictObject({
  title: sectionTitleSchema.optional(),
  content: sectionContentSchema,
  videoUrl: videoUrlSchema.optional(),
  position: positionSchema.optional(),
});

// PATCH /posts/:postId/steps/:stepId/sections/:sectionId multipart text fields.
export const updateSectionFieldsSchema = z.strictObject({
  title: sectionTitleSchema.optional(),
  content: sectionContentSchema.optional(),
  videoUrl: videoUrlSchema.optional(),
  position: positionSchema.optional(),
  removeImage: removeImageSchema.optional(),
});

// ===========================================================================
// Project journey
// ===========================================================================

const journeyVersionSchema = z
  .string({ error: "Please enter a version, such as v1.0.0." })
  .trim()
  .min(1, { error: "Please enter a version, such as v1.0.0." })
  .max(JOURNEY_VERSION_MAX_LENGTH, { error: `The version can be at most ${JOURNEY_VERSION_MAX_LENGTH} characters.` });

const journeyDateSchema = z.iso.date({ error: "Please choose a valid date." });

const journeyTitleSchema = z
  .string({ error: "Please enter a title." })
  .trim()
  .min(JOURNEY_TITLE_MIN_LENGTH, { error: `The title must be at least ${JOURNEY_TITLE_MIN_LENGTH} characters.` })
  .max(JOURNEY_TITLE_MAX_LENGTH, { error: `The title can be at most ${JOURNEY_TITLE_MAX_LENGTH} characters.` });

// Plain text.
const journeyDescriptionSchema = z
  .string({ error: "Please describe what changed." })
  .trim()
  .min(JOURNEY_DESCRIPTION_MIN_LENGTH, {
    error: `The description must be at least ${JOURNEY_DESCRIPTION_MIN_LENGTH} characters.`,
  })
  .max(JOURNEY_DESCRIPTION_MAX_LENGTH, {
    error: `The description can be at most ${JOURNEY_DESCRIPTION_MAX_LENGTH} characters.`,
  });

const journeyCategorySchema = z.enum(JOURNEY_CATEGORIES, { error: "Please choose a valid category." });

// "" = no link.
const journeyLinkSchema = z.union([
  z.literal(""),
  z
    .url({ protocol: /^https?$/, error: "Please enter a full link starting with https://" })
    .max(LINK_MAX_LENGTH, { error: "That link is too long." }),
]);

// POST /posts/:postId/journey multipart text fields.
export const createJourneyFieldsSchema = z.strictObject({
  version: journeyVersionSchema,
  date: journeyDateSchema,
  title: journeyTitleSchema,
  description: journeyDescriptionSchema,
  category: journeyCategorySchema,
  linkUrl: journeyLinkSchema.optional(),
});

// PATCH /posts/:postId/journey/:entryId multipart text fields.
export const updateJourneyFieldsSchema = z.strictObject({
  version: journeyVersionSchema.optional(),
  date: journeyDateSchema.optional(),
  title: journeyTitleSchema.optional(),
  description: journeyDescriptionSchema.optional(),
  category: journeyCategorySchema.optional(),
  linkUrl: journeyLinkSchema.optional(),
  removeImage: removeImageSchema.optional(),
});
