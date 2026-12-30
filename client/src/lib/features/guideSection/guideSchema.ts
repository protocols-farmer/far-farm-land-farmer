import { z } from "zod";
import { YOUTUBE_VIDEO_URL_PATTERN } from "./guideQueries";

// Same limits as the API (server/src/features/posts/posts.schema.ts & posts.types.ts).
// Lengths of the rich text are checked by the API on the text itself, after it removes the markup.

export const PART_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const ALLOWED_PART_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const extractUploadedFile = (value: unknown): File | null => {
  if (typeof File !== "undefined" && value instanceof File) return value;
  if (typeof FileList !== "undefined" && value instanceof FileList) return value.item(0);
  return null;
};

const optionalPartImageSchema = z
  .any()
  .optional()
  .superRefine((value, ctx) => {
    const file = extractUploadedFile(value);
    if (!file) return;
    if (file.size === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "That image file is empty." });
      return;
    }
    if (file.size > PART_IMAGE_MAX_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Images can be at most 8 MB." });
      return;
    }
    if (!(ALLOWED_PART_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a JPG, PNG, or WebP image." });
    }
  });

// ==========================================
// 🚜 GUIDE STEP SCHEMAS
// ==========================================

export const createGuideStepSchema = z.object({
  title: z
    .string()
    .min(3, "Step title must be at least 3 characters.")
    .max(150, "Step title cannot exceed 150 characters."),

  description: z
    .string()
    .min(1, "Please describe this step.")
    .max(10000, "The description is too long."),

  position: z.coerce.number().int().positive("The position must be 1 or more."),
});

export const updateGuideStepSchema = z.object({
  title: z
    .string()
    .min(3, "Step title must be at least 3 characters.")
    .max(150, "Step title cannot exceed 150 characters.")
    .optional(),

  description: z
    .string()
    .min(1, "Please describe this step.")
    .max(10000, "The description is too long.")
    .optional(),

  position: z.coerce
    .number()
    .int()
    .positive("The position must be 1 or more.")
    .optional(),
});

export type CreateGuideStepValues = z.infer<typeof createGuideStepSchema>;

// ==========================================
// 🚜 GUIDE SECTION SCHEMAS
// ==========================================

export const createGuideSectionSchema = z.object({
  title: z
    .string()
    .min(3, "Section title must be at least 3 characters.")
    .max(150, "Section title cannot exceed 150 characters.")
    .optional()
    .or(z.literal("")),

  content: z
    .string()
    .min(1, "Please write the content of this section.")
    .max(100000, "The content is too long."),

  position: z.coerce.number().int().positive("The position must be 1 or more."),

  videoUrl: z
    .string()
    .trim()
    .max(2048, "Links can be at most 2,048 characters.")
    .regex(YOUTUBE_VIDEO_URL_PATTERN, "Please paste a YouTube video link.")
    .optional()
    .or(z.literal("")),

  image: optionalPartImageSchema,
});

export const updateGuideSectionSchema = z.object({
  title: z
    .string()
    .min(3, "Section title must be at least 3 characters.")
    .max(150, "Section title cannot exceed 150 characters.")
    .optional()
    .or(z.literal("")),

  content: z
    .string()
    .min(1, "Please write the content of this section.")
    .max(100000, "The content is too long.")
    .optional(),

  position: z.coerce
    .number()
    .int()
    .positive("The position must be 1 or more.")
    .optional(),

  videoUrl: z
    .string()
    .trim()
    .max(2048, "Links can be at most 2,048 characters.")
    .regex(YOUTUBE_VIDEO_URL_PATTERN, "Please paste a YouTube video link.")
    .optional()
    .or(z.literal("")),

  image: optionalPartImageSchema,
  removeImage: z.string().optional(),
});

export type CreateGuideSectionValues = z.infer<typeof createGuideSectionSchema>;
