// src/features/github/github.routes.ts
import { Router } from "express";
import { getGitHubCardController } from "./github.controller.ts";

export const githubRouter: Router = Router();

// Public: project pages (and their GitHub cards) are visible without logging in.
githubRouter.get("/card", getGitHubCardController);
