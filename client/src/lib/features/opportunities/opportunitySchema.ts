// src/lib/features/opportunities/opportunitySchema.ts
//
// The opportunity form's rules: the same limits as the API
// (server/src/features/opportunities/opportunities.schema.ts), checked here first so
// the writer sees problems next to the field before anything is sent.
import { z } from "zod";
import {
  EMPLOYMENT_TYPES,
  OPPORTUNITY_LIMITS as L,
  SALARY_PERIODS,
  WORK_MODES,
  utcDateInDays,
} from "./opportunityQueries";

/** The text a reader sees in rich text HTML (the API measures that, not the HTML). */
export const visibleTextLength = (html: string): number => {
  if (html === "") return 0;
  if (typeof DOMParser === "undefined") return html.replace(/<[^>]*>/g, "").trim().length;
  const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  return text.trim().length;
};

const httpsLink = (label: string) =>
  z
    .string()
    .trim()
    .max(L.linkMax, `${label} can be at most ${L.linkMax.toLocaleString()} characters.`)
    .refine((value) => {
      if (value === "") return true;
      try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname.includes(".");
      } catch {
        return false;
      }
    }, `${label} must be a full link starting with https://`);

const listItems = (label: string) =>
  z
    .array(
      z
        .string()
        .trim()
        .min(L.listItemMin, `Each ${label} needs at least ${L.listItemMin} characters.`)
        .max(L.listItemMax, `Each ${label} can be at most ${L.listItemMax} characters.`),
    )
    .max(L.listItemsMax, `You can add up to ${L.listItemsMax} ${label}s.`);

/**
 * keptClosesAt: on edit, the date the opportunity already has. Keeping it is always
 * fine (it is not sent); only a new date must be from tomorrow to 90 days ahead.
 */
export const makeOpportunityFormSchema = (keptClosesAt: string | null = null) =>
  z
  .object({
    title: z
      .string()
      .trim()
      .min(L.titleMin, `The title needs at least ${L.titleMin} characters.`)
      .max(L.titleMax, `The title can be at most ${L.titleMax} characters.`),
    companyName: z
      .string()
      .trim()
      .min(L.companyNameMin, `The company name needs at least ${L.companyNameMin} characters.`)
      .max(L.companyNameMax, `The company name can be at most ${L.companyNameMax} characters.`),
    companyWebsite: httpsLink("The company website"),
    location: z
      .string()
      .trim()
      .min(L.locationMin, `The location needs at least ${L.locationMin} characters.`)
      .max(L.locationMax, `The location can be at most ${L.locationMax} characters.`),
    employmentType: z.enum(EMPLOYMENT_TYPES, { error: "Please choose the type of work." }),
    workMode: z.enum(WORK_MODES, { error: "Please choose on site, hybrid or remote." }),
    salaryMin: z.string().trim().regex(/^\d{0,10}$/, "Please enter a whole number."),
    salaryMax: z.string().trim().regex(/^\d{0,10}$/, "Please enter a whole number."),
    salaryCurrency: z.string().trim(),
    salaryPeriod: z.union([z.enum(SALARY_PERIODS), z.literal("")]),
    description: z.string().superRefine((html, ctx) => {
      const length = visibleTextLength(html);
      if (length < L.descriptionTextMin) {
        ctx.addIssue({
          code: "custom",
          message: `Please describe the opportunity in at least ${L.descriptionTextMin} characters.`,
        });
      } else if (length > L.descriptionTextMax) {
        ctx.addIssue({
          code: "custom",
          message: `The description can be at most ${L.descriptionTextMax.toLocaleString()} characters.`,
        });
      }
    }),
    responsibilities: listItems("responsibility"),
    qualifications: listItems("qualification"),
    applyUrl: httpsLink("The apply link"),
    applyEmail: z
      .string()
      .trim()
      .max(L.emailMax, "That email address is too long.")
      .refine((value) => value === "" || z.email().safeParse(value).success, "Please enter a valid email address."),
    tags: z
      .array(z.string())
      .max(L.tagsMax, `You can add up to ${L.tagsMax} tags.`),
    closesAt: z.iso.date({ error: "Please choose a closing date." }),
  })
  .superRefine((values, ctx) => {
    // This runs even when a field above failed, so every message shows at once.
    // A failed field may be missing, so read each value as text.
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    if (text(values.applyUrl) === "" && text(values.applyEmail) === "") {
      ctx.addIssue({
        code: "custom",
        path: ["applyUrl"],
        message: "Please add a link or an email address where people can apply.",
      });
    }

    // Pay is all or nothing: the lowest amount, the currency and the period.
    const anyPay =
      text(values.salaryMin) !== "" ||
      text(values.salaryMax) !== "" ||
      text(values.salaryCurrency) !== "" ||
      text(values.salaryPeriod) !== "";
    if (anyPay) {
      if (text(values.salaryMin) === "") {
        ctx.addIssue({ code: "custom", path: ["salaryMin"], message: "Please enter the lowest pay." });
      }
      if (!/^[A-Za-z]{3}$/.test(text(values.salaryCurrency))) {
        ctx.addIssue({
          code: "custom",
          path: ["salaryCurrency"],
          message: "Please use a 3-letter currency code, like USD or RWF.",
        });
      }
      if (text(values.salaryPeriod) === "") {
        ctx.addIssue({ code: "custom", path: ["salaryPeriod"], message: "Please choose how often it is paid." });
      }
      const min = Number(text(values.salaryMin));
      const max = Number(text(values.salaryMax));
      if (text(values.salaryMin) !== "" && min > L.salaryMax) {
        ctx.addIssue({ code: "custom", path: ["salaryMin"], message: "That amount is too large." });
      }
      if (text(values.salaryMax) !== "" && max > L.salaryMax) {
        ctx.addIssue({ code: "custom", path: ["salaryMax"], message: "That amount is too large." });
      } else if (text(values.salaryMax) !== "" && text(values.salaryMin) !== "" && max < min) {
        ctx.addIssue({
          code: "custom",
          path: ["salaryMax"],
          message: "The highest pay can't be lower than the lowest.",
        });
      }
    }

    // The API counts closing days in UTC: from tomorrow to 90 days ahead.
    if (text(values.closesAt) === keptClosesAt) return;
    if (text(values.closesAt) < utcDateInDays(1) || text(values.closesAt) > utcDateInDays(L.closesInMaxDays)) {
      ctx.addIssue({
        code: "custom",
        path: ["closesAt"],
        message: `Please choose a closing date between tomorrow and ${L.closesInMaxDays} days from now.`,
      });
    }
  }, { when: () => true });

export type OpportunityFormValues = z.infer<ReturnType<typeof makeOpportunityFormSchema>>;
