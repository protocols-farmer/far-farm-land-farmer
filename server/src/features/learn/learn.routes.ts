// src/features/learn/learn.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  createNoteController,
  createShelfController,
  deleteDocumentController,
  deleteShelfController,
  documentFileController,
  editableCopyController,
  getDocumentController,
  listDocumentsController,
  listShelvesController,
  recordDocumentShareController,
  recordShelfShareController,
  reorderDocumentController,
  shareDocumentController,
  shareShelfController,
  sharedController,
  sharedDocumentController,
  sharedDocumentFileController,
  updateDocumentController,
  updateShelfController,
  uploadDocumentController,
} from "./learn.library.controller.ts";
import {
  askAiController,
  createAiChatController,
  deleteAiChatController,
  getAiChatController,
  getAiSettingsController,
  listAiChatsController,
  refreshAiKeyModelsController,
  removeAiKeyController,
  saveAiKeyController,
  updateAiChatController,
  updateAiSettingsController,
} from "./learn.ai.controller.ts";
import {
  acceptClassInviteController,
  approveClassRequestController,
  banClassMemberController,
  cancelClassInviteController,
  copyDocumentToClassController,
  createClassController,
  createClassNoteController,
  declineClassInviteController,
  declineClassRequestController,
  deleteClassController,
  deleteClassDocumentController,
  getClassController,
  getClassDocumentController,
  inviteToClassController,
  joinClassByTokenController,
  leaveClassController,
  listClassesController,
  listClassDocumentsController,
  listClassHistoryController,
  listClassInvitesController,
  previewClassJoinController,
  removeClassMemberController,
  reorderClassDocumentController,
  unbanClassMemberController,
  updateClassController,
  updateClassDocumentController,
  updateClassJoinLinkController,
  uploadClassDocumentController,
} from "./learn.classes.controller.ts";
import {
  appealHomeworkController,
  createHomeworkController,
  decideHomeworkAppealController,
  deleteHomeworkAnswerFileController,
  deleteHomeworkController,
  deleteHomeworkQuestionFileController,
  getHomeworkController,
  getHomeworkSubmissionController,
  getHomeworkWorkspaceController,
  gradeHomeworkController,
  homeworkAnswerFileController,
  homeworkQuestionFileController,
  listHomeworksController,
  publishHomeworkController,
  releaseAllHomeworkGradesController,
  releaseHomeworkSubmissionController,
  saveHomeworkAnswerController,
  setAllHomeworkAppealAccessController,
  setHomeworkAppealAccessController,
  startHomeworkController,
  submitHomeworkController,
  updateHomeworkController,
  uploadHomeworkAnswerFileController,
  uploadHomeworkQuestionFileController,
} from "./learn.homework.controller.ts";
import {
  aiGradeAllController,
  aiGradeSubmissionController,
  approveAllAiDraftsController,
  deleteHomeworkReferenceFileController,
  extractHomeworkQuestionsController,
  homeworkReferenceFileController,
  saveHomeworkAnswerSheetController,
  suggestHomeworkAnswerSheetController,
  uploadHomeworkReferenceFileController,
} from "./learn.homework.ai.controller.ts";
import {
  getDocumentPageTextController,
  learnSttController,
  learnTtsController,
} from "./learn.audio.controller.ts";

export const learnRouter: Router = Router();

// A member's own library (and links that are secrets): never cached.
learnRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Shelves
learnRouter.get("/shelves", requireAuth, listShelvesController);
learnRouter.post("/shelves", requireAuth, requireVerifiedEmail, createShelfController);
learnRouter.patch("/shelves/:shelfId", requireAuth, updateShelfController);
learnRouter.delete("/shelves/:shelfId", requireAuth, deleteShelfController);
learnRouter.post("/shelves/:shelfId/share", requireAuth, requireVerifiedEmail, shareShelfController);
learnRouter.post("/shelves/:shelfId/shares", requireAuth, recordShelfShareController);
learnRouter.post("/shelves/:shelfId/documents", requireAuth, requireVerifiedEmail, uploadDocumentController);
learnRouter.post("/shelves/:shelfId/notes", requireAuth, requireVerifiedEmail, createNoteController);

// Documents
learnRouter.get("/documents", requireAuth, listDocumentsController);
learnRouter.get("/documents/:documentId", requireAuth, getDocumentController);
learnRouter.patch("/documents/:documentId", requireAuth, updateDocumentController);
learnRouter.put("/documents/:documentId/position", requireAuth, reorderDocumentController);
learnRouter.delete("/documents/:documentId", requireAuth, deleteDocumentController);
learnRouter.post("/documents/:documentId/share", requireAuth, requireVerifiedEmail, shareDocumentController);
learnRouter.post("/documents/:documentId/shares", requireAuth, recordDocumentShareController);
learnRouter.post("/documents/:documentId/editable-copy", requireAuth, requireVerifiedEmail, editableCopyController);
learnRouter.get("/documents/:documentId/file", requireAuth, documentFileController);
learnRouter.get("/documents/:documentId/pages/:pageNumber", requireAuth, getDocumentPageTextController);

// Shared links (read-only, for logged-in members)
learnRouter.get("/shared/:token", requireAuth, sharedController);
learnRouter.get("/shared/:token/documents/:documentId", requireAuth, sharedDocumentController);
learnRouter.get("/shared/:token/documents/:documentId/file", requireAuth, sharedDocumentFileController);

// The AI tutor (phase 2), on each member's own key
learnRouter.get("/ai/settings", requireAuth, getAiSettingsController);
learnRouter.patch("/ai/settings", requireAuth, updateAiSettingsController);
learnRouter.put("/ai/keys/:provider", requireAuth, requireVerifiedEmail, saveAiKeyController);
learnRouter.post("/ai/keys/:provider/refresh", requireAuth, requireVerifiedEmail, refreshAiKeyModelsController);
learnRouter.delete("/ai/keys/:provider", requireAuth, removeAiKeyController);
learnRouter.get("/ai/chats", requireAuth, listAiChatsController);
learnRouter.post("/ai/chats", requireAuth, requireVerifiedEmail, createAiChatController);
learnRouter.get("/ai/chats/:chatId", requireAuth, getAiChatController);
learnRouter.patch("/ai/chats/:chatId", requireAuth, updateAiChatController);
learnRouter.delete("/ai/chats/:chatId", requireAuth, deleteAiChatController);
learnRouter.post("/ai/chats/:chatId/messages", requireAuth, requireVerifiedEmail, askAiController);

// Classes (phase 3): static routes before :classId
learnRouter.get("/classes", requireAuth, listClassesController);
learnRouter.post("/classes", requireAuth, requireVerifiedEmail, createClassController);
learnRouter.get("/classes/invites", requireAuth, listClassInvitesController);
learnRouter.post("/classes/invites/:inviteId/accept", requireAuth, requireVerifiedEmail, acceptClassInviteController);
learnRouter.post("/classes/invites/:inviteId/decline", requireAuth, declineClassInviteController);
learnRouter.get("/classes/join/:token", requireAuth, previewClassJoinController);
learnRouter.post("/classes/join/:token", requireAuth, requireVerifiedEmail, joinClassByTokenController);

learnRouter.get("/classes/:classId", requireAuth, getClassController);
learnRouter.patch("/classes/:classId", requireAuth, updateClassController);
learnRouter.delete("/classes/:classId", requireAuth, deleteClassController);
learnRouter.post("/classes/:classId/join-link", requireAuth, requireVerifiedEmail, updateClassJoinLinkController);
learnRouter.post("/classes/:classId/invites", requireAuth, requireVerifiedEmail, inviteToClassController);
learnRouter.delete("/classes/:classId/invites/:inviteId", requireAuth, cancelClassInviteController);
learnRouter.post(
  "/classes/:classId/requests/:requestId/approve",
  requireAuth,
  requireVerifiedEmail,
  approveClassRequestController,
);
learnRouter.post("/classes/:classId/requests/:requestId/decline", requireAuth, declineClassRequestController);
learnRouter.post("/classes/:classId/leave", requireAuth, leaveClassController);
learnRouter.delete("/classes/:classId/members/:userId", requireAuth, removeClassMemberController);
learnRouter.post("/classes/:classId/bans/:userId", requireAuth, requireVerifiedEmail, banClassMemberController);
learnRouter.delete("/classes/:classId/bans/:userId", requireAuth, unbanClassMemberController);
learnRouter.get("/classes/:classId/history", requireAuth, listClassHistoryController);

// Class shelf & documents
learnRouter.get("/classes/:classId/documents", requireAuth, listClassDocumentsController);
learnRouter.post("/classes/:classId/documents", requireAuth, requireVerifiedEmail, uploadClassDocumentController);
learnRouter.post("/classes/:classId/notes", requireAuth, requireVerifiedEmail, createClassNoteController);
learnRouter.post("/classes/:classId/documents/copy", requireAuth, requireVerifiedEmail, copyDocumentToClassController);
learnRouter.get("/classes/:classId/documents/:documentId", requireAuth, getClassDocumentController);
learnRouter.patch("/classes/:classId/documents/:documentId", requireAuth, updateClassDocumentController);
learnRouter.put("/classes/:classId/documents/:documentId/position", requireAuth, reorderClassDocumentController);
learnRouter.delete("/classes/:classId/documents/:documentId", requireAuth, deleteClassDocumentController);

// Homework (phase 4 + v2 tabs/release/appeals)
learnRouter.get("/classes/:classId/homeworks/workspace", requireAuth, getHomeworkWorkspaceController);
learnRouter.post(
  "/classes/:classId/homeworks/release-all",
  requireAuth,
  requireVerifiedEmail,
  releaseAllHomeworkGradesController,
);
learnRouter.patch(
  "/classes/:classId/homeworks/appeal-access",
  requireAuth,
  requireVerifiedEmail,
  setAllHomeworkAppealAccessController,
);
learnRouter.get("/classes/:classId/homeworks", requireAuth, listHomeworksController);
learnRouter.post("/classes/:classId/homeworks", requireAuth, requireVerifiedEmail, createHomeworkController);
learnRouter.get("/classes/:classId/homeworks/:homeworkId", requireAuth, getHomeworkController);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/release-all",
  requireAuth,
  requireVerifiedEmail,
  releaseAllHomeworkGradesController,
);
learnRouter.patch(
  "/classes/:classId/homeworks/:homeworkId/appeal-access",
  requireAuth,
  requireVerifiedEmail,
  setAllHomeworkAppealAccessController,
);
learnRouter.patch("/classes/:classId/homeworks/:homeworkId", requireAuth, updateHomeworkController);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/publish",
  requireAuth,
  requireVerifiedEmail,
  publishHomeworkController,
);
learnRouter.delete("/classes/:classId/homeworks/:homeworkId", requireAuth, deleteHomeworkController);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/question-file",
  requireAuth,
  requireVerifiedEmail,
  uploadHomeworkQuestionFileController,
);
learnRouter.delete(
  "/classes/:classId/homeworks/:homeworkId/question-file",
  requireAuth,
  requireVerifiedEmail,
  deleteHomeworkQuestionFileController,
);
learnRouter.get(
  "/classes/:classId/homeworks/:homeworkId/question-file/file",
  requireAuth,
  homeworkQuestionFileController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/start",
  requireAuth,
  requireVerifiedEmail,
  startHomeworkController,
);
learnRouter.put(
  "/classes/:classId/homeworks/:homeworkId/answers/:questionId",
  requireAuth,
  requireVerifiedEmail,
  saveHomeworkAnswerController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/answers/:questionId/file",
  requireAuth,
  requireVerifiedEmail,
  uploadHomeworkAnswerFileController,
);
learnRouter.delete(
  "/classes/:classId/homeworks/:homeworkId/answers/:questionId/files/:fileId",
  requireAuth,
  requireVerifiedEmail,
  deleteHomeworkAnswerFileController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/submit",
  requireAuth,
  requireVerifiedEmail,
  submitHomeworkController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/appeal",
  requireAuth,
  requireVerifiedEmail,
  appealHomeworkController,
);
learnRouter.get(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId",
  requireAuth,
  getHomeworkSubmissionController,
);
learnRouter.get(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/answers/:questionId/files/:fileId",
  requireAuth,
  homeworkAnswerFileController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/grade",
  requireAuth,
  requireVerifiedEmail,
  gradeHomeworkController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/release",
  requireAuth,
  requireVerifiedEmail,
  releaseHomeworkSubmissionController,
);
learnRouter.patch(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-access",
  requireAuth,
  requireVerifiedEmail,
  setHomeworkAppealAccessController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-decision",
  requireAuth,
  requireVerifiedEmail,
  decideHomeworkAppealController,
);

// AI grading & teacher answer sheet (phase 5)
learnRouter.put(
  "/classes/:classId/homeworks/:homeworkId/answer-sheet",
  requireAuth,
  requireVerifiedEmail,
  saveHomeworkAnswerSheetController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/reference-files",
  requireAuth,
  requireVerifiedEmail,
  uploadHomeworkReferenceFileController,
);
learnRouter.get(
  "/classes/:classId/homeworks/:homeworkId/reference-files/:fileId/file",
  requireAuth,
  homeworkReferenceFileController,
);
learnRouter.delete(
  "/classes/:classId/homeworks/:homeworkId/reference-files/:fileId",
  requireAuth,
  requireVerifiedEmail,
  deleteHomeworkReferenceFileController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/ai/extract-questions",
  requireAuth,
  requireVerifiedEmail,
  extractHomeworkQuestionsController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/ai/suggest-answer-sheet",
  requireAuth,
  requireVerifiedEmail,
  suggestHomeworkAnswerSheetController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/submissions/:submissionId/ai-grade",
  requireAuth,
  requireVerifiedEmail,
  aiGradeSubmissionController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/ai/grade-all",
  requireAuth,
  requireVerifiedEmail,
  aiGradeAllController,
);
learnRouter.post(
  "/classes/:classId/homeworks/:homeworkId/ai/approve-all",
  requireAuth,
  requireVerifiedEmail,
  approveAllAiDraftsController,
);

// Audio: Text-to-Speech & Speech-to-Text (phase 6)
learnRouter.post("/audio/tts", requireAuth, requireVerifiedEmail, learnTtsController);
learnRouter.post("/audio/stt", requireAuth, requireVerifiedEmail, learnSttController);
