// src/features/admin/admin.settings.controller.ts
//
// Site settings (after requireAuth + requireAdmin + limitAdminWrites, see admin.routes.ts).
//
//   GET    /admin/settings     everything, with who changed it last and what you may change
//   PATCH  /admin/settings     { maintenanceEnabled?, maintenanceMessage?, registrationsOpen?,
//                                registrationsClosedMessage?, announcement? }
//                              Maintenance and registrations: super admins only.
//                              announcement: null takes it down; an object puts it up.
import type { Request, Response } from "express";
import { inspect } from "node:util";
import { z } from "zod";
import { updateSiteSettingsBodySchema } from "./admin.schema.ts";
import { getAdminSiteSettings, updateSiteSettings } from "./admin.settings.service.ts";
import { ANNOUNCEMENT_MAX_DAYS } from "../site/site.types.ts";
import type { SiteSettingsChanges, UpdateSiteSettingsResult } from "./admin.types.ts";

// ===========================================================================
// GET /admin/settings
// ===========================================================================
export const getSiteSettingsAdminController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  let settings;
  try {
    settings = await getAdminSiteSettings(authUser.role);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_SETTINGS_GET] Reading the site settings for admin ${authUser.userId} failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't load the settings. Please try again." },
    });
    return;
  }
  res.status(200).json({ settings: settings });
};

// ===========================================================================
// PATCH /admin/settings
// ===========================================================================
export const updateSiteSettingsController = async (req: Request, res: Response): Promise<void> => {
  const authUser = req.authUser;
  if (authUser === undefined) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Please log in to continue." } });
    return;
  }

  const parsed = updateSiteSettingsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Please check the highlighted fields.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
    });
    return;
  }
  const body = parsed.data;

  // --- The announcement, checked as a whole ---------------------------------------
  let announcement: SiteSettingsChanges["announcement"] = undefined;
  if (body.announcement === null) {
    announcement = null;
  } else if (body.announcement !== undefined) {
    let linkUrl: string | null = null;
    if (body.announcement.linkUrl !== undefined && body.announcement.linkUrl !== null && body.announcement.linkUrl !== "") {
      linkUrl = body.announcement.linkUrl;
    }
    let linkLabel: string | null = null;
    if (body.announcement.linkLabel !== undefined && body.announcement.linkLabel !== null && body.announcement.linkLabel !== "") {
      linkLabel = body.announcement.linkLabel;
    }
    if (linkUrl !== null && linkLabel === null) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { announcement: ["Please write the text of the link, e.g. \"Read more\"."] },
        },
      });
      return;
    }
    if (linkUrl === null && linkLabel !== null) {
      res.status(400).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Please check the highlighted fields.",
          fields: { announcement: ["Please add the link, or remove its text."] },
        },
      });
      return;
    }

    let endsAt: Date | null = null;
    if (body.announcement.endsAt !== undefined && body.announcement.endsAt !== null) {
      endsAt = new Date(body.announcement.endsAt);
      const nowMs = Date.now();
      if (endsAt.getTime() <= nowMs) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { announcement: ["The end date must be in the future."] },
          },
        });
        return;
      }
      if (endsAt.getTime() > nowMs + ANNOUNCEMENT_MAX_DAYS * 24 * 60 * 60 * 1000) {
        res.status(400).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "Please check the highlighted fields.",
            fields: { announcement: [`The end date can be at most ${ANNOUNCEMENT_MAX_DAYS} days away.`] },
          },
        });
        return;
      }
    }

    announcement = {
      message: body.announcement.message,
      tone: body.announcement.tone,
      linkUrl: linkUrl,
      linkLabel: linkLabel,
      endsAt: endsAt,
    };
  }

  const changes: SiteSettingsChanges = {
    maintenanceEnabled: body.maintenanceEnabled,
    maintenanceMessage: body.maintenanceMessage,
    registrationsOpen: body.registrationsOpen,
    registrationsClosedMessage: body.registrationsClosedMessage,
    announcement: announcement,
  };

  let result: UpdateSiteSettingsResult;
  try {
    result = await updateSiteSettings(authUser.userId, authUser.role, changes);
  } catch (err) {
    process.stderr.write(
      `[ADMIN_SETTINGS_UPDATE] Changing the site settings (admin ${authUser.userId}) failed (requestId=${req.requestId}): ${inspect(err, { depth: null })}\n`,
    );
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "We couldn't save the settings. Please try again." },
    });
    return;
  }

  if (result.outcome === "super_admin_required") {
    res.status(403).json({
      error: {
        code: "SUPER_ADMIN_REQUIRED",
        message: "Only a super admin can switch maintenance or registrations.",
      },
    });
    return;
  }
  res.status(200).json({ settings: result.settings, changed: result.changed });
};
