// src/features/site/site.routes.ts
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { getSiteSettingsController } from "./site.controller.ts";

export const siteRouter: Router = Router();

// An admin's switch must reach every open page at its next check: never cached.
siteRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

siteRouter.get("/", getSiteSettingsController);
