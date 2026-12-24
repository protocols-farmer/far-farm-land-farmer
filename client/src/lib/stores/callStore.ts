// src/lib/stores/callStore.ts
//
// The tab's call, as the screen shows it (Zustand). The call itself (microphone, camera,
// the connection to the friend) is run by lib/features/chat/callEngine.ts, which is the
// only thing that writes here.
import { create } from "zustand";

export type CallKind = "audio" | "video";

/**
 * idle       no call
 * preparing  starting one: microphone/camera, relay settings
 * outgoing   ringing the friend
 * incoming   the friend is calling this tab
 * connecting answered: the two browsers are connecting
 * active     talking
 */
export type CallPhase = "idle" | "preparing" | "outgoing" | "incoming" | "connecting" | "active";

export interface CallPeer {
  id: string;
  username: string;
  profileImage: string | null;
}

type CallState = {
  phase: CallPhase;
  callId: string | null;
  roomId: string | null;
  kind: CallKind;
  peer: CallPeer | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  microphoneOff: boolean;
  cameraOff: boolean;
  peerMicrophoneOff: boolean;
  peerCameraOff: boolean;
  /** Date.now() when the two connected (the call's clock). */
  connectedAt: number | null;
  /** The connection dropped for a moment; the browsers are trying again. */
  reconnecting: boolean;
  update: (changes: Partial<Omit<CallState, "update" | "reset">>) => void;
  reset: () => void;
};

const IDLE = {
  phase: "idle" as CallPhase,
  callId: null,
  roomId: null,
  kind: "audio" as CallKind,
  peer: null,
  localStream: null,
  remoteStream: null,
  microphoneOff: false,
  cameraOff: false,
  peerMicrophoneOff: false,
  peerCameraOff: false,
  connectedAt: null,
  reconnecting: false,
};

export const useCallStore = create<CallState>((set) => ({
  ...IDLE,
  update: (changes) => set(changes),
  reset: () => set(IDLE),
}));
