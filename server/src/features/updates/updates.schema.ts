// src/features/updates/updates.schema.ts
import { z } from "zod";
import {
  UPDATE_CATEGORIES,
  UPDATE_CONTENT_MAX_LENGTH,
  UPDATE_CONTENT_MIN_LENGTH,
  UPDATE_LIST_DEFAULT_PAGE_SIZE,
  UPDATE_LIST_MAX_PAGE_SIZE,
  UPDATE_TITLE_MAX_LENGTH,
  UPDATE_TITLE_MIN_LENGTH,
  UPDATE_VERSION_MAX_LENGTH,
} from "./updates.types.ts";

export const updateIdSchema = z.uuid();

// One line: spaces at both ends dropped, runs of spaces / line breaks made one space.
const titleSchema = z
  .string({ error: "Please add a title." })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(UPDATE_TITLE_MIN_LENGTH, { error: `The title needs at least ${UPDATE_TITLE_MIN_LENGTH} characters.` })
      .max(UPDATE_TITLE_MAX_LENGTH, { error: `The title can be at most ${UPDATE_TITLE_MAX_LENGTH} characters.` }),
  );

// Markdown: kept as written (line breaks matter), only spaces at both ends dropped.
// A NUL character can't be stored in Postgres text, so it is refused.
const contentSchema = z
  .string({ error: "Please write the update." })
  .trim()
  .min(UPDATE_CONTENT_MIN_LENGTH, { error: `The update needs at least ${UPDATE_CONTENT_MIN_LENGTH} characters.` })
  .max(UPDATE_CONTENT_MAX_LENGTH, { error: `The update can be at most ${UPDATE_CONTENT_MAX_LENGTH} characters.` })
  .refine((value) => !value.includes("\u0000"), { error: "The update contains a character we can't save." });

const categorySchema = z.enum(UPDATE_CATEGORIES, {
  error: "Please choose a category: APP_UPDATE, MARKETING or COMMUNITY.",
});

// "1.2.0", "v1.2.0", "V1.2" and "1.0.0-rc.5" are accepted and stored as "v1.2.0",
// "v1.2", "v1.0.0-rc.5". An empty string or null means no version.
const VERSION_PATTERN = /^v[0-9]+\.[0-9]+(\.[0-9]+)?(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;
const versionSchema = z
  .string({ error: "The version must be text, like v1.2.0." })
  .nullable()
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }
    if (trimmed.startsWith("v") || trimmed.startsWith("V")) {
      return `v${trimmed.slice(1)}`;
    }
    return `v${trimmed}`;
  })
  .refine((value) => value === null || value.length <= UPDATE_VERSION_MAX_LENGTH, {
    error: `The version can be at most ${UPDATE_VERSION_MAX_LENGTH} characters.`,
  })
  .refine((value) => value === null || VERSION_PATTERN.test(value), {
    error: "Please write the version like v1.2.0 or v1.0.0-rc.1.",
  });

// POST /updates JSON body.
export const createUpdateBodySchema = z.strictObject({
  title: titleSchema,
  content: contentSchema,
  category: categorySchema,
  version: versionSchema.optional(),
});

// PATCH /updates/:updateId JSON body: only the fields to change, at least one.
export const updateUpdateBodySchema = z
  .strictObject({
    title: titleSchema.optional(),
    content: contentSchema.optional(),
    category: categorySchema.optional(),
    version: versionSchema.optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.content !== undefined ||
      body.category !== undefined ||
      body.version !== undefined,
    { error: "Please change at least one field." },
  );

// GET /updates
export const updateListQuerySchema = z.strictObject({
  category: categorySchema.optional(),
  cursor: z.string().max(500, { error: "That page link isn't valid." }).optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(UPDATE_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${UPDATE_LIST_MAX_PAGE_SIZE}.` })
    .default(UPDATE_LIST_DEFAULT_PAGE_SIZE),
});

// The decoded cursor. Written by the server, but it comes back from the client.
export const updateListCursorSchema = z.strictObject({
  category: z.enum(UPDATE_CATEGORIES).nullable(),
  publishedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.uuid(),
});
