// src/features/opportunities/opportunities.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  optionalAuth,
  requireAuth,
  requireVerifiedEmail,
} from "../auth/auth.middleware.ts";
import {
  approveOpportunityController,
  closeOpportunityController,
  createOpportunityController,
  deleteOpportunityController,
  getOpportunityController,
  listOpportunitiesController,
  listOpportunityTagsController,
  listReportsController,
  rejectOpportunityController,
  reportOpportunityController,
  resolveReportController,
  updateOpportunityController,
} from "./opportunities.controller.ts";

export const opportunitiesRouter: Router = Router();

// Answers depend on who is asking (status, review details, viewer flags): never cache.
opportunitiesRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// /tags and /reports before /:opportunityId, or they would be read as ids.
opportunitiesRouter.get("/", optionalAuth, listOpportunitiesController);
opportunitiesRouter.get("/tags", optionalAuth, listOpportunityTagsController);
opportunitiesRouter.get("/reports", requireAuth, listReportsController);
opportunitiesRouter.patch("/reports/:reportId", requireAuth, resolveReportController);
opportunitiesRouter.get("/:opportunityId", optionalAuth, getOpportunityController);

// Create and edit read their multipart body inside the controller (after the rate
// limit), so no body parser is mounted here.
opportunitiesRouter.post("/", requireAuth, requireVerifiedEmail, createOpportunityController);
opportunitiesRouter.patch("/:opportunityId", requireAuth, requireVerifiedEmail, updateOpportunityController);
opportunitiesRouter.delete("/:opportunityId", requireAuth, deleteOpportunityController);
opportunitiesRouter.post("/:opportunityId/close", requireAuth, closeOpportunityController);

// Review (both admin roles; checked in the controllers).
opportunitiesRouter.post("/:opportunityId/approve", requireAuth, approveOpportunityController);
opportunitiesRouter.post("/:opportunityId/reject", requireAuth, rejectOpportunityController);

opportunitiesRouter.post("/:opportunityId/reports", requireAuth, requireVerifiedEmail, reportOpportunityController);
