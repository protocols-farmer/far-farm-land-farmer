// src/features/chat/chat.schema.ts
//
// Checks for chat requests (REST) and for what arrives over the live connection.
import { z } from "zod";
import {
  ACTIVITY_DEFAULT_PAGE_SIZE,
  ACTIVITY_GROUP_NAMES,
  ACTIVITY_MAX_PAGE_SIZE,
  ATTACHMENT_MAX_FILES,
  CHAT_ROOM_CATEGORIES,
  MEMBER_SEARCH_DEFAULT_PAGE_SIZE,
  MEMBER_SEARCH_MAX_PAGE_SIZE,
  MESSAGE_MAX_LENGTH,
  MESSAGES_DEFAULT_PAGE_SIZE,
  MESSAGES_MAX_PAGE_SIZE,
  MUTE_DURATIONS,
  PANEL_DEFAULT_PAGE_SIZE,
  PANEL_MAX_PAGE_SIZE,
  REPORT_NOTES_MAX_LENGTH,
  REPORT_REASON_MAX_LENGTH,
  REPORT_REASON_MIN_LENGTH,
  ROOM_DESCRIPTION_MAX_LENGTH,
  ROOM_NAME_MAX_LENGTH,
  ROOM_NAME_MIN_LENGTH,
  ROOMS_PAGE_SIZE,
  SEARCH_DEFAULT_PAGE_SIZE,
  SEARCH_MAX_LENGTH,
  SEARCH_MAX_PAGE_SIZE,
  SEARCH_MIN_LENGTH,
  SLOW_MODE_OPTIONS,
  WS_CLIENT_ACTIONS,
} from "./chat.types.ts";

export const chatIdSchema = z.uuid();

const pageNumber = z.coerce
  .number({ error: "page must be a number." })
  .int({ error: "page must be a whole number." })
  .min(1, { error: "page must be at least 1." })
  .max(10_000, { error: "page is too big." })
  .default(1);

const isSlowModeOption = (value: number): boolean => {
  for (const option of SLOW_MODE_OPTIONS) {
    if (option === value) {
      return true;
    }
  }
  return false;
};

// GET /chat/rooms
export const roomListQuerySchema = z.strictObject({
  scope: z.enum(["all", "joined"], { error: "scope is all or joined." }).default("all"),
  q: z.string().trim().max(50, { error: "Search for at most 50 characters." }).optional(),
  category: z.enum(CHAT_ROOM_CATEGORIES, { error: "That category doesn't exist." }).optional(),
  cursor: z.uuid({ error: "That page link isn't valid." }).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(ROOMS_PAGE_SIZE),
});

// POST /chat/rooms
export const createRoomBodySchema = z.strictObject({
  name: z
    .string({ error: "Give the room a name." })
    .trim()
    .min(ROOM_NAME_MIN_LENGTH, { error: `The name needs at least ${ROOM_NAME_MIN_LENGTH} characters.` })
    .max(ROOM_NAME_MAX_LENGTH, { error: `The name can be at most ${ROOM_NAME_MAX_LENGTH} characters.` })
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), { error: "The name can't contain control characters." }),
  description: z
    .string()
    .trim()
    .max(ROOM_DESCRIPTION_MAX_LENGTH, { error: `The description can be at most ${ROOM_DESCRIPTION_MAX_LENGTH} characters.` })
    .optional(),
  category: z.enum(CHAT_ROOM_CATEGORIES, { error: "Pick a category." }),
  slowModeDelay: z
    .number()
    .int()
    .refine(isSlowModeOption, { error: "Pick off, 5s, 10s, 30s, 1m or 5m." })
    .optional(),
  // Every room is public; the field is accepted for older forms.
  isPublic: z.literal(true).optional(),
});

// POST /chat/rooms/dm
export const directRoomBodySchema = z.strictObject({
  targetUserId: z.uuid({ error: "That person doesn't exist." }),
});

// PATCH /chat/rooms/:id : the owner edits the room.
export const editRoomBodySchema = z.strictObject({
  name: z
    .string({ error: "Give the room a name." })
    .trim()
    .min(ROOM_NAME_MIN_LENGTH, { error: `The name needs at least ${ROOM_NAME_MIN_LENGTH} characters.` })
    .max(ROOM_NAME_MAX_LENGTH, { error: `The name can be at most ${ROOM_NAME_MAX_LENGTH} characters.` })
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), { error: "The name can't contain control characters." }),
  description: z
    .string()
    .trim()
    .max(ROOM_DESCRIPTION_MAX_LENGTH, { error: `The description can be at most ${ROOM_DESCRIPTION_MAX_LENGTH} characters.` })
    .nullable()
    .optional(),
  category: z.enum(CHAT_ROOM_CATEGORIES, { error: "Pick a category." }),
});

// POST /chat/rooms/:id/transfer
export const transferRoomBodySchema = z.strictObject({
  userId: z.uuid({ error: "Pick a member." }),
});

// PUT /chat/rooms/:id/mute : null unmutes.
export const muteRoomBodySchema = z.strictObject({
  duration: z.enum(MUTE_DURATIONS, { error: "Pick 8 hours, 1 week or until you unmute." }).nullable(),
});

// POST /chat/rooms/:id/join
export const joinRoomBodySchema = z.strictObject({
  textColor: z
    .string()
    .regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/, { error: "Pick a colour." })
    .optional(),
});

// PATCH /chat/rooms/:id/slow-mode
export const slowModeBodySchema = z.strictObject({
  seconds: z
    .number({ error: "Pick off, 5s, 10s, 30s, 1m or 5m." })
    .int()
    .refine(isSlowModeOption, { error: "Pick off, 5s, 10s, 30s, 1m or 5m." }),
});

// GET /chat/rooms/:id/messages : history (before) or search (q + page).
export const messagesQuerySchema = z.strictObject({
  before: z.uuid({ error: "That page link isn't valid." }).optional(),
  q: z
    .string()
    .trim()
    .min(SEARCH_MIN_LENGTH, { error: `Search for at least ${SEARCH_MIN_LENGTH} characters.` })
    .max(SEARCH_MAX_LENGTH, { error: `Search for at most ${SEARCH_MAX_LENGTH} characters.` })
    .optional(),
  page: pageNumber,
  limit: z.coerce.number().int().min(1).max(MESSAGES_MAX_PAGE_SIZE).optional(),
});

export const MESSAGE_LIMITS = {
  history: MESSAGES_DEFAULT_PAGE_SIZE,
  searchDefault: SEARCH_DEFAULT_PAGE_SIZE,
  searchMax: SEARCH_MAX_PAGE_SIZE,
};

// PATCH /chat/rooms/:id/members/:userId/permissions
export const permissionsBodySchema = z.strictObject({
  permissions: z.array(z.enum(["TIMEOUT", "KICK", "BAN"], { error: "Unknown permission." })).max(3),
});

// GET /chat/rooms/:id/members/search
export const memberSearchQuerySchema = z.strictObject({
  q: z.string().trim().max(20).default(""),
  cursor: z
    .string()
    .regex(/^[a-z0-9_.]{1,20}$/, { error: "That page link isn't valid." })
    .optional(),
  limit: z.coerce.number().int().min(1).max(MEMBER_SEARCH_MAX_PAGE_SIZE).default(MEMBER_SEARCH_DEFAULT_PAGE_SIZE),
});

// GET /chat/rooms/:id/sanctions and /reports
export const panelPageQuerySchema = z.strictObject({
  page: pageNumber,
  limit: z.coerce.number().int().min(1).max(PANEL_MAX_PAGE_SIZE).default(PANEL_DEFAULT_PAGE_SIZE),
});

// POST /chat/rooms/:id/reports
export const reportBodySchema = z.strictObject({
  messageId: z.uuid({ error: "That message doesn't exist." }),
  // Sent by the website; the server uses the message's real author instead.
  offenderId: z.string().optional(),
  reason: z
    .string({ error: "Say what's wrong." })
    .trim()
    .min(REPORT_REASON_MIN_LENGTH, { error: `Write at least ${REPORT_REASON_MIN_LENGTH} characters.` })
    .max(REPORT_REASON_MAX_LENGTH, { error: `Write at most ${REPORT_REASON_MAX_LENGTH} characters.` }),
});

// PATCH /chat/rooms/:id/reports/:reportId/status
export const reportStatusBodySchema = z.strictObject({
  status: z.enum(["REVIEWED", "DISMISSED"], { error: "A report is marked handled or dismissed." }),
  adminNotes: z
    .string()
    .trim()
    .max(REPORT_NOTES_MAX_LENGTH, { error: `The note can be at most ${REPORT_NOTES_MAX_LENGTH} characters.` })
    .optional(),
});

// GET /chat/rooms/:id/activity
export const activityQuerySchema = z.strictObject({
  q: z.string().trim().max(20).default(""),
  group: z.enum(ACTIVITY_GROUP_NAMES, { error: "That filter doesn't exist." }).optional(),
  cursor: z.uuid({ error: "That page link isn't valid." }).optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_MAX_PAGE_SIZE).default(ACTIVITY_DEFAULT_PAGE_SIZE),
});

// POST /chat/polls/:id/vote
export const voteBodySchema = z.strictObject({
  optionIndex: z.number({ error: "Pick an option." }).int().min(0).max(9),
});

// --- Live connection ----------------------------------------------------------------

// Every frame: { action, roomId, payload }.
export const socketFrameSchema = z.object({
  action: z.enum(WS_CLIENT_ACTIONS),
  roomId: z.uuid(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const sendMessagePayloadSchema = z.object({
  content: z.string().max(MESSAGE_MAX_LENGTH * 2).default(""),
  replyToId: z.uuid().nullish(),
  // The website sends the uploaded files back; only their ids are used.
  attachments: z
    .array(z.object({ id: z.uuid() }).loose())
    .max(ATTACHMENT_MAX_FILES)
    .default([]),
});

// --- Calls ----------------------------------------------------------------------------

export const callInvitePayloadSchema = z.object({
  kind: z.enum(["audio", "video"]),
});

export const callIdPayloadSchema = z.object({
  callId: z.uuid(),
  // CALL_ACCEPT: the answering tab's own random id, echoed back so it knows it won.
  tabId: z.uuid().optional(),
});

// What the two browsers exchange through the server: the connection offer and answer
// (each with all its network routes, so two frames set a call up), and whether the
// microphone or camera is off (shown to the other person).
export const callSignalPayloadSchema = z.object({
  callId: z.uuid(),
  signal: z.discriminatedUnion("type", [
    z.object({ type: z.literal("offer"), sdp: z.string().min(1).max(48_000) }),
    z.object({ type: z.literal("answer"), sdp: z.string().min(1).max(48_000) }),
    z.object({ type: z.literal("media"), microphoneOff: z.boolean(), cameraOff: z.boolean() }),
  ]),
});

export const editMessagePayloadSchema = z.object({
  messageId: z.uuid(),
  newContent: z.string().max(MESSAGE_MAX_LENGTH * 2),
});

export const messageIdPayloadSchema = z.object({
  messageId: z.uuid(),
});

export const reactionPayloadSchema = z.object({
  messageId: z.uuid(),
  emoji: z.string().min(1).max(64),
});

export const slashCommandPayloadSchema = z.object({
  command: z.string().min(1).max(20),
  args: z.string().max(MESSAGE_MAX_LENGTH).default(""),
});

export const modActionPayloadSchema = z.object({
  targetUserId: z.uuid(),
  actionType: z.enum(["TIMEOUT", "UNTIMEOUT", "KICK", "BAN", "UNBAN"]).optional(),
  reason: z.string().max(1000).default(""),
  durationMinutes: z.number().int().optional(),
  duration: z.number().int().optional(),
});
