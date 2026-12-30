import { z } from "zod";

export const JOURNEY_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const ALLOWED_JOURNEY_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const extractUploadedFile = (value: unknown): File | null => {
  if (typeof File !== "undefined" && value instanceof File) return value;
  if (typeof FileList !== "undefined" && value instanceof FileList) return value.item(0);
  return null;
};

const optionalJourneyImageSchema = z
  .any()
  .optional()
  .superRefine((value, ctx) => {
    const file = extractUploadedFile(value);
    if (!file) return;
    if (file.size === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "That image file is empty." });
      return;
    }
    if (file.size > JOURNEY_IMAGE_MAX_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Images can be at most 8 MB." });
      return;
    }
    if (!(ALLOWED_JOURNEY_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a JPG, PNG, or WebP image." });
    }
  });

/**
 * createProjectUpdateSchema
 * Fully expanded for the frontend form state.
 */
export const createProjectUpdateSchema = z.object({
  version: z
    .string()
    .min(1, "Version is required (e.g., v1.0.0).")
    .max(50, "Version is too long."),

  date: z.string().refine((val) => !isNaN(Date.parse(val)), {
    message: "A valid date is required.",
  }),

  title: z
    .string()
    .min(3, "Title must be at least 3 characters.")
    .max(255, "Title cannot exceed 255 characters."),

  description: z
    .string()
    .min(10, "Description must be at least 10 characters.")
    .max(2000, "Description cannot exceed 2000 characters."),

  category: z.string().min(1, "Please select a category."),

  image: optionalJourneyImageSchema,

  linkUrl: z
    .string()
    .trim()
    .max(2048, "Links can be at most 2,048 characters.")
    .refine((val) => val === "" || /^https?:\/\/\S+\.\S+/.test(val), {
      message: "Enter a full link starting with https://",
    })
    .optional(),
});

/**
 * updateProjectUpdateSchema
 * Fully expanded and separate for the edit form.
 */
export const updateProjectUpdateSchema = z.object({
  version: z
    .string()
    .min(1, "Version is required.")
    .max(50, "Version is too long.")
    .optional(),

  date: z
    .string()
    .refine((val) => !isNaN(Date.parse(val)), {
      message: "A valid date is required.",
    })
    .optional(),

  title: z
    .string()
    .min(3, "Title must be at least 3 characters.")
    .max(255, "Title cannot exceed 255 characters.")
    .optional(),

  description: z
    .string()
    .min(10, "Description must be at least 10 characters.")
    .max(2000, "Description cannot exceed 2000 characters.")
    .optional(),

  category: z.string().min(1, "Please select a category.").optional(),

  image: optionalJourneyImageSchema,

  removeImage: z.string().optional(),

  linkUrl: z
    .string()
    .trim()
    .max(2048, "Links can be at most 2,048 characters.")
    .refine((val) => val === "" || /^https?:\/\/\S+\.\S+/.test(val), {
      message: "Enter a full link starting with https://",
    })
    .optional(),
});

export type CreateProjectUpdateValues = z.infer<
  typeof createProjectUpdateSchema
>;
export type UpdateProjectUpdateValues = z.infer<
  typeof updateProjectUpdateSchema
>;
