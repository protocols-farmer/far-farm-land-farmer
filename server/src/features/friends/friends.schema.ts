// src/features/friends/friends.schema.ts
import { z } from "zod";
import { FRIENDS_DEFAULT_PAGE_SIZE, FRIENDS_MAX_PAGE_SIZE } from "./friends.types.ts";

// :userId and :requestId in the URL.
export const friendsIdSchema = z.uuid();

// POST /friends/request and POST /friends/block
export const targetUserBodySchema = z.strictObject({
  targetUserId: z.uuid({ error: "That person doesn't exist." }),
});

// The four searchable lists of the Friends tab.
export const friendsListQuerySchema = z.strictObject({
  q: z.string().trim().max(50, { error: "Search for at most 50 characters." }).optional(),
  // The last username of the previous page.
  cursor: z
    .string()
    .regex(/^[a-z0-9_.]{1,20}$/, { error: "That page link isn't valid." })
    .optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(FRIENDS_MAX_PAGE_SIZE, { error: `limit can be at most ${FRIENDS_MAX_PAGE_SIZE}.` })
    .default(FRIENDS_DEFAULT_PAGE_SIZE),
});
