//src/lib/schemas/chat.schemas.ts
import { z } from "zod";
import { CHAT_ROOM_CATEGORIES } from "./chatCategories";

export const joinRoomSchema = z.object({
  textColor: z
    .string()
    .min(1, "Please select a color.")
    .regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/, "Invalid hex color code."),
});

export const updateRoleSchema = z.object({
  role: z.enum(["USER", "YELLOW_MOD", "RED_MOD"], {
    message: "Role must be USER, YELLOW_MOD, or RED_MOD.",
  }),
});

export const sendMessageSchema = z.object({
  content: z
    .string()
    .min(1, "Message cannot be empty")
    .max(2000, "Message exceeds 2000 characters"),
  mediaUrls: z.array(z.string().url("Invalid media URL")).max(5).optional(),
});

export const whisperSchema = z.object({
  recipientId: z.string().min(1, "Recipient is required"),
  content: z
    .string()
    .min(1, "Whisper cannot be empty")
    .max(2000, "Whisper exceeds 2000 characters"),
});

export const reactionSchema = z.object({
  messageId: z.string().min(1, "Message ID is required"),
  emoji: z
    .string()
    .min(1)
    .max(10, "Emoji alias too long")
    .regex(
      /^[\p{Emoji_Presentation}\p{Extended_Pictographic}\w]+$/u,
      "Invalid emoji format",
    ),
});

export const slashCommandSchema = z.object({
  command: z.enum(
    ["gif", "poll", "dice", "shrug", "level", "kick", "ban", "timeout"],
    {
      message: "Unknown slash command",
    },
  ),
  args: z.string().optional(),
});

export const modActionSchema = z.object({
  targetUserId: z.string().min(1, "Target user is required"),
  actionType: z.enum(["KICK", "TIMEOUT", "BAN", "UNBAN", "UNTIMEOUT"], {
    message:
      "Invalid action type. Must be KICK, TIMEOUT, BAN, UNBAN, or UNTIMEOUT.",
  }),
  reason: z
    .string()
    .min(5, "You must provide a reason (at least 5 characters)")
    .max(500, "Reason too long"),
  duration: z.number().min(1).optional(),
});

export const createRoomSchema = z.object({
  name: z
    .string()
    .min(3, "Room name must be at least 3 characters")
    .max(50, "Room name too long"),
  description: z.string().max(200, "Description too long").optional(),
  category: z.enum(CHAT_ROOM_CATEGORIES, { message: "Pick a category." }),
});
export const reportAnomalySchema = z.object({
  offenderId: z.string().uuid("Must be a valid Operator ID (UUID)"),
  messageId: z.string().uuid("Must be a valid Transmission ID (UUID)"),
  reason: z
    .string()
    .min(10, "Report must contain at least 10 characters.")
    .max(500, "Report exceeds maximum length."),
});
export const reviewReportSchema = z.object({
  adminNotes: z
    .string()
    .min(5, "Resolution note must be at least 5 characters.")
    .max(500, "Resolution note exceeds maximum length."),
});

export type ReviewReportFormValues = z.infer<typeof reviewReportSchema>;
export type ReportAnomalyFormValues = z.infer<typeof reportAnomalySchema>;
export type CreateRoomFormValues = z.infer<typeof createRoomSchema>;
export type JoinRoomFormValues = z.infer<typeof joinRoomSchema>;
export type UpdateRoleFormValues = z.infer<typeof updateRoleSchema>;
export type SendMessageFormValues = z.infer<typeof sendMessageSchema>;
export type WhisperFormValues = z.infer<typeof whisperSchema>;
export type ReactionFormValues = z.infer<typeof reactionSchema>;
export type SlashCommandFormValues = z.infer<typeof slashCommandSchema>;
export type ModActionFormValues = z.infer<typeof modActionSchema>;
