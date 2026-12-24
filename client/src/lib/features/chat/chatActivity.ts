// src/lib/features/chat/chatActivity.ts
//
// The room's activity log: everything that happens in a room, for its moderators
// (all of them, read-only). Reports are separate; this is the record of what was done.

export const ACTIVITY_KINDS = [
  "JOIN",
  "LEAVE",
  "KICK",
  "BAN",
  "UNBAN",
  "TIMEOUT",
  "UNTIMEOUT",
  "PERMISSIONS",
  "MESSAGE_DELETED",
  "REPORT_HANDLED",
  "REPORT_DISMISSED",
  "SLOW_MODE",
  "ROOM_EDITED",
  "OWNERSHIP_TRANSFERRED",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** The filters moderators pick from. */
export const ACTIVITY_GROUPS = {
  PEOPLE: ["JOIN", "LEAVE"],
  MODERATION: ["KICK", "BAN", "UNBAN", "TIMEOUT", "UNTIMEOUT", "PERMISSIONS"],
  MESSAGES: ["MESSAGE_DELETED", "REPORT_HANDLED", "REPORT_DISMISSED"],
  SETTINGS: ["SLOW_MODE", "ROOM_EDITED", "OWNERSHIP_TRANSFERRED"],
} as const satisfies Record<string, readonly ActivityKind[]>;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS;

export const ACTIVITY_GROUP_LABELS: Record<ActivityGroup, string> = {
  PEOPLE: "People",
  MODERATION: "Moderation",
  MESSAGES: "Messages",
  SETTINGS: "Settings",
};

export const isActivityGroup = (value: unknown): value is ActivityGroup =>
  typeof value === "string" && value in ACTIVITY_GROUPS;

/**
 * How long entries are kept, so the log doesn't pile up: joins and leaves are many and
 * stop mattering quickly; moderation, messages and settings matter longer (someone
 * coming back after a ban). A daily cleanup removes older entries. Active bans and
 * timeouts don't depend on this: they live with the sanctions until they end.
 */
export const ACTIVITY_RETENTION_DAYS = { PEOPLE: 30, OTHER: 90 } as const;

export const activityRetentionDays = (kind: ActivityKind) =>
  (ACTIVITY_GROUPS.PEOPLE as readonly ActivityKind[]).includes(kind)
    ? ACTIVITY_RETENTION_DAYS.PEOPLE
    : ACTIVITY_RETENTION_DAYS.OTHER;

export interface ActivityUser {
  id: string;
  username: string;
}

export interface ChatActivityEntry {
  id: string;
  kind: ActivityKind;
  createdAt: string;
  /** Who did it (null for joins and leaves: the target did it themselves). */
  actor: ActivityUser | null;
  /** Who it was done to, or who joined/left. */
  target: ActivityUser | null;
  /** The moderator's reason, a timeout's length, the new permissions, the slow mode. */
  detail: string | null;
  /** A deleted message's text, kept for moderators so deletions can be checked. */
  messageText: string | null;
}

export interface GetRoomActivityRequest {
  roomId: string;
  q: string;
  group: ActivityGroup | null;
}

export interface GetRoomActivityResponse {
  status: string;
  data: ChatActivityEntry[];
  nextCursor: string | null;
}

/** Slow mode choices, in seconds (0 = off). */
export const SLOW_MODE_OPTIONS = [0, 5, 10, 30, 60, 300] as const;

export const formatSlowMode = (seconds: number) =>
  seconds <= 0 ? "Off" : seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;

/** "30s", "1m", "5m", "off" -> seconds; null when it isn't one of the choices. */
export const parseSlowMode = (text: string): number | null => {
  const value = text.trim().toLowerCase();
  if (value === "off" || value === "0") return 0;
  const match = /^(\d+)\s*(s|m)?$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[1]) * (match[2] === "m" ? 60 : 1);
  return (SLOW_MODE_OPTIONS as readonly number[]).includes(seconds) ? seconds : null;
};
