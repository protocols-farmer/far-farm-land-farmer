// src/features/notifications/notifications.schema.ts
import { z } from "zod";
import { NOTIFICATIONS_DEFAULT_PAGE_SIZE, NOTIFICATIONS_MAX_PAGE_SIZE } from "./notifications.types.ts";

export const notificationIdSchema = z.uuid();

// GET /notifications?unread=true&cursor=<updated_at ISO>|<id>&limit=20
export const notificationsQuerySchema = z.strictObject({
  unread: z.enum(["true", "false"]).default("false"),
  cursor: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\|[0-9a-f-]{36}$/, { error: "That page link isn't valid." })
    .optional(),
  limit: z.coerce.number().int().min(1).max(NOTIFICATIONS_MAX_PAGE_SIZE).default(NOTIFICATIONS_DEFAULT_PAGE_SIZE),
});

// PATCH /notifications/preferences: any of the activity or Learn types, on or off.
export const notificationPreferencesSchema = z
  .strictObject({
    NEW_FOLLOWER: z.boolean().optional(),
    POST_LIKE: z.boolean().optional(),
    POST_SAVE: z.boolean().optional(),
    POST_COMMENT: z.boolean().optional(),
    COMMENT_REPLY: z.boolean().optional(),
    COMMENT_MENTION: z.boolean().optional(),
    COMMENT_LIKE: z.boolean().optional(),
    LEARN_CLASS_INVITE: z.boolean().optional(),
    LEARN_CLASS_JOIN_REQUEST: z.boolean().optional(),
    LEARN_CLASS_REQUEST_APPROVED: z.boolean().optional(),
    LEARN_CLASS_REQUEST_DECLINED: z.boolean().optional(),
    LEARN_CLASS_MEMBER_JOINED: z.boolean().optional(),
    LEARN_CLASS_INVITE_DECLINED: z.boolean().optional(),
    LEARN_CLASS_MEMBER_LEFT: z.boolean().optional(),
    LEARN_CLASS_MEMBER_KICKED: z.boolean().optional(),
    LEARN_CLASS_MEMBER_BANNED: z.boolean().optional(),
    LEARN_CLASS_MEMBER_UNBANNED: z.boolean().optional(),
    LEARN_HOMEWORK_PUBLISHED: z.boolean().optional(),
    LEARN_HOMEWORK_GRADED: z.boolean().optional(),
    LEARN_HOMEWORK_APPEALED: z.boolean().optional(),
    LEARN_HOMEWORK_APPEAL_RESOLVED: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: "Change at least one setting." });
