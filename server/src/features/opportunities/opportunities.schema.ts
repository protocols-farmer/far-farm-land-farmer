// src/features/opportunities/opportunities.schema.ts
//
// Input rules of the opportunities feature. The same limits are CHECK constraints in
// the database. Create and edit arrive as multipart/form-data, so every field is text:
// lists (tags, responsibilities, qualifications) are JSON arrays sent as text, pay is
// numbers sent as text, and "" means "none" (or, on edit, "clear it").
import { z } from "zod";
import {
  COMPANY_NAME_MAX_LENGTH,
  COMPANY_NAME_MIN_LENGTH,
  DESCRIPTION_HTML_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  EMPLOYMENT_TYPES,
  LINK_MAX_LENGTH,
  LIST_ITEM_MAX_LENGTH,
  LIST_ITEM_MIN_LENGTH,
  LIST_ITEMS_MAX_COUNT,
  LOCATION_MAX_LENGTH,
  LOCATION_MIN_LENGTH,
  OPPORTUNITY_LIST_DEFAULT_PAGE_SIZE,
  OPPORTUNITY_LIST_MAX_PAGE_SIZE,
  OPPORTUNITY_SCOPES,
  OPPORTUNITY_SORTS,
  OPPORTUNITY_TAGS_MAX_COUNT,
  REJECTION_REASON_MAX_LENGTH,
  REJECTION_REASON_MIN_LENGTH,
  REPORT_DETAILS_MAX_LENGTH,
  REPORT_LIST_DEFAULT_PAGE_SIZE,
  REPORT_LIST_MAX_PAGE_SIZE,
  REPORT_REASONS,
  REPORT_STATUSES,
  RESOLUTION_NOTE_MAX_LENGTH,
  SALARY_PERIODS,
  SEARCH_QUERY_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  TITLE_MIN_LENGTH,
  WORK_MODES,
} from "./opportunities.types.ts";

// :opportunityId and :reportId in the URL.
export const opportunityIdSchema = z.uuid();
export const reportIdSchema = z.uuid();

const titleSchema = z
  .string({ error: "Please enter a title." })
  .trim()
  .min(TITLE_MIN_LENGTH, { error: `The title must be at least ${TITLE_MIN_LENGTH} characters.` })
  .max(TITLE_MAX_LENGTH, { error: `The title can be at most ${TITLE_MAX_LENGTH} characters.` });

const companyNameSchema = z
  .string({ error: "Please enter the company or farm name." })
  .trim()
  .min(COMPANY_NAME_MIN_LENGTH, {
    error: `The company name must be at least ${COMPANY_NAME_MIN_LENGTH} characters.`,
  })
  .max(COMPANY_NAME_MAX_LENGTH, {
    error: `The company name can be at most ${COMPANY_NAME_MAX_LENGTH} characters.`,
  });

const locationSchema = z
  .string({ error: "Please enter a location." })
  .trim()
  .min(LOCATION_MIN_LENGTH, { error: `The location must be at least ${LOCATION_MIN_LENGTH} characters.` })
  .max(LOCATION_MAX_LENGTH, { error: `The location can be at most ${LOCATION_MAX_LENGTH} characters.` });

// "" = none. https only: these links are shown to people looking for work.
const httpsLinkSchema = z.union([
  z.literal(""),
  z
    .url({ protocol: /^https$/, error: "Please enter a full link starting with https://" })
    .max(LINK_MAX_LENGTH, { error: "That link is too long." }),
]);

const applyEmailSchema = z.union([
  z.literal(""),
  z
    .email({ error: "Please enter a valid email address." })
    .max(EMAIL_MAX_LENGTH, { error: "That email address is too long." }),
]);

const employmentTypeSchema = z.enum(EMPLOYMENT_TYPES, { error: "Please choose a valid type of work." });
const workModeSchema = z.enum(WORK_MODES, { error: "Please choose on site, hybrid or remote." });

// The raw HTML before sanitizing. Its text length is checked after sanitizing, in the
// controller.
const descriptionSchema = z
  .string({ error: "Please describe the opportunity." })
  .min(1, { error: "Please describe the opportunity." })
  .max(DESCRIPTION_HTML_MAX_LENGTH, { error: "The description is too long." });

// "YYYY-MM-DD": the opportunity closes at the end of that day (UTC). The range (from
// tomorrow, at most 90 days ahead) is checked in the controller.
const closesAtSchema = z.iso.date({ error: "Please choose a valid closing date." });

// Pay parts, as text. "" = not given. Whole numbers only.
const salaryAmountSchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .regex(/^\d{1,10}$/, { error: "Please enter a whole number." }),
]);
const salaryCurrencySchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, { error: "Please use a 3-letter currency code, like USD or RWF." }),
]);
const salaryPeriodSchema = z.union([
  z.literal(""),
  z.enum(SALARY_PERIODS, { error: "Please choose per hour, day, week, month or year." }),
]);

// A list field (JSON array as text). Parsed with JSON.parse in the controller, then
// checked with one of these.
export const listItemsSchema = z
  .array(
    z
      .string({ error: "Each item must be text." })
      .trim()
      .min(LIST_ITEM_MIN_LENGTH, { error: `Each item must be at least ${LIST_ITEM_MIN_LENGTH} characters.` })
      .max(LIST_ITEM_MAX_LENGTH, { error: `Each item can be at most ${LIST_ITEM_MAX_LENGTH} characters.` }),
    { error: "This must be a list." },
  )
  .max(LIST_ITEMS_MAX_COUNT, { error: `You can add up to ${LIST_ITEMS_MAX_COUNT} items.` });

export const opportunityTagListSchema = z
  .array(z.string({ error: "Each tag must be text." }), { error: "Tags must be a list." })
  .max(OPPORTUNITY_TAGS_MAX_COUNT, { error: `You can add up to ${OPPORTUNITY_TAGS_MAX_COUNT} tags.` });

// POST /opportunities multipart text fields.
export const createOpportunityFieldsSchema = z.strictObject({
  title: titleSchema,
  companyName: companyNameSchema,
  companyWebsite: httpsLinkSchema.optional(),
  location: locationSchema,
  employmentType: employmentTypeSchema,
  workMode: workModeSchema,
  salaryMin: salaryAmountSchema.optional(),
  salaryMax: salaryAmountSchema.optional(),
  salaryCurrency: salaryCurrencySchema.optional(),
  salaryPeriod: salaryPeriodSchema.optional(),
  description: descriptionSchema,
  responsibilities: z.string().optional(),
  qualifications: z.string().optional(),
  applyUrl: httpsLinkSchema.optional(),
  applyEmail: applyEmailSchema.optional(),
  tags: z.string().optional(),
  // Left out = 30 days from today.
  closesAt: closesAtSchema.optional(),
});

// PATCH /opportunities/:opportunityId multipart text fields. A missing field stays as it
// is; "" clears an optional one (website, apply link or email, pay). Pay is changed as a
// whole: send all of its fields, or salaryMin="" to remove it.
export const updateOpportunityFieldsSchema = z.strictObject({
  title: titleSchema.optional(),
  companyName: companyNameSchema.optional(),
  companyWebsite: httpsLinkSchema.optional(),
  location: locationSchema.optional(),
  employmentType: employmentTypeSchema.optional(),
  workMode: workModeSchema.optional(),
  salaryMin: salaryAmountSchema.optional(),
  salaryMax: salaryAmountSchema.optional(),
  salaryCurrency: salaryCurrencySchema.optional(),
  salaryPeriod: salaryPeriodSchema.optional(),
  description: descriptionSchema.optional(),
  responsibilities: z.string().optional(),
  qualifications: z.string().optional(),
  applyUrl: httpsLinkSchema.optional(),
  applyEmail: applyEmailSchema.optional(),
  tags: z.string().optional(),
  closesAt: closesAtSchema.optional(),
  // "true" removes the logo (a new "logo" file replaces it instead).
  removeLogo: z.enum(["true", "false"], { error: "removeLogo must be true or false." }).optional(),
});

// GET /opportunities query string.
export const opportunityListQuerySchema = z.strictObject({
  scope: z.enum(OPPORTUNITY_SCOPES, { error: "scope must be all, mine or review." }).default("all"),
  sort: z.enum(OPPORTUNITY_SORTS, { error: "sort must be newest or closing-soon." }).default("newest"),
  q: z
    .string()
    .trim()
    .max(SEARCH_QUERY_MAX_LENGTH, { error: "That search is too long." })
    .optional(),
  employmentType: employmentTypeSchema.optional(),
  workMode: workModeSchema.optional(),
  // Comma separated: ?tags=python,drones (opportunities with ANY of them).
  tags: z
    .string()
    .max(OPPORTUNITY_TAGS_MAX_COUNT * 26, { error: "Too many tags." })
    .optional(),
  cursor: z.string().max(1000, { error: "That page link isn't valid." }).optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(OPPORTUNITY_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${OPPORTUNITY_LIST_MAX_PAGE_SIZE}.` })
    .default(OPPORTUNITY_LIST_DEFAULT_PAGE_SIZE),
});

// The decoded list cursor (base64url JSON). Written by the server, but it comes back
// from the client, so it is checked like any other input.
export const opportunityListCursorSchema = z.strictObject({
  scope: z.enum(OPPORTUNITY_SCOPES),
  sort: z.enum(OPPORTUNITY_SORTS),
  sortDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.uuid(),
});

// POST /opportunities/:opportunityId/reject JSON body.
export const rejectOpportunitySchema = z.strictObject({
  reason: z
    .string({ error: "Please tell the poster why." })
    .trim()
    .min(REJECTION_REASON_MIN_LENGTH, {
      error: `Please write at least ${REJECTION_REASON_MIN_LENGTH} characters, so the poster knows what to fix.`,
    })
    .max(REJECTION_REASON_MAX_LENGTH, {
      error: `The reason can be at most ${REJECTION_REASON_MAX_LENGTH} characters.`,
    }),
});

// POST /opportunities/:opportunityId/reports JSON body.
export const reportOpportunitySchema = z.strictObject({
  reason: z.enum(REPORT_REASONS, { error: "Please choose what is wrong." }),
  details: z
    .string({ error: "The details must be text." })
    .trim()
    .max(REPORT_DETAILS_MAX_LENGTH, {
      error: `The details can be at most ${REPORT_DETAILS_MAX_LENGTH} characters.`,
    })
    .optional(),
});

// GET /opportunities/reports query string.
export const reportListQuerySchema = z.strictObject({
  status: z.enum(REPORT_STATUSES, { error: "status must be open, resolved or dismissed." }).default("open"),
  cursor: z.string().max(1000, { error: "That page link isn't valid." }).optional(),
  limit: z.coerce
    .number({ error: "limit must be a number." })
    .int({ error: "limit must be a whole number." })
    .min(1, { error: "limit must be at least 1." })
    .max(REPORT_LIST_MAX_PAGE_SIZE, { error: `limit can be at most ${REPORT_LIST_MAX_PAGE_SIZE}.` })
    .default(REPORT_LIST_DEFAULT_PAGE_SIZE),
});

export const reportListCursorSchema = z.strictObject({
  status: z.enum(REPORT_STATUSES),
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.uuid(),
});

// PATCH /opportunities/reports/:reportId JSON body.
export const resolveReportSchema = z.strictObject({
  status: z.enum(["resolved", "dismissed"], { error: "status must be resolved or dismissed." }),
  note: z
    .string({ error: "The note must be text." })
    .trim()
    .min(1, { error: "The note can't be empty." })
    .max(RESOLUTION_NOTE_MAX_LENGTH, {
      error: `The note can be at most ${RESOLUTION_NOTE_MAX_LENGTH} characters.`,
    })
    .optional(),
});
