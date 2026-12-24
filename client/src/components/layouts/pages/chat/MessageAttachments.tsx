// src/components/layouts/pages/chat/MessageAttachments.tsx
"use client";

import { useState } from "react";
import { Download, FileText } from "lucide-react";

import {
  fileKindLabel,
  formatBytes,
  isAudioAttachment,
  isImageAttachment,
  isVideoAttachment,
  isVoiceAttachment,
  type ChatAttachment,
} from "@/lib/features/chat/chatAttachments";
import { cn } from "@/lib/utils";
import VoiceMessagePlayer from "./VoiceMessagePlayer";

// Pictures show as thumbnails (click to open full size), videos and audio play right in
// the chat, and every other file shows as a card with its name, size and a download link.
export default function MessageAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const images = attachments.filter(isImageAttachment);
  const videos = attachments.filter(isVideoAttachment);
  const voices = attachments.filter(isVoiceAttachment);
  const audios = attachments.filter(isAudioAttachment);
  const files = attachments.filter(
    (a) => !isImageAttachment(a) && !isVideoAttachment(a) && !isAudioAttachment(a) && !isVoiceAttachment(a),
  );

  return (
    <div className="mt-1 flex flex-col gap-2">
      {images.length > 0 && (
        <div
          className={cn(
            "grid w-full gap-1.5",
            images.length === 1 ? "grid-cols-1" : "max-w-[344px] grid-cols-2",
          )}
        >
          {images.map((image) => (
            <ImageAttachment key={image.id} attachment={image} single={images.length === 1} />
          ))}
        </div>
      )}
      {videos.map((video) => (
        <VideoAttachment key={video.id} attachment={video} />
      ))}
      {voices.map((voice) => (
        <VoiceMessagePlayer key={voice.id} attachment={voice} />
      ))}
      {audios.map((audio) => (
        <AudioAttachment key={audio.id} attachment={audio} />
      ))}
      {files.map((file) => (
        <FileCard key={file.id} attachment={file} />
      ))}
    </div>
  );
}

function ImageAttachment({ attachment, single }: { attachment: ChatAttachment; single: boolean }) {
  // A picture that can't load (gone, or removed meanwhile) becomes a file card.
  const [failed, setFailed] = useState(false);
  if (failed) return <FileCard attachment={attachment} />;

  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      title={attachment.name}
      className={cn(
        "block overflow-hidden border border-border bg-muted",
        single ? "max-w-full sm:max-w-[320px]" : "aspect-square w-full",
      )}
    >
      {/* Sent files can come from anywhere the storage serves them, so a plain img. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={attachment.url}
        alt={attachment.name}
        loading="lazy"
        onError={() => setFailed(true)}
        className={cn("h-full w-full", single ? "max-h-[320px] object-contain" : "object-cover")}
      />
    </a>
  );
}

// Plays in place; only the start is loaded until it's played. If the browser can't play
// the format, it falls back to the download card.
function VideoAttachment({ attachment }: { attachment: ChatAttachment }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FileCard attachment={attachment} />;
  return (
    <div className="w-full max-w-full overflow-hidden border border-border bg-black sm:max-w-[360px]">
      <video
        src={attachment.url}
        controls
        preload="metadata"
        playsInline
        onError={() => setFailed(true)}
        className="max-h-[320px] w-full"
        aria-label={attachment.name}
      />
      <MediaCaption attachment={attachment} />
    </div>
  );
}

function AudioAttachment({ attachment }: { attachment: ChatAttachment }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FileCard attachment={attachment} />;
  return (
    <div className="flex w-full max-w-[320px] flex-col gap-1.5 border border-border bg-background/60 p-2">
      <audio
        src={attachment.url}
        controls
        preload="metadata"
        onError={() => setFailed(true)}
        className="h-10 w-full"
        aria-label={attachment.name}
      />
      <MediaCaption attachment={attachment} />
    </div>
  );
}

function MediaCaption({ attachment }: { attachment: ChatAttachment }) {
  return (
    <a
      href={attachment.url}
      download={attachment.name}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-2 px-1 py-1 text-xs text-muted-foreground hover:text-foreground"
    >
      <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
      <span className="shrink-0">{formatBytes(attachment.size)}</span>
      <Download className="h-3.5 w-3.5 shrink-0" />
    </a>
  );
}

function FileCard({ attachment }: { attachment: ChatAttachment }) {
  return (
    <a
      href={attachment.url}
      download={attachment.name}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex w-full max-w-[320px] items-center gap-3 border border-border bg-background/60 p-2.5 transition-colors hover:bg-muted"
    >
      <span className="relative flex h-10 w-9 shrink-0 items-center justify-center bg-primary/10 text-primary">
        <FileText className="h-5 w-5" />
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 bg-primary px-1 text-[9px] font-bold leading-tight text-primary-foreground">
          {fileKindLabel(attachment.name)}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{attachment.name}</span>
        <span className="text-xs text-muted-foreground">{formatBytes(attachment.size)}</span>
      </span>
      <Download className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
    </a>
  );
}
