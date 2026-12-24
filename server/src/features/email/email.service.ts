// src/features/email/email.service.ts
//
// Sends email. NODE_ENV picks how (see EMAIL_DRIVER in config/env.ts):
//   production  -> "resend": sends it through Resend
//   development -> "mailpit": hands it to Mailpit over SMTP; it shows up in the
//                  Mailpit inbox (http://localhost:8025) and is never delivered
//   test        -> "console": prints it to the terminal, nothing is sent
//
// This file: sendEmail (the one place that talks to the driver) and the account and
// moderation emails, which are always sent, straight away. Emails people choose
// (topics: announcements, digests) are written to the outbox and sent by
// email.outbox.ts; see email.topics.service.ts for preferences and unsubscribing.
import { Resend } from "resend";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { inspect } from "node:util";
import {
  CLIENT_URL,
  EMAIL_DRIVER,
  EMAIL_FROM,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  RESEND_API_KEY,
} from "../../config/env.ts";
import type { OutgoingEmail } from "./email.types.ts";

let resendClient: Resend | null = null;
if (EMAIL_DRIVER === "resend") {
  try {
    resendClient = new Resend(RESEND_API_KEY);
  } catch (err) {
    process.stderr.write(
      `[EMAIL_RESEND] Creating the Resend client at startup failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
}

// Mailpit takes plain SMTP on this computer: no TLS, no login.
let mailpitTransport: Transporter | null = null;
if (EMAIL_DRIVER === "mailpit") {
  try {
    mailpitTransport = nodemailer.createTransport({
      host: MAILPIT_SMTP_HOST,
      port: MAILPIT_SMTP_PORT,
      secure: false,
      ignoreTLS: true,
    });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_MAILPIT] Creating the Mailpit transport at startup failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
}

// Boot check in development: Mailpit must be running, or every email would fail.
export const verifyMailpit = async (): Promise<void> => {
  if (mailpitTransport === null) {
    return;
  }
  try {
    await mailpitTransport.verify();
  } catch (err) {
    process.stderr.write(
      `[EMAIL_MAILPIT] Mailpit is not answering on ${MAILPIT_SMTP_HOST}:${MAILPIT_SMTP_PORT}. Start it with "mailpit": ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  process.stdout.write(
    `[BOOT] Mailpit reachable on ${MAILPIT_SMTP_HOST}:${MAILPIT_SMTP_PORT}: emails land in its inbox (http://localhost:8025), nothing is sent.\n`,
  );
};

// The single place that hands an email to the driver. Throws if it could not be sent.
// Returns the provider's id for the email (Resend id, Mailpit message id; null for the
// console driver).
export const sendEmail = async (email: OutgoingEmail): Promise<string | null> => {
  if (EMAIL_DRIVER === "console") {
    process.stdout.write(
      `\n========== EMAIL (console driver, not sent) ==========\n` +
        `kind:    ${email.kind}\n` +
        `from:    ${EMAIL_FROM}\n` +
        `to:      ${email.to}\n` +
        `subject: ${email.subject}\n` +
        `headers: ${JSON.stringify(email.headers ?? {})}\n` +
        `------------------------------------------------------\n` +
        `${email.text}\n` +
        `======================================================\n\n`,
    );
    return null;
  }

  if (EMAIL_DRIVER === "mailpit") {
    if (mailpitTransport === null) {
      throw new Error("EMAIL_DRIVER is mailpit but the Mailpit transport was not created.");
    }
    let info;
    try {
      info = await mailpitTransport.sendMail({
        from: EMAIL_FROM,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: { "X-Email-Kind": email.kind, ...(email.headers ?? {}) },
      });
    } catch (err) {
      process.stderr.write(
        `[EMAIL_MAILPIT] Handing the ${email.kind} email for ${email.to} to Mailpit failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    process.stdout.write(
      `[EMAIL_MAILPIT] Caught ${email.kind} email in Mailpit (messageId=${info.messageId}).\n`,
    );
    return info.messageId;
  }

  if (resendClient === null) {
    throw new Error("EMAIL_DRIVER is resend but the Resend client was not created.");
  }

  let sendResult: Awaited<ReturnType<Resend["emails"]["send"]>>;
  try {
    sendResult = await resendClient.emails.send(
      {
        from: EMAIL_FROM,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: email.headers ?? {},
        tags: [{ name: "kind", value: email.kind }],
      },
      // Account emails have no key: each one is a new email.
      email.idempotencyKey === undefined ? {} : { idempotencyKey: email.idempotencyKey },
    );
  } catch (err) {
    process.stderr.write(
      `[EMAIL_RESEND] Network/SDK failure sending ${email.kind} email to ${email.to}: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The Resend SDK reports API errors in the result instead of throwing.
  if (sendResult.error !== null) {
    process.stderr.write(
      `[EMAIL_RESEND] Resend rejected ${email.kind} email to ${email.to}: ${inspect(sendResult.error, { depth: null })}\n`,
    );
    throw new Error(`Resend rejected the ${email.kind} email.`, {
      cause: sendResult.error,
    });
  }

  process.stdout.write(
    `[EMAIL_RESEND] Sent ${email.kind} email (resendId=${sendResult.data?.id}).\n`,
  );
  return sendResult.data?.id ?? null;
};

export const sendVerificationCodeEmail = async (
  to: string,
  code: string,
  expiresInMinutes: number,
): Promise<void> => {
  const subject = `${code} is your Far Farm Land verification code`;

  const text =
    `Your Far Farm Land verification code is: ${code}\n\n` +
    `It expires in ${expiresInMinutes} minutes.\n\n` +
    `If you didn't create a Far Farm Land account, you can ignore this email.`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Verify your email</h2>` +
    `<p>Enter this code in Far Farm Land to verify your email address:</p>` +
    `<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:24px 0">${code}</p>` +
    `<p>It expires in ${expiresInMinutes} minutes.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't create a Far Farm Land account, you can ignore this email.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "verification_code", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_VERIFICATION] Sending the verification code email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendPasswordResetEmail = async (
  to: string,
  resetLink: string,
  expiresInMinutes: number,
): Promise<void> => {
  const subject = "Reset your Far Farm Land password";

  const text =
    `Someone (hopefully you) asked to reset the password of your Far Farm Land account.\n\n` +
    `Open this link to choose a new password:\n${resetLink}\n\n` +
    `The link works once and expires in ${expiresInMinutes} minutes.\n\n` +
    `If you didn't ask for this, ignore this email. Your password stays the same.`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Reset your password</h2>` +
    `<p>Someone (hopefully you) asked to reset the password of your Far Farm Land account.</p>` +
    `<p style="margin:24px 0"><a href="${resetLink}" style="background:#166534;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Choose a new password</a></p>` +
    `<p>The link works once and expires in ${expiresInMinutes} minutes.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't ask for this, ignore this email. Your password stays the same.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "password_reset", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PASSWORD_RESET] Sending the password reset email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendWelcomeEmail = async (
  to: string,
  displayName: string,
): Promise<void> => {
  // displayName is chosen by the user, so it is escaped before going into HTML.
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  const subject = "Welcome to Far Farm Land";

  const text =
    `Hi ${displayName},\n\n` +
    `Your email is verified and your Far Farm Land account is ready.\n\n` +
    `Happy farming!\nThe Far Farm Land team`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Welcome to Far Farm Land</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Your email is verified and your Far Farm Land account is ready.</p>` +
    `<p>Happy farming!<br>The Far Farm Land team</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "welcome", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_WELCOME] Sending the welcome email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// Security notice sent when an account is scheduled for deletion, so the owner learns
// about it if it wasn't them, and knows how to keep it. Only sent to verified
// addresses: an unverified one may belong to someone else.
export const sendAccountDeletedEmail = async (
  to: string,
  displayName: string,
  deleteAfter: Date,
): Promise<void> => {
  // displayName is chosen by the user, so it is escaped before going into HTML.
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  const loginLink = `${CLIENT_URL}/login`;
  const contactLink = `${CLIENT_URL}/contact`;
  // Written out in English and UTC, e.g. "January 16, 2027": the same for everyone.
  const deleteDate = deleteAfter.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  const subject = "Your Far Farm Land account will be deleted";

  const text =
    `Hi ${displayName},\n\n` +
    `Your Far Farm Land account is scheduled to be deleted on ${deleteDate}. It is hidden ` +
    `from now on and you were logged out everywhere.\n\n` +
    `Changed your mind? Log in before then and choose "Keep my account": ${loginLink}\n\n` +
    `If you did this, there's nothing else to do. Thanks for being part of Far Farm Land.\n\n` +
    `If you didn't, someone had access to your account. Log in to keep it, change your password, and contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your account will be deleted</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Your Far Farm Land account is scheduled to be deleted on <strong>${deleteDate}</strong>. It is hidden from now on and you were logged out everywhere.</p>` +
    `<p>Changed your mind? <a href="${loginLink}">Log in</a> before then and choose &ldquo;Keep my account&rdquo;.</p>` +
    `<p>If you did this, there's nothing else to do. Thanks for being part of Far Farm Land.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't, someone had access to your account. Log in to keep it, change your password, and <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "account_deleted", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_ACCOUNT_DELETED] Sending the account deleted email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Change of email address
// ---------------------------------------------------------------------------

// The code goes to the NEW address: entering it proves the address is theirs.
export const sendEmailChangeCodeEmail = async (
  to: string,
  code: string,
  expiresInMinutes: number,
): Promise<void> => {
  const subject = `${code} is your code to change your Far Farm Land email`;

  const text =
    `Your code to use this address for your Far Farm Land account is: ${code}\n\n` +
    `It expires in ${expiresInMinutes} minutes.\n\n` +
    `If you didn't ask for this, you can ignore this email: nothing changes without the code.`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Confirm your new email</h2>` +
    `<p>Enter this code in Far Farm Land to use this address for your account:</p>` +
    `<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:24px 0">${code}</p>` +
    `<p>It expires in ${expiresInMinutes} minutes.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't ask for this, you can ignore this email: nothing changes without the code.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "email_change_code", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CHANGE_CODE] Sending the email change code to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// A heads-up to the CURRENT address when someone asks to move the account elsewhere.
// The new address is partly hidden (j***@example.com) in case this mailbox is not
// private.
export const sendEmailChangeRequestedEmail = async (
  to: string,
  maskedNewEmail: string,
): Promise<void> => {
  const contactLink = `${CLIENT_URL}/contact`;
  const subject = "Someone asked to change your Far Farm Land email";

  const text =
    `Someone asked to change the email of your Far Farm Land account to ${maskedNewEmail}.\n\n` +
    `If it was you, enter the code we sent to the new address. Nothing changes until then.\n\n` +
    `If it wasn't you, change your password now and contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Email change requested</h2>` +
    `<p>Someone asked to change the email of your Far Farm Land account to <strong>${maskedNewEmail}</strong>.</p>` +
    `<p>If it was you, enter the code we sent to the new address. Nothing changes until then.</p>` +
    `<p style="color:#6b7280;font-size:13px">If it wasn't you, change your password now and <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "email_change_requested", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CHANGE_REQUESTED] Sending the email change notice to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// Sent to the OLD address once the change is done.
export const sendEmailChangedEmail = async (
  to: string,
  maskedNewEmail: string,
): Promise<void> => {
  const contactLink = `${CLIENT_URL}/contact`;
  const subject = "Your Far Farm Land email was changed";

  const text =
    `The email of your Far Farm Land account was changed to ${maskedNewEmail}. ` +
    `We won't send account emails to this address any more.\n\n` +
    `If you didn't do this, someone had access to your account. Please contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your email was changed</h2>` +
    `<p>The email of your Far Farm Land account was changed to <strong>${maskedNewEmail}</strong>. We won't send account emails to this address any more.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't do this, someone had access to your account. Please <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "email_changed", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CHANGED] Sending the email changed notice to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Connected accounts
// ---------------------------------------------------------------------------

export const sendProviderLinkedEmail = async (
  to: string,
  providerName: string,
): Promise<void> => {
  const contactLink = `${CLIENT_URL}/contact`;
  const settingsLink = `${CLIENT_URL}/settings`;
  const subject = `${providerName} was connected to your Far Farm Land account`;

  const text =
    `A ${providerName} account was connected to your Far Farm Land account. You can now log in with it.\n\n` +
    `If you didn't do this, disconnect it in your settings (${settingsLink}), change your password and contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">${providerName} connected</h2>` +
    `<p>A ${providerName} account was connected to your Far Farm Land account. You can now log in with it.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you didn't do this, disconnect it in your <a href="${settingsLink}">settings</a>, change your password and <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "provider_linked", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_PROVIDER_LINKED] Sending the ${providerName} connected notice to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Moderation (admin actions). Only sent to verified addresses: an unverified one may
// belong to someone else. The reason is written by an admin and the title by the
// member, so both are escaped before going into HTML.
// ---------------------------------------------------------------------------

export const sendAccountSuspendedEmail = async (
  to: string,
  displayName: string,
  reason: string,
  endsAt: Date,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeReason = reason
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const contactLink = `${CLIENT_URL}/contact`;
  // Written out in English and UTC, e.g. "January 16, 2027 at 14:00 UTC".
  const endDate =
    endsAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) +
    " at " +
    endsAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) +
    " UTC";

  const subject = "Your Far Farm Land account is suspended";

  const text =
    `Hi ${displayName},\n\n` +
    `Your Far Farm Land account is suspended until ${endDate}. Until then you can't log in, ` +
    `and what you published is hidden.\n\n` +
    `Reason: ${reason}\n\n` +
    `Everything comes back on its own when the suspension ends. If you think this is a mistake, contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your account is suspended</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Your Far Farm Land account is suspended until <strong>${endDate}</strong>. Until then you can't log in, and what you published is hidden.</p>` +
    `<p><strong>Reason:</strong> ${safeReason}</p>` +
    `<p>Everything comes back on its own when the suspension ends.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you think this is a mistake, <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "account_suspended", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_ACCOUNT_SUSPENDED] Sending the suspension email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendAccountBannedEmail = async (
  to: string,
  displayName: string,
  reason: string,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeReason = reason
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const contactLink = `${CLIENT_URL}/contact`;

  const subject = "Your Far Farm Land account is banned";

  const text =
    `Hi ${displayName},\n\n` +
    `Your Far Farm Land account is banned. You can't log in any more, and what you published is hidden.\n\n` +
    `Reason: ${reason}\n\n` +
    `If you think this is a mistake, contact us: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your account is banned</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Your Far Farm Land account is banned. You can't log in any more, and what you published is hidden.</p>` +
    `<p><strong>Reason:</strong> ${safeReason}</p>` +
    `<p style="color:#6b7280;font-size:13px">If you think this is a mistake, <a href="${contactLink}">contact us</a>.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "account_banned", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_ACCOUNT_BANNED] Sending the ban email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendAccountReinstatedEmail = async (
  to: string,
  displayName: string,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const loginLink = `${CLIENT_URL}/login`;

  const subject = "Your Far Farm Land account is active again";

  const text =
    `Hi ${displayName},\n\n` +
    `The suspension or ban on your Far Farm Land account was lifted. You can log in again, ` +
    `and what you published is visible again: ${loginLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your account is active again</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>The suspension or ban on your Far Farm Land account was lifted. You can <a href="${loginLink}">log in</a> again, and what you published is visible again.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "account_reinstated", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_ACCOUNT_REINSTATED] Sending the reinstated email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// kindLabel: "post", "comment", "opportunity" or "update". label: its title, or the
// start of a comment.
export const sendContentRemovedEmail = async (
  to: string,
  displayName: string,
  kindLabel: string,
  label: string,
  reason: string,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeLabel = label
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeReason = reason
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const contactLink = `${CLIENT_URL}/contact`;
  const termsLink = `${CLIENT_URL}/terms`;

  const subject = `Your ${kindLabel} on Far Farm Land was removed`;

  const text =
    `Hi ${displayName},\n\n` +
    `A moderator removed your ${kindLabel} "${label}". It is no longer visible to anyone.\n\n` +
    `Reason: ${reason}\n\n` +
    `Please read our terms: ${termsLink}\n` +
    `If you think this is a mistake, contact us within 30 days, while it can still be put back: ${contactLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your ${kindLabel} was removed</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>A moderator removed your ${kindLabel} &ldquo;${safeLabel}&rdquo;. It is no longer visible to anyone.</p>` +
    `<p><strong>Reason:</strong> ${safeReason}</p>` +
    `<p>Please read our <a href="${termsLink}">terms</a>.</p>` +
    `<p style="color:#6b7280;font-size:13px">If you think this is a mistake, <a href="${contactLink}">contact us</a> within 30 days, while it can still be put back.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "content_removed", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CONTENT_REMOVED] Sending the content removed email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendContentRestoredEmail = async (
  to: string,
  displayName: string,
  kindLabel: string,
  label: string,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeLabel = label
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  const subject = `Your ${kindLabel} on Far Farm Land is back`;

  const text =
    `Hi ${displayName},\n\n` +
    `A moderator put your ${kindLabel} "${label}" back. It is visible again, as before.`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your ${kindLabel} is back</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>A moderator put your ${kindLabel} &ldquo;${safeLabel}&rdquo; back. It is visible again, as before.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "content_restored", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_CONTENT_RESTORED] Sending the content restored email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Appeals against a suspension or a ban.
// ---------------------------------------------------------------------------

export const sendAppealReceivedEmail = async (to: string, displayName: string): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  const subject = "We received your appeal";

  const text =
    `Hi ${displayName},\n\n` +
    `We received your appeal. A moderator will read it ` +
    `and we'll email you the answer. You can also see it by trying to log in.`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">We received your appeal</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>A moderator will read it and we'll email you the answer. You can also see it by trying to log in.</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "appeal_received", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_APPEAL_RECEIVED] Sending the appeal received email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendAppealApprovedEmail = async (to: string, displayName: string, note: string): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeNote = note
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const loginLink = `${CLIENT_URL}/login`;

  const subject = "Your appeal was accepted";

  const text =
    `Hi ${displayName},\n\n` +
    `Your appeal was accepted and the suspension or ban on your Far Farm Land account is lifted. ` +
    `You can log in again, and what you published is visible again: ${loginLink}\n\n` +
    `Note from the moderator: ${note}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your appeal was accepted</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>The suspension or ban on your Far Farm Land account is lifted. You can <a href="${loginLink}">log in</a> again, and what you published is visible again.</p>` +
    `<p><strong>Note from the moderator:</strong> ${safeNote}</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "appeal_approved", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_APPEAL_APPROVED] Sending the appeal approved email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export const sendAppealRejectedEmail = async (
  to: string,
  displayName: string,
  note: string,
  endsAt: Date | null,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeNote = note
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  let stays = "The ban on your account stays in place.";
  if (endsAt !== null) {
    const endDate =
      endsAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) +
      " at " +
      endsAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) +
      " UTC";
    stays = `The suspension stays in place until ${endDate}.`;
  }

  const subject = "Your appeal was not accepted";

  const text =
    `Hi ${displayName},\n\n` +
    `A moderator read your appeal and decided not to change the decision. ${stays}\n\n` +
    `Note from the moderator: ${note}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your appeal was not accepted</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>A moderator read your appeal and decided not to change the decision. ${stays}</p>` +
    `<p><strong>Note from the moderator:</strong> ${safeNote}</p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "appeal_rejected", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_APPEAL_REJECTED] Sending the appeal rejected email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// A member's bug or security report was marked fixed or dismissed by an admin. The
// admin's reply is included when there is one; internal notes never are.
export const sendIssueReportHandledEmail = async (
  to: string,
  displayName: string,
  reportTitle: string,
  status: "fixed" | "dismissed",
  reply: string | null,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeTitle = reportTitle
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  let safeReply = "";
  if (reply !== null) {
    safeReply = reply
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }
  const reportsLink = `${CLIENT_URL}/report-issue`;

  let subject = "Your report was fixed";
  let headline = "Fixed, thank you!";
  let sentence = "The problem you reported is fixed. Thank you for helping make Far Farm Land better.";
  if (status === "dismissed") {
    subject = "Your report was reviewed";
    headline = "We looked into your report";
    sentence = "We looked into the problem you reported and won't be making a change for it. Thank you for taking the time to tell us.";
  }

  let text = `Hi ${displayName},\n\n` + `Your report "${reportTitle}": ${sentence}\n\n`;
  if (reply !== null) {
    text = text + `Reply from the team: ${reply}\n\n`;
  }
  text = text + `Your reports: ${reportsLink}`;

  let html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">${headline}</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Your report <strong>${safeTitle}</strong>: ${sentence}</p>`;
  if (reply !== null) {
    html = html + `<p><strong>Reply from the team:</strong> ${safeReply}</p>`;
  }
  html = html + `<p><a href="${reportsLink}">See your reports</a></p>` + `</div>`;

  try {
    await sendEmail({ kind: "issue_report_handled", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_ISSUE_REPORT_HANDLED] Sending the issue report ${status} email to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Opportunity review (to the poster). Always sent, like the moderation emails: it is
// about their own submission. Only to verified addresses.
// ---------------------------------------------------------------------------

export const sendOpportunityApprovedEmail = async (
  to: string,
  displayName: string,
  title: string,
  opportunityId: string,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeTitle = title
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const opportunityLink = `${CLIENT_URL}/opportunities/${opportunityId}`;

  const subject = "Your opportunity is live on Far Farm Land";

  const text =
    `Hi ${displayName},\n\n` +
    `Good news: "${title}" was approved and is now public.\n\n` +
    `See it here: ${opportunityLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">Your opportunity is live</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>Good news: &ldquo;${safeTitle}&rdquo; was approved and is now public.</p>` +
    `<p><a href="${opportunityLink}" style="background:#166534;color:#ffffff;padding:10px 16px;text-decoration:none">See it</a></p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "opportunity_approved", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_OPPORTUNITY_APPROVED] Sending the approval email for opportunity ${opportunityId} to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

// wasPublished: it had been public and was taken down (rather than refused while pending).
export const sendOpportunityRejectedEmail = async (
  to: string,
  displayName: string,
  title: string,
  reason: string,
  opportunityId: string,
  wasPublished: boolean,
): Promise<void> => {
  const safeDisplayName = displayName
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeTitle = title
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const safeReason = reason
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const opportunityLink = `${CLIENT_URL}/opportunities/${opportunityId}`;

  let subject = "Your opportunity was not approved";
  let headline = "Your opportunity was not approved";
  let whatHappened = "was reviewed and not approved";
  if (wasPublished) {
    subject = "Your opportunity was taken down";
    headline = "Your opportunity was taken down";
    whatHappened = "was taken down by a reviewer and is no longer public";
  }

  const text =
    `Hi ${displayName},\n\n` +
    `"${title}" ${whatHappened}.\n\n` +
    `Reason: ${reason}\n\n` +
    `You can change it and send it again for review: ${opportunityLink}`;

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2937">` +
    `<h2 style="color:#166534;margin:0 0 16px">${headline}</h2>` +
    `<p>Hi ${safeDisplayName},</p>` +
    `<p>&ldquo;${safeTitle}&rdquo; ${whatHappened}.</p>` +
    `<p><strong>Reason:</strong> ${safeReason}</p>` +
    `<p>You can change it and send it again for review.</p>` +
    `<p><a href="${opportunityLink}" style="background:#166534;color:#ffffff;padding:10px 16px;text-decoration:none">Open it</a></p>` +
    `</div>`;

  try {
    await sendEmail({ kind: "opportunity_rejected", to, subject, html, text });
  } catch (err) {
    process.stderr.write(
      `[EMAIL_OPPORTUNITY_REJECTED] Sending the rejection email for opportunity ${opportunityId} to ${to} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};
