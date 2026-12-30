// src/lib/features/learn/learnTypes.ts
// What the Learn API (/learn) sends. See the server's learn.types.ts.

export type LearnDocumentKind = "pdf" | "docx" | "text" | "markdown" | "note";

export type LearnShelfWoodTone = "walnut" | "oak" | "mahogany" | "ebony";
export type LearnViewMode = "grid" | "bookshelf";
export type LearnShelfDecoration = "none" | "cobweb_spider" | "cobweb_left" | "perched_spider" | "ornate";
export type LearnBookCoverStyle = "realistic" | "minimal" | "artistic";
export type LearnBookCoverColor =
  | "burgundy"
  | "forest"
  | "navy"
  | "amber"
  | "plum"
  | "slate"
  | "terracotta"
  | "espresso";

export const LEARN_SHELF_WOOD_TONES: LearnShelfWoodTone[] = ["walnut", "oak", "mahogany", "ebony"];
export const LEARN_SHELF_WOOD_LABELS: Record<LearnShelfWoodTone, string> = {
  walnut: "Walnut",
  oak: "Honey Oak",
  mahogany: "Mahogany",
  ebony: "Ebony",
};

export const LEARN_SHELF_DECORATIONS: LearnShelfDecoration[] = [
  "none",
  "cobweb_spider",
  "cobweb_left",
  "perched_spider",
  "ornate",
];
export const LEARN_SHELF_DECORATION_LABELS: Record<LearnShelfDecoration, string> = {
  none: "Clean wood",
  cobweb_spider: "Cobweb & hanging spider",
  cobweb_left: "Left corner cobweb",
  perched_spider: "Perched spider web",
  ornate: "Brass corner filigree",
};

export const LEARN_BOOK_COVER_STYLES: LearnBookCoverStyle[] = ["realistic", "minimal", "artistic"];
export const LEARN_BOOK_COVER_STYLE_LABELS: Record<LearnBookCoverStyle, string> = {
  realistic: "Classic Leather",
  minimal: "Linen Cloth",
  artistic: "Ornate Gilded",
};

export const LEARN_BOOK_COVER_COLORS: LearnBookCoverColor[] = [
  "burgundy",
  "forest",
  "navy",
  "amber",
  "plum",
  "slate",
  "terracotta",
  "espresso",
];
export const LEARN_BOOK_COVER_COLOR_LABELS: Record<LearnBookCoverColor, string> = {
  burgundy: "Burgundy",
  forest: "Forest Green",
  navy: "Navy Blue",
  amber: "Warm Amber",
  plum: "Royal Plum",
  slate: "Slate Blue",
  terracotta: "Terracotta",
  espresso: "Espresso",
};

export interface LearnShelf {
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
}

export interface LearnLibraryUsage {
  usedBytes: number;
  maxBytes: number;
  documentCount: number;
  maxDocuments: number;
}

export interface LearnDocumentSummary {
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
}

export interface LearnSearchHit extends LearnDocumentSummary {
  /** The best matching page, with the matching words in <mark>. */
  match: { pageNumber: number; snippet: string } | null;
}

export interface LearnDocument extends LearnDocumentSummary {
  shelfName: string;
  classId: string | null;
  className: string | null;
  canEdit: boolean;
  bodyHtml: string | null;
  bodyText: string | null;
  hasFile: boolean;
}

export interface LearnOwner {
  username: string;
  displayName: string;
  profileImage: string | null;
}

export type LearnShared =
  | {
      kind: "shelf";
      owner: LearnOwner;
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
  | { kind: "document"; owner: LearnOwner; document: LearnDocument };

export const LEARN_KIND_LABELS: Record<LearnDocumentKind, string> = {
  pdf: "PDF",
  docx: "Word",
  text: "Text",
  markdown: "Markdown",
  note: "Note",
};

/** What the upload picker accepts (the server checks the bytes again). */
export const LEARN_UPLOAD_ACCEPT = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "text/plain": [".txt"],
  "text/markdown": [".md", ".markdown"],
};
export const LEARN_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const LEARN_TEXT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const LEARN_HOMEWORK_CODE_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const LEARN_HOMEWORK_ANSWER_FILES_MAX = 5;

const HOMEWORK_CODE_EXTENSIONS_LIST = [
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".c", ".h", ".cpp", ".hpp",
  ".cc", ".hh", ".java", ".kt", ".cs", ".go", ".rs", ".rb", ".php", ".swift", ".dart",
  ".scala", ".r", ".lua", ".zig", ".asm", ".html", ".css", ".scss", ".sql", ".sh",
  ".json", ".yaml", ".yml", ".xml", ".toml", ".csv",
] as const;

const HOMEWORK_CODE_ACCEPT_EXTS = HOMEWORK_CODE_EXTENSIONS_LIST.join(",");
const HOMEWORK_TEXT_EXT_SET = new Set<string>([".txt", ".md", ".markdown", ...HOMEWORK_CODE_EXTENSIONS_LIST]);
const HOMEWORK_BINARY_DOC_EXT_SET = new Set<string>([".pdf", ".docx"]);
const HOMEWORK_IMAGE_EXT_SET = new Set<string>([".png", ".jpg", ".jpeg", ".webp"]);

const fileExtension = (name: string): string => {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot <= 0 || dot === lower.length - 1) return "";
  return lower.slice(dot);
};

/** Pre-upload size & format check matching server/src/features/learn/learn.homework.files.ts. */
export const validateLearnHomeworkFile = (
  file: File,
  options: { allowImages: boolean },
): string | null => {
  if (file.size === 0) {
    return `"${file.name}" is empty.`;
  }
  const ext = fileExtension(file.name);
  if (HOMEWORK_BINARY_DOC_EXT_SET.has(ext) || (options.allowImages && HOMEWORK_IMAGE_EXT_SET.has(ext))) {
    if (file.size > LEARN_FILE_MAX_BYTES) {
      return `"${file.name}" is over 25 MB.`;
    }
    return null;
  }
  if (HOMEWORK_TEXT_EXT_SET.has(ext)) {
    if (file.size > LEARN_HOMEWORK_CODE_FILE_MAX_BYTES) {
      return `"${file.name}" is over 2 MB (limit for text, Markdown, and code files).`;
    }
    return null;
  }
  return options.allowImages
    ? `"${file.name}" is not a supported format. Upload PDF, DOCX, image (JPG/PNG/WebP), TXT, MD, or code files.`
    : `"${file.name}" is not a supported format. Upload PDF, DOCX, TXT, MD, or code files.`;
};

/** Pre-upload check for personal Learn library & class shelf uploads (25 MB PDF/DOCX, 2 MB TXT/MD). */
export const validateLearnLibraryFile = (file: File): string | null => {
  if (file.size === 0) {
    return `"${file.name}" is empty.`;
  }
  const ext = fileExtension(file.name);
  if (ext === ".txt" || ext === ".md" || ext === ".markdown") {
    if (file.size > LEARN_TEXT_FILE_MAX_BYTES) {
      return `"${file.name}" is over 2 MB (limit for text and Markdown files).`;
    }
    return null;
  }
  if (file.size > LEARN_FILE_MAX_BYTES) {
    return `"${file.name}" is over 25 MB.`;
  }
  return null;
};

/** Allowed file picker extensions for homework question sheets & marking schemes (server validates bytes + UTF-8). */
export const LEARN_HOMEWORK_DOC_ACCEPT = `.pdf,.docx,.txt,.md,.markdown,${HOMEWORK_CODE_ACCEPT_EXTS}`;

/** Allowed file picker extensions for student homework file answers (includes images). */
export const LEARN_HOMEWORK_ANSWER_ACCEPT = `.pdf,.docx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,${HOMEWORK_CODE_ACCEPT_EXTS}`;
export const LEARN_SHELF_NAME_MAX_LENGTH = 60;
export const LEARN_SHELF_DESCRIPTION_MAX_LENGTH = 300;
export const LEARN_DOCUMENT_TITLE_MAX_LENGTH = 150;
export const LEARN_NOTE_TEXT_MAX_LENGTH = 100000;
export const LEARN_PAGE_CHARS = 3000;

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** Rounds a point/score value to at most 2 decimal places without float drift. */
export const roundPoints = (value: number): number => Math.round(value * 100) / 100;

/** Checks that a finite number has at most 2 decimal places (e.g. 5, 0.5, 0.25, 3.6). */
export const hasAtMostTwoDecimals = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

/** Formats points/scores cleanly without trailing zeros (5 -> "5", 3.5 -> "3.5", 0.25 -> "0.25"). */
export const formatPoints = (value: number): string => {
  const rounded = roundPoints(value);
  return String(Object.is(rounded, -0) ? 0 : rounded);
};

// ================================================================ the AI tutor (phase 2)

export type LearnAiProvider = "gemini" | "claude" | "openai";

export const LEARN_AI_PROVIDER_LABELS: Record<LearnAiProvider, string> = {
  gemini: "Gemini",
  claude: "Claude",
  openai: "OpenAI",
};

export const LEARN_AI_CONTEXT_DOCUMENTS_MAX = 5;
export const LEARN_AI_CHAT_TITLE_MAX_LENGTH = 100;
export const LEARN_AI_KEY_MAX_LENGTH = 500;
export const LEARN_AI_QUESTION_MAX_LENGTH = 4000;
export const LEARN_AI_SELECTION_MAX_LENGTH = 4000;
export const LEARN_AI_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const LEARN_AI_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const LEARN_AI_MAX_PAGE_RANGE = 20;
export const LEARN_STT_LANGUAGE_MAX_LENGTH = 40;
export const LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH = 30;
export const LEARN_HOMEWORK_TITLE_MAX_LENGTH = 150;
export const LEARN_HOMEWORK_INSTRUCTIONS_MAX_LENGTH = 50000;
export const LEARN_HOMEWORK_INSTRUCTIONS_TEXT_MAX = 10000;
export const LEARN_HOMEWORK_PROMPT_MAX_LENGTH = 4000;
export const LEARN_HOMEWORK_OPTION_MAX_LENGTH = 500;
export const LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH = 20000;
export const LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH = 2000;
export const LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH = 4000;
export const LEARN_HOMEWORK_APPEAL_MIN_LENGTH = 5;
export const LEARN_HOMEWORK_APPEAL_MAX_LENGTH = 2000;
export const LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH = 5000;
export const LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH = 10000;
export const LEARN_HOMEWORK_CRITERIA_MAX_LENGTH = 5000;

/** A model a member can pick; isDefault: the cheap, reliable one, marked in the list. */
export interface LearnAiModelOption {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface LearnAiProviderInfo {
  /** A key is saved (it's never sent back: only its last 4 characters). */
  hasKey: boolean;
  keyHint: string | null;
  keySavedAt: string | null;
  modelsSyncedAt: string | null;
  /** The member's default model for new chats with this AI (null until a key is saved & synced). */
  model: string | null;
  models: LearnAiModelOption[];
}

export type LearnAudioEngine = "browser" | "gemini" | "openai";

export const LEARN_AUDIO_ENGINE_LABELS: Record<LearnAudioEngine, string> = {
  browser: "Browser (Free)",
  gemini: "Gemini AI",
  openai: "OpenAI",
};

export const LEARN_TTS_TEXT_MAX_LENGTH = 4000;
export const LEARN_STT_AUDIO_MAX_BYTES = 20 * 1024 * 1024;

export interface LearnAudioVoiceOption {
  id: string;
  label: string;
  description: string;
  isDefault: boolean;
}

export interface LearnAudioSettings {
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
}

export interface LearnAiSettings {
  /** The AI new chats use; null when no key is saved. */
  provider: LearnAiProvider | null;
  providers: Record<LearnAiProvider, LearnAiProviderInfo>;
  audio: LearnAudioSettings;
  libraryViewMode: LearnViewMode;
}

/** Where to get a key for each AI. */
export const LEARN_AI_KEY_LINKS: Record<LearnAiProvider, string> = {
  gemini: "https://aistudio.google.com/apikey",
  claude: "https://platform.claude.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
};

export interface LearnAiSource {
  documentId: string;
  title: string;
  page: number;
}

export interface LearnAiChatSummary {
  id: string;
  documentId: string | null;
  documentTitle: string | null;
  title: string;
  /** The chat's AI and model (null: the member's defaults). */
  provider: LearnAiProvider | null;
  model: string | null;
  appContext: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export type LearnAiMessageStatus = "complete" | "failed" | "stopped" | "cut_short";

export interface LearnAiMessage {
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
  status: LearnAiMessageStatus;
  errorMessage: string | null;
  createdAt: string;
}

export interface LearnAiContextDocument {
  id: string;
  title: string;
  kind: LearnDocumentKind;
  pageCount: number;
}

export interface LearnAiChat extends LearnAiChatSummary {
  contextDocuments: LearnAiContextDocument[];
  messages: LearnAiMessage[];
}

// ================================================================ classes (phase 3)

export type LearnClassRole = "owner" | "participant";
export type LearnClassInviteKind = "invite" | "request";

export const LEARN_CLASS_NAME_MAX_LENGTH = 80;
export const LEARN_CLASS_DESCRIPTION_MAX_LENGTH = 500;
export const LEARN_CLASS_BAN_REASON_MAX_LENGTH = 300;

export interface LearnClassUser {
  id: string;
  username: string;
  displayName: string;
  profileImage: string | null;
}

export interface LearnClassMember {
  userId: string;
  role: LearnClassRole;
  joinedAt: string;
  user: LearnClassUser;
}

export interface LearnClassInvite {
  id: string;
  classId: string;
  kind: LearnClassInviteKind;
  user: LearnClassUser;
  createdAt: string;
}

export interface LearnClassPendingItem {
  id: string;
  classId: string;
  className: string;
  classDescription: string;
  kind: LearnClassInviteKind;
  owner: LearnClassUser;
  memberCount: number;
  createdAt: string;
}

export interface LearnClass {
  id: string;
  name: string;
  description: string;
  role: LearnClassRole;
  owner: LearnClassUser;
  shelfId: string;
  shelfWoodTone: LearnShelfWoodTone;
  shelfDecoration: LearnShelfDecoration;
  chatRoomId: string;
  memberCount: number;
  documentCount: number;
  homeworkCount: number;
  joinToken: string | null;
  joinLinkRequiresApproval: boolean;
  pendingRequestCount: number;
  joinedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LearnClassBan {
  userId: string;
  reason: string;
  createdAt: string;
  user: LearnClassUser;
}

export type LearnClassHistoryAction =
  | "class_created"
  | "class_updated"
  | "join_link_enabled"
  | "join_link_disabled"
  | "join_link_replaced"
  | "join_link_approval_changed"
  | "member_joined_link"
  | "member_joined_invite"
  | "member_left"
  | "invite_sent"
  | "invite_cancelled"
  | "invite_declined"
  | "join_request_submitted"
  | "join_request_approved"
  | "join_request_declined"
  | "member_kicked"
  | "member_banned"
  | "member_unbanned";

export interface LearnClassHistoryItem {
  id: string;
  classId: string;
  action: LearnClassHistoryAction;
  details: string;
  actor: LearnClassUser | null;
  target: LearnClassUser | null;
  createdAt: string;
}

export interface LearnClassDetail extends LearnClass {
  members: LearnClassMember[];
  pendingInvites: LearnClassInvite[];
  pendingRequests: LearnClassInvite[];
  bannedMembers: LearnClassBan[];
}

export interface LearnClassJoinPreview {
  id: string;
  name: string;
  description: string;
  owner: LearnClassUser;
  memberCount: number;
  requiresApproval: boolean;
  alreadyMember: boolean;
  isBanned: boolean;
  pendingStatus: LearnClassInviteKind | null;
}

// ================================================================ homework (phase 4)

export type LearnHomeworkStatus = "draft" | "published";
export type LearnHomeworkQuestionKind = "mcq" | "short" | "long" | "file";
export type LearnHomeworkSubmissionStatus = "pending" | "submitted" | "graded" | "released" | "appealed";
export type LearnHomeworkAppealDecision = "pending" | "approved" | "rejected";

export const LEARN_HOMEWORK_KIND_LABELS: Record<LearnHomeworkQuestionKind, string> = {
  mcq: "Multiple choice",
  short: "Short answer",
  long: "Long answer",
  file: "File upload",
};

export const LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS: Record<LearnHomeworkSubmissionStatus, string> = {
  pending: "In progress",
  submitted: "Submitted",
  graded: "Graded",
  released: "Released",
  appealed: "Appealed",
};

export const formatLateDuration = (lateSeconds: number): string => {
  if (lateSeconds < 60) return "Late";
  const minutes = Math.floor(lateSeconds / 60);
  if (minutes < 60) return `Late · ${minutes} ${minutes === 1 ? "min" : "mins"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Late · ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `Late · ${days} ${days === 1 ? "day" : "days"}`;
};

export interface LearnHomeworkQuestionInput {
  id?: string;
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: number;
  options?: string[] | null;
  allowMultiple?: boolean;
  maxFiles?: number;
  correctOptionIndices?: number[] | null;
}

export interface LearnHomeworkQuestionFile {
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  hasText: boolean;
}

export interface LearnHomeworkReferenceFile {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  hasText: boolean;
  createdAt: string;
}

export interface LearnHomeworkAiDraftSummary {
  totalScore: number;
  overallFeedback: string;
  provider: LearnAiProvider;
  model: string;
  gradedAt: string;
  needsReview: boolean;
}

export interface LearnHomeworkAnswerAiDraft {
  pointsAwarded: number;
  feedback: string;
  needsReview: boolean;
}

export interface LearnHomeworkQuestion {
  id: string;
  position: number;
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: number;
  options: string[] | null;
  allowMultiple: boolean;
  maxFiles: number;
  correctOptionIndices: number[] | null;
  modelAnswer: string | null;
  gradingCriteria: string | null;
}

export interface LearnHomeworkAnswerFile {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  fileMimeType: string;
  createdAt: string;
}

export interface LearnHomeworkAnswer {
  questionId: string;
  selectedOptionIndices: number[] | null;
  answerText: string | null;
  files: LearnHomeworkAnswerFile[];
  pointsAwarded: number | null;
  feedback: string;
  aiDraft: LearnHomeworkAnswerAiDraft | null;
  updatedAt: string;
}

export interface LearnHomeworkAppeal {
  id: string;
  submissionId: string;
  homeworkId: string;
  homeworkTitle: string;
  student: LearnClassUser;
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
}

export interface LearnHomeworkSubmissionSummary {
  id: string;
  homeworkId: string;
  homeworkTitle?: string;
  hasMarkingScheme?: boolean;
  student: LearnClassUser;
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
  aiDraft: LearnHomeworkAiDraftSummary | null;
}

export interface LearnHomeworkSubmissionDetail extends LearnHomeworkSubmissionSummary {
  overallFeedback: string;
  appealMessage: string | null;
  resolutionNote: string | null;
  appeals: LearnHomeworkAppeal[];
  answers: LearnHomeworkAnswer[];
}

export interface LearnHomeworkSummary {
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
  submittedCount: number;
  gradedCount: number;
  releasedCount: number;
  appealedCount: number;
  totalStudents: number;
  hasMarkingScheme: boolean;
  mySubmission: LearnHomeworkSubmissionSummary | null;
}

export type LearnClassHomeworkWorkspace =
  | {
      role: "owner";
      drafts: LearnHomeworkSummary[];
      published: LearnHomeworkSummary[];
      ungraded: LearnHomeworkSubmissionSummary[];
      graded: LearnHomeworkSubmissionSummary[];
      released: LearnHomeworkSubmissionSummary[];
      appeals: LearnHomeworkAppeal[];
    }
  | {
      role: "participant";
      homeworks: LearnHomeworkSummary[];
      submitted: LearnHomeworkSubmissionSummary[];
      graded: LearnHomeworkSubmissionSummary[];
      appeals: LearnHomeworkAppeal[];
    };

export interface LearnHomeworkDetail extends LearnHomeworkSummary {
  showModelAnswersAfterGrading: boolean;
  questionFile: LearnHomeworkQuestionFile | null;
  gradingNotes: string;
  referenceFiles: LearnHomeworkReferenceFile[];
  questions: LearnHomeworkQuestion[];
  mySubmissionDetail: LearnHomeworkSubmissionDetail | null;
  studentRows: {
    student: LearnClassUser;
    submission: LearnHomeworkSubmissionSummary | null;
  }[];
}

export interface LearnHomeworkAiSuggestion {
  provider: LearnAiProvider;
  model: string;
  gradingNotes: string;
  rubrics: {
    questionId: string;
    modelAnswer: string;
    gradingCriteria: string;
  }[];
}

export interface LearnHomeworkAiExtractedQuestion {
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: number;
  options: string[] | null;
  allowMultiple: boolean;
  maxFiles: number;
  correctOptionIndices: number[] | null;
}

export interface LearnHomeworkAiExtractResult {
  provider: LearnAiProvider;
  model: string;
  title: string;
  instructions: string;
  timeLimitMinutes: number | null;
  questions: LearnHomeworkAiExtractedQuestion[];
}

export interface LearnHomeworkAiBatchResult {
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
}

export interface LearnHomeworkApproveAllResult {
  approvedCount: number;
  skippedNeedsReviewCount: number;
}
