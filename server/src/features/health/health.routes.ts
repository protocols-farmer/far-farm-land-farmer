// src/features/health/health.routes.ts
import { Router } from "express";
import { getLiveness, getReadiness } from "./health.controller.ts";

export const healthRouter: Router = Router();

healthRouter.get("/", getLiveness);
healthRouter.get("/ready", getReadiness);
