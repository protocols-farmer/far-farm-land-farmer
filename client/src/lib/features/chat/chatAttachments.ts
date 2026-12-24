// src/lib/features/chat/chatAttachments.ts
//
// Files sent in chat: any type (pictures, PDFs, documents, archives...). The input
// checks these limits before uploading; the server checks them again.

export const ATTACHMENT_MAX_FILES = 10;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per file (Cloudinary's limit)

export interface ChatAttachment {
  id: string;
  name: string;
  /** Bytes. */
  size: number;
  mimeType: string;
  url: string;
  /** Set only for voice messages: how long the recording is. */
  voiceDurationMs?: number | null;
}

/** Voice messages: at most 5 minutes (the server checks it again). */
export const VOICE_MESSAGE_MAX_SECONDS = 300;

export const isVoiceAttachment = (attachment: Pick<ChatAttachment, "voiceDurationMs">) =>
  typeof attachment.voiceDurationMs === "number";

/** 75 → "1:15". */
export const formatClock = (totalSeconds: number) => {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export const isImageAttachment = (attachment: Pick<ChatAttachment, "mimeType">) =>
  attachment.mimeType.startsWith("image/");

export const isVideoAttachment = (attachment: Pick<ChatAttachment, "mimeType">) =>
  attachment.mimeType.startsWith("video/");

export const isAudioAttachment = (attachment: Pick<ChatAttachment, "mimeType" | "voiceDurationMs">) =>
  attachment.mimeType.startsWith("audio/") && !isVoiceAttachment(attachment);

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** A short label for the file's kind, from its extension: "PDF", "ZIP", "DOCX"... */
export const fileKindLabel = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase().slice(0, 5) : "FILE";
};
