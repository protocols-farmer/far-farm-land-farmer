// src/lib/features/updates/updateSchema.ts
//
// The update form's rules: the same limits as the API
// (server/src/features/updates/updates.schema.ts).
import { z } from "zod";
import { UPDATE_CATEGORIES, UPDATE_LIMITS as L } from "./updateQueries";

// "1.2.0", "v1.2.0" and "1.0.0-rc.5" are all fine: the API adds the "v".
const VERSION_PATTERN = /^[vV]?[0-9]+\.[0-9]+(\.[0-9]+)?(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;

export const createUpdateSchema = z.object({
  title: z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(L.titleMin, `The title needs at least ${L.titleMin} characters.`)
        .max(L.titleMax, `The title can be at most ${L.titleMax} characters.`),
    ),
  content: z
    .string()
    .trim()
    .min(L.contentMin, `The update needs at least ${L.contentMin} characters.`)
    .max(L.contentMax, `The update can be at most ${L.contentMax.toLocaleString()} characters.`),
  category: z.enum(UPDATE_CATEGORIES, { error: "Please choose a category." }),
  version: z
    .string()
    .trim()
    // Counted with the "v" the API adds.
    .refine(
      (value) => value.replace(/^[vV]/, "").length + 1 <= L.versionMax || value === "",
      `The version can be at most ${L.versionMax} characters.`,
    )
    .refine((value) => value === "" || VERSION_PATTERN.test(value), "Please write the version like v1.2.0 or v1.0.0-rc.1."),
});

export type CreateUpdateFormValues = z.infer<typeof createUpdateSchema>;
