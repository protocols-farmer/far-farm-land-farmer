// src/features/posts/posts.controller.ts
//
// HTTP layer of the posts feature.
//   GET    /posts                    list (feed, search, filters; scope=liked|saved|drafts: mine)  (optionalAuth)
//   GET    /posts/tags               tags of the posts a list would show                  (optionalAuth)
//   GET    /posts/:postId            one post with its content                            (optionalAuth)
//   POST   /posts                    create, multipart (requireAuth, requireVerifiedEmail)
//   PATCH  /posts/:postId            edit, multipart   (requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId            delete            (requireAuth)
//   POST   /posts/:postId/publish    publish a draft   (requireAuth, requireVerifiedEmail)
//   POST   /posts/content-images     one picture for the content, multipart
//                                    (requireAuth, requireVerifiedEmail)
//   PUT    /posts/:postId/like       like              (requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId/like       unlike            (requireAuth)
//   PUT    /posts/:postId/save       save              (requireAuth, requireVerifiedEmail)
//   DELETE /posts/:postId/save       unsave            (requireAuth)
//   POST   /posts/:postId/shares     count a share     (optionalAuth)
//   POST   /posts/:postId/views      count a view      (optionalAuth)
//
// Drafts (create with status=draft) are seen only by their author; publishing (POST
// .../publish, or status=published on an edit) is one-way.
//
// Create and edit take multipart/form-data: text fields plus up to 5 image files in the
// "images" field. tags (and keptImageIds on edit) are JSON arrays sent as text fields.
// The content is HTML from the rich text editor and is SANITIZED here, before it is
// ever saved: only the tags and attributes the editor produces survive.
//
// Create, edit and delete count against the per-account POST_WRITE limit; like, unlike,
// save and unsave against POST_REACTION. Like the other limits they fail CLOSED (503)
// when Redis is down. Views and shares are de-duplicated per viewer in Redis instead.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import multer from "multer";
import sanitizeHtml from "sanitize-html";
import { CONTENT_SANITIZE_OPTIONS, TEXT_ONLY_OPTIONS } from "./posts.sanitize.ts";
import { z } from "zod";
import { redis } from "../../db/redis.ts";
import {
  CLOUDINARY_ENABLED,
  POST_PART_WRITE_LIMIT_PER_ACCOUNT,
  POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
  POST_REACTION_LIMIT_PER_ACCOUNT,
  POST_REACTION_LIMIT_WINDOW_SECONDS,
  POST_WRITE_LIMIT_PER_ACCOUNT,
  POST_WRITE_LIMIT_WINDOW_SECONDS,
  REDIS_KEY_PREFIX,
} from "../../config/env.ts";
import {
  createPostFieldsSchema,
  keptImageIdsSchema,
  postIdSchema,
  postListCursorSchema,
  postListQuerySchema,
  sharePostSchema,
  tagListQuerySchema,
  tagListSchema,
  tagNameSchema,
  updatePostFieldsSchema,
} from "./posts.schema.ts";
import {
  createPost,
  deletePost,
  getPost,
  getTopOfTheWeek,
  likePost,
  listPosts,
  listTags,
  publishPost,
  recordPostView,
  savePost,
  sharePost,
  unlikePost,
  unsavePost,
  updatePost,
  uploadContentImage,
} from "./posts.service.ts";
import {
  TOP_WEEK_CACHE_SECONDS,
  CONTENT_HTML_MAX_LENGTH,
  CONTENT_IMAGE_FIELD,
  CONTENT_IMAGE_FIELDS_MAX_COUNT,
  CONTENT_IMAGE_MAX_BYTES,
  CONTENT_IMAGES_MAX_PER_POST,
  CONTENT_TEXT_MAX_LENGTH,
  CONTENT_TEXT_MIN_LENGTH,
  POST_FIELD_MAX_BYTES,
  POST_FIELDS_MAX_COUNT,
  POST_IMAGE_MAX_BYTES,
  POST_IMAGES_FIELD,
  POST_IMAGES_MAX_COUNT,
  POST_IMAGES_MIN_COUNT,
  SHARE_DEDUPE_SECONDS,
  TAG_LIST_CACHE_SECONDS,
  TAGS_MAX_COUNT,
  VIEW_DEDUPE_SECONDS,
} from "./posts.types.ts";
import type {
  AllowedPostImageType,
  IncomingPostImage,
  PostListCursor,
  PostStatus,
} from "./posts.types.ts";

// Multipart parser for create and edit. Files stay in memory (at most 5 x 8 MB) and go
// straight to Cloudinary; nothing touches the disk.
const postImagesUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: POST_IMAGE_MAX_BYTES,
    files: POST_IMAGES_MAX_COUNT,
    fields: POST_FIELDS_MAX_COUNT,
    fieldSize: POST_FIELD_MAX_BYTES,
    parts: POST_IMAGES_MAX_COUNT + POST_FIELDS_MAX_COUNT,
  },
}).array(POST_IMAGES_FIELD, POST_IMAGES_MAX_COUNT);

// Multipart parser for one picture pasted into the editor. In memory, straight to
// Cloudinary.
const contentImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: CONTENT_IMAGE_MAX_BYTES,
    files: 1,
    fields: CONTENT_IMAGE_FIELDS_MAX_COUNT,
    parts: 1 + CONTENT_IMAGE_FIELDS_MAX_COUNT,
  },
}).single(CONTENT_IMAGE_FIELD);

// ===========================================================================
// GET /posts   (optionalAuth)
// ===========================================================================
export const listPostsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedQuery = postListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  // Liked and saved lists are private: only your own.
  if (query.scope !== "all" && viewerId === null) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  const tags: string[] = [];
  if (query.tags !== undefined && query.tags.trim() !== "") {
    const rawTags = query.tags.split(",");
    for (const rawTag of rawTags) {
      if (rawTag.trim() === "") {
        continue;
      }
      const parsedTag = tagNameSchema.safeParse(rawTag);
      if (!parsedTag.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Some of the filters aren't valid.",
            fields: { tags: ["Tags can only use letters, numbers and hyphens."] },
          },
        });
        return;
      }
      if (!tags.includes(parsedTag.data)) {
        tags.push(parsedTag.data);
      }
    }
  }
  if (tags.length > TAGS_MAX_COUNT) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: { tags: [`You can filter by up to ${TAGS_MAX_COUNT} tags.`] },
      },
    });
    return;
  }

  // Only letters and numbers are searched: "++" alone is no search at all.
  let search: string | null = null;
  if (query.q !== undefined && /[\p{L}\p{N}]/u.test(query.q)) {
    search = query.q;
  }

  // "Best match" ranks posts against a search: without one there is nothing to rank.
  if (query.sort === "relevance" && search === null) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Best match needs something to search for.",
        fields: { sort: ["Type a search to sort by best match."] },
      },
    });
    return;
  }

  let cursor: PostListCursor | null = null;
  if (query.cursor !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
    } catch (err) {
      process.stderr.write(
        `[POSTS_LIST] Unreadable cursor (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    const parsedCursor = postListCursorSchema.safeParse(decoded);
    // A cursor only works with the sort order it was made for.
    if (!parsedCursor.success || parsedCursor.data.sort !== query.sort) {
      res.status(400).json({
        error: { code: "INVALID_CURSOR", message: "That page link isn't valid. Please reload the list." },
      });
      return;
    }
    cursor = parsedCursor.data;
  }

  let category = null;
  if (query.category !== undefined) {
    category = query.category;
  }
  let authorId = null;
  if (query.authorId !== undefined) {
    authorId = query.authorId;
  }

  let page;
  try {
    page = await listPosts(
      {
        scope: query.scope,
        category: category,
        authorId: authorId,
        search: search,
        tags: tags,
        tagMode: query.tagMode,
        sort: query.sort,
      },
      viewerId,
      cursor,
      query.limit,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIST] Listing posts for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the posts. Please try again." },
    });
    return;
  }

  res.status(200).json({ posts: page.posts, nextCursor: page.nextCursor, total: page.total });
};

// ===========================================================================
// GET /posts/tags   (optionalAuth)
// ===========================================================================
export const listTagsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const parsedQuery = tagListQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some of the filters aren't valid.",
        fields: z.flattenError(parsedQuery.error).fieldErrors,
      },
    });
    return;
  }
  const query = parsedQuery.data;

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  if (query.scope !== "all" && viewerId === null) {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  let category = null;
  if (query.category !== undefined) {
    category = query.category;
  }
  let authorId = null;
  if (query.authorId !== undefined) {
    authorId = query.authorId;
  }

  // scope=all is the same for everyone: answer from the short-lived cache when it can.
  // The cache is optional: if Redis fails, the tags are counted from the database.
  let cacheKey: string | null = null;
  if (query.scope === "all") {
    let categoryPart = "any";
    if (category !== null) {
      categoryPart = category;
    }
    let authorPart = "any";
    if (authorId !== null) {
      authorPart = authorId;
    }
    cacheKey = `${REDIS_KEY_PREFIX}cache:post-tags:${categoryPart}:${authorPart}`;

    let cached: string | null = null;
    try {
      cached = await redis.get(cacheKey);
    } catch (err) {
      process.stderr.write(
        `[POSTS_TAGS] Reading the tag cache ${cacheKey} failed, counting from the database instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }

    if (cached !== null) {
      let cachedTags: unknown = null;
      try {
        cachedTags = JSON.parse(cached);
      } catch (err) {
        process.stderr.write(
          `[POSTS_TAGS] Unreadable tag cache ${cacheKey}, counting from the database instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
        );
      }
      if (Array.isArray(cachedTags)) {
        res.status(200).json({ tags: cachedTags });
        return;
      }
    }
  }

  let tags;
  try {
    tags = await listTags(query.scope, category, authorId, viewerId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_TAGS] Listing tags for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the tags. Please try again." },
    });
    return;
  }

  if (cacheKey !== null) {
    try {
      await redis.setWithExpiry(cacheKey, JSON.stringify(tags), TAG_LIST_CACHE_SECONDS);
    } catch (err) {
      // The answer is still right; only the next request won't be faster.
      process.stderr.write(
        `[POSTS_TAGS] Writing the tag cache ${cacheKey} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  res.status(200).json({ tags: tags });
};

// ===========================================================================
// GET /posts/top-week   (public)
// ===========================================================================
// The home page's "Top of the week" (rules in posts.types.ts). The same answer for
// everyone, so it is kept in Redis for TOP_WEEK_CACHE_SECONDS. The cache is optional:
// if Redis fails, it is counted from the database.
export const getTopOfTheWeekController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const cacheKey = `${REDIS_KEY_PREFIX}cache:posts-top-week`;

  let cached: string | null = null;
  try {
    cached = await redis.get(cacheKey);
  } catch (err) {
    process.stderr.write(
      `[POSTS_TOP_WEEK] Reading the cache ${cacheKey} failed, counting from the database instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  if (cached !== null) {
    let cachedTop: unknown = null;
    try {
      cachedTop = JSON.parse(cached);
    } catch (err) {
      process.stderr.write(
        `[POSTS_TOP_WEEK] Unreadable cache ${cacheKey}, counting from the database instead (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
    }
    if (
      cachedTop !== null &&
      typeof cachedTop === "object" &&
      Array.isArray((cachedTop as { posts?: unknown }).posts)
    ) {
      res.status(200).json(cachedTop);
      return;
    }
  }

  let top;
  try {
    top = await getTopOfTheWeek();
  } catch (err) {
    process.stderr.write(
      `[POSTS_TOP_WEEK] Counting the top posts of the week failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the top posts of the week. Please try again." },
    });
    return;
  }

  try {
    await redis.setWithExpiry(cacheKey, JSON.stringify(top), TOP_WEEK_CACHE_SECONDS);
  } catch (err) {
    // The answer is still right; only the next request won't be faster.
    process.stderr.write(
      `[POSTS_TOP_WEEK] Writing the cache ${cacheKey} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
  }

  res.status(200).json(top);
};

// ===========================================================================
// GET /posts/:postId   (optionalAuth)
// ===========================================================================
export const getPostController = async (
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

  let viewerId: string | null = null;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
  }

  let result;
  try {
    result = await getPost(parsedPostId.data, viewerId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_GET] Reading post ${parsedPostId.data} for viewer ${String(viewerId)} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ post: result.post });
};

// ===========================================================================
// POST /posts   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const createPostController = async (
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

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the post as a form with its images." },
    });
    return;
  }

  // Counted BEFORE the upload is read, so a flood of big uploads is cut off early.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-write:account:${authUser.userId}`,
      POST_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Post write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've created and changed a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      postImagesUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Reading the multipart body of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "Each image can be at most 8 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: `A post can have at most ${POST_IMAGES_MAX_COUNT} images.` },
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
  const parsedFields = createPostFieldsSchema.safeParse(req.body);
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

  let rawTags: unknown;
  try {
    rawTags = JSON.parse(fields.tags);
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Unreadable tags field from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { tags: ["Tags must be a list."] },
      },
    });
    return;
  }
  const parsedTags = tagListSchema.safeParse(rawTags);
  if (!parsedTags.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { tags: z.flattenError(parsedTags.error).formErrors },
      },
    });
    return;
  }
  // Same tag twice ("React" and "react") counts once.
  const tags: string[] = [];
  for (const tag of parsedTags.data) {
    if (!tags.includes(tag)) {
      tags.push(tag);
    }
  }

  let content;
  let contentText;
  try {
    content = sanitizeHtml(fields.content, CONTENT_SANITIZE_OPTIONS);
    contentText = sanitizeHtml(content, TEXT_ONLY_OPTIONS).trim();
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Sanitizing the content from user ${authUser.userId} (${fields.content.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your post. Please try again." },
    });
    return;
  }
  if (contentText.length < CONTENT_TEXT_MIN_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content must be at least ${CONTENT_TEXT_MIN_LENGTH} characters.`] },
      },
    });
    return;
  }
  if (contentText.length > CONTENT_TEXT_MAX_LENGTH || content.length > CONTENT_HTML_MAX_LENGTH) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content can be at most ${CONTENT_TEXT_MAX_LENGTH} characters.`] },
      },
    });
    return;
  }

  // The pictures inside the content, read from the SANITIZED HTML (sanitize-html
  // always writes src="..." with double quotes and & as &amp;).
  const contentImageUrls: string[] = [];
  const contentImagePattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
  let contentImageMatch = contentImagePattern.exec(content);
  while (contentImageMatch !== null) {
    const rawUrl = contentImageMatch[1];
    if (rawUrl !== undefined) {
      const imageUrl = rawUrl.replaceAll("&amp;", "&");
      if (!contentImageUrls.includes(imageUrl)) {
        contentImageUrls.push(imageUrl);
      }
    }
    contentImageMatch = contentImagePattern.exec(content);
  }
  if (contentImageUrls.length > CONTENT_IMAGES_MAX_PER_POST) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { content: [`The content can show at most ${CONTENT_IMAGES_MAX_PER_POST} pictures.`] },
      },
    });
    return;
  }

  let status: PostStatus = "published";
  if (fields.status !== undefined) {
    status = fields.status;
  }

  let externalLink = null;
  if (fields.externalLink !== undefined && fields.externalLink !== "") {
    externalLink = fields.externalLink;
  }
  let githubLink = null;
  if (fields.githubLink !== undefined && fields.githubLink !== "") {
    githubLink = fields.githubLink;
  }

  // --- Image files ---------------------------------------------------------------------
  let files: Express.Multer.File[] = [];
  if (Array.isArray(req.files)) {
    files = req.files;
  }
  if (files.length < POST_IMAGES_MIN_COUNT) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: { images: ["A post needs at least one image."] },
      },
    });
    return;
  }

  const images: IncomingPostImage[] = [];
  for (const file of files) {
    const body = file.buffer;
    if (body.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "One of the images is empty. Please choose another file." },
      });
      return;
    }

    // Never trust the declared type: read the file's first bytes ("magic numbers").
    let detectedType: AllowedPostImageType | null = null;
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
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload JPG, PNG or WebP images." },
      });
      return;
    }
    images.push({ buffer: body, contentType: detectedType });
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await createPost(
      authUser.userId,
      {
        category: fields.category,
        title: fields.title,
        description: fields.description,
        content: content,
        externalLink: externalLink,
        githubLink: githubLink,
        tags: tags,
        status: status,
        contentImageUrls: contentImageUrls,
      },
      images,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Creating a post for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't publish your post. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "One of the images couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your images. Please try again." },
    });
    return;
  }
  if (result.outcome === "author_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(201).json({ post: result.post });
};

// ===========================================================================
// PATCH /posts/:postId   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const updatePostController = async (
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
      error: { code: "MULTIPART_REQUIRED", message: "Please send the post as a form with its images." },
    });
    return;
  }

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-write:account:${authUser.userId}`,
      POST_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Post write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've created and changed a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      postImagesUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Reading the multipart body for post ${postId} (user ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "Each image can be at most 8 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: `A post can have at most ${POST_IMAGES_MAX_COUNT} images.` },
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

  // --- Text fields (all optional) -------------------------------------------------------
  const parsedFields = updatePostFieldsSchema.safeParse(req.body);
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

  let tags: string[] | undefined = undefined;
  if (fields.tags !== undefined) {
    let rawTags: unknown;
    try {
      rawTags = JSON.parse(fields.tags);
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Unreadable tags field for post ${postId} from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { tags: ["Tags must be a list."] },
        },
      });
      return;
    }
    const parsedTags = tagListSchema.safeParse(rawTags);
    if (!parsedTags.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { tags: z.flattenError(parsedTags.error).formErrors },
        },
      });
      return;
    }
    const uniqueTags: string[] = [];
    for (const tag of parsedTags.data) {
      if (!uniqueTags.includes(tag)) {
        uniqueTags.push(tag);
      }
    }
    tags = uniqueTags;
  }

  let keptImageIds: string[] | undefined = undefined;
  if (fields.keptImageIds !== undefined) {
    let rawKept: unknown;
    try {
      rawKept = JSON.parse(fields.keptImageIds);
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Unreadable keptImageIds field for post ${postId} from user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { keptImageIds: ["keptImageIds must be a list."] },
        },
      });
      return;
    }
    const parsedKept = keptImageIdsSchema.safeParse(rawKept);
    if (!parsedKept.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { keptImageIds: z.flattenError(parsedKept.error).formErrors },
        },
      });
      return;
    }
    const uniqueKept: string[] = [];
    for (const imageId of parsedKept.data) {
      if (uniqueKept.includes(imageId)) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { keptImageIds: ["The same image is listed twice."] },
          },
        });
        return;
      }
      uniqueKept.push(imageId);
    }
    keptImageIds = uniqueKept;
  }

  let content: string | undefined = undefined;
  let contentImageUrls: string[] | undefined = undefined;
  if (fields.content !== undefined) {
    let sanitized;
    let sanitizedText;
    try {
      sanitized = sanitizeHtml(fields.content, CONTENT_SANITIZE_OPTIONS);
      sanitizedText = sanitizeHtml(sanitized, TEXT_ONLY_OPTIONS).trim();
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Sanitizing the content for post ${postId} from user ${authUser.userId} (${fields.content.length} characters) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
      );
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "We couldn't save your changes. Please try again." },
      });
      return;
    }
    if (sanitizedText.length < CONTENT_TEXT_MIN_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content must be at least ${CONTENT_TEXT_MIN_LENGTH} characters.`] },
        },
      });
      return;
    }
    if (sanitizedText.length > CONTENT_TEXT_MAX_LENGTH || sanitized.length > CONTENT_HTML_MAX_LENGTH) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content can be at most ${CONTENT_TEXT_MAX_LENGTH} characters.`] },
        },
      });
      return;
    }

    // The pictures inside the new content, read from the SANITIZED HTML (sanitize-html
    // always writes src="..." with double quotes and & as &amp;).
    const foundImageUrls: string[] = [];
    const contentImagePattern = /<img\b[^>]*?\ssrc="([^"]*)"/gi;
    let contentImageMatch = contentImagePattern.exec(sanitized);
    while (contentImageMatch !== null) {
      const rawUrl = contentImageMatch[1];
      if (rawUrl !== undefined) {
        const imageUrl = rawUrl.replaceAll("&amp;", "&");
        if (!foundImageUrls.includes(imageUrl)) {
          foundImageUrls.push(imageUrl);
        }
      }
      contentImageMatch = contentImagePattern.exec(sanitized);
    }
    if (foundImageUrls.length > CONTENT_IMAGES_MAX_PER_POST) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { content: [`The content can show at most ${CONTENT_IMAGES_MAX_PER_POST} pictures.`] },
        },
      });
      return;
    }

    content = sanitized;
    contentImageUrls = foundImageUrls;
  }

  // "" removes a link; a missing field leaves it as it is.
  let externalLink: string | null | undefined = undefined;
  if (fields.externalLink !== undefined) {
    externalLink = null;
    if (fields.externalLink !== "") {
      externalLink = fields.externalLink;
    }
  }
  let githubLink: string | null | undefined = undefined;
  if (fields.githubLink !== undefined) {
    githubLink = null;
    if (fields.githubLink !== "") {
      githubLink = fields.githubLink;
    }
  }

  // --- New image files ---------------------------------------------------------------
  let files: Express.Multer.File[] = [];
  if (Array.isArray(req.files)) {
    files = req.files;
  }

  const newImages: IncomingPostImage[] = [];
  for (const file of files) {
    const body = file.buffer;
    if (body.length === 0) {
      res.status(400).json({
        error: { code: "EMPTY_IMAGE", message: "One of the images is empty. Please choose another file." },
      });
      return;
    }

    let detectedType: AllowedPostImageType | null = null;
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
        error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload JPG, PNG or WebP images." },
      });
      return;
    }
    newImages.push({ buffer: body, contentType: detectedType });
  }

  if (newImages.length > 0 && !CLOUDINARY_ENABLED) {
    res.status(503).json({
      error: { code: "UPLOADS_UNAVAILABLE", message: "Image uploads aren't available right now. Please try again later." },
    });
    return;
  }

  if (
    fields.category === undefined &&
    fields.title === undefined &&
    fields.description === undefined &&
    content === undefined &&
    externalLink === undefined &&
    githubLink === undefined &&
    tags === undefined &&
    keptImageIds === undefined &&
    fields.status === undefined &&
    newImages.length === 0
  ) {
    res.status(400).json({
      error: { code: "NOTHING_TO_UPDATE", message: "There are no changes to save." },
    });
    return;
  }

  // --- Save -----------------------------------------------------------------------------
  let result;
  try {
    result = await updatePost(
      authUser.userId,
      authUser.role,
      postId,
      {
        category: fields.category,
        title: fields.title,
        description: fields.description,
        content: content,
        externalLink: externalLink,
        githubLink: githubLink,
        tags: tags,
        keptImageIds: keptImageIds,
        publish: fields.status === "published",
        contentImageUrls: contentImageUrls,
      },
      newImages,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Editing post ${postId} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save your changes. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only edit your own posts." },
    });
    return;
  }
  if (result.outcome === "unknown_image") {
    res.status(400).json({
      error: { code: "UNKNOWN_IMAGE", message: "One of the images isn't part of this post anymore. Please reload and try again." },
    });
    return;
  }
  if (result.outcome === "too_few_images") {
    res.status(400).json({
      error: { code: "TOO_FEW_IMAGES", message: "A post needs at least one image." },
    });
    return;
  }
  if (result.outcome === "too_many_images") {
    res.status(400).json({
      error: { code: "TOO_MANY_IMAGES", message: `A post can have at most ${POST_IMAGES_MAX_COUNT} images.` },
    });
    return;
  }
  if (result.outcome === "category_has_content") {
    res.status(409).json({
      error: {
        code: "CATEGORY_HAS_CONTENT",
        message: "This post has guide steps or a project journey. Delete them before changing its category.",
      },
    });
    return;
  }
  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "One of the images couldn't be read. Please try another file." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload your images. Please try again." },
    });
    return;
  }

  res.status(200).json({ post: result.post });
};

// ===========================================================================
// DELETE /posts/:postId   (requireAuth)
// ===========================================================================
export const deletePostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-write:account:${authUser.userId}`,
      POST_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_DELETE] Post write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've created and changed a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await deletePost(authUser.userId, authUser.role, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_DELETE] Deleting post ${parsedPostId.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't delete this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only delete your own posts." },
    });
    return;
  }

  res.status(200).json({ deleted: true });
};

// ===========================================================================
// PUT /posts/:postId/like   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const likePostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIKE] Post reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked and saved a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await likePost(authUser.userId, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIKE] User ${authUser.userId} liking post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't like this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ liked: result.liked, likesCount: result.likesCount });
};

// ===========================================================================
// DELETE /posts/:postId/like   (requireAuth)
// ===========================================================================
export const unlikePostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNLIKE] Post reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked and saved a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unlikePost(authUser.userId, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNLIKE] User ${authUser.userId} unliking post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't unlike this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ liked: result.liked, likesCount: result.likesCount });
};

// ===========================================================================
// PUT /posts/:postId/save   (requireAuth, requireVerifiedEmail)
// ===========================================================================
export const savePostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_SAVE] Post reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked and saved a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await savePost(authUser.userId, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_SAVE] User ${authUser.userId} saving post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ saved: result.saved, savesCount: result.savesCount });
};

// ===========================================================================
// DELETE /posts/:postId/save   (requireAuth)
// ===========================================================================
export const unsavePostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-reaction:account:${authUser.userId}`,
      POST_REACTION_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNSAVE] Post reaction rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_REACTION_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've liked and saved a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await unsavePost(authUser.userId, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNSAVE] User ${authUser.userId} unsaving post ${parsedPostId.data} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't remove this post from your saved posts. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ saved: result.saved, savesCount: result.savesCount });
};

// ===========================================================================
// POST /posts/:postId/shares   (optionalAuth)
// ===========================================================================
export const sharePostController = async (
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
  const postId = parsedPostId.data;

  const parsedBody = sharePostSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please choose where you shared it.",
        fields: z.flattenError(parsedBody.error).fieldErrors,
      },
    });
    return;
  }
  const platform = parsedBody.data.platform;

  let userId: string | null = null;
  let sharerKey = `ip:${req.rateLimitIp}`;
  if (req.authUser !== undefined) {
    userId = req.authUser.userId;
    sharerKey = `user:${req.authUser.userId}`;
  }

  // The same sharer counts once per post and platform per SHARE_DEDUPE_SECONDS. If
  // Redis is down the share is not counted (a count is not worth an error).
  let countIt = false;
  try {
    countIt = await redis.setIfNotExistsWithExpiry(
      `${REDIS_KEY_PREFIX}post-share:${postId}:${platform}:${sharerKey}`,
      "1",
      SHARE_DEDUPE_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_SHARE] Share de-duplication unavailable for post ${postId} (${sharerKey}), not counting this share (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    countIt = false;
  }

  let result;
  try {
    result = await sharePost(postId, userId, platform, countIt);
  } catch (err) {
    process.stderr.write(
      `[POSTS_SHARE] Recording a ${platform} share of post ${postId} (${sharerKey}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  res.status(200).json({ sharesCount: result.sharesCount });
};

// ===========================================================================
// POST /posts/:postId/views   (optionalAuth)
// ===========================================================================
export const viewPostController = async (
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
  const postId = parsedPostId.data;

  let viewerId: string | null = null;
  let viewerKey = `ip:${req.rateLimitIp}`;
  if (req.authUser !== undefined) {
    viewerId = req.authUser.userId;
    viewerKey = `user:${req.authUser.userId}`;
  }

  // The same viewer counts once per post per VIEW_DEDUPE_SECONDS. If Redis is down the
  // view is not counted.
  let countIt = false;
  try {
    countIt = await redis.setIfNotExistsWithExpiry(
      `${REDIS_KEY_PREFIX}post-view:${postId}:${viewerKey}`,
      "1",
      VIEW_DEDUPE_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_VIEW] View de-duplication unavailable for post ${postId} (${viewerKey}), not counting this view (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    countIt = false;
  }

  if (!countIt) {
    res.status(204).end();
    return;
  }

  let result;
  try {
    result = await recordPostView(postId, viewerId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_VIEW] Counting a view of post ${postId} (${viewerKey}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }

  // "own_post" (the author's own view, not counted) and "done" answer the same way.
  res.status(204).end();
};

// ===========================================================================
// POST /posts/:postId/publish   (requireAuth, requireVerifiedEmail)
// ===========================================================================
// Makes the author's draft public. A published post never goes back to being a draft.
export const publishPostController = async (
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

  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-write:account:${authUser.userId}`,
      POST_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_PUBLISH] Post write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(503).json({
      error: { code: "SERVICE_UNAVAILABLE", message: "This is temporarily unavailable. Please try again in a minute." },
    });
    return;
  }
  if (accountLimit.count > POST_WRITE_LIMIT_PER_ACCOUNT) {
    res.setHeader("Retry-After", String(accountLimit.ttlSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "You've created and changed a lot of posts in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  let result;
  try {
    result = await publishPost(authUser.userId, parsedPostId.data);
  } catch (err) {
    process.stderr.write(
      `[POSTS_PUBLISH] Publishing post ${parsedPostId.data} by user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't publish this post. Please try again." },
    });
    return;
  }

  if (result.outcome === "post_not_found") {
    res.status(404).json({
      error: { code: "POST_NOT_FOUND", message: "We couldn't find that post." },
    });
    return;
  }
  if (result.outcome === "forbidden") {
    res.status(403).json({
      error: { code: "FORBIDDEN", message: "You can only publish your own posts." },
    });
    return;
  }
  if (result.outcome === "already_published") {
    res.status(409).json({
      error: { code: "ALREADY_PUBLISHED", message: "This post is already published." },
    });
    return;
  }

  res.status(200).json({ post: result.post });
};

// ===========================================================================
// POST /posts/content-images   (requireAuth, requireVerifiedEmail)
// ===========================================================================
// One picture pasted or dropped into the editor, multipart with one "image" file.
// Answers its https link, which the editor puts into the content. Counts against the
// per-account POST_PART_WRITE limit (the same as guide sections and journey entries).
export const uploadContentImageController = async (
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

  if (!req.is("multipart/form-data")) {
    res.status(415).json({
      error: { code: "MULTIPART_REQUIRED", message: "Please send the picture as a form upload." },
    });
    return;
  }

  // Counted BEFORE the upload is read, so a flood of big uploads is cut off early.
  let accountLimit;
  try {
    accountLimit = await redis.incrementInFixedWindow(
      `${REDIS_KEY_PREFIX}rl:post-part-write:account:${authUser.userId}`,
      POST_PART_WRITE_LIMIT_WINDOW_SECONDS,
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Post part write rate limit unavailable for user ${authUser.userId} (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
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
        message: "You've uploaded a lot of pictures in a short time. Please try again later.",
        retryAfterSeconds: accountLimit.ttlSeconds,
      },
    });
    return;
  }

  // --- Read the multipart body ------------------------------------------------------
  let uploadError: unknown = null;
  try {
    await new Promise<void>((resolve, reject) => {
      contentImageUpload(req, res, (parseErr: unknown) => {
        if (parseErr === undefined || parseErr === null) {
          resolve();
          return;
        }
        reject(parseErr);
      });
    });
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Reading the multipart body of user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    uploadError = err;
  }

  if (uploadError !== null) {
    if (uploadError instanceof multer.MulterError) {
      if (uploadError.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: { code: "IMAGE_TOO_LARGE", message: "A picture can be at most 8 MB." },
        });
        return;
      }
      if (uploadError.code === "LIMIT_FILE_COUNT" || uploadError.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({
          error: { code: "TOO_MANY_IMAGES", message: "Please upload one picture at a time." },
        });
        return;
      }
    }
    res.status(400).json({
      error: { code: "INVALID_UPLOAD", message: "We couldn't read that upload. Please try again." },
    });
    return;
  }

  const file = req.file;
  if (file === undefined || file.buffer.length === 0) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please choose a picture.",
        fields: { image: ["Please choose a picture."] },
      },
    });
    return;
  }
  const body = file.buffer;

  // Never trust the declared type: read the file's first bytes ("magic numbers").
  let detectedType: AllowedPostImageType | null = null;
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
      error: { code: "UNSUPPORTED_IMAGE_TYPE", message: "Please upload a JPG, PNG or WebP picture." },
    });
    return;
  }

  let result;
  try {
    result = await uploadContentImage(authUser.userId, { buffer: body, contentType: detectedType });
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Uploading a content picture for user ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't upload that picture. Please try again." },
    });
    return;
  }

  if (result.outcome === "invalid_image") {
    res.status(400).json({
      error: { code: "INVALID_IMAGE", message: "That file isn't a picture we can read. Please try another one." },
    });
    return;
  }
  if (result.outcome === "upload_failed") {
    res.status(502).json({
      error: { code: "UPLOAD_FAILED", message: "We couldn't upload that picture. Please try again." },
    });
    return;
  }
  if (result.outcome === "author_not_found") {
    res.status(401).json({
      error: { code: "UNAUTHENTICATED", message: "Please log in to continue." },
    });
    return;
  }

  res.status(201).json({ image: result.image });
};
