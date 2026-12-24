// src/components/layouts/pages/chat/VoiceRecorder.tsx
"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, RotateCcw, Send, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useUploadVoiceMessage } from "@/lib/features/chat/chatQueries";
import {
  VOICE_MESSAGE_MAX_SECONDS,
  formatClock,
  type ChatAttachment,
} from "@/lib/features/chat/chatAttachments";
import { getErrorMessage } from "@/lib/api/client";

/** Whether this browser can record sound at all (checked before showing the recorder). */
export const canRecordVoice = () =>
  typeof window !== "undefined" &&
  typeof MediaRecorder !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";

// The first one the browser can record: Opus in WebM (Chrome, Edge, Firefox), Opus in
// Ogg (older Firefox), AAC in MP4 (Safari). The server makes an MP3 copy everyone plays.
const RECORDING_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

type Status = "starting" | "recording" | "uploading" | "failed";

interface VoiceRecorderProps {
  roomId: string;
  /** The recording is uploaded: send it as a message. */
  onRecorded: (attachment: ChatAttachment) => void;
  /** Recording stopped without sending (cancelled, or no microphone). */
  onClose: () => void;
}

// Replaces the message field while recording: a red dot and the time, Delete, and Send.
// It starts recording as soon as it appears, and sends by itself at the 5-minute limit.
export default function VoiceRecorder({
  roomId,
  onRecorded,
  onClose,
}: VoiceRecorderProps) {
  const { mutateAsync: uploadVoiceMessage } = useUploadVoiceMessage();
  const [status, setStatus] = useState<Status>("starting");
  const [elapsedMs, setElapsedMs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  // What to do once the recorder has handed over its last piece.
  const afterStopRef = useRef<"send" | "discard">("discard");
  // Kept after a failed upload, for Retry.
  const recordingRef = useRef<{ blob: Blob; durationMs: number } | null>(null);

  const releaseMicrophone = () => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  };

  const upload = async (blob: Blob, durationMs: number) => {
    recordingRef.current = { blob, durationMs };
    setStatus("uploading");
    try {
      const response = await uploadVoiceMessage({
        roomId,
        recording: blob,
        durationMs,
      });
      onRecorded(response.data);
    } catch (error) {
      toast.error(
        getErrorMessage(error, "We couldn't send that voice message."),
      );
      setStatus("failed");
    }
  };

  // No microphone, or permission refused.
  const failToStart = useEffectEvent((error: unknown) => {
    const denied =
      error instanceof DOMException && error.name === "NotAllowedError";
    toast.error(
      denied
        ? "Allow the microphone in your browser to record voice messages."
        : "No microphone was found.",
    );
    onClose();
  });

  const beginRecording = useEffectEvent((stream: MediaStream) => {
    streamRef.current = stream;
    const mimeType = RECORDING_TYPES.find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: 32000,
    });
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const durationMs = Date.now() - startedAtRef.current;
      releaseMicrophone();
      if (afterStopRef.current !== "send") return;
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || mimeType || "audio/webm",
      });
      if (blob.size === 0 || durationMs < 500) {
        toast.error("That recording was too short.");
        onClose();
        return;
      }
      void upload(blob, Math.min(durationMs, VOICE_MESSAGE_MAX_SECONDS * 1000));
    };
    recorder.start(1000);
    startedAtRef.current = Date.now();
    setStatus("recording");
  });

  // Start: ask for the microphone, then record. Stopped and released when it closes.
  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => {
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        beginRecording(stream);
      },
      (error: unknown) => {
        if (!cancelled) failToStart(error);
      },
    );
    return () => {
      cancelled = true;
      afterStopRef.current = "discard";
      if (recorderRef.current && recorderRef.current.state !== "inactive")
        recorderRef.current.stop();
      for (const track of streamRef.current?.getTracks() ?? []) track.stop();
      streamRef.current = null;
    };
  }, []);

  const stopAndSend = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    afterStopRef.current = "send";
    recorder.stop();
  };

  // The timer, and the automatic send at the limit.
  const tick = useEffectEvent(() => {
    const elapsed = Date.now() - startedAtRef.current;
    setElapsedMs(elapsed);
    if (elapsed >= VOICE_MESSAGE_MAX_SECONDS * 1000) stopAndSend();
  });
  useEffect(() => {
    if (status !== "recording") return;
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [status]);

  const discard = () => {
    afterStopRef.current = "discard";
    if (recorderRef.current && recorderRef.current.state !== "inactive")
      recorderRef.current.stop();
    releaseMicrophone();
    onClose();
  };

  return (
    <div
      className="flex min-h-11 flex-1 items-center gap-2 border border-primary/40 bg-background px-2 sm:min-h-12 sm:gap-3"
      role="group"
      aria-label="Voice message recorder"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={discard}
        disabled={status === "uploading"}
        aria-label="Delete recording"
        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
      >
        <Trash2 className="h-5 w-5" />
      </Button>

      <div
        className="flex min-w-0 flex-1 items-center gap-2 text-sm"
        aria-live="polite"
      >
        {status === "starting" && (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Starting the
            microphone...
          </span>
        )}
        {status === "recording" && (
          <>
            <span
              className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500"
              aria-hidden
            />
            <span className="font-medium tabular-nums">
              {formatClock(elapsedMs / 1000)}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              Recording, up to {VOICE_MESSAGE_MAX_SECONDS / 60} minutes
            </span>
          </>
        )}
        {status === "uploading" && (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Sending the voice
            message...
          </span>
        )}
        {status === "failed" && (
          <span className="truncate text-destructive">
            The voice message wasn&apos;t sent.
          </span>
        )}
      </div>

      {status === "failed" ? (
        <Button
          type="button"
          size="sm"
          onClick={() => {
            const recording = recordingRef.current;
            if (recording) void upload(recording.blob, recording.durationMs);
          }}
          className="h-9 shrink-0 gap-1.5"
        >
          <RotateCcw className="h-4 w-4" /> Retry
        </Button>
      ) : (
        <Button
          type="button"
          size="icon"
          onClick={stopAndSend}
          disabled={status !== "recording"}
          aria-label="Send voice message"
          className="h-9 w-9 shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Send className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
