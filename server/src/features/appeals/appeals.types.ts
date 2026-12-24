// src/features/appeals/appeals.types.ts
//
// A suspended or banned member can't log in, so they appeal with a one-time code: the
// login (password, Google/GitHub, or "keep my account") answers ACCOUNT_BANNED with an
// appealToken. With it they can read the state of their appeal and send one appeal per
// suspension or ban. Admins decide in /admin/appeals.

// How long the code from the login works. Reading the status doesn't use it up;
// sending the appeal does.
export const APPEAL_TOKEN_TTL_SECONDS = 1800;

export const APPEAL_MESSAGE_MIN_LENGTH = 20;
export const APPEAL_MESSAGE_MAX_LENGTH = 2000;

export type AppealStatusView = {
  // false when the account isn't suspended or banned (any more): log in normally.
  sanctioned: boolean;
  sanction: {
    kind: "suspension" | "ban";
    reason: string;
    endsAt: string | null;
    createdAt: string;
  } | null;
  appeal: {
    status: "pending" | "approved" | "rejected" | "closed";
    message: string;
    createdAt: string;
    decidedAt: string | null;
    decisionNote: string | null;
  } | null;
  // true when there is a sanction and no appeal against it yet.
  canAppeal: boolean;
};

export type AppealStatusResult =
  | { outcome: "done"; status: AppealStatusView }
  | { outcome: "invalid_token" };

export type SubmitAppealResult =
  | { outcome: "submitted"; status: AppealStatusView }
  | { outcome: "invalid_token" }
  | { outcome: "not_sanctioned" }
  | { outcome: "already_appealed" };
