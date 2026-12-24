// src/features/posts/posts.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  optionalAuth,
  requireAuth,
  requireVerifiedEmail,
} from "../auth/auth.middleware.ts";
import {
  createPostController,
  deletePostController,
  getPostController,
  likePostController,
  getTopOfTheWeekController,
  listPostsController,
  listTagsController,
  publishPostController,
  savePostController,
  sharePostController,
  unlikePostController,
  unsavePostController,
  updatePostController,
  uploadContentImageController,
  viewPostController,
} from "./posts.controller.ts";
import {
  createSectionController,
  createStepController,
  deleteSectionController,
  deleteStepController,
  getGuideOutlineController,
  getStepController,
  updateSectionController,
  updateStepController,
} from "./guide/guide.controller.ts";
import {
  createCommentController,
  listCommentsController,
} from "../comments/comments.controller.ts";
import {
  createJourneyEntryController,
  deleteJourneyEntryController,
  getJourneyController,
  updateJourneyEntryController,
} from "./journey/journey.controller.ts";
import { reportPostController } from "../reports/reports.controller.ts";

export const postsRouter: Router = Router();

// Answers depend on who is asking (liked / saved flags): never cache them.
postsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// /tags before /:postId, or "tags" would be read as a post id.
postsRouter.get("/", optionalAuth, listPostsController);
postsRouter.get("/tags", optionalAuth, listTagsController);
// Before "/:postId", or "top-week" would be read as a post id.
postsRouter.get("/top-week", getTopOfTheWeekController);
postsRouter.get("/:postId", optionalAuth, getPostController);

// Create and edit read their multipart body inside the controller (after the rate
// limit), so no body parser is mounted here.
postsRouter.post("/", requireAuth, requireVerifiedEmail, createPostController);
postsRouter.patch("/:postId", requireAuth, requireVerifiedEmail, updatePostController);
postsRouter.delete("/:postId", requireAuth, deletePostController);
// Drafts become public here (one-way).
postsRouter.post("/:postId/publish", requireAuth, requireVerifiedEmail, publishPostController);
// One picture pasted or dropped into the editor (multipart, read inside the controller).
postsRouter.post("/content-images", requireAuth, requireVerifiedEmail, uploadContentImageController);

postsRouter.put("/:postId/like", requireAuth, requireVerifiedEmail, likePostController);
postsRouter.delete("/:postId/like", requireAuth, unlikePostController);
postsRouter.put("/:postId/save", requireAuth, requireVerifiedEmail, savePostController);
postsRouter.delete("/:postId/save", requireAuth, unsavePostController);

postsRouter.post("/:postId/shares", optionalAuth, sharePostController);
postsRouter.post("/:postId/views", optionalAuth, viewPostController);

// Steps and sections of GUIDE posts. Steps are JSON; sections are multipart (one
// optional "image"), read inside the controller after the rate limit.
postsRouter.get("/:postId/steps", optionalAuth, getGuideOutlineController);
postsRouter.get("/:postId/steps/:stepId", optionalAuth, getStepController);
postsRouter.post("/:postId/steps", requireAuth, requireVerifiedEmail, createStepController);
postsRouter.patch("/:postId/steps/:stepId", requireAuth, requireVerifiedEmail, updateStepController);
postsRouter.delete("/:postId/steps/:stepId", requireAuth, deleteStepController);
postsRouter.post("/:postId/steps/:stepId/sections", requireAuth, requireVerifiedEmail, createSectionController);
postsRouter.patch(
  "/:postId/steps/:stepId/sections/:sectionId",
  requireAuth,
  requireVerifiedEmail,
  updateSectionController,
);
postsRouter.delete("/:postId/steps/:stepId/sections/:sectionId", requireAuth, deleteSectionController);

// Journey (changelog) of PROJECT posts. Multipart (one optional "image").
postsRouter.get("/:postId/journey", optionalAuth, getJourneyController);
postsRouter.post("/:postId/journey", requireAuth, requireVerifiedEmail, createJourneyEntryController);
postsRouter.patch("/:postId/journey/:entryId", requireAuth, requireVerifiedEmail, updateJourneyEntryController);
postsRouter.delete("/:postId/journey/:entryId", requireAuth, deleteJourneyEntryController);

// Comments on a post (top level). Replies, edits, deletes and likes live under
// /comments/:commentId (comments.routes.ts).
postsRouter.get("/:postId/comments", optionalAuth, listCommentsController);
postsRouter.post("/:postId/comments", requireAuth, requireVerifiedEmail, createCommentController);

// Reports (admins handle them in /admin/reports).
postsRouter.post("/:postId/reports", requireAuth, requireVerifiedEmail, reportPostController);
