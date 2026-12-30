// src/features/learn/learn.schema.ts
import { z } from "zod";
import {
  LEARN_AI_CHAT_TITLE_MAX_LENGTH,
  LEARN_AI_CONTEXT_DOCUMENTS_MAX,
  LEARN_AI_KEY_MAX_LENGTH,
  LEARN_AI_MAX_PAGE_RANGE,
  LEARN_AI_PROVIDERS,
  LEARN_AI_QUESTION_MAX_LENGTH,
  LEARN_AI_SELECTION_MAX_LENGTH,
  LEARN_AUDIO_ENGINES,
  LEARN_BOOK_COVER_COLORS,
  LEARN_BOOK_COVER_STYLES,
  LEARN_CLASS_BAN_REASON_MAX_LENGTH,
  LEARN_CLASS_DESCRIPTION_MAX_LENGTH,
  LEARN_CLASS_HISTORY_DEFAULT_LIMIT,
  LEARN_CLASS_HISTORY_MAX_LIMIT,
  LEARN_CLASS_NAME_MAX_LENGTH,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_HOMEWORK_ANSWER_FILES_MAX,
  LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MIN_LENGTH,
  LEARN_HOMEWORK_CRITERIA_MAX_LENGTH,
  LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH,
  LEARN_HOMEWORK_INSTRUCTIONS_MAX_LENGTH,
  LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH,
  LEARN_HOMEWORK_OPTION_MAX_LENGTH,
  LEARN_HOMEWORK_OPTIONS_MAX,
  LEARN_HOMEWORK_OPTIONS_MIN,
  LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_POINTS_MAX,
  LEARN_HOMEWORK_PROMPT_MAX_LENGTH,
  LEARN_HOMEWORK_QUESTION_KINDS,
  LEARN_HOMEWORK_QUESTIONS_MAX,
  LEARN_HOMEWORK_TIME_LIMIT_MAX_MINUTES,
  LEARN_HOMEWORK_TITLE_MAX_LENGTH,
  LEARN_NOTE_HTML_MAX_LENGTH,
  LEARN_SEARCH_MAX_LENGTH,
  LEARN_SHELF_DECORATIONS,
  LEARN_SHELF_DESCRIPTION_MAX_LENGTH,
  LEARN_SHELF_NAME_MAX_LENGTH,
  LEARN_SHELF_WOOD_TONES,
  LEARN_STT_LANGUAGE_MAX_LENGTH,
  LEARN_TTS_TEXT_MAX_LENGTH,
  LEARN_VIEW_MODES,
} from "./learn.types.ts";

export const learnIdSchema = z.uuid({ error: "That link isn't valid." });

// The secret part of a share link.
export const learnShareTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32}$/, { error: "That link isn't valid." });

// POST /learn/shelves
export const createShelfSchema = z.strictObject({
  name: z
    .string({ error: "Please name the shelf." })
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, { error: "Please name the shelf." })
        .max(LEARN_SHELF_NAME_MAX_LENGTH, {
          error: `A shelf name can be at most ${LEARN_SHELF_NAME_MAX_LENGTH} characters.`,
        })
        .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
          error: "The name contains a character we can't save.",
        }),
    ),
  description: z
    .string()
    .trim()
    .max(LEARN_SHELF_DESCRIPTION_MAX_LENGTH, {
      error: `The description can be at most ${LEARN_SHELF_DESCRIPTION_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      error: "The description contains a character we can't save.",
    })
    .default(""),
  woodTone: z.enum(LEARN_SHELF_WOOD_TONES, { error: "Pick a shelf wood tone." }).default("walnut"),
  decoration: z.enum(LEARN_SHELF_DECORATIONS, { error: "Pick a shelf decoration." }).default("none"),
});

// PATCH /learn/shelves/:shelfId (at least one field).
export const updateShelfSchema = z
  .strictObject({
    name: z
      .string({ error: "Please name the shelf." })
      .transform((value) => value.replace(/\s+/g, " ").trim())
      .pipe(
        z
          .string()
          .min(1, { error: "Please name the shelf." })
          .max(LEARN_SHELF_NAME_MAX_LENGTH, {
            error: `A shelf name can be at most ${LEARN_SHELF_NAME_MAX_LENGTH} characters.`,
          })
          .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
            error: "The name contains a character we can't save.",
          }),
      )
      .optional(),
    description: z
      .string()
      .trim()
      .max(LEARN_SHELF_DESCRIPTION_MAX_LENGTH, {
        error: `The description can be at most ${LEARN_SHELF_DESCRIPTION_MAX_LENGTH} characters.`,
      })
      .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
        error: "The description contains a character we can't save.",
      })
      .optional(),
    woodTone: z.enum(LEARN_SHELF_WOOD_TONES, { error: "Pick a shelf wood tone." }).optional(),
    decoration: z.enum(LEARN_SHELF_DECORATIONS, { error: "Pick a shelf decoration." }).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.woodTone !== undefined ||
      value.decoration !== undefined,
    { error: "Nothing to change." },
  );

// POST /learn/shelves/:shelfId/share and /learn/documents/:documentId/share
export const sharingSchema = z.strictObject({
  enabled: z.boolean({ error: "Choose whether to share it." }),
});

// GET /learn/documents
export const listDocumentsQuerySchema = z.strictObject({
  shelfId: z.uuid({ error: "That shelf doesn't exist." }).optional(),
  q: z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z.string().max(LEARN_SEARCH_MAX_LENGTH, {
        error: `Search for at most ${LEARN_SEARCH_MAX_LENGTH} characters.`,
      }),
    )
    .optional(),
});

// POST /learn/shelves/:shelfId/documents (multipart text fields next to the file).
export const uploadDocumentFieldsSchema = z.strictObject({
  // "" or missing = the file's name.
  title: z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, {
          error: `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`,
        })
        .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
          error: "The title contains a character we can't save.",
        }),
    )
    .optional(),
  coverStyle: z.enum(LEARN_BOOK_COVER_STYLES, { error: "Pick a book cover style." }).optional(),
  coverColor: z.enum(LEARN_BOOK_COVER_COLORS, { error: "Pick a book cover color." }).optional(),
});

// POST /learn/shelves/:shelfId/notes
export const createNoteSchema = z.strictObject({
  title: z
    .string({ error: "Please give the note a title." })
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, { error: "Please give the note a title." })
        .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, {
          error: `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`,
        })
        .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
          error: "The title contains a character we can't save.",
        }),
    ),
  html: z
    .string()
    .max(LEARN_NOTE_HTML_MAX_LENGTH, { error: "The note is too long." })
    .default(""),
  coverStyle: z.enum(LEARN_BOOK_COVER_STYLES, { error: "Pick a book cover style." }).optional(),
  coverColor: z.enum(LEARN_BOOK_COVER_COLORS, { error: "Pick a book cover color." }).optional(),
});

// PATCH /learn/documents/:documentId (at least one field). html only for notes.
export const updateDocumentSchema = z
  .strictObject({
    title: z
      .string({ error: "Please give it a title." })
      .transform((value) => value.replace(/\s+/g, " ").trim())
      .pipe(
        z
          .string()
          .min(1, { error: "Please give it a title." })
          .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, {
            error: `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`,
          })
          .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
            error: "The title contains a character we can't save.",
          }),
      )
      .optional(),
    shelfId: z.uuid({ error: "That shelf doesn't exist." }).optional(),
    html: z.string().max(LEARN_NOTE_HTML_MAX_LENGTH, { error: "The note is too long." }).optional(),
    coverStyle: z.enum(LEARN_BOOK_COVER_STYLES, { error: "Pick a book cover style." }).optional(),
    coverColor: z.enum(LEARN_BOOK_COVER_COLORS, { error: "Pick a book cover color." }).optional(),
    shelfOrder: z.number().int().min(0).max(5000).optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.shelfId !== undefined ||
      value.html !== undefined ||
      value.coverStyle !== undefined ||
      value.coverColor !== undefined ||
      value.shelfOrder !== undefined,
    { error: "Nothing to change." },
  );

// PUT /learn/documents/:documentId/position
export const reorderDocumentSchema = z.strictObject({
  shelfId: z.uuid({ error: "That shelf doesn't exist." }).optional(),
  shelfOrder: z.number({ error: "Pick a slot number." }).int().min(0).max(5000),
});

// ===========================================================================
// Phase 2: the AI tutor
// ===========================================================================

// PATCH /learn/ai/settings
const aiModelIdSchema = z
  .string({ error: "Pick a model from the list." })
  .min(1, { error: "Pick a model from the list." })
  .max(100, { error: "Pick a model from the list." });

// PATCH /learn/ai/settings: the default AI, default text models, audio, and library layout preferences.
export const aiSettingsSchema = z
  .strictObject({
    provider: z.enum(LEARN_AI_PROVIDERS, { error: "Pick Gemini, Claude, or OpenAI." }).optional(),
    geminiModel: aiModelIdSchema.optional(),
    claudeModel: aiModelIdSchema.optional(),
    openaiModel: aiModelIdSchema.optional(),
    ttsEngine: z.enum(LEARN_AUDIO_ENGINES, { error: "Pick Browser, Gemini, or OpenAI voice." }).optional(),
    ttsModel: aiModelIdSchema.optional(),
    ttsVoice: aiModelIdSchema.optional(),
    openaiTtsModel: aiModelIdSchema.optional(),
    openaiTtsVoice: aiModelIdSchema.optional(),
    sttEngine: z.enum(LEARN_AUDIO_ENGINES, { error: "Pick Browser, Gemini, or OpenAI transcription." }).optional(),
    sttModel: aiModelIdSchema.optional(),
    openaiSttModel: aiModelIdSchema.optional(),
    libraryViewMode: z.enum(LEARN_VIEW_MODES, { error: "Pick Grid or Bookshelf view." }).optional(),
  })
  .refine(
    (value) =>
      value.provider !== undefined ||
      value.geminiModel !== undefined ||
      value.claudeModel !== undefined ||
      value.openaiModel !== undefined ||
      value.ttsEngine !== undefined ||
      value.ttsModel !== undefined ||
      value.ttsVoice !== undefined ||
      value.openaiTtsModel !== undefined ||
      value.openaiTtsVoice !== undefined ||
      value.sttEngine !== undefined ||
      value.sttModel !== undefined ||
      value.openaiSttModel !== undefined ||
      value.libraryViewMode !== undefined,
    { error: "Nothing to change." },
  );

// PUT /learn/ai/keys/:provider
export const aiKeySchema = z.strictObject({
  key: z
    .string({ error: "Please paste your key." })
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(1, { error: "Please paste your key." })
        .max(LEARN_AI_KEY_MAX_LENGTH, { error: "That doesn't look like a key. Please paste it again." })
        .refine((value) => /^[\x21-\x7E]+$/.test(value), {
          error: "That doesn't look like a key (it has spaces or unusual characters). Please paste it again.",
        }),
    ),
});

export const aiProviderParamSchema = z.enum(LEARN_AI_PROVIDERS);

const aiChatTitleSchema = z
  .string({ error: "Please give the chat a title." })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, { error: "Please give the chat a title." })
      .max(LEARN_AI_CHAT_TITLE_MAX_LENGTH, {
        error: `A chat title can be at most ${LEARN_AI_CHAT_TITLE_MAX_LENGTH} characters.`,
      })
      .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
        error: "The title contains a character we can't save.",
      }),
  );

// GET /learn/ai/chats: one document's chats, the general chats, or (no filter) all.
export const listAiChatsQuerySchema = z.strictObject({
  documentId: z.uuid({ error: "That document doesn't exist." }).optional(),
  scope: z.literal("general", { error: 'scope can only be "general".' }).optional(),
});

// POST /learn/ai/chats: about a document, or general (no documentId).
export const createAiChatSchema = z
  .strictObject({
    documentId: z.uuid({ error: "That document doesn't exist." }).optional(),
    title: aiChatTitleSchema.optional(),
    provider: z.enum(LEARN_AI_PROVIDERS, { error: "Pick Gemini, Claude, or OpenAI." }).optional(),
    model: aiModelIdSchema.optional(),
    appContext: z.boolean().optional(),
  })
  .refine((value) => value.model === undefined || value.provider !== undefined, {
    error: "Pick the AI the model belongs to.",
    path: ["provider"],
  });

// PATCH /learn/ai/chats/:chatId
export const updateAiChatSchema = z
  .strictObject({
    title: aiChatTitleSchema.optional(),
    contextDocumentIds: z
      .array(z.uuid({ error: "That document doesn't exist." }))
      .max(LEARN_AI_CONTEXT_DOCUMENTS_MAX, {
        error: `A chat can read at most ${LEARN_AI_CONTEXT_DOCUMENTS_MAX} other documents.`,
      })
      .refine((ids) => new Set(ids).size === ids.length, { error: "A document is listed twice." })
      .optional(),
    // The chat's AI and model, changed together (from the model dropdown).
    provider: z.enum(LEARN_AI_PROVIDERS, { error: "Pick Gemini, Claude, or OpenAI." }).optional(),
    model: aiModelIdSchema.optional(),
    appContext: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.contextDocumentIds !== undefined ||
      value.provider !== undefined ||
      value.appContext !== undefined,
    { error: "Nothing to change." },
  )
  .refine((value) => (value.provider === undefined) === (value.model === undefined), {
    error: "Pick a model from the list.",
    path: ["model"],
  });

// POST /learn/ai/chats/:chatId/messages (multipart text fields; the picture is a file).
export const aiMessageFieldsSchema = z
  .strictObject({
    text: z
      .string({ error: "Please write a question." })
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .min(1, { error: "Please write a question." })
          .max(LEARN_AI_QUESTION_MAX_LENGTH, {
            error: `A question can be at most ${LEARN_AI_QUESTION_MAX_LENGTH} characters.`,
          }),
      ),
    pageNumber: z.coerce
      .number({ error: "That page doesn't exist." })
      .int({ error: "That page doesn't exist." })
      .min(1, { error: "That page doesn't exist." })
      .optional(),
    pageFrom: z.coerce
      .number({ error: "Start page must be a valid page number." })
      .int({ error: "Start page must be a whole number." })
      .min(1, { error: "Start page must be at least 1." })
      .optional(),
    pageTo: z.coerce
      .number({ error: "End page must be a valid page number." })
      .int({ error: "End page must be a whole number." })
      .min(1, { error: "End page must be at least 1." })
      .optional(),
    selection: z
      .string()
      .transform((value) => value.replace(/\s+/g, " ").trim())
      .pipe(
        z.string().max(LEARN_AI_SELECTION_MAX_LENGTH, {
          error: `A selection can be at most ${LEARN_AI_SELECTION_MAX_LENGTH} characters.`,
        }),
      )
      .optional(),
  })
  .refine((value) => (value.pageFrom === undefined) === (value.pageTo === undefined), {
    error: "Please enter both a start page and an end page.",
    path: ["pageTo"],
  })
  .refine(
    (value) => value.pageFrom === undefined || value.pageTo === undefined || value.pageFrom <= value.pageTo,
    {
      error: "Start page must be less than or equal to end page.",
      path: ["pageTo"],
    },
  )
  .refine(
    (value) =>
      value.pageFrom === undefined ||
      value.pageTo === undefined ||
      value.pageTo - value.pageFrom + 1 <= LEARN_AI_MAX_PAGE_RANGE,
    {
      error: `Pick at most ${LEARN_AI_MAX_PAGE_RANGE} pages at a time.`,
      path: ["pageTo"],
    },
  );

// ===========================================================================
// Phase 3: classes
// ===========================================================================
export const learnJoinTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32}$/, { error: "That invite link isn't valid." });

const classNameSchema = z
  .string({ error: "Please name the class." })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, { error: "Please name the class." })
      .max(LEARN_CLASS_NAME_MAX_LENGTH, {
        error: `A class name can be at most ${LEARN_CLASS_NAME_MAX_LENGTH} characters.`,
      })
      .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
        error: "The name contains a character we can't save.",
      }),
  );

const classDescriptionSchema = z
  .string()
  .trim()
  .max(LEARN_CLASS_DESCRIPTION_MAX_LENGTH, {
    error: `The description can be at most ${LEARN_CLASS_DESCRIPTION_MAX_LENGTH} characters.`,
  })
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
    error: "The description contains a character we can't save.",
  });

// POST /learn/classes
export const createClassSchema = z.strictObject({
  name: classNameSchema,
  description: classDescriptionSchema.default(""),
  joinLinkEnabled: z.boolean({ error: "Choose whether the join link is on." }).default(true),
  joinLinkRequiresApproval: z.boolean({ error: "Choose whether join requests need approval." }).default(false),
});

// PATCH /learn/classes/:classId (at least one field)
export const updateClassSchema = z
  .strictObject({
    name: classNameSchema.optional(),
    description: classDescriptionSchema.optional(),
    joinLinkRequiresApproval: z.boolean({ error: "Choose whether join requests need approval." }).optional(),
    shelfWoodTone: z.enum(LEARN_SHELF_WOOD_TONES, { error: "Pick a shelf wood tone." }).optional(),
    shelfDecoration: z.enum(LEARN_SHELF_DECORATIONS, { error: "Pick a shelf decoration." }).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.joinLinkRequiresApproval !== undefined ||
      value.shelfWoodTone !== undefined ||
      value.shelfDecoration !== undefined,
    { error: "Nothing to change." },
  );

// POST /learn/classes/:classId/join-link
export const classJoinLinkSchema = z
  .strictObject({
    enabled: z.boolean({ error: "Choose whether the join link is on." }).optional(),
    regenerate: z.boolean({ error: "Choose whether to replace the link." }).optional(),
    requiresApproval: z.boolean({ error: "Choose whether join requests need approval." }).optional(),
  })
  .refine(
    (value) =>
      value.enabled !== undefined || value.regenerate !== undefined || value.requiresApproval !== undefined,
    { error: "Nothing to change." },
  );

// POST /learn/classes/:classId/invites
export const inviteToClassSchema = z.strictObject({
  username: z
    .string({ error: "Enter the username to invite." })
    .transform((value) => value.trim().replace(/^@/, "").toLowerCase())
    .pipe(
      z
        .string()
        .min(1, { error: "Enter the username to invite." })
        .max(30, { error: "That username isn't valid." }),
    ),
});

// POST /learn/classes/:classId/bans/:userId
export const banClassMemberSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .max(LEARN_CLASS_BAN_REASON_MAX_LENGTH, {
      error: `A ban reason can be at most ${LEARN_CLASS_BAN_REASON_MAX_LENGTH} characters.`,
    })
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      error: "The reason contains a character we can't save.",
    })
    .default(""),
});

// GET /learn/classes/:classId/documents?q=
export const listClassDocumentsQuerySchema = z.strictObject({
  q: z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z.string().max(LEARN_SEARCH_MAX_LENGTH, {
        error: `Search for at most ${LEARN_SEARCH_MAX_LENGTH} characters.`,
      }),
    )
    .optional(),
});

// POST /learn/classes/:classId/documents/copy
export const copyDocumentToClassSchema = z.strictObject({
  documentId: z.uuid({ error: "Pick a document from your library." }),
});

// PATCH /learn/classes/:classId/documents/:documentId (title and/or note html; never shelfId)
export const updateClassDocumentSchema = z
  .strictObject({
    title: z
      .string({ error: "Please give it a title." })
      .transform((value) => value.replace(/\s+/g, " ").trim())
      .pipe(
        z
          .string()
          .min(1, { error: "Please give it a title." })
          .max(LEARN_DOCUMENT_TITLE_MAX_LENGTH, {
            error: `A title can be at most ${LEARN_DOCUMENT_TITLE_MAX_LENGTH} characters.`,
          })
          .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
            error: "The title contains a character we can't save.",
          }),
      )
      .optional(),
    html: z.string().max(LEARN_NOTE_HTML_MAX_LENGTH, { error: "The note is too long." }).optional(),
    coverStyle: z.enum(LEARN_BOOK_COVER_STYLES, { error: "Pick a book cover style." }).optional(),
    coverColor: z.enum(LEARN_BOOK_COVER_COLORS, { error: "Pick a book cover color." }).optional(),
    shelfOrder: z.number().int().min(0).max(5000).optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.html !== undefined ||
      value.coverStyle !== undefined ||
      value.coverColor !== undefined ||
      value.shelfOrder !== undefined,
    { error: "Nothing to change." },
  );

// PUT /learn/classes/:classId/documents/:documentId/position
export const reorderClassDocumentSchema = z.strictObject({
  shelfOrder: z.number({ error: "Pick a slot number." }).int().min(0).max(5000),
});

// ===========================================================================
// Phase 4: homework
// ===========================================================================
const homeworkTitleSchema = z
  .string({ error: "Please give the homework a title." })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, { error: "Please give the homework a title." })
      .max(LEARN_HOMEWORK_TITLE_MAX_LENGTH, {
        error: `A title can be at most ${LEARN_HOMEWORK_TITLE_MAX_LENGTH} characters.`,
      })
      .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
        error: "The title contains a character we can't save.",
      }),
  );

const homeworkInstructionsSchema = z
  .string()
  .trim()
  .max(LEARN_HOMEWORK_INSTRUCTIONS_MAX_LENGTH, {
    error: `Instructions can be at most ${LEARN_HOMEWORK_INSTRUCTIONS_MAX_LENGTH} characters.`,
  })
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
    error: "The instructions contain a character we can't save.",
  });

const nullableIsoDateSchema = z
  .union([
    z.null(),
    z.iso.datetime({ offset: true, error: "Enter a valid date and time." }),
  ])
  .optional();

const nullableTimeLimitSchema = z
  .union([
    z.null(),
    z
      .number({ error: "Enter a whole number of minutes." })
      .int({ error: "Enter a whole number of minutes." })
      .min(1, { error: "Time limit must be at least 1 minute." })
      .max(LEARN_HOMEWORK_TIME_LIMIT_MAX_MINUTES, {
        error: `Time limit can be at most ${LEARN_HOMEWORK_TIME_LIMIT_MAX_MINUTES} minutes (7 days).`,
      }),
  ])
  .optional();

export const homeworkQuestionInputSchema = z
  .strictObject({
    id: learnIdSchema.optional(),
    kind: z.enum(LEARN_HOMEWORK_QUESTION_KINDS, { error: "Pick a valid question type." }),
    prompt: z
      .string({ error: "Please write the question." })
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .min(1, { error: "Please write the question." })
          .max(LEARN_HOMEWORK_PROMPT_MAX_LENGTH, {
            error: `A question can be at most ${LEARN_HOMEWORK_PROMPT_MAX_LENGTH} characters.`,
          })
          .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
            error: "The question contains a character we can't save.",
          }),
      ),
    points: z
      .number({ error: "Points must be a number." })
      .min(0.01, { error: "Points must be at least 0.01." })
      .max(LEARN_HOMEWORK_POINTS_MAX, { error: `Points can be at most ${LEARN_HOMEWORK_POINTS_MAX}.` })
      .refine((v) => Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
        error: "Points can have at most 2 decimal places (e.g. 0.5, 0.25, 3.5).",
      })
      .default(1),
    options: z
      .array(
        z
          .string()
          .transform((value) => value.replace(/\s+/g, " ").trim())
          .pipe(
            z
              .string()
              .min(1, { error: "Options can't be empty." })
              .max(LEARN_HOMEWORK_OPTION_MAX_LENGTH, {
                error: `Each option can be at most ${LEARN_HOMEWORK_OPTION_MAX_LENGTH} characters.`,
              }),
          ),
      )
      .min(LEARN_HOMEWORK_OPTIONS_MIN, { error: `Add at least ${LEARN_HOMEWORK_OPTIONS_MIN} options.` })
      .max(LEARN_HOMEWORK_OPTIONS_MAX, { error: `Add at most ${LEARN_HOMEWORK_OPTIONS_MAX} options.` })
      .nullable()
      .optional(),
    allowMultiple: z.boolean().default(false),
    maxFiles: z
      .number({ error: "Max files must be a whole number." })
      .int({ error: "Max files must be a whole number." })
      .min(1, { error: "Max files must be at least 1." })
      .max(LEARN_HOMEWORK_ANSWER_FILES_MAX, {
        error: `A question can allow at most ${LEARN_HOMEWORK_ANSWER_FILES_MAX} files.`,
      })
      .default(1),
    correctOptionIndices: z
      .array(z.number().int().min(0))
      .nullable()
      .optional(),
  })
  .superRefine((q, ctx) => {
    if (q.kind === "mcq") {
      if (!q.options || q.options.length < LEARN_HOMEWORK_OPTIONS_MIN) {
        ctx.addIssue({ code: "custom", path: ["options"], message: "Add at least 2 options." });
        return;
      }
      if (!q.correctOptionIndices || q.correctOptionIndices.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["correctOptionIndices"],
          message: "Pick at least one correct option.",
        });
        return;
      }
      const unique = new Set(q.correctOptionIndices);
      if (unique.size !== q.correctOptionIndices.length) {
        ctx.addIssue({
          code: "custom",
          path: ["correctOptionIndices"],
          message: "Duplicate correct options aren't allowed.",
        });
        return;
      }
      if (!q.allowMultiple && q.correctOptionIndices.length !== 1) {
        ctx.addIssue({
          code: "custom",
          path: ["correctOptionIndices"],
          message: "Pick exactly one correct option for single-choice questions.",
        });
        return;
      }
      for (const idx of q.correctOptionIndices) {
        if (idx < 0 || idx >= q.options.length) {
          ctx.addIssue({
            code: "custom",
            path: ["correctOptionIndices"],
            message: "Each correct option must match one of the listed choices.",
          });
          return;
        }
      }
    } else {
      if (q.options !== undefined && q.options !== null) {
        ctx.addIssue({ code: "custom", path: ["options"], message: "Only multiple choice questions have options." });
      }
      if (q.correctOptionIndices !== undefined && q.correctOptionIndices !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["correctOptionIndices"],
          message: "Only multiple choice questions have correct options.",
        });
      }
      if (q.allowMultiple) {
        ctx.addIssue({
          code: "custom",
          path: ["allowMultiple"],
          message: "Only multiple choice questions can allow multiple answers.",
        });
      }
    }
    if (q.kind !== "file" && q.maxFiles !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["maxFiles"],
        message: "Only file upload questions can allow multiple files.",
      });
    }
  });

export type HomeworkQuestionInput = z.infer<typeof homeworkQuestionInputSchema>;

// POST /learn/classes/:classId/homeworks
export const createHomeworkSchema = z
  .strictObject({
    title: homeworkTitleSchema,
    instructions: homeworkInstructionsSchema.default(""),
    dueAt: nullableIsoDateSchema,
    closesAt: nullableIsoDateSchema,
    timeLimitMinutes: nullableTimeLimitSchema,
    questions: z
      .array(homeworkQuestionInputSchema)
      .max(LEARN_HOMEWORK_QUESTIONS_MAX, {
        error: `A homework can have at most ${LEARN_HOMEWORK_QUESTIONS_MAX} questions.`,
      })
      .default([]),
  })
  .superRefine((value, ctx) => {
    if (value.dueAt && value.closesAt) {
      if (new Date(value.closesAt).getTime() < new Date(value.dueAt).getTime()) {
        ctx.addIssue({
          code: "custom",
          path: ["closesAt"],
          message: "The close date must be on or after the due date.",
        });
      }
    }
  });

// PATCH /learn/classes/:classId/homeworks/:homeworkId
export const updateHomeworkSchema = z
  .strictObject({
    title: homeworkTitleSchema.optional(),
    instructions: homeworkInstructionsSchema.optional(),
    dueAt: nullableIsoDateSchema,
    closesAt: nullableIsoDateSchema,
    timeLimitMinutes: nullableTimeLimitSchema,
    questions: z
      .array(homeworkQuestionInputSchema)
      .max(LEARN_HOMEWORK_QUESTIONS_MAX, {
        error: `A homework can have at most ${LEARN_HOMEWORK_QUESTIONS_MAX} questions.`,
      })
      .optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.instructions !== undefined ||
      value.dueAt !== undefined ||
      value.closesAt !== undefined ||
      value.timeLimitMinutes !== undefined ||
      value.questions !== undefined,
    { error: "Nothing to change." },
  );

// PUT /learn/classes/:classId/homeworks/:homeworkId/answers/:questionId
export const saveHomeworkAnswerSchema = z
  .strictObject({
    selectedOptionIndices: z.array(z.number().int().min(0)).max(LEARN_HOMEWORK_OPTIONS_MAX).optional(),
    answerText: z
      .string()
      .max(LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH, {
        error: `An answer can be at most ${LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH} characters.`,
      })
      .optional(),
  })
  .refine(
    (value) => value.selectedOptionIndices !== undefined || value.answerText !== undefined,
    { error: "Provide an answer to save." },
  );

const questionGradeItemSchema = z.strictObject({
  questionId: z.uuid({ error: "That question doesn't exist." }),
  pointsAwarded: z
    .number({ error: "Points must be a number." })
    .min(0, { error: "Points can't be negative." })
    .max(LEARN_HOMEWORK_POINTS_MAX, { error: `Points can be at most ${LEARN_HOMEWORK_POINTS_MAX}.` })
    .refine((v) => Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
      error: "Points can have at most 2 decimal places (e.g. 0.5, 0.25, 3.5).",
    }),
  feedback: z
    .string()
    .trim()
    .max(LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH, {
      error: `Feedback can be at most ${LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH} characters.`,
    })
    .default(""),
});

// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/grade
export const gradeHomeworkSchema = z.strictObject({
  grades: z.array(questionGradeItemSchema).min(1, { error: "Grade at least one question." }),
  overallFeedback: z
    .string()
    .trim()
    .max(LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH, {
      error: `Overall feedback can be at most ${LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH} characters.`,
    })
    .default(""),
});

// POST /learn/classes/:classId/homeworks/:homeworkId/appeal
export const appealHomeworkSchema = z.strictObject({
  message: z
    .string({ error: "Please explain what you'd like reviewed." })
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(LEARN_HOMEWORK_APPEAL_MIN_LENGTH, {
          error: `Please write at least ${LEARN_HOMEWORK_APPEAL_MIN_LENGTH} characters.`,
        })
        .max(LEARN_HOMEWORK_APPEAL_MAX_LENGTH, {
          error: `An appeal can be at most ${LEARN_HOMEWORK_APPEAL_MAX_LENGTH} characters.`,
        }),
    ),
});

// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/release
export const releaseHomeworkGradeSchema = z.strictObject({
  canAppeal: z.boolean().default(false),
});

// POST /learn/classes/:classId/homeworks/release-all (and per-homework)
export const releaseAllHomeworkGradesSchema = z.strictObject({
  canAppeal: z.boolean().default(false),
});

// PATCH /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-access
export const setHomeworkAppealAccessSchema = z.strictObject({
  canAppeal: z.boolean(),
});

// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-decision
export const decideHomeworkAppealSchema = z
  .strictObject({
    decision: z.enum(["approved", "rejected"]),
    teacherComment: z
      .string()
      .transform((value) => value.trim())
      .pipe(
        z.string().max(LEARN_HOMEWORK_APPEAL_MAX_LENGTH, {
          error: `Teacher comment can be at most ${LEARN_HOMEWORK_APPEAL_MAX_LENGTH} characters.`,
        }),
      )
      .default(""),
    allowReappeal: z.boolean().default(false),
  })
  .refine((value) => value.decision === "approved" || value.teacherComment.length >= 1, {
    error: "Please add a comment explaining why the appeal was not approved.",
    path: ["teacherComment"],
  });

// GET /learn/classes/:classId/history?cursor=<iso>|<uuid>&limit=30
export const classHistoryQuerySchema = z.strictObject({
  cursor: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\|[0-9a-f-]{36}$/, { error: "That page link isn't valid." })
    .refine(
      (value) => {
        const [iso, uuid] = value.split("|");
        return (
          iso !== undefined &&
          uuid !== undefined &&
          !Number.isNaN(Date.parse(iso)) &&
          learnIdSchema.safeParse(uuid).success
        );
      },
      { error: "That page link isn't valid." },
    )
    .optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LEARN_CLASS_HISTORY_MAX_LIMIT)
    .default(LEARN_CLASS_HISTORY_DEFAULT_LIMIT),
});

// ===========================================================================
// Phase 5: AI grading & answer sheet
// ===========================================================================
const rubricItemSchema = z.strictObject({
  questionId: z.uuid({ error: "That question doesn't exist." }),
  modelAnswer: z
    .string()
    .trim()
    .max(LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH, {
      error: `Model answer can be at most ${LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH} characters.`,
    })
    .default(""),
  gradingCriteria: z
    .string()
    .trim()
    .max(LEARN_HOMEWORK_CRITERIA_MAX_LENGTH, {
      error: `Grading criteria can be at most ${LEARN_HOMEWORK_CRITERIA_MAX_LENGTH} characters.`,
    })
    .default(""),
});

// PUT /learn/classes/:classId/homeworks/:homeworkId/answer-sheet
export const saveHomeworkAnswerSheetSchema = z.strictObject({
  showModelAnswersAfterGrading: z.boolean().optional(),
  gradingNotes: z
    .string()
    .trim()
    .max(LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH, {
      error: `Grading notes can be at most ${LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH} characters.`,
    })
    .optional(),
  rubrics: z.array(rubricItemSchema).max(LEARN_HOMEWORK_QUESTIONS_MAX).optional(),
});

const optionalAiChoiceFields = {
  provider: z.enum(LEARN_AI_PROVIDERS, { error: "Pick Gemini, Claude, or OpenAI." }).optional(),
  model: z.string().trim().min(1).max(100).optional(),
};

// POST /learn/classes/:classId/homeworks/:homeworkId/ai/suggest-answer-sheet
export const aiSuggestAnswerSheetSchema = z.strictObject({
  ...optionalAiChoiceFields,
});

// POST /learn/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/ai-grade
export const aiGradeSubmissionSchema = z.strictObject({
  ...optionalAiChoiceFields,
});

// POST /learn/classes/:classId/homeworks/:homeworkId/ai/grade-all
export const aiGradeAllSchema = z.strictObject({
  ...optionalAiChoiceFields,
  onlyWithoutDraft: z.boolean().default(true),
});

// POST /learn/classes/:classId/homeworks/:homeworkId/ai/extract-questions (multipart fields)
export const aiExtractHomeworkQuestionsSchema = z.strictObject({
  provider: z
    .string()
    .transform((value) => (value.trim() === "" ? undefined : value.trim()))
    .pipe(z.enum(LEARN_AI_PROVIDERS, { error: "Pick Gemini, Claude, or OpenAI." }).optional())
    .optional(),
  model: z
    .string()
    .transform((value) => (value.trim() === "" ? undefined : value.trim()))
    .pipe(aiModelIdSchema.optional())
    .optional(),
});

// ===========================================================================
// Phase 6: Audio (TTS & STT)
// ===========================================================================
// POST /learn/audio/tts
export const learnTtsSchema = z.strictObject({
  text: z
    .string({ error: "Provide text to read aloud." })
    .transform((value) => value.replace(/\u0000/g, "").trim())
    .pipe(
      z
        .string()
        .min(1, { error: "Provide text to read aloud." })
        .max(LEARN_TTS_TEXT_MAX_LENGTH, {
          error: `Read at most ${LEARN_TTS_TEXT_MAX_LENGTH} characters at a time.`,
        }),
    ),
  engine: z.enum(["gemini", "openai"], { error: "Pick Gemini or OpenAI voice." }).optional(),
  model: aiModelIdSchema.optional(),
  voice: aiModelIdSchema.optional(),
});

// POST /learn/audio/stt (multipart text fields next to the audio file)
export const learnSttFieldsSchema = z.strictObject({
  engine: z.enum(["gemini", "openai"], { error: "Pick Gemini or OpenAI transcription." }).optional(),
  model: aiModelIdSchema.optional(),
  language: z
    .string()
    .transform((value) => value.trim())
    .pipe(
      z.string().max(LEARN_STT_LANGUAGE_MAX_LENGTH, {
        error: `Language hint can be at most ${LEARN_STT_LANGUAGE_MAX_LENGTH} characters.`,
      }),
    )
    .optional(),
});
