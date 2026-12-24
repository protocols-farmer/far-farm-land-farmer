// src/lib/features/profile/profileSchema.ts
//
// Copy of server/src/features/profile/profile.schema.ts and the limits in
// server/src/features/auth/auth.types.ts: same rules, same messages. Change both
// together. The server checks everything again; these give instant feedback.
import { z } from "zod";

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const DISPLAY_NAME_MAX_GRAPHEMES = 50;
export const BIO_MAX_GRAPHEMES = 160;
export const DISPLAY_NAME_MAX_CODE_POINTS = 200;
export const BIO_MAX_CODE_POINTS = 1000;
export const TITLE_MAX_GRAPHEMES = 100;
export const TITLE_MAX_CODE_POINTS = 400;
export const LOCATION_MAX_GRAPHEMES = 100;
export const LOCATION_MAX_CODE_POINTS = 400;
export const URL_MAX_LENGTH = 2048;
export const FORBIDDEN_INVISIBLE_CHARACTERS =
  /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u034F\u115F\u1160\u3164\uFFA0\u2800]/u;
export const RESERVED_USERNAMES = [
  "about",
  "account",
  "accounts",
  "admin",
  "administrator",
  "api",
  "assets",
  "auth",
  "blog",
  "cdn",
  "contact",
  "dashboard",
  "docs",
  "explore",
  "farm",
  "farms",
  "feed",
  "help",
  "home",
  "images",
  "login",
  "logout",
  "mail",
  "me",
  "messages",
  "moderator",
  "notifications",
  "null",
  "oauth",
  "official",
  "openfarmland",
  "privacy",
  "profile",
  "register",
  "root",
  "search",
  "security",
  "settings",
  "signup",
  "staff",
  "static",
  "status",
  "support",
  "system",
  "terms",
  "undefined",
  "www",
];
export const RESERVED_USERNAME_FRAGMENT = "farfarmland";

// Counts what a person sees as one character: a flag or a family emoji is 1.
const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

// Username: 3-20, lowercase a-z 0-9 _ . ; at least one letter; no dot at the start or
// end; no ".."; not reserved (compared with dots and underscores removed, so
// "a.d.m.i.n" and "admin_" are caught; anything containing "farfarmland" too).
export const usernameField = z
  .string({ error: "Please choose a username." })
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN_LENGTH, {
    error: `Your username needs at least ${USERNAME_MIN_LENGTH} characters.`,
  })
  .max(USERNAME_MAX_LENGTH, {
    error: `Your username can have at most ${USERNAME_MAX_LENGTH} characters.`,
  })
  .regex(/^[a-z0-9._]+$/, {
    error: "Usernames can only use letters, numbers, dots (.) and underscores (_).",
  })
  .regex(/[a-z]/, { error: "Your username needs at least one letter." })
  .refine((value) => !value.startsWith(".") && !value.endsWith("."), {
    error: "Your username can't start or end with a dot.",
  })
  .refine((value) => !value.includes(".."), {
    error: "Your username can't have two dots in a row.",
  })
  .refine(
    (value) => {
      const squashed = value.replaceAll(".", "").replaceAll("_", "");
      if (RESERVED_USERNAMES.includes(squashed)) {
        return false;
      }
      if (squashed.includes(RESERVED_USERNAME_FRAGMENT)) {
        return false;
      }
      return true;
    },
    { error: "That username isn't available. Please choose another one." },
  );

// Display name: 1-50 visible characters; spaces, emoji and any script allowed;
// trimmed; runs of whitespace (including line breaks) become one space; no invisible
// or text-direction tricks; must contain at least one letter, number or symbol/emoji.
export const displayNameField = z
  .string({ error: "Please enter a display name." })
  .overwrite((value) => value.normalize("NFC").replace(/\s+/gu, " ").trim())
  .refine((value) => !FORBIDDEN_INVISIBLE_CHARACTERS.test(value), {
    error: "Your display name contains invisible characters. Please remove them.",
  })
  .refine((value) => !/\p{Cc}/u.test(value), {
    error: "Your display name contains characters that aren't allowed.",
  })
  .refine((value) => /[\p{L}\p{N}\p{S}]/u.test(value), {
    error: "Please enter a display name.",
  })
  .refine(
    (value) =>
      Array.from(graphemeSegmenter.segment(value)).length <=
      DISPLAY_NAME_MAX_GRAPHEMES,
    {
      error: `Your display name can have at most ${DISPLAY_NAME_MAX_GRAPHEMES} characters.`,
    },
  )
  .refine((value) => Array.from(value).length <= DISPLAY_NAME_MAX_CODE_POINTS, {
    error: "Your display name is too long.",
  });

// Bio: optional, 0-160 visible characters. Windows/Mac line breaks become \n, tabs
// become spaces, trimmed, 3+ line breaks in a row are capped to 2 (one empty line).
// No invisible characters, no control characters (C0 and C1) except \n. Empty means "no bio"
// and is stored as NULL.
export const bioField = z
  .string({ error: "Your bio must be text." })
  .overwrite((value) =>
    value
      .normalize("NFC")
      .replaceAll("\r\n", "\n")
      .replaceAll("\r", "\n")
      .replaceAll("\t", " ")
      // A "blank" line holding only spaces counts as blank, so "\n \n \n" can't
      // sneak past the cap.
      .replace(/\n(?:[^\S\n]*\n){2,}/g, "\n\n")
      .trim(),
  )
  .refine((value) => !FORBIDDEN_INVISIBLE_CHARACTERS.test(value), {
    error: "Your bio contains invisible characters. Please remove them.",
  })
  .refine((value) => !/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u.test(value), {
    error: "Your bio contains characters that aren't allowed.",
  })
  .refine(
    (value) =>
      Array.from(graphemeSegmenter.segment(value)).length <= BIO_MAX_GRAPHEMES,
    { error: `Your bio can have at most ${BIO_MAX_GRAPHEMES} characters.` },
  )
  .refine((value) => Array.from(value).length <= BIO_MAX_CODE_POINTS, {
    error: "Your bio is too long.",
  });

// Title: optional, 0-100 visible characters, one line. Same cleaning as display name:
// runs of whitespace become one space, trimmed, no invisible or control characters.
// Empty means "no title" and is stored as NULL.
export const titleField = z
  .string({ error: "Your title must be text." })
  .overwrite((value) => value.normalize("NFC").replace(/\s+/gu, " ").trim())
  .refine((value) => !FORBIDDEN_INVISIBLE_CHARACTERS.test(value), {
    error: "Your title contains invisible characters. Please remove them.",
  })
  .refine((value) => !/\p{Cc}/u.test(value), {
    error: "Your title contains characters that aren't allowed.",
  })
  .refine(
    (value) =>
      Array.from(graphemeSegmenter.segment(value)).length <= TITLE_MAX_GRAPHEMES,
    { error: `Your title can have at most ${TITLE_MAX_GRAPHEMES} characters.` },
  )
  .refine((value) => Array.from(value).length <= TITLE_MAX_CODE_POINTS, {
    error: "Your title is too long.",
  });

// Location: same rules as title.
export const locationField = z
  .string({ error: "Your location must be text." })
  .overwrite((value) => value.normalize("NFC").replace(/\s+/gu, " ").trim())
  .refine((value) => !FORBIDDEN_INVISIBLE_CHARACTERS.test(value), {
    error: "Your location contains invisible characters. Please remove them.",
  })
  .refine((value) => !/\p{Cc}/u.test(value), {
    error: "Your location contains characters that aren't allowed.",
  })
  .refine(
    (value) =>
      Array.from(graphemeSegmenter.segment(value)).length <= LOCATION_MAX_GRAPHEMES,
    { error: `Your location can have at most ${LOCATION_MAX_GRAPHEMES} characters.` },
  )
  .refine((value) => Array.from(value).length <= LOCATION_MAX_CODE_POINTS, {
    error: "Your location is too long.",
  });

// Links. Every link must be a full https:// URL: http:, javascript:, data: and every
// other scheme are refused, so a profile link can never run code or downgrade to
// plain http. A username or password inside the URL is refused too (phishing trick:
// https://github.com@evil.example). URL.canParse never throws, and new URL() is only
// called after it said yes. Empty means "no link" and is stored as NULL.
//
// GitHub: https://github.com/<username>, www. accepted. Stored as
// https://github.com/<username>. GitHub usernames are 1-39 letters, digits or single
// hyphens, with no hyphen at either end.
export const githubUrlField = z
  .string({ error: "Your GitHub link must be text." })
  .trim()
  .superRefine((value, ctx) => {
    if (value === "") {
      return;
    }
    if (value.length > URL_MAX_LENGTH) {
      ctx.addIssue({ code: "custom", message: "That link is too long." });
      return;
    }
    if (/\p{Cc}/u.test(value) || /\s/u.test(value)) {
      ctx.addIssue({ code: "custom", message: "Links can't contain spaces or hidden characters." });
      return;
    }
    if (!URL.canParse(value)) {
      ctx.addIssue({ code: "custom", message: "Please enter the full link, starting with https://." });
      return;
    }
    const url = new URL(value);
    if (url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Links must start with https://." });
      return;
    }
    if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "Links can't contain a username or password." });
      return;
    }
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") {
      ctx.addIssue({ code: "custom", message: "Please link to your GitHub profile, like https://github.com/your-name." });
      return;
    }
    let path = url.pathname;
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    if (
      url.search !== "" ||
      url.hash !== "" ||
      !/^\/[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(path)
    ) {
      ctx.addIssue({ code: "custom", message: "Please link to your GitHub profile, like https://github.com/your-name." });
      return;
    }
  })
  .transform((value) => {
    if (value === "") {
      return "";
    }
    let path = new URL(value).pathname;
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    return `https://github.com${path}`;
  });

// X: https://x.com/<handle> or the old twitter.com, with www. or mobile. accepted.
// Stored as https://x.com/<handle>. Handles are 1-15 letters, digits or underscores.
const X_HOSTS = [
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
];
export const xUrlField = z
  .string({ error: "Your X link must be text." })
  .trim()
  .superRefine((value, ctx) => {
    if (value === "") {
      return;
    }
    if (value.length > URL_MAX_LENGTH) {
      ctx.addIssue({ code: "custom", message: "That link is too long." });
      return;
    }
    if (/\p{Cc}/u.test(value) || /\s/u.test(value)) {
      ctx.addIssue({ code: "custom", message: "Links can't contain spaces or hidden characters." });
      return;
    }
    if (!URL.canParse(value)) {
      ctx.addIssue({ code: "custom", message: "Please enter the full link, starting with https://." });
      return;
    }
    const url = new URL(value);
    if (url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Links must start with https://." });
      return;
    }
    if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "Links can't contain a username or password." });
      return;
    }
    if (!X_HOSTS.includes(url.hostname)) {
      ctx.addIssue({ code: "custom", message: "Please link to your X profile, like https://x.com/your_name." });
      return;
    }
    let path = url.pathname;
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    if (url.search !== "" || url.hash !== "" || !/^\/[A-Za-z0-9_]{1,15}$/.test(path)) {
      ctx.addIssue({ code: "custom", message: "Please link to your X profile, like https://x.com/your_name." });
      return;
    }
  })
  .transform((value) => {
    if (value === "") {
      return "";
    }
    let path = new URL(value).pathname;
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    return `https://x.com${path}`;
  });

// Website: any https:// link to a real domain name (not localhost, not a bare IP).
// Stored in the normalised form the URL parser gives (lowercase host, punycode for
// international domains), which must still fit in URL_MAX_LENGTH.
export const websiteUrlField = z
  .string({ error: "Your website link must be text." })
  .trim()
  .superRefine((value, ctx) => {
    if (value === "") {
      return;
    }
    if (value.length > URL_MAX_LENGTH) {
      ctx.addIssue({ code: "custom", message: "That link is too long." });
      return;
    }
    if (/\p{Cc}/u.test(value) || /\s/u.test(value)) {
      ctx.addIssue({ code: "custom", message: "Links can't contain spaces or hidden characters." });
      return;
    }
    if (!URL.canParse(value)) {
      ctx.addIssue({ code: "custom", message: "Please enter the full link, starting with https://." });
      return;
    }
    const url = new URL(value);
    if (url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Links must start with https://." });
      return;
    }
    if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "Links can't contain a username or password." });
      return;
    }
    if (
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(
        url.hostname,
      )
    ) {
      ctx.addIssue({ code: "custom", message: "Please enter a link to a website, like https://example.com." });
      return;
    }
    if (url.href.length > URL_MAX_LENGTH) {
      ctx.addIssue({ code: "custom", message: "That link is too long." });
      return;
    }
  })
  .transform((value) => {
    if (value === "") {
      return "";
    }
    return new URL(value).href;
  });

// The edit form always holds every field as text; an empty optional field means
// "remove it". Only the fields that changed are sent to PATCH /profile.
export const editProfileSchema = z.object({
  displayName: displayNameField,
  username: usernameField,
  bio: bioField,
  title: titleField,
  location: locationField,
  githubUrl: githubUrlField,
  xUrl: xUrlField,
  websiteUrl: websiteUrlField,
});
export type EditProfileFormInput = z.input<typeof editProfileSchema>;
export type EditProfileFormValues = z.output<typeof editProfileSchema>;

/** Visible characters, counted the way the server counts them. */
export const countGraphemes = (value: string): number =>
  Array.from(graphemeSegmenter.segment(value)).length;
