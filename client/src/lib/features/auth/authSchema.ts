// src/lib/features/auth/authSchema.ts
//
// Copies of server/src/features/auth/auth.schema.ts: same rules, same messages.
// Change both together. The server checks everything again; these only give instant
// feedback. Fields that exist only in the browser (acceptTerms) are marked as such and
// are never sent.
import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const emailField = z
  .string({ error: "Please enter your email." })
  .trim()
  .toLowerCase()
  .max(254, { error: "That email is too long." })
  .pipe(z.email({ error: "Please enter a valid email address." }));

// NIST 800-63B: any character allowed, NFKC-normalised, 8-128 code points, not only
// spaces. No "must contain a symbol" rules. Breached passwords are refused by the server.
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

export const registerSchema = z
  .object({
    email: emailField,
    password: passwordField,
    confirmPassword: z
      .string({ error: "Please repeat your password." })
      .overwrite((value) => value.normalize("NFKC")),
    // Browser only: the terms checkbox. Not part of the API body.
    acceptTerms: z.boolean().refine((value) => value === true, {
      error: "You must accept the Terms and Privacy Policy.",
    }),
  })
  .refine((body) => body.password === body.confirmPassword, {
    error: "The passwords don't match.",
    path: ["confirmPassword"],
  });
export type RegisterFormInput = z.input<typeof registerSchema>;
export type RegisterFormValues = z.output<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z
    .string({ error: "Please enter your email or username." })
    .trim()
    .min(1, { error: "Please enter your email or username." })
    .max(254, { error: "That email or username is too long." }),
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
export type LoginFormInput = z.input<typeof loginSchema>;
export type LoginFormValues = z.output<typeof loginSchema>;

export const verifyEmailSchema = z.object({
  code: z
    .string({ error: "Please enter the 6-digit code." })
    .trim()
    .regex(/^\d{6}$/, { error: "The code is 6 digits." }),
});
export type VerifyEmailFormInput = z.input<typeof verifyEmailSchema>;
export type VerifyEmailFormValues = z.output<typeof verifyEmailSchema>;

export const forgotPasswordSchema = z.object({
  email: emailField,
});
export type ForgotPasswordFormInput = z.input<typeof forgotPasswordSchema>;
export type ForgotPasswordFormValues = z.output<typeof forgotPasswordSchema>;

// 32 random bytes in base64url = 43 characters. The token comes from the link
// (#token=...), not from a form field.
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const resetPasswordSchema = z
  .object({
    password: passwordField,
    confirmPassword: z
      .string({ error: "Please repeat your password." })
      .overwrite((value) => value.normalize("NFKC")),
  })
  .refine((body) => body.password === body.confirmPassword, {
    error: "The passwords don't match.",
    path: ["confirmPassword"],
  });
export type ResetPasswordFormInput = z.input<typeof resetPasswordSchema>;
export type ResetPasswordFormValues = z.output<typeof resetPasswordSchema>;

export const changePasswordSchema = z
  .object({
    // Required when the account already has a password; Google/GitHub accounts setting
    // their first password leave it empty (the form hides it).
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
export type ChangePasswordFormInput = z.input<typeof changePasswordSchema>;
export type ChangePasswordFormValues = z.output<typeof changePasswordSchema>;

export const deleteAccountSchema = z.object({
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});
export type DeleteAccountFormInput = z.input<typeof deleteAccountSchema>;
export type DeleteAccountFormValues = z.output<typeof deleteAccountSchema>;

// POST /auth/email/change. The password is only asked for (and sent) when the
// account has one; Google/GitHub-only accounts need a recent login instead.
export const changeEmailSchema = z.object({
  newEmail: emailField,
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});
export type ChangeEmailFormInput = z.input<typeof changeEmailSchema>;
export type ChangeEmailFormValues = z.output<typeof changeEmailSchema>;

// POST /auth/email/change/confirm
export const confirmEmailChangeSchema = z.object({
  code: z
    .string({ error: "Please enter the 6-digit code." })
    .trim()
    .regex(/^\d{6}$/, { error: "The code is 6 digits." }),
});
export type ConfirmEmailChangeFormInput = z.input<typeof confirmEmailChangeSchema>;
export type ConfirmEmailChangeFormValues = z.output<typeof confirmEmailChangeSchema>;

// POST /auth/oauth/:provider/link. Like changing the email: the password when the
// account has one, a recent login otherwise.
export const linkProviderSchema = z.object({
  password: z
    .string({ error: "Please enter your password." })
    .overwrite((value) => value.normalize("NFKC"))
    .refine((value) => Array.from(value).length <= PASSWORD_MAX_LENGTH, {
      error: "Your password isn't right.",
    })
    .optional(),
});
export type LinkProviderFormInput = z.input<typeof linkProviderSchema>;
export type LinkProviderFormValues = z.output<typeof linkProviderSchema>;
