import { z } from "zod";
import { YOUTUBE_VIDEO_URL_PATTERN } from "./guideQueries";

// Same limits as the API (server/src/features/posts/posts.schema.ts). Lengths of the
// rich text are checked by the API on the text itself, after it removes the markup.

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

  image: z.any().optional(),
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

  image: z.any().optional(),
  removeImage: z.string().optional(),
});

export type CreateGuideSectionValues = z.infer<typeof createGuideSectionSchema>;
