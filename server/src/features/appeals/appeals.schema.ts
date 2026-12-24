// src/features/appeals/appeals.schema.ts
import { z } from "zod";
import { APPEAL_MESSAGE_MAX_LENGTH, APPEAL_MESSAGE_MIN_LENGTH } from "./appeals.types.ts";

// The code from the login: 32 random bytes in base64url (43 characters).
const appealTokenSchema = z
  .string({ error: "This link has expired. Please log in again to appeal." })
  .regex(/^[A-Za-z0-9_-]{43}$/, { error: "This link has expired. Please log in again to appeal." });

// POST /appeals/status
export const appealStatusBodySchema = z.strictObject({
  token: appealTokenSchema,
});

// POST /appeals
export const submitAppealBodySchema = z.strictObject({
  token: appealTokenSchema,
  message: z
    .string({ error: "Please tell us why the decision should be changed." })
    .trim()
    .min(APPEAL_MESSAGE_MIN_LENGTH, {
      error: `Please write at least ${APPEAL_MESSAGE_MIN_LENGTH} characters.`,
    })
    .max(APPEAL_MESSAGE_MAX_LENGTH, {
      error: `Your appeal can be at most ${APPEAL_MESSAGE_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      error: "Your appeal contains a character we can't save.",
    }),
});
