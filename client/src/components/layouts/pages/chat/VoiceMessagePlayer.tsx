// src/components/layouts/pages/chat/VoiceMessagePlayer.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Pause, Play } from "lucide-react";

import { formatClock, type ChatAttachment } from "@/lib/features/chat/chatAttachments";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 1.5, 2] as const;

// Only one voice message plays at a time: starting one pauses the one before.
let playingNow: HTMLAudioElement | null = null;

// A voice message: play/pause, a bar to move through it, the time, and the speed.
// The length comes from the server, so nothing loads until Play is pressed.
export default function VoiceMessagePlayer({ attachment }: { attachment: ChatAttachment }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState(0);
  const [speedIndex, setSpeedIndex] = useState(0);
  const duration = (attachment.voiceDurationMs ?? 0) / 1000;

  // Stop playing when the message leaves the screen (room change, deletion).
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio && playingNow === audio) playingNow = null;
      audio?.pause();
    };
  }, []);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (playingNow && playingNow !== audio) playingNow.pause();
    playingNow = audio;
    audio.playbackRate = SPEEDS[speedIndex];
    // At the end, Play starts again from the beginning.
    if (duration > 0 && audio.currentTime >= duration - 0.05) audio.currentTime = 0;
    try {
      await audio.play();
    } catch (error) {
      // Pausing before it started is fine; anything else means it can't be played.
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    }
  };

  const changeSpeed = () => {
    const next = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next];
  };

  const shown = isPlaying || position > 0 ? position : duration;

  return (
    <div className="flex w-full max-w-[320px] items-center gap-2 border border-border bg-background/60 p-2">
      <audio
        ref={audioRef}
        src={attachment.url}
        preload="none"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setIsLoading(true)}
        onPlaying={() => setIsLoading(false)}
        onEnded={() => {
          setIsPlaying(false);
          setPosition(0);
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={failed}
        aria-label={isPlaying ? "Pause voice message" : "Play voice message"}
        className="flex h-9 w-9 shrink-0 items-center justify-center bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {isLoading && isPlaying ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : isPlaying ? (
          <Pause className="h-4 w-4" />
        ) : (
          <Play className="h-4 w-4 translate-x-px" />
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(position, duration || 1)}
          disabled={failed}
          onChange={(e) => {
            const next = Number(e.target.value);
            setPosition(next);
            if (audioRef.current) audioRef.current.currentTime = next;
          }}
          aria-label="Voice message position"
          aria-valuetext={`${formatClock(position)} of ${formatClock(duration)}`}
          className="h-1.5 w-full cursor-pointer accent-primary"
        />
        <span className={cn("flex items-center gap-1 text-[11px]", failed ? "text-destructive" : "text-muted-foreground")}>
          <Mic className="h-3 w-3 shrink-0" />
          {failed ? "This voice message can't be played." : <span className="tabular-nums">{formatClock(shown)}</span>}
        </span>
      </div>
      <button
        type="button"
        onClick={changeSpeed}
        disabled={failed}
        aria-label={`Playback speed ${SPEEDS[speedIndex]}x`}
        className="shrink-0 border border-border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        {SPEEDS[speedIndex]}x
      </button>
    </div>
  );
}
