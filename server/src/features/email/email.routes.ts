// src/features/email/email.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireAuth } from "../auth/auth.middleware.ts";
import {
  getPreferencesController,
  getUnsubscribeInfoController,
  oneClickUnsubscribeController,
  resendWebhookController,
  unsubscribeController,
  updatePreferencesController,
} from "./email.controller.ts";

export const emailRouter: Router = Router();

// Personal settings: never store them in any cache.
emailRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

emailRouter.get("/preferences", requireAuth, getPreferencesController);
emailRouter.patch("/preferences", requireAuth, updatePreferencesController);

// The unsubscribe link in topic emails: no login, the signed token says who and what.
emailRouter.get("/unsubscribe", getUnsubscribeInfoController);
emailRouter.post("/unsubscribe", unsubscribeController);
// The mail app's own Unsubscribe button (List-Unsubscribe-Post, RFC 8058).
emailRouter.post("/unsubscribe/one-click", oneClickUnsubscribeController);

// Resend: bounces and spam complaints (raw body kept by app.ts for the signature).
emailRouter.post("/webhooks/resend", resendWebhookController);
