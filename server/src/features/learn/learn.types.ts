// src/features/learn/learn.types.ts
//
// Learn, the learning area. Phase 1 is the library: every member has shelves, and a
// shelf holds documents.
//
// Documents:
//   pdf       uploaded; the file stays in Cloudinary (private, raw). Its text is read
//             page by page when it is uploaded.
//   docx      uploaded Word file; kept in Cloudinary too, and converted to HTML (shown
//             by the reader) when it is uploaded.
//   text      uploaded .txt; the text is kept in the database.
//   markdown  uploaded .md; the text is kept, and rendered to HTML.
//   note      written in the app (the editor); its HTML is kept.
// Every document's text is cut into pages (learn_document_pages): the PDF's own pages,
// or slices of about LEARN_PAGE_CHARS characters. Search reads them, and the AI will.
//
// Sharing: a shelf or a document can get a secret link. Logged-in members who open it
// see it read-only; the owner can turn the link off at any time (a new link is made
// the next time sharing is turned on).

export const LEARN_DOCUMENT_KINDS = ["pdf", "docx", "text", "markdown", "note"] as const;
export type LearnDocumentKind = (typeof LEARN_DOCUMENT_KINDS)[number];

export const LEARN_SHELF_NAME_MAX_LENGTH = 60;
export const LEARN_SHELF_DESCRIPTION_MAX_LENGTH = 300;
export const LEARN_SHELVES_MAX_PER_USER = 100;

export const LEARN_DOCUMENT_TITLE_MAX_LENGTH = 150;
export const LEARN_DOCUMENTS_MAX_PER_USER = 500;
// Everything one member keeps in Cloudinary (PDF and Word files).
export const LEARN_STORAGE_MAX_BYTES_PER_USER = 500 * 1024 * 1024;

// Uploads (multipart): one file, and optional title / coverStyle / coverColor fields.
export const LEARN_FILE_FIELD = "file";
export const LEARN_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const LEARN_TEXT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const LEARN_UPLOAD_FIELDS_MAX_COUNT = 4;
export const LEARN_UPLOAD_FIELD_MAX_BYTES = 1024;
export const LEARN_PDF_MAX_PAGES = 2000;
export const LEARN_FILE_NAME_MAX_LENGTH = 200;

// A note's HTML (what the editor sends), and the text of one page slice.
export const LEARN_NOTE_HTML_MAX_LENGTH = 300000;
export const LEARN_PAGE_CHARS = 3000;

// Search: what is listed, and how much of the matching page is shown.
export const LEARN_SEARCH_MAX_LENGTH = 100;
export const LEARN_SEARCH_RESULTS_LIMIT = 50;

// Inside CLOUDINARY_FOLDER: far-farm-land/learn/<random public id>, private.
export const LEARN_FILES_SUBFOLDER = "learn";
// The share link's secret: 24 random bytes, base64url (32 characters).
export const LEARN_SHARE_TOKEN_BYTES = 24;
// Same sharer counts once per shelf/document per this many seconds (matching Posts).
export const LEARN_SHARE_DEDUPE_SECONDS = 60;

export const LEARN_SHELF_WOOD_TONES = ["walnut", "oak", "mahogany", "ebony"] as const;
export type LearnShelfWoodTone = (typeof LEARN_SHELF_WOOD_TONES)[number];

export const LEARN_SHELF_DECORATIONS = [
  "none",
  "cobweb_spider",
  "cobweb_left",
  "perched_spider",
  "ornate",
] as const;
export type LearnShelfDecoration = (typeof LEARN_SHELF_DECORATIONS)[number];

export const LEARN_BOOK_COVER_STYLES = ["realistic", "minimal", "artistic"] as const;
export type LearnBookCoverStyle = (typeof LEARN_BOOK_COVER_STYLES)[number];

export const LEARN_VIEW_MODES = ["grid", "bookshelf"] as const;
export type LearnViewMode = (typeof LEARN_VIEW_MODES)[number];

export const LEARN_BOOK_COVER_COLORS = [
  "burgundy",
  "forest",
  "navy",
  "amber",
  "plum",
  "slate",
  "terracotta",
  "espresso",
] as const;
export type LearnBookCoverColor = (typeof LEARN_BOOK_COVER_COLORS)[number];

export type LearnShelfView = {
  id: string;
  name: string;
  description: string;
  woodTone: LearnShelfWoodTone;
  decoration: LearnShelfDecoration;
  position: number;
  documentCount: number;
  /** The secret part of the share link, or null when the shelf isn't shared. */
  shareToken: string | null;
  sharesCount: number;
  createdAt: string;
  updatedAt: string;
};

export type LearnLibraryUsage = {
  usedBytes: number;
  maxBytes: number;
  documentCount: number;
  maxDocuments: number;
};

export type LearnDocumentSummary = {
  id: string;
  shelfId: string;
  kind: LearnDocumentKind;
  title: string;
  fileName: string | null;
  sizeBytes: number;
  pageCount: number;
  coverStyle: LearnBookCoverStyle;
  coverColor: LearnBookCoverColor;
  shelfOrder: number;
  shareToken: string | null;
  sharesCount: number;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A search hit: the document, and the best matching page with the words marked. */
export type LearnSearchHit = LearnDocumentSummary & {
  match: { pageNumber: number; snippet: string } | null;
};

/** Everything the reader needs. The original file (pdf, docx) comes from its own route. */
export type LearnDocumentView = LearnDocumentSummary & {
  shelfName: string;
  /** Non-null when the document lives on a class shelf. */
  classId: string | null;
  className: string | null;
  /** False when a participant is reading a class document (read-only). */
  canEdit: boolean;
  /** docx (converted), markdown (rendered) and notes: sanitized HTML. */
  bodyHtml: string | null;
  /** text files: the text itself. */
  bodyText: string | null;
  hasFile: boolean;
};

/** Who shared it, for the shared view. */
export type LearnOwnerSnippet = {
  username: string;
  displayName: string;
  profileImage: string | null;
};

export type LearnSharedView =
  | {
      kind: "shelf";
      owner: LearnOwnerSnippet;
      shelf: {
        id: string;
        name: string;
        description: string;
        woodTone: LearnShelfWoodTone;
        decoration: LearnShelfDecoration;
        sharesCount: number;
      };
      documents: LearnDocumentSummary[];
    }
  | { kind: "document"; owner: LearnOwnerSnippet; document: LearnDocumentView };

// ===========================================================================
// Phase 2: the AI tutor
// ===========================================================================
export type LearnAiProvider = "gemini" | "claude" | "openai";
export const LEARN_AI_PROVIDERS: readonly LearnAiProvider[] = ["gemini", "claude", "openai"];

export const LEARN_AI_CHAT_TITLE_MAX_LENGTH = 100;
export const LEARN_AI_DEFAULT_CHAT_TITLE = "New chat";
// Other documents one chat may read besides its own.
export const LEARN_AI_CONTEXT_DOCUMENTS_MAX = 5;
export const LEARN_AI_QUESTION_MAX_LENGTH = 4000;
export const LEARN_AI_SELECTION_MAX_LENGTH = 4000;
// A picture of the screen sent with a question (not kept).
export const LEARN_AI_IMAGE_FIELD = "image";
export const LEARN_AI_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const LEARN_AI_IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];
export const LEARN_AI_MESSAGE_FIELDS_MAX_COUNT = 8;
export const LEARN_AI_MESSAGE_FIELD_MAX_BYTES = 16 * 1024;
// Earlier messages of the chat sent with each question.
export const LEARN_AI_HISTORY_MESSAGES = 20;
// Strict page range limit for document chats (default is 1 page strictly; members can
// pick an explicit range up to 20 pages). Context char cap comfortably fits ~20 dense pages.
export const LEARN_AI_MAX_PAGE_RANGE = 20;
export const LEARN_AI_MATCHING_PAGES = 8;
export const LEARN_AI_CONTEXT_MAX_CHARS = 100000;
// A pasted API key: Gemini and Claude keys are far shorter; anything longer is a mistake.
export const LEARN_AI_KEY_MAX_LENGTH = 500;

// A model a member can pick (live-synced from the provider's Models API when a key is
// saved or refreshed; empty until a key is added).
export type LearnAiModelOption = { id: string; label: string; isDefault: boolean };

export type LearnAiSyncedModels = {
  chat: LearnAiModelOption[];
  tts: LearnAiModelOption[];
  stt: LearnAiModelOption[];
};

export type LearnAiProviderInfo = {
  // The member saved a key for this AI (it's never sent back: only its last 4 characters).
  hasKey: boolean;
  keyHint: string | null;
  keySavedAt: string | null;
  modelsSyncedAt: string | null;
  // The member's default model for new chats with this AI (null until a key is saved & synced).
  model: string | null;
  models: LearnAiModelOption[];
};

export type LearnAudioEngine = "browser" | "gemini" | "openai";
export const LEARN_AUDIO_ENGINES: readonly LearnAudioEngine[] = ["browser", "gemini", "openai"];

export const LEARN_TTS_TEXT_MAX_LENGTH = 4000;
export const LEARN_STT_AUDIO_FIELD = "audio";
export const LEARN_STT_AUDIO_MAX_BYTES = 20 * 1024 * 1024;
export const LEARN_STT_LANGUAGE_MAX_LENGTH = 40;

export type LearnAudioVoiceOption = {
  id: string;
  label: string;
  description: string;
  isDefault: boolean;
};

export type LearnAudioSettingsView = {
  ttsEngine: LearnAudioEngine;
  ttsModel: string | null;
  ttsVoice: string;
  ttsModels: LearnAiModelOption[];
  ttsVoices: LearnAudioVoiceOption[];
  openaiTtsModel: string | null;
  openaiTtsVoice: string;
  openaiTtsModels: LearnAiModelOption[];
  openaiTtsVoices: LearnAudioVoiceOption[];
  sttEngine: LearnAudioEngine;
  sttModel: string | null;
  sttModels: LearnAiModelOption[];
  openaiSttModel: string | null;
  openaiSttModels: LearnAiModelOption[];
};

export type LearnAiSettingsView = {
  // The AI new chats use: the member's choice, else the AI they have a key for; null
  // with no key at all.
  provider: LearnAiProvider | null;
  providers: Record<LearnAiProvider, LearnAiProviderInfo>;
  audio: LearnAudioSettingsView;
  libraryViewMode: LearnViewMode;
};

// An earlier message of a chat, as the AI is given it.
export type LearnAiHistoryMessage = { role: "user" | "assistant"; content: string };

export type LearnAiSource = { documentId: string; title: string; page: number };

export type LearnAiChatSummary = {
  id: string;
  documentId: string | null;
  documentTitle: string | null;
  title: string;
  // The chat's AI and model (null: the member's defaults, used when it's asked).
  provider: LearnAiProvider | null;
  model: string | null;
  appContext: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
};

export type LearnAiMessageView = {
  id: string;
  role: "user" | "assistant";
  content: string;
  pageNumber: number | null;
  pageTo: number | null;
  selection: string | null;
  hadImage: boolean;
  sources: LearnAiSource[];
  provider: string | null;
  model: string | null;
  status: "complete" | "failed" | "stopped" | "cut_short";
  errorMessage: string | null;
  createdAt: string;
};

export type LearnAiContextDocument = { id: string; title: string; kind: LearnDocumentKind; pageCount: number };

export type LearnAiChatView = LearnAiChatSummary & {
  contextDocuments: LearnAiContextDocument[];
  messages: LearnAiMessageView[];
};

// ===========================================================================
// Phase 3: classes
// ===========================================================================
export const LEARN_CLASS_ROLES = ["owner", "participant"] as const;
export type LearnClassRole = (typeof LEARN_CLASS_ROLES)[number];

export const LEARN_CLASS_INVITE_KINDS = ["invite", "request"] as const;
export type LearnClassInviteKind = (typeof LEARN_CLASS_INVITE_KINDS)[number];

export const LEARN_CLASS_NAME_MAX_LENGTH = 80;
export const LEARN_CLASS_DESCRIPTION_MAX_LENGTH = 500;
export const LEARN_CLASS_BAN_REASON_MAX_LENGTH = 300;
export const LEARN_CLASSES_MAX_OWNED_PER_USER = 50;
export const LEARN_CLASS_MAX_MEMBERS = 200;
export const LEARN_CLASS_JOIN_TOKEN_BYTES = 24;

export type LearnClassUserSnippet = {
  id: string;
  username: string;
  displayName: string;
  profileImage: string | null;
};

export type LearnClassMemberView = {
  userId: string;
  role: LearnClassRole;
  joinedAt: string;
  user: LearnClassUserSnippet;
};

/** A pending invite or join request as seen by the class owner on the class page. */
export type LearnClassInviteView = {
  id: string;
  classId: string;
  kind: LearnClassInviteKind;
  user: LearnClassUserSnippet;
  createdAt: string;
};

/** A pending incoming invite or outgoing join request on the member's Classes page. */
export type LearnClassPendingItem = {
  id: string;
  classId: string;
  className: string;
  classDescription: string;
  kind: LearnClassInviteKind;
  owner: LearnClassUserSnippet;
  memberCount: number;
  createdAt: string;
};

export type LearnClassView = {
  id: string;
  name: string;
  description: string;
  role: LearnClassRole;
  owner: LearnClassUserSnippet;
  shelfId: string;
  shelfWoodTone: LearnShelfWoodTone;
  shelfDecoration: LearnShelfDecoration;
  chatRoomId: string;
  memberCount: number;
  documentCount: number;
  homeworkCount: number;
  /** Secret join token: shown to the owner only (null when off, or for participants). */
  joinToken: string | null;
  joinLinkRequiresApproval: boolean;
  /** Pending join requests waiting on the owner (0 for participants). */
  pendingRequestCount: number;
  joinedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type LearnClassBanView = {
  userId: string;
  reason: string;
  createdAt: string;
  user: LearnClassUserSnippet;
};

export const LEARN_CLASS_HISTORY_ACTIONS = [
  "class_created",
  "class_updated",
  "join_link_enabled",
  "join_link_disabled",
  "join_link_replaced",
  "join_link_approval_changed",
  "member_joined_link",
  "member_joined_invite",
  "member_left",
  "invite_sent",
  "invite_cancelled",
  "invite_declined",
  "join_request_submitted",
  "join_request_approved",
  "join_request_declined",
  "member_kicked",
  "member_banned",
  "member_unbanned",
] as const;
export type LearnClassHistoryAction = (typeof LEARN_CLASS_HISTORY_ACTIONS)[number];

export const LEARN_CLASS_HISTORY_RETENTION_DAYS = 90;
export const LEARN_CLASS_HISTORY_DEFAULT_LIMIT = 30;
export const LEARN_CLASS_HISTORY_MAX_LIMIT = 50;

export type LearnClassHistoryItemView = {
  id: string;
  classId: string;
  action: LearnClassHistoryAction;
  details: string;
  actor: LearnClassUserSnippet | null;
  target: LearnClassUserSnippet | null;
  createdAt: string;
};

export type LearnClassDetailView = LearnClassView & {
  members: LearnClassMemberView[];
  /** Owner only; empty for participants. */
  pendingInvites: LearnClassInviteView[];
  /** Owner only; empty for participants. */
  pendingRequests: LearnClassInviteView[];
  /** Owner only; empty for participants. */
  bannedMembers: LearnClassBanView[];
};

export type LearnClassJoinPreview = {
  id: string;
  name: string;
  description: string;
  owner: LearnClassUserSnippet;
  memberCount: number;
  requiresApproval: boolean;
  alreadyMember: boolean;
  isBanned: boolean;
  pendingStatus: LearnClassInviteKind | null;
};

// ===========================================================================
// Phase 4: homework
// ===========================================================================
export const LEARN_HOMEWORK_STATUSES = ["draft", "published"] as const;
export type LearnHomeworkStatus = (typeof LEARN_HOMEWORK_STATUSES)[number];

export const LEARN_HOMEWORK_QUESTION_KINDS = ["mcq", "short", "long", "file"] as const;
export type LearnHomeworkQuestionKind = (typeof LEARN_HOMEWORK_QUESTION_KINDS)[number];

export const LEARN_HOMEWORK_SUBMISSION_STATUSES = [
  "pending",
  "submitted",
  "graded",
  "released",
  "appealed",
] as const;
export type LearnHomeworkSubmissionStatus = (typeof LEARN_HOMEWORK_SUBMISSION_STATUSES)[number];

export const LEARN_HOMEWORK_APPEAL_DECISIONS = ["pending", "approved", "rejected"] as const;
export type LearnHomeworkAppealDecision = (typeof LEARN_HOMEWORK_APPEAL_DECISIONS)[number];

export const LEARN_HOMEWORK_TITLE_MAX_LENGTH = 150;
export const LEARN_HOMEWORK_INSTRUCTIONS_MAX_LENGTH = 50000;
export const LEARN_HOMEWORK_MAX_PER_CLASS = 200;
export const LEARN_HOMEWORK_QUESTIONS_MAX = 100;
export const LEARN_HOMEWORK_PROMPT_MAX_LENGTH = 4000;
export const LEARN_HOMEWORK_OPTION_MAX_LENGTH = 500;
export const LEARN_HOMEWORK_OPTIONS_MIN = 2;
export const LEARN_HOMEWORK_OPTIONS_MAX = 10;
export const LEARN_HOMEWORK_POINTS_MAX = 1000;
export const LEARN_HOMEWORK_TIME_LIMIT_MAX_MINUTES = 10080;
export const LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH = 20000;
export const LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH = 2000;
export const LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH = 4000;
export const LEARN_HOMEWORK_APPEAL_MIN_LENGTH = 5;
export const LEARN_HOMEWORK_APPEAL_MAX_LENGTH = 2000;
export const LEARN_HOMEWORK_FILE_SUBFOLDER = "learn-homework";
export const LEARN_HOMEWORK_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const LEARN_HOMEWORK_ANSWER_FILES_MAX = 5;
export const LEARN_HOMEWORK_FILE_FIELD = "file";

// Phase 5: AI grading & teacher answer sheet
export const LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH = 5000;
export const LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH = 10000;
export const LEARN_HOMEWORK_CRITERIA_MAX_LENGTH = 5000;
export const LEARN_HOMEWORK_REF_FILES_MAX = 5;
export const LEARN_HOMEWORK_REF_SUBFOLDER = "learn-homework-ref";
export const LEARN_HOMEWORK_AI_CONTEXT_MAX_CHARS = 50000;
export const LEARN_HOMEWORK_AI_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

export type LearnHomeworkQuestionFileView = {
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  hasText: boolean;
};

export type LearnHomeworkReferenceFileView = {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  hasText: boolean;
  createdAt: string;
};

export type LearnHomeworkAiDraftSummaryView = {
  totalScore: number;
  overallFeedback: string;
  provider: LearnAiProvider;
  model: string;
  gradedAt: string;
  needsReview: boolean;
};

export type LearnHomeworkAnswerAiDraftView = {
  pointsAwarded: number;
  feedback: string;
  needsReview: boolean;
};

export type LearnHomeworkQuestionView = {
  id: string;
  position: number;
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: number;
  options: string[] | null;
  allowMultiple: boolean;
  maxFiles: number;
  /** Shown to the class owner always, and to participants once their submission is corrected/appealed/resolved. */
  correctOptionIndices: number[] | null;
  /** Shown to the owner always, and to participants only when showModelAnswersAfterGrading is true and graded. */
  modelAnswer: string | null;
  /** Owner only (null for participants). */
  gradingCriteria: string | null;
};

export type LearnHomeworkAnswerFileView = {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  createdAt: string;
};

export type LearnHomeworkAnswerView = {
  questionId: string;
  selectedOptionIndices: number[] | null;
  answerText: string | null;
  files: LearnHomeworkAnswerFileView[];
  pointsAwarded: number | null;
  feedback: string;
  /** Owner only: unapproved AI draft suggestion for this answer (null when none or for participants). */
  aiDraft: LearnHomeworkAnswerAiDraftView | null;
  updatedAt: string;
};

export type LearnHomeworkAppealView = {
  id: string;
  submissionId: string;
  homeworkId: string;
  homeworkTitle: string;
  student: LearnClassUserSnippet;
  roundNumber: number;
  studentMessage: string;
  previousScore: number | null;
  newScore: number | null;
  maxScore: number;
  decision: LearnHomeworkAppealDecision;
  teacherComment: string;
  allowReappeal: boolean | null;
  submissionStatus: LearnHomeworkSubmissionStatus;
  canAppealNow: boolean;
  decidedAt: string | null;
  createdAt: string;
};

export type LearnHomeworkSubmissionSummaryView = {
  id: string;
  homeworkId: string;
  homeworkTitle?: string;
  hasMarkingScheme?: boolean;
  student: LearnClassUserSnippet;
  status: LearnHomeworkSubmissionStatus;
  startedAt: string;
  expiresAt: string | null;
  submittedAt: string | null;
  autoSubmitted: boolean;
  isLate: boolean;
  lateSeconds: number;
  totalScore: number | null;
  maxScore: number;
  gradedAt: string | null;
  releasedAt: string | null;
  canAppeal: boolean;
  appealRegradePending: boolean;
  appealedAt: string | null;
  resolvedAt: string | null;
  latestAppealMessage?: string | null;
  latestTeacherComment?: string | null;
  latestAppealDecision?: LearnHomeworkAppealDecision | null;
  /** Owner only: unapproved AI draft grade summary (null when none or for participants). */
  aiDraft: LearnHomeworkAiDraftSummaryView | null;
};

export type LearnHomeworkSubmissionDetailView = LearnHomeworkSubmissionSummaryView & {
  overallFeedback: string;
  appealMessage: string | null;
  resolutionNote: string | null;
  appeals: LearnHomeworkAppealView[];
  answers: LearnHomeworkAnswerView[];
};

export type LearnHomeworkSummaryView = {
  id: string;
  classId: string;
  title: string;
  instructions: string;
  status: LearnHomeworkStatus;
  dueAt: string | null;
  closesAt: string | null;
  timeLimitMinutes: number | null;
  questionCount: number;
  maxScore: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Owner stats (0 for participants). */
  submittedCount: number;
  gradedCount: number;
  releasedCount: number;
  appealedCount: number;
  totalStudents: number;
  hasMarkingScheme: boolean;
  /** Participant's own submission summary (null if not started or for owner). */
  mySubmission: LearnHomeworkSubmissionSummaryView | null;
};

export type LearnClassHomeworkWorkspaceView =
  | {
      role: "owner";
      drafts: LearnHomeworkSummaryView[];
      published: LearnHomeworkSummaryView[];
      ungraded: LearnHomeworkSubmissionSummaryView[];
      graded: LearnHomeworkSubmissionSummaryView[];
      released: LearnHomeworkSubmissionSummaryView[];
      appeals: LearnHomeworkAppealView[];
    }
  | {
      role: "participant";
      homeworks: LearnHomeworkSummaryView[];
      submitted: LearnHomeworkSubmissionSummaryView[];
      graded: LearnHomeworkSubmissionSummaryView[];
      appeals: LearnHomeworkAppealView[];
    };

export type LearnHomeworkDetailView = LearnHomeworkSummaryView & {
  showModelAnswersAfterGrading: boolean;
  /** Optional teacher-uploaded question sheet (PDF/DOCX/TXT/MD), visible to students once published. */
  questionFile: LearnHomeworkQuestionFileView | null;
  /** Owner only (empty string for participants). */
  gradingNotes: string;
  /** Owner only: private teacher-only marking scheme files. */
  referenceFiles: LearnHomeworkReferenceFileView[];
  questions: LearnHomeworkQuestionView[];
  /** Participant's own submission with answers (null if not started or for owner). */
  mySubmissionDetail: LearnHomeworkSubmissionDetailView | null;
  /** Owner only: every participant in the class with their submission (or null if not started). */
  studentRows: {
    student: LearnClassUserSnippet;
    submission: LearnHomeworkSubmissionSummaryView | null;
  }[];
};

export type LearnHomeworkAiSuggestionView = {
  provider: LearnAiProvider;
  model: string;
  gradingNotes: string;
  rubrics: {
    questionId: string;
    modelAnswer: string;
    gradingCriteria: string;
  }[];
};

export type LearnHomeworkAiExtractedQuestionView = {
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: number;
  options: string[] | null;
  allowMultiple: boolean;
  maxFiles: number;
  correctOptionIndices: number[] | null;
};

export type LearnHomeworkAiExtractQuestionsView = {
  provider: LearnAiProvider;
  model: string;
  title: string;
  instructions: string;
  timeLimitMinutes: number | null;
  questions: LearnHomeworkAiExtractedQuestionView[];
};

export type LearnHomeworkAiBatchResultView = {
  provider: LearnAiProvider;
  model: string;
  gradedCount: number;
  skippedCount: number;
  failedCount: number;
  stoppedEarly: boolean;
  failures: {
    submissionId: string;
    studentName: string;
    code: string;
    message: string;
  }[];
};

export type LearnHomeworkApproveAllResultView = {
  approvedCount: number;
  skippedNeedsReviewCount: number;
};
