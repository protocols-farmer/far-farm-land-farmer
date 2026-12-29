// src/lib/features/learn/learnSchema.ts
// Client Zod schemas matching the server's learn.schema.ts limits.
import { z } from "zod";
import {
  LEARN_AI_CHAT_TITLE_MAX_LENGTH,
  LEARN_AI_KEY_MAX_LENGTH,
  LEARN_CLASS_DESCRIPTION_MAX_LENGTH,
  LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH,
  LEARN_CLASS_NAME_MAX_LENGTH,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MIN_LENGTH,
  LEARN_HOMEWORK_TITLE_MAX_LENGTH,
  LEARN_NOTE_TEXT_MAX_LENGTH,
  LEARN_SHELF_DESCRIPTION_MAX_LENGTH,
  LEARN_SHELF_NAME_MAX_LENGTH,
  LEARN_STT_LANGUAGE_MAX_LENGTH,
} from "./learnTypes";

export const shelfFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Please name the shelf.")
    .max(LEARN_SHELF_NAME_MAX_LENGTH, `A shelf name can be at most ${LEARN_SHELF_NAME_MAX_LENGTH} characters.`),
  description: z
    .string()
    .trim()
    .max(
      LEARN_SHELF_DESCRIPTION_MAX_LENGTH,
      `The description can be at most ${LEARN_SHELF_DESCRIPTION_MAX_LENGTH} characters.`,
    ),
});
export type ShelfFormValues = z.infer<typeof shelfFormSchema>;

export const documentTitleSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Please give it a title.")
    .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`),
});
export type DocumentTitleFormValues = z.infer<typeof documentTitleSchema>;

export const aiChatTitleSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Please give the chat a title.")
    .max(LEARN_AI_CHAT_TITLE_MAX_LENGTH, `A chat title can be at most ${LEARN_AI_CHAT_TITLE_MAX_LENGTH} characters.`),
});
export type AiChatTitleFormValues = z.infer<typeof aiChatTitleSchema>;

export const aiKeyFormSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "Please paste your key.")
    .max(LEARN_AI_KEY_MAX_LENGTH, "That doesn't look like a key. Please paste it again.")
    .refine((value) => /^[\x21-\x7E]+$/.test(value), {
      message: "That doesn't look like a key (it has spaces or unusual characters).",
    }),
});
export type AiKeyFormValues = z.infer<typeof aiKeyFormSchema>;

export const classFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Please name the class.")
    .max(LEARN_CLASS_NAME_MAX_LENGTH, `A class name can be at most ${LEARN_CLASS_NAME_MAX_LENGTH} characters.`),
  description: z
    .string()
    .trim()
    .max(
      LEARN_CLASS_DESCRIPTION_MAX_LENGTH,
      `The description can be at most ${LEARN_CLASS_DESCRIPTION_MAX_LENGTH} characters.`,
    ),
});
export type ClassFormValues = z.infer<typeof classFormSchema>;

export const classInviteSchema = z.object({
  username: z
    .string()
    .trim()
    .transform((value) => value.replace(/^@/, ""))
    .pipe(
      z
        .string()
        .min(1, "Enter the username to invite.")
        .max(
          LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH,
          `A username can be at most ${LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH} characters.`,
        ),
    ),
});
export type ClassInviteFormValues = z.infer<typeof classInviteSchema>;

export const homeworkTitleFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Please give the homework a title.")
    .max(LEARN_HOMEWORK_TITLE_MAX_LENGTH, `A title can be at most ${LEARN_HOMEWORK_TITLE_MAX_LENGTH} characters.`),
});
export type HomeworkTitleFormValues = z.infer<typeof homeworkTitleFormSchema>;

export const homeworkAppealFormSchema = z.object({
  message: z
    .string()
    .trim()
    .min(
      LEARN_HOMEWORK_APPEAL_MIN_LENGTH,
      `Please write at least ${LEARN_HOMEWORK_APPEAL_MIN_LENGTH} characters.`,
    )
    .max(
      LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
      `An appeal can be at most ${LEARN_HOMEWORK_APPEAL_MAX_LENGTH} characters.`,
    ),
});
export type HomeworkAppealFormValues = z.infer<typeof homeworkAppealFormSchema>;

export const voiceNoteFormSchema = z.object({
  title: z
    .string()
    .trim()
    .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`),
  language: z
    .string()
    .trim()
    .max(
      LEARN_STT_LANGUAGE_MAX_LENGTH,
      `Language hint can be at most ${LEARN_STT_LANGUAGE_MAX_LENGTH} characters.`,
    ),
  transcript: z
    .string()
    .trim()
    .min(1, "Record, upload audio, or type some text before saving.")
    .max(
      LEARN_NOTE_TEXT_MAX_LENGTH,
      `A voice note can be at most ${LEARN_NOTE_TEXT_MAX_LENGTH.toLocaleString()} characters.`,
    ),
});
export type VoiceNoteFormValues = z.infer<typeof voiceNoteFormSchema>;
