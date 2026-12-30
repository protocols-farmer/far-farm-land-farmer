// src/features/notifications/notifications.types.ts
//
// The bell: what happened to your posts, comments and account. Chat has its own unread
// counts and never uses the bell.

/** Activity: someone did something. People can turn each one off (in-app). */
export const ACTIVITY_NOTIFICATION_TYPES = [
  "NEW_FOLLOWER",
  "POST_LIKE",
  "POST_SAVE",
  "POST_COMMENT",
  "COMMENT_REPLY",
  "COMMENT_MENTION",
  "COMMENT_LIKE",
] as const;
export type ActivityNotificationType = (typeof ACTIVITY_NOTIFICATION_TYPES)[number];

/** Learn class & homework notices: delivered via notifyNotice, toggleable in Settings (ON by default). */
export const LEARN_NOTIFICATION_TYPES = [
  "LEARN_CLASS_INVITE",
  "LEARN_CLASS_JOIN_REQUEST",
  "LEARN_CLASS_REQUEST_APPROVED",
  "LEARN_CLASS_REQUEST_DECLINED",
  "LEARN_CLASS_MEMBER_JOINED",
  "LEARN_CLASS_INVITE_DECLINED",
  "LEARN_CLASS_MEMBER_LEFT",
  "LEARN_CLASS_MEMBER_KICKED",
  "LEARN_CLASS_MEMBER_BANNED",
  "LEARN_CLASS_MEMBER_UNBANNED",
  "LEARN_HOMEWORK_PUBLISHED",
  "LEARN_HOMEWORK_GRADED",
  "LEARN_HOMEWORK_APPEALED",
  "LEARN_HOMEWORK_APPEAL_RESOLVED",
] as const;
export type LearnNotificationType = (typeof LEARN_NOTIFICATION_TYPES)[number];

/** Moderation, staff decisions and Learn notices. Moderation/staff notices are always shown; Learn notices respect user toggles. */
export const NOTICE_NOTIFICATION_TYPES = [
  "CONTENT_REMOVED",
  "CONTENT_RESTORED",
  "OPPORTUNITY_APPROVED",
  "OPPORTUNITY_REJECTED",
  "ISSUE_REPORT_HANDLED",
  ...LEARN_NOTIFICATION_TYPES,
] as const;
export type NoticeNotificationType = (typeof NOTICE_NOTIFICATION_TYPES)[number];

export const PREFERENCE_NOTIFICATION_TYPES = [
  ...ACTIVITY_NOTIFICATION_TYPES,
  ...LEARN_NOTIFICATION_TYPES,
] as const;
export type PreferenceNotificationType = (typeof PREFERENCE_NOTIFICATION_TYPES)[number];

export type NotificationType = ActivityNotificationType | NoticeNotificationType;

export const NOTIFICATIONS_DEFAULT_PAGE_SIZE = 20;
export const NOTIFICATIONS_MAX_PAGE_SIZE = 50;
/** The people shown on a grouped notification ("Jonas, Mei and 3 others"). */
export const NOTIFICATION_ACTORS_SHOWN = 3;
/** Older ones are removed by the hourly cleanup. */
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTICE_TITLE_MAX_LENGTH = 200;
export const NOTICE_BODY_MAX_LENGTH = 1000;

export type NotificationActorView = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type NotificationView = {
  id: string;
  type: NotificationType;
  read: boolean;
  createdAt: string;
  /** The latest activity in the group. */
  updatedAt: string;
  /** Newest first, at most NOTIFICATION_ACTORS_SHOWN. */
  actors: NotificationActorView[];
  /** Everyone in the group (for "and 4 others"). */
  actorCount: number;
  post: { id: string; title: string } | null;
  comment: { id: string; excerpt: string } | null;
  opportunity: { id: string; title: string } | null;
  /** Moderation notices. */
  title: string | null;
  body: string | null;
  link: string | null;
};

export type NotificationPreferences = Record<PreferenceNotificationType, boolean>;
