// src/features/appeals/appeals.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { appealStatusController, submitAppealController } from "./appeals.controller.ts";

export const appealsRouter: Router = Router();

// Personal answers: never cached.
appealsRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

appealsRouter.post("/status", appealStatusController);
appealsRouter.post("/", submitAppealController);
