// src/features/admin/admin.routes.ts
//
// Every admin route: requireAuth -> requireAdmin (role read fresh from the database)
// -> limitAdminWrites (changes only). Answers are never cached.
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth } from "../auth/auth.middleware.ts";
import { limitAdminWrites, requireAdmin } from "./admin.middleware.ts";
import {
  banUserController,
  changeUserRoleController,
  getAdminOpportunityController,
  getAdminPostController,
  getAdminUpdateController,
  getAdminUserController,
  getDashboardController,
  listAdminCommentsController,
  listAdminOpportunitiesController,
  listAdminPostsController,
  listAdminUpdatesController,
  listAdminUsersController,
  listModerationActionsController,
  logOutUserEverywhereController,
  removeCommentController,
  removeOpportunityController,
  removePostController,
  removeUpdateController,
  restoreCommentController,
  restoreOpportunityController,
  restorePostController,
  restoreUpdateController,
  suspendUserController,
  unbanUserController,
} from "./admin.controller.ts";
import {
  approveAppealController,
  getAppealController,
  getReportDetailController,
  listAppealsController,
  listReportQueueController,
  rejectAppealController,
  resolveReportsController,
} from "./admin.moderation.controller.ts";
import { getSiteSettingsAdminController, updateSiteSettingsController } from "./admin.settings.controller.ts";
import {
  deleteIssueReportController,
  getAdminIssueReportController,
  getIssueAttachmentController,
  listAdminIssueReportsController,
  updateIssueReportController,
} from "./admin.issues.controller.ts";

export const adminRouter: Router = Router();

adminRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
adminRouter.use(requireAuth, requireAdmin, limitAdminWrites);

adminRouter.get("/dashboard", getDashboardController);
adminRouter.get("/actions", listModerationActionsController);

adminRouter.get("/users", listAdminUsersController);
adminRouter.get("/users/:userId", getAdminUserController);
adminRouter.post("/users/:userId/suspend", suspendUserController);
adminRouter.post("/users/:userId/ban", banUserController);
adminRouter.post("/users/:userId/unban", unbanUserController);
adminRouter.post("/users/:userId/logout-all", logOutUserEverywhereController);
adminRouter.patch("/users/:userId/role", changeUserRoleController);

adminRouter.get("/posts", listAdminPostsController);
adminRouter.get("/posts/:postId", getAdminPostController);
adminRouter.post("/posts/:postId/remove", removePostController);
adminRouter.post("/posts/:postId/restore", restorePostController);

adminRouter.get("/comments", listAdminCommentsController);
adminRouter.post("/comments/:commentId/remove", removeCommentController);
adminRouter.post("/comments/:commentId/restore", restoreCommentController);

adminRouter.get("/opportunities", listAdminOpportunitiesController);
adminRouter.get("/opportunities/:opportunityId", getAdminOpportunityController);
adminRouter.post("/opportunities/:opportunityId/remove", removeOpportunityController);
adminRouter.post("/opportunities/:opportunityId/restore", restoreOpportunityController);

adminRouter.get("/updates", listAdminUpdatesController);
adminRouter.get("/updates/:updateId", getAdminUpdateController);
adminRouter.post("/updates/:updateId/remove", removeUpdateController);
adminRouter.post("/updates/:updateId/restore", restoreUpdateController);

adminRouter.get("/reports", listReportQueueController);
adminRouter.get("/reports/:targetType/:targetId", getReportDetailController);
adminRouter.post("/reports/:targetType/:targetId/resolve", resolveReportsController);

adminRouter.get("/appeals", listAppealsController);
adminRouter.get("/appeals/:appealId", getAppealController);
adminRouter.post("/appeals/:appealId/approve", approveAppealController);
adminRouter.post("/appeals/:appealId/reject", rejectAppealController);

adminRouter.get("/settings", getSiteSettingsAdminController);
adminRouter.patch("/settings", updateSiteSettingsController);

adminRouter.get("/issue-reports", listAdminIssueReportsController);
adminRouter.get("/issue-reports/:issueId", getAdminIssueReportController);
adminRouter.patch("/issue-reports/:issueId", updateIssueReportController);
adminRouter.post("/issue-reports/:issueId/delete", deleteIssueReportController);
adminRouter.get("/issue-reports/:issueId/attachments/:attachmentId", getIssueAttachmentController);
