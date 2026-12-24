// src/features/issues/issues.schema.ts
import { z } from "zod";
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_DESCRIPTION_MIN_LENGTH,
  ISSUE_LIST_DEFAULT_LIMIT,
  ISSUE_LIST_MAX_LIMIT,
  ISSUE_SEVERITIES,
  ISSUE_STEPS_MAX_LENGTH,
  ISSUE_STEPS_MIN_LENGTH,
  ISSUE_TITLE_MAX_LENGTH,
  ISSUE_TITLE_MIN_LENGTH,
  ISSUE_TYPES,
} from "./issues.types.ts";

export const issueIdSchema = z.uuid({ error: "That link isn't valid." });

// POST /issue-reports multipart text fields. Line breaks and tabs are fine (steps are
// often a numbered list); other control characters (and NUL, which Postgres can't
// store) are refused. The website sends the reporter's own choice of type and
// severity; admins correct the severity while sorting.
export const createIssueReportFieldsSchema = z.strictObject({
  title: z
    .string({ error: "Please give the problem a title." })
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(ISSUE_TITLE_MIN_LENGTH, { error: `The title needs at least ${ISSUE_TITLE_MIN_LENGTH} characters.` })
        .max(ISSUE_TITLE_MAX_LENGTH, { error: `The title can be at most ${ISSUE_TITLE_MAX_LENGTH} characters.` }),
    ),
  description: z
    .string({ error: "Please describe the problem." })
    .trim()
    .min(ISSUE_DESCRIPTION_MIN_LENGTH, {
      error: `Please describe the problem in at least ${ISSUE_DESCRIPTION_MIN_LENGTH} characters.`,
    })
    .max(ISSUE_DESCRIPTION_MAX_LENGTH, {
      error: `The description can be at most ${ISSUE_DESCRIPTION_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      error: "The description contains a character we can't save.",
    }),
  // "" = none.
  reproductionSteps: z
    .string()
    .trim()
    .refine((value) => value === "" || value.length >= ISSUE_STEPS_MIN_LENGTH, {
      error: `The steps need at least ${ISSUE_STEPS_MIN_LENGTH} characters, or leave them empty.`,
    })
    .refine((value) => value.length <= ISSUE_STEPS_MAX_LENGTH, {
      error: `The steps can be at most ${ISSUE_STEPS_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      error: "The steps contain a character we can't save.",
    })
    .optional(),
  type: z.enum(ISSUE_TYPES, { error: "Please choose bug or security problem." }),
  severity: z.enum(ISSUE_SEVERITIES, { error: "Please choose how serious it is." }),
});

// GET /issue-reports/mine
export const myIssueReportsQuerySchema = z.strictObject({
  cursor: z.string().max(500, { error: "That page link isn't valid." }).optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(ISSUE_LIST_MAX_LIMIT, { error: `limit can be at most ${ISSUE_LIST_MAX_LIMIT}.` })
    .default(ISSUE_LIST_DEFAULT_LIMIT),
});

export const issueListCursorSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});
