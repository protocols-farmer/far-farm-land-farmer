// src/features/email/email.types.ts

export type EmailKind =
  | "verification_code"
  | "password_reset"
  | "welcome"
  | "account_deleted"
  | "email_change_code"
  | "email_change_requested"
  | "email_changed"
  | "provider_linked"
  | "account_suspended"
  | "account_banned"
  | "account_reinstated"
  | "content_removed"
  | "content_restored"
  | "appeal_received"
  | "appeal_approved"
  | "appeal_rejected"
  | "issue_report_handled"
  | "opportunity_approved"
  | "opportunity_rejected"
  | "update_announcement"
  | "update_test"
  | "opportunity_digest"
  | "activity_digest";

export type OutgoingEmail = {
  kind: EmailKind;
  to: string;
  subject: string;
  html: string;
  text: string;
  // Topic emails: List-Unsubscribe and List-Unsubscribe-Post (RFC 8058), so mail apps
  // show their own Unsubscribe button.
  headers?: Record<string, string>;
  // Topic emails: the outbox row id. Resend refuses a second email with the same key
  // (24 hours), so a retry after a crash never delivers twice.
  idempotencyKey?: string;
};

// ---------------------------------------------------------------------------
// Topics: the emails people choose to receive (Settings -> Email). Account and
// moderation emails are not topics: they are always sent.
// ---------------------------------------------------------------------------
export const EMAIL_TOPICS = [
  "news_and_offers",
  "platform_updates",
  "opportunity_digest",
  "activity_followers",
  "activity_post_likes",
  "activity_post_comments",
  "activity_post_saves",
  "activity_comment_replies",
  "activity_comment_likes",
  "activity_mentions",
  "activity_unread_messages",
] as const;
export type EmailTopic = (typeof EMAIL_TOPICS)[number];

// The choice of someone who never touched a topic. Announcements and offers are opt-in
// (off); news about what happens to the person's own posts and comments is on, with an
// unsubscribe link in every email.
export const EMAIL_TOPIC_DEFAULTS: Record<EmailTopic, boolean> = {
  news_and_offers: false,
  platform_updates: false,
  opportunity_digest: false,
  activity_followers: true,
  activity_post_likes: true,
  activity_post_comments: true,
  activity_post_saves: true,
  activity_comment_replies: true,
  activity_comment_likes: true,
  activity_mentions: true,
  activity_unread_messages: true,
};

// The activity topics, all in one daily email (the activity digest).
export const ACTIVITY_TOPICS: readonly EmailTopic[] = [
  "activity_followers",
  "activity_post_likes",
  "activity_post_comments",
  "activity_post_saves",
  "activity_comment_replies",
  "activity_comment_likes",
  "activity_mentions",
  "activity_unread_messages",
];

// What an outbox email is about, and what its unsubscribe link turns off. "activity"
// = every activity topic (one digest email covers them all).
export const OUTBOX_TOPICS = [
  "news_and_offers",
  "platform_updates",
  "opportunity_digest",
  "activity",
] as const;
export type OutboxTopic = (typeof OUTBOX_TOPICS)[number];

export const OUTBOX_TOPIC_LABELS: Record<OutboxTopic, string> = {
  news_and_offers: "News and offers",
  platform_updates: "Platform updates",
  opportunity_digest: "Opportunity alerts",
  activity: "Activity on your posts and comments",
};

export const EMAIL_TOPIC_CHANGED_VIA = [
  "settings",
  "unsubscribe_page",
  "one_click",
  "complaint",
  "migration",
] as const;
export type EmailTopicChangedVia = (typeof EMAIL_TOPIC_CHANGED_VIA)[number];

export type EmailTopicState = {
  subscribed: boolean;
  // When the person last changed it; null = never touched (the default applies).
  changedAt: string | null;
};

export type EmailPreferences = {
  emailVerified: boolean;
  topics: Record<EmailTopic, EmailTopicState>;
  opportunityFilters: {
    employmentTypes: string[];
    workModes: string[];
  };
};

// The most items listed in one digest email; the rest is "and N more".
export const DIGEST_MAX_ITEMS_PER_SECTION = 10;
// Outbox retries: wait attempts^2 minutes before the next try.
export const OUTBOX_RETRY_BASE_MINUTES = 1;
// A row still "sending" after this long belongs to a process that died: try again.
export const OUTBOX_STUCK_AFTER_MINUTES = 15;

// Outbox emails are written once for many people (one INSERT ... SELECT), so the parts
// that differ per person are placeholders the sender fills in at send time:
//   OUTBOX_UNSUBSCRIBE_URL     our unsubscribe page with this person's signed token
//   OUTBOX_DISPLAY_NAME_HTML   their display name, HTML-escaped
//   OUTBOX_DISPLAY_NAME_TEXT   their display name, as is (plain-text part)
export const OUTBOX_UNSUBSCRIBE_URL = "%%UNSUBSCRIBE_URL%%";
export const OUTBOX_DISPLAY_NAME_HTML = "%%DISPLAY_NAME_HTML%%";
export const OUTBOX_DISPLAY_NAME_TEXT = "%%DISPLAY_NAME_TEXT%%";
