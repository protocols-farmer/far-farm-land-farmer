// src/features/site/site.controller.ts
//
//   GET /site    maintenance, registrations and the announcement, for everyone.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { getPublicSiteSettings } from "./site.service.ts";

export const getSiteSettingsController = async (req: Request, res: Response): Promise<void> => {
  let settings;
  try {
    settings = await getPublicSiteSettings();
  } catch (err) {
    process.stderr.write(
      `[SITE_SETTINGS_GET] Answering GET /site failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Please try again." },
    });
    return;
  }
  res.status(200).json({ site: settings });
};
