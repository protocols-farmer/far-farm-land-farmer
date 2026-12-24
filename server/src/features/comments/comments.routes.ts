// src/features/comments/comments.routes.ts
//
// /comments/... routes. The two routes that start at a post
// (GET / POST /posts/:postId/comments) are mounted in posts.routes.ts.
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  optionalAuth,
  requireAuth,
  requireVerifiedEmail,
} from "../auth/auth.middleware.ts";
import {
  deleteCommentController,
  getCommentController,
  likeCommentController,
  listRepliesController,
  replyToCommentController,
  unlikeCommentController,
  updateCommentController,
} from "./comments.controller.ts";
import { reportCommentController } from "../reports/reports.controller.ts";

export const commentsRouter: Router = Router();

// Answers depend on who is asking (viewerLiked): never cache them.
commentsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

commentsRouter.get("/:commentId", optionalAuth, getCommentController);
commentsRouter.patch("/:commentId", requireAuth, requireVerifiedEmail, updateCommentController);
commentsRouter.delete("/:commentId", requireAuth, deleteCommentController);

commentsRouter.get("/:commentId/replies", optionalAuth, listRepliesController);
commentsRouter.post("/:commentId/replies", requireAuth, requireVerifiedEmail, replyToCommentController);

commentsRouter.put("/:commentId/like", requireAuth, requireVerifiedEmail, likeCommentController);
commentsRouter.delete("/:commentId/like", requireAuth, unlikeCommentController);

// Reports (admins handle them in /admin/reports).
commentsRouter.post("/:commentId/reports", requireAuth, requireVerifiedEmail, reportCommentController);
