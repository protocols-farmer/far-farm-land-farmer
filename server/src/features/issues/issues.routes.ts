// src/features/issues/issues.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "../auth/auth.middleware.ts";
import {
  createIssueReportController,
  getMyIssueReportController,
  listMyIssueReportsController,
} from "./issues.controller.ts";

export const issuesRouter: Router = Router();

// A member's own reports, sometimes about security problems: never cached.
issuesRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// /mine before /:issueId, or it would be read as an id.
issuesRouter.post("/", requireAuth, requireVerifiedEmail, createIssueReportController);
issuesRouter.get("/mine", requireAuth, listMyIssueReportsController);
issuesRouter.get("/:issueId", requireAuth, getMyIssueReportController);
