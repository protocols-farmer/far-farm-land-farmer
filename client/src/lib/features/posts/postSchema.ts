//src/lib/schemas/post.schemas.ts
import { z } from "zod";

export const postCategories = [
  "PROJECT",
  "BLOG",
  "RESOURCE",
  "ARTICLE",
  "SHOWCASE",
  "DISCUSSION",
  "GUIDE",
] as const;

/** The API's limit for every link field. */
export const LINK_MAX_LENGTH = 2048;

const externalUrlSchema = z
  .string()
  .optional()
  .or(z.literal(""))
  .superRefine((url, ctx) => {
    if (url && url.length > LINK_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        message: `Links can be at most ${LINK_MAX_LENGTH.toLocaleString()} characters.`,
      });
      return;
    }
    if (url && url.length > 0) {
      if (!url.startsWith("http://") && !url.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          message: "URL must start with 'http://' or 'https://'.",
        });
      }
    }
  });

const githubUrlSchema = z
  .string()
  .optional()
  .or(z.literal(""))
  .superRefine((url, ctx) => {
    if (url && url.length > LINK_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        message: `Links can be at most ${LINK_MAX_LENGTH.toLocaleString()} characters.`,
      });
      return;
    }
    if (url && url.length > 0) {
      if (!url.startsWith("http://") && !url.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          message: "GitHub URL must start with 'http://' or 'https://'.",
        });
        return;
      }
      try {
        const hostname = new URL(url).hostname;
        if (hostname !== "github.com" && !hostname.endsWith(".github.com")) {
          ctx.addIssue({
            code: "custom",
            message: "Must be a valid link from github.com.",
          });
        }
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Invalid URL structure.",
        });
      }
    }
  });

/** The text a reader sees (tags stripped, entities as one character): what the API counts. */
export const visibleTextLength = (html: string): number =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, "x")
    .trim().length;

// The same limits as the API: 20 to 50,000 characters of visible text, and at most
// 200,000 characters of HTML (pictures, tables and formatting take room too).
const contentSchema = z
  .string()
  .refine((html) => visibleTextLength(html) >= 20, {
    message: "Main content must have at least 20 characters.",
  })
  .refine((html) => visibleTextLength(html) <= 50000, {
    message: "Main content cannot exceed 50,000 characters.",
  })
  .refine((html) => html.length <= 200000, {
    message: "The content has too much formatting or too many pictures. Please shorten it.",
  });

export const createPostSchema = z.object({
  title: z
    .string()
    .min(5, "Title must be at least 5 characters long.")
    .max(150, "Title cannot exceed 150 characters."),

  description: z
    .string()
    .min(10, "Description must be at least 10 characters long.")
    .max(300, "Description cannot exceed 300 characters."),

  content: contentSchema,

  category: z.enum(postCategories, {
    error: "Please select a valid category.",
  }),

  postTags: z
    .array(
      z
        .string()
        .min(1, "Tag cannot be empty.")
        .max(25, "Each tag must be under 25 characters.")
        .regex(/^[a-zA-Z0-9-]+$/, "Tags must be alphanumeric with hyphens."),
    )
    .min(1, "At least one tag is required.")
    .max(10, "You can add up to 10 tags."),

  postImages: z
    .array(z.instanceof(File))
    .min(1, "A post must have at least one image.")
    .max(5, "You can upload a maximum of 5 images."),

  externalLink: externalUrlSchema,
  githubLink: githubUrlSchema,
});

export const updatePostSchema = z
  .object({
    title: z
      .string()
      .min(5, "Title must be at least 5 characters long.")
      .max(150, "Title cannot exceed 150 characters.")
      .optional(),

    description: z
      .string()
      .min(10, "Description must be at least 10 characters long.")
      .max(300, "Description cannot exceed 300 characters.")
      .optional(),

    content: contentSchema.optional(),

    category: z.enum(postCategories).optional(),

    postTags: z
      .array(
        z
          .string()
          .min(1, "Tag cannot be empty.")
          .max(25, "Each tag must be under 25 characters.")
          .regex(/^[a-zA-Z0-9-]+$/, "Tags must be alphanumeric with hyphens."),
      )
      .min(1, "At least one tag is required.")
      .max(10, "You can add up to 10 tags.")
      .optional(),

    postImages: z.array(z.instanceof(File)).default([]),
    retainedImages: z.array(z.string()).default([]),

    externalLink: externalUrlSchema,
    githubLink: githubUrlSchema,
  })
  .refine(
    (data) => {
      const totalImages =
        (data.postImages?.length || 0) + (data.retainedImages?.length || 0);
      return totalImages >= 1;
    },
    {
      message: "A post must have at least one image.",
      path: ["postImages"],
    },
  )
  .refine(
    (data) => {
      const totalImages =
        (data.postImages?.length || 0) + (data.retainedImages?.length || 0);
      return totalImages <= 5;
    },
    {
      message: "A post can have a maximum of 5 images total.",
      path: ["postImages"],
    },
  );

export type CreatePostFormValues = z.infer<typeof createPostSchema>;
export type UpdatePostFormValues = z.infer<typeof updatePostSchema>;
