// src/features/auth/auth.schema.ts
//
// Request body shapes. strictObject rejects unknown keys, so nobody can sneak in
// "role": "developer_super_admin" or "emailVerified": true.
import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./auth.types.ts";

// Emails are trimmed and lowercased before the format check, and stored that way.
const emailField = z
  .string({ error: "Please enter your email." })
  .trim()
  .toLowerCase()
  .max(254, { error: "That email is too long." })
  .pipe(z.email({ error: "Please enter a valid email address." }));

// NIST 800-63B:
// - Any character is allowed: spaces, emoji, any script. No "must contain a symbol".
// - Normalised with NFKC first, so the same password typed on a phone, a Mac or a
//   Japanese keyboard ("Ａ" vs "A") becomes the same bytes before hashing. Login applies
//   the same normalisation, otherwise the hash would never match.
// - Length counted in code points (an emoji is 1, not 2), 8 to 128. The upper bound
//   stops someone sending a huge "password" to make argon2 burn CPU.
// - Breached passwords are refused in the controller (Have I Been Pwned range API).
const passwordField = z
  .string({ error: "Please enter a password." })
  .overwrite((value) => value.normalize("NFKC"))
  .refine((value) => Array.from(value).length >= PASSWORD_MIN_LENGTH, {
    error: `Your password needs at least ${PASSWORD_MIN_LENGTH} characters.`,
  })
  .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
    error: `Your password can have at most ${PASSWORD_MAX_LENGTH} characters.`,
  })
  .refine((value) => value.trim() !== "", {
    error: "Your password can't be only spaces.",
  });

const turnstileTokenField = z
  .string()
  .trim()
  .min(1, { error: "Please complete the verification check." })
  .max(2048, { error: "Verification token is invalid." })
  .optional();

export const registerSchema = z
  .strictObject({
    email: emailField,
    password: passwordField,
    confirmPassword: z
      .string({ error: "Please repeat your password." })
      .overwrite((value) => value.normalize("NFKC")),
    turnstileToken: turnstileTokenField,
  })
  .refine((body) => body.password === body.confirmPassword, {
    error: "The passwords don't match.",
    path: ["confirmPassword"],
  });

export const loginSchema = z.strictObject({
  // Email or username. Usernames can't contain "@", so "@" means email.
  identifier: z
    .string({ error: "Please enter your email or username." })
    .trim()
    .min(1, { error: "Please enter your email or username." })
    .max(254, { error: "That email or username is too long." }),
  // Not passwordField: an old password shorter than today's rule must still log in.
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => value.length >= 1, {
      error: "Please enter your password.",
    })
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Incorrect email/username or password.",
    }),
});

export const verifyEmailSchema = z.strictObject({
  code: z
    .string({ error: "Please enter the 6-digit code." })
    .trim()
    .regex(/^\d{6}$/, { error: "The code is 6 digits." }),
});

export const forgotPasswordSchema = z.strictObject({
  email: emailField,
  turnstileToken: turnstileTokenField,
});

export const resetPasswordSchema = z
  .strictObject({
    // 32 random bytes in base64url = 43 characters.
    token: z
      .string({ error: "This reset link is invalid." })
      .regex(/^[A-Za-z0-9_-]{43}$/, { error: "This reset link is invalid." }),
    password: passwordField,
    confirmPassword: z
      .string({ error: "Please repeat your password." })
      .overwrite((value) => value.normalize("NFKC")),
  })
  .refine((body) => body.password === body.confirmPassword, {
    error: "The passwords don't match.",
    path: ["confirmPassword"],
  });

export const changePasswordSchema = z
  .strictObject({
    // Required when the account already has a password; ignored for Google/GitHub
    // accounts setting their first password.
    currentPassword: z
      .string()
      .overwrite((value) => value.normalize("NFKC"))
      .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
        error: "Your current password isn't right.",
      })
      .optional(),
    newPassword: passwordField,
    confirmPassword: z
      .string({ error: "Please repeat your new password." })
      .overwrite((value) => value.normalize("NFKC")),
  })
  .refine((body) => body.newPassword === body.confirmPassword, {
    error: "The passwords don't match.",
    path: ["confirmPassword"],
  });

// Confirm deleting the account. The password is required when the account has one;
// Google/GitHub accounts without a password send nothing and must have logged in
// recently instead (checked in the service).
export const deleteAccountSchema = z.strictObject({
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});

// Keep an account that is scheduled for deletion. The token comes from a correct login
// (password, Google or GitHub) on that account: 32 random bytes in base64url.
export const restoreAccountSchema = z.strictObject({
  restoreToken: z
    .string({ error: "This link has expired. Please log in again." })
    .regex(/^[A-Za-z0-9_-]{43}$/, { error: "This link has expired. Please log in again." }),
});

export const oauthProviderParamSchema = z.strictObject({
  provider: z.enum(["google", "github"]),
});

export const oauthCallbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(256).optional(),
  error: z.string().max(256).optional(),
});

// POST /auth/email/change. The password confirms it is really the owner; Google/GitHub
// accounts without a password send nothing and must have logged in recently instead.
export const changeEmailSchema = z.strictObject({
  newEmail: emailField,
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});

// POST /auth/oauth/:provider/link. Same rule as changing the email: the password if
// the account has one, otherwise a recent login (nothing is sent).
export const linkProviderSchema = z.strictObject({
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});

// POST /auth/email/change/confirm
export const confirmEmailChangeSchema = z.strictObject({
  code: z
    .string({ error: "Please enter the 6-digit code." })
    .trim()
    .regex(/^\d{6}$/, { error: "The code is 6 digits." }),
});

// DELETE /auth/sessions/:sessionId. A session id is the refresh token family id.
export const sessionIdParamSchema = z.strictObject({
  sessionId: z.uuid(),
});
