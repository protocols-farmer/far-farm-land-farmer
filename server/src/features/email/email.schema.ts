// src/features/email/email.schema.ts
import { z } from "zod";
import { EMAIL_TOPICS } from "./email.types.ts";
import { EMPLOYMENT_TYPES, WORK_MODES } from "../opportunities/opportunities.types.ts";

// PATCH /email/preferences: any topics to change, and/or the opportunity filters.
// { "topics": { "platform_updates": true }, "opportunityFilters": { ... } }
export const updateEmailPreferencesSchema = z
  .strictObject({
    topics: z
      .partialRecord(z.enum(EMAIL_TOPICS, { error: "That is not one of our email topics." }), z.boolean())
      .optional(),
    opportunityFilters: z
      .strictObject({
        // Empty = every type / every mode.
        employmentTypes: z
          .array(z.enum(EMPLOYMENT_TYPES, { error: "Please choose job types from the list." }))
          .max(EMPLOYMENT_TYPES.length),
        workModes: z
          .array(z.enum(WORK_MODES, { error: "Please choose work modes from the list." }))
          .max(WORK_MODES.length),
      })
      .optional(),
  })
  .refine((body) => body.topics !== undefined || body.opportunityFilters !== undefined, {
    error: "Nothing to change.",
  });

// The token from an email's unsubscribe link. Its signature is checked by the service.
export const unsubscribeTokenSchema = z
  .string({ error: "This unsubscribe link is not valid." })
  .min(1, { error: "This unsubscribe link is not valid." })
  .max(300, { error: "This unsubscribe link is not valid." });

export const unsubscribeBodySchema = z.strictObject({
  token: unsubscribeTokenSchema,
});
