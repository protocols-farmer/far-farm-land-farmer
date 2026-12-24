// src/components/layouts/pages/chat/CallOverlay.tsx
"use client";

import { useEffect, useState } from "react";
import { Loader2, Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  acceptCall,
  declineCall,
  handleCallMessage,
  handleSocketStatus,
  hangUp,
  toggleCamera,
  toggleMicrophone,
} from "@/lib/features/chat/callEngine";
import { chatSocket } from "@/lib/features/chat/chatSocket";
import { formatClock } from "@/lib/features/chat/chatAttachments";
import { useCallStore, type CallPeer } from "@/lib/stores/callStore";
import { cn } from "@/lib/utils";

// The tab's call on screen, over any page of the site: the incoming call, "Calling...",
// and the call itself (video full screen; voice in a small panel, so chatting goes on).
export default function CallOverlay() {
  const phase = useCallStore((s) => s.phase);
  const kind = useCallStore((s) => s.kind);

  // The call's live messages, and the connection dropping.
  useEffect(() => chatSocket.onMessage(handleCallMessage), []);
  useEffect(() => chatSocket.onStatus(handleSocketStatus), []);

  // Closing or reloading the tab hangs up (the server ends it too when the tab goes).
  useEffect(() => {
    if (phase === "idle") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  if (phase === "idle") return null;
  if (phase === "incoming") return <IncomingCall />;
  if (kind === "video") return <VideoCall />;
  return <VoiceCall />;
}

function PeerAvatar({ peer, size }: { peer: CallPeer | null; size: string }) {
  return (
    <Avatar className={cn("rounded-none border border-primary/40", size)}>
      <AvatarImage src={peer?.profileImage || undefined} />
      <AvatarFallback className="rounded-none bg-primary/10 font-semibold text-primary">
        {(peer?.username ?? "?").slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

/** "Calling...", "Connecting...", the clock, or "Reconnecting...". */
function useCallStatus() {
  const phase = useCallStore((s) => s.phase);
  const connectedAt = useCallStore((s) => s.connectedAt);
  const reconnecting = useCallStore((s) => s.reconnecting);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (connectedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [connectedAt]);

  if (phase === "preparing") return "Starting...";
  if (phase === "outgoing") return "Calling...";
  if (phase === "connecting") return "Connecting...";
  if (reconnecting) return "Reconnecting...";
  if (connectedAt !== null) return formatClock(Math.max(0, now - connectedAt) / 1000);
  return "";
}

function Controls() {
  const kind = useCallStore((s) => s.kind);
  const microphoneOff = useCallStore((s) => s.microphoneOff);
  const cameraOff = useCallStore((s) => s.cameraOff);
  const phase = useCallStore((s) => s.phase);
  return (
    <div className="flex items-center justify-center gap-3">
      <Button
        type="button"
        size="icon"
        variant="outline"
        onClick={toggleMicrophone}
        disabled={phase === "preparing"}
        aria-label={microphoneOff ? "Turn microphone on" : "Mute microphone"}
        aria-pressed={microphoneOff}
        className={cn("h-11 w-11", microphoneOff && "border-destructive/60 bg-destructive/15 text-destructive")}
      >
        {microphoneOff ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
      </Button>
      {kind === "video" && (
        <Button
          type="button"
          size="icon"
          variant="outline"
          onClick={toggleCamera}
          disabled={phase === "preparing"}
          aria-label={cameraOff ? "Turn camera on" : "Turn camera off"}
          aria-pressed={cameraOff}
          className={cn("h-11 w-11", cameraOff && "border-destructive/60 bg-destructive/15 text-destructive")}
        >
          {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
        </Button>
      )}
      <Button
        type="button"
        size="icon"
        onClick={hangUp}
        aria-label={phase === "outgoing" || phase === "preparing" ? "Cancel call" : "Hang up"}
        className="h-11 w-11 bg-red-600 text-white hover:bg-red-700"
      >
        <PhoneOff className="h-5 w-5" />
      </Button>
    </div>
  );
}

function IncomingCall() {
  const peer = useCallStore((s) => s.peer);
  const kind = useCallStore((s) => s.kind);
  return (
    <div
      role="alertdialog"
      aria-label={`Incoming ${kind === "video" ? "video" : "voice"} call from ${peer?.username ?? "a friend"}`}
      className="fixed inset-x-3 top-3 z-[100] mx-auto flex max-w-sm items-center gap-3 border border-primary/50 bg-card p-3 shadow-2xl sm:inset-x-auto sm:right-4 sm:top-4"
    >
      <PeerAvatar peer={peer} size="h-12 w-12" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{peer?.username}</p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {kind === "video" ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
          Incoming {kind === "video" ? "video" : "voice"} call
        </p>
      </div>
      <Button
        type="button"
        size="icon"
        onClick={declineCall}
        aria-label="Decline call"
        className="h-10 w-10 shrink-0 bg-red-600 text-white hover:bg-red-700"
      >
        <PhoneOff className="h-5 w-5" />
      </Button>
      <Button
        type="button"
        size="icon"
        onClick={() => void acceptCall()}
        aria-label="Answer call"
        className="h-10 w-10 shrink-0 animate-pulse bg-green-600 text-white hover:bg-green-700"
      >
        {kind === "video" ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
      </Button>
    </div>
  );
}

function VoiceCall() {
  const peer = useCallStore((s) => s.peer);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const peerMicrophoneOff = useCallStore((s) => s.peerMicrophoneOff);
  const status = useCallStatus();
  return (
    <div
      role="dialog"
      aria-label={`Voice call with ${peer?.username ?? "a friend"}`}
      className="fixed bottom-3 right-3 z-[100] flex w-[calc(100%-1.5rem)] max-w-xs flex-col gap-3 border border-primary/50 bg-card p-4 shadow-2xl"
    >
      {remoteStream && <MediaElement stream={remoteStream} kind="audio" />}
      <div className="flex items-center gap-3">
        <PeerAvatar peer={peer} size="h-12 w-12" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{peer?.username}</p>
          <p className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {status === "Starting..." || status === "Connecting..." ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            {status}
          </p>
        </div>
        {peerMicrophoneOff && <MicOff className="h-4 w-4 shrink-0 text-destructive" aria-label={`${peer?.username} is muted`} />}
      </div>
      <Controls />
    </div>
  );
}

function VideoCall() {
  const peer = useCallStore((s) => s.peer);
  const localStream = useCallStore((s) => s.localStream);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const cameraOff = useCallStore((s) => s.cameraOff);
  const peerCameraOff = useCallStore((s) => s.peerCameraOff);
  const peerMicrophoneOff = useCallStore((s) => s.peerMicrophoneOff);
  const phase = useCallStore((s) => s.phase);
  const status = useCallStatus();
  const showPeerVideo = remoteStream && !peerCameraOff && phase === "active";
  return (
    <div
      role="dialog"
      aria-label={`Video call with ${peer?.username ?? "a friend"}`}
      className="fixed inset-0 z-[100] flex flex-col bg-black text-white"
    >
      <div className="relative min-h-0 flex-1">
        {/* Their picture fills the screen; while it isn't there, their name. */}
        {remoteStream && (
          <MediaElement
            stream={remoteStream}
            kind="video"
            className={cn("h-full w-full object-contain", !showPeerVideo && "invisible")}
            label={`${peer?.username}'s camera`}
          />
        )}
        {!showPeerVideo && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            <PeerAvatar peer={peer} size="h-24 w-24" />
            <p className="text-lg font-semibold">{peer?.username}</p>
            {peerCameraOff && phase === "active" && <p className="text-sm text-white/60">Camera off</p>}
          </div>
        )}
        <div className="absolute left-3 top-3 flex items-center gap-2 bg-black/50 px-2 py-1 text-sm tabular-nums" aria-live="polite">
          {status}
          {peerMicrophoneOff && <MicOff className="h-4 w-4 text-red-400" aria-label={`${peer?.username} is muted`} />}
        </div>
        {/* Your own picture, small, mirrored like a mirror. */}
        {localStream && !cameraOff && (
          <MediaElement
            stream={localStream}
            kind="video"
            muted
            className="absolute bottom-3 right-3 aspect-video w-28 -scale-x-100 border border-white/30 object-cover sm:w-48"
            label="Your camera"
          />
        )}
      </div>
      <div className="shrink-0 bg-black/80 py-4">
        <Controls />
      </div>
    </div>
  );
}

/** A <video> or <audio> showing a live stream (set as an object, not an address). */
function MediaElement({
  stream,
  kind,
  muted = false,
  className,
  label,
}: {
  stream: MediaStream;
  kind: "audio" | "video";
  muted?: boolean;
  className?: string;
  label?: string;
}) {
  const attach = (element: HTMLMediaElement | null) => {
    if (element && element.srcObject !== stream) element.srcObject = stream;
  };
  if (kind === "audio") return <audio ref={attach} autoPlay />;
  return <video ref={attach} autoPlay playsInline muted={muted} className={className} aria-label={label} />;
}
