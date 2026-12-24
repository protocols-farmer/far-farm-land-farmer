// src/lib/features/site/siteSchema.ts
//
// The admin Settings forms: the same rules as the API
// (server/src/features/admin/admin.schema.ts, site settings).
import { z } from "zod";
import { ANNOUNCEMENT_TONES, SITE_LIMITS as L } from "./siteQueries";

// Banner texts are one line: no line breaks or control characters.
const ONE_LINE = /^[^\u0000-\u001F\u007F]*$/;

export const maintenanceFormSchema = z.object({
  enabled: z.boolean(),
  message: z
    .string()
    .trim()
    .max(L.maintenanceMessageMax, `The message can be at most ${L.maintenanceMessageMax} characters.`)
    .regex(ONE_LINE, "The message must be one line."),
});
export type MaintenanceFormValues = z.infer<typeof maintenanceFormSchema>;

export const registrationsFormSchema = z.object({
  open: z.boolean(),
  closedMessage: z
    .string()
    .trim()
    .max(L.registrationsClosedMessageMax, `The message can be at most ${L.registrationsClosedMessageMax} characters.`)
    .regex(ONE_LINE, "The message must be one line."),
});
export type RegistrationsFormValues = z.infer<typeof registrationsFormSchema>;

export const announcementFormSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, "Please write the announcement.")
      .max(L.announcementMessageMax, `The announcement can be at most ${L.announcementMessageMax} characters.`)
      .regex(ONE_LINE, "The announcement must be one line."),
    tone: z.enum(ANNOUNCEMENT_TONES, { error: "Please choose a style." }),
    linkUrl: z
      .string()
      .trim()
      .max(L.announcementLinkUrlMax, "That link is too long.")
      .refine((value) => value === "" || /^https:\/\/\S+$/.test(value), "Please enter a full link starting with https://"),
    linkLabel: z
      .string()
      .trim()
      .max(L.announcementLinkLabelMax, `The link text can be at most ${L.announcementLinkLabelMax} characters.`)
      .regex(ONE_LINE, "The link text must be one line."),
    /** A datetime-local value ("2026-12-24T18:00"), or "" for no end. */
    endsAt: z.string(),
  })
  .refine((values) => values.linkUrl === "" || values.linkLabel !== "", {
    message: 'Please write the text of the link, e.g. "Read more".',
    path: ["linkLabel"],
  })
  .refine((values) => values.linkLabel === "" || values.linkUrl !== "", {
    message: "Please add the link, or remove its text.",
    path: ["linkUrl"],
  })
  .refine((values) => values.endsAt === "" || new Date(values.endsAt).getTime() > Date.now(), {
    message: "The end must be in the future.",
    path: ["endsAt"],
  })
  .refine(
    (values) =>
      values.endsAt === "" ||
      new Date(values.endsAt).getTime() <= Date.now() + L.announcementMaxDays * 24 * 60 * 60 * 1000,
    { message: `The end can be at most ${L.announcementMaxDays} days away.`, path: ["endsAt"] },
  );
export type AnnouncementFormValues = z.infer<typeof announcementFormSchema>;
