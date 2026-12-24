// src/features/comments/comments.schema.ts
import { z } from "zod";
import {
  COMMENT_LIST_DEFAULT_PAGE_SIZE,
  COMMENT_LIST_MAX_PAGE_SIZE,
  COMMENT_REPLIES_DEFAULT_PAGE_SIZE,
  COMMENT_SORTS,
  COMMENT_TEXT_MAX_LENGTH,
} from "./comments.types.ts";

export const commentIdSchema = z.uuid();

// Plain text. Spaces at the start and end are dropped; line breaks inside are kept.
const commentTextSchema = z
  .string({ error: "Please write a comment." })
  .trim()
  .min(1, { error: "Please write a comment." })
  .max(COMMENT_TEXT_MAX_LENGTH, { error: `A comment can be at most ${COMMENT_TEXT_MAX_LENGTH} characters.` });

// POST /posts/:postId/comments, POST /comments/:commentId/replies and
// PATCH /comments/:commentId JSON body.
export const commentBodySchema = z.strictObject({
  text: commentTextSchema,
});

const cursorSchema = z.string().max(500, { error: "That page link isn't valid." }).optional();

// GET /posts/:postId/comments
export const commentListQuerySchema = z.strictObject({
  sort: z.enum(COMMENT_SORTS, { error: "sort must be newest, oldest or top." }).default("newest"),
  cursor: cursorSchema,
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(COMMENT_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${COMMENT_LIST_MAX_PAGE_SIZE}.` })
    .default(COMMENT_LIST_DEFAULT_PAGE_SIZE),
});

// GET /comments/:commentId/replies (always oldest first, so a conversation reads in order)
export const replyListQuerySchema = z.strictObject({
  cursor: cursorSchema,
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(COMMENT_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${COMMENT_LIST_MAX_PAGE_SIZE}.` })
    .default(COMMENT_REPLIES_DEFAULT_PAGE_SIZE),
});

// The decoded cursor. Written by the server, but it comes back from the client.
export const commentListCursorSchema = z.strictObject({
  sort: z.enum(COMMENT_SORTS),
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  likesCount: z.number().int().min(0),
  id: z.uuid(),
});
