// src/features/auth/auth.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth, requireVerifiedEmail } from "./auth.middleware.ts";
import {
  changePasswordController,
  deleteAccountController,
  restoreAccountController,
  forgotPasswordController,
  loginController,
  logoutAllController,
  logoutController,
  meController,
  oauthCallbackController,
  oauthStartController,
  refreshController,
  resetPasswordController,
  sendVerificationCodeController,
  registerController,
  verifyEmailController,
} from "./auth.controller.ts";
import {
  cancelEmailChangeController,
  confirmEmailChangeController,
  listSessionsController,
  oauthLinkStartController,
  oauthUnlinkController,
  requestEmailChangeController,
  revokeSessionController,
} from "./auth.account.controller.ts";

export const authRouter: Router = Router();

// Auth responses carry personal data and set cookies: never store them in any cache.
authRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

authRouter.post("/register", registerController);
authRouter.post("/login", loginController);
authRouter.post("/refresh", refreshController);
authRouter.post("/logout", logoutController);
authRouter.post("/logout-all", requireAuth, logoutAllController);
authRouter.get("/me", requireAuth, meController);

authRouter.post(
  "/email/verification/send",
  requireAuth,
  sendVerificationCodeController,
);
authRouter.post(
  "/email/verification/verify",
  requireAuth,
  verifyEmailController,
);

authRouter.post("/password/forgot", forgotPasswordController);
authRouter.post("/password/reset", resetPasswordController);
authRouter.post(
  "/password/change",
  requireAuth,
  requireVerifiedEmail,
  changePasswordController,
);

authRouter.post("/account/delete", requireAuth, deleteAccountController);
authRouter.post("/account/restore", restoreAccountController);

authRouter.get("/oauth/:provider/start", oauthStartController);
authRouter.get("/oauth/:provider/callback", oauthCallbackController);

// Account security (Settings): change of email, active sessions, connected accounts.
authRouter.post("/email/change", requireAuth, requestEmailChangeController);
authRouter.post("/email/change/confirm", requireAuth, confirmEmailChangeController);
authRouter.delete("/email/change", requireAuth, cancelEmailChangeController);

authRouter.get("/sessions", requireAuth, listSessionsController);
authRouter.delete("/sessions/:sessionId", requireAuth, revokeSessionController);

authRouter.post(
  "/oauth/:provider/link",
  requireAuth,
  requireVerifiedEmail,
  oauthLinkStartController,
);
authRouter.delete("/oauth/:provider", requireAuth, oauthUnlinkController);
