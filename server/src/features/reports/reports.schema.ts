// src/features/reports/reports.schema.ts
import { z } from "zod";
import { CONTENT_REPORT_DETAILS_MAX_LENGTH, CONTENT_REPORT_REASONS } from "./reports.types.ts";

// POST /posts/:postId/reports, /comments/:commentId/reports, /profile/u/:username/reports
export const reportContentBodySchema = z.strictObject({
  reason: z.enum(CONTENT_REPORT_REASONS, { error: "Please choose what is wrong." }),
  details: z
    .string({ error: "The details must be text." })
    .trim()
    .max(CONTENT_REPORT_DETAILS_MAX_LENGTH, {
      error: `The details can be at most ${CONTENT_REPORT_DETAILS_MAX_LENGTH} characters.`,
    })
    .refine((value) => !value.includes("\u0000"), { error: "The details contain a character we can't save." })
    .optional(),
});

export const reportTargetIdSchema = z.uuid();
// Usernames as profiles accept them: kept loose here, the lookup decides.
export const reportUsernameSchema = z.string().trim().min(1).max(50);
