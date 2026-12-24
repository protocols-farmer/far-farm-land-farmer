// src/features/follows/follows.schema.ts
import { z } from "zod";
import {
  FOLLOW_LIST_DEFAULT_PAGE_SIZE,
  FOLLOW_LIST_MAX_PAGE_SIZE,
} from "./follows.types.ts";

// :userId in the URL. Users have uuid ids.
export const followUserIdSchema = z.uuid();

// GET /follows/:userId/followers and /following query string.
export const followListQuerySchema = z.strictObject({
  cursor: z
    .string()
    .max(200, { error: "That page link isn't valid." })
    .optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(FOLLOW_LIST_MAX_PAGE_SIZE, {
      error: `limit can be at most ${FOLLOW_LIST_MAX_PAGE_SIZE}.`,
    })
    .default(FOLLOW_LIST_DEFAULT_PAGE_SIZE),
});

// The decoded cursor (base64url JSON). Written by the server, but it comes back from
// the client, so it is checked like any other input.
export const followListCursorSchema = z.strictObject({
  followedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  userId: z.uuid(),
});
