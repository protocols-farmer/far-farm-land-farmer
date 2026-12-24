// src/lib/features/chat/callEngine.ts
//
// Voice and video calls between two friends (WebRTC). The sound and picture go straight
// from browser to browser; when the networks in between don't allow that, through
// Cloudflare's TURN relay (the browser tries direct routes first, the relay last).
// The server (over the chat connection) only rings, answers, and passes the setup on.
//
//   caller                              friend
//   startCall  -> CALL_INVITE
//              <- CALL_RINGING          <- CALL_INCOMING (every tab rings)
//                                       acceptCall -> CALL_ACCEPT (+ this tab's id)
//              <- CALL_ACCEPTED ------------------>  (the other tabs stop ringing)
//   offer      -> CALL_SIGNAL --------------------> answer
//              <- CALL_SIGNAL <--------------------
//   ...talking...   hangUp -> CALL_END -> CALL_ENDED to both
//
// The offer and answer each carry every network route found (gathered first), so two
// messages set a call up. One call per tab; the server stops anyone being in two.
import toast from "react-hot-toast";

import { apiRequest, getErrorMessage } from "@/lib/api/client";
import { useCallStore, type CallKind, type CallPeer } from "@/lib/stores/callStore";
import { chatSocket } from "./chatSocket";
import { WsClientAction, WsServerAction, type WsServerMessage } from "./chatTypes";

/** Waiting for every network route before sending the offer/answer: at most this long. */
const GATHER_MAX_MS = 4000;
/** Answered but never connected after this long: the call ends. */
const CONNECT_MAX_MS = 30_000;
/** A dropped connection that doesn't come back within this long ends the call. */
const RECONNECT_MAX_MS = 12_000;

// This tab's own id, sent when answering: the server says which tab answered.
const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "";

let peerConnection: RTCPeerConnection | null = null;
let iceServers: RTCIceServer[] = [];
let pendingOffer: string | null = null;
let acceptedHere = false;
let connectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let inviteTimer: ReturnType<typeof setTimeout> | null = null;

// --- Tones (made with Web Audio: no files to load) ---------------------------------------
let toneContext: AudioContext | null = null;
let toneTimer: ReturnType<typeof setInterval> | null = null;

const beep = (frequencies: number[], seconds: number) => {
  if (!toneContext) return;
  const now = toneContext.currentTime;
  for (const frequency of frequencies) {
    const oscillator = toneContext.createOscillator();
    const gain = toneContext.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
    gain.gain.setValueAtTime(0.08, now + seconds - 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    oscillator.connect(gain).connect(toneContext.destination);
    oscillator.start(now);
    oscillator.stop(now + seconds);
  }
};

/** "ring": an incoming call. "ringback": your call is ringing on their side. */
const startTone = (tone: "ring" | "ringback") => {
  stopTone();
  try {
    toneContext = new AudioContext();
  } catch {
    return;
  }
  const play = () => {
    if (tone === "ring") {
      beep([660, 880], 0.35);
      setTimeout(() => beep([660, 880], 0.35), 450);
    } else {
      beep([440, 480], 1.2);
    }
  };
  play();
  toneTimer = setInterval(play, tone === "ring" ? 2500 : 4000);
};

const stopTone = () => {
  if (toneTimer) clearInterval(toneTimer);
  toneTimer = null;
  if (toneContext) void toneContext.close().catch(() => undefined);
  toneContext = null;
};

// --- Helpers ------------------------------------------------------------------------------
const store = () => useCallStore.getState();

const clearTimers = () => {
  for (const timer of [connectTimer, reconnectTimer, inviteTimer]) if (timer) clearTimeout(timer);
  connectTimer = null;
  reconnectTimer = null;
  inviteTimer = null;
};

/** Everything off: microphone, camera, connection, tones. */
const cleanUp = () => {
  stopTone();
  clearTimers();
  const { localStream } = store();
  for (const track of localStream?.getTracks() ?? []) track.stop();
  if (peerConnection) {
    peerConnection.ontrack = null;
    peerConnection.onconnectionstatechange = null;
    peerConnection.close();
  }
  peerConnection = null;
  pendingOffer = null;
  acceptedHere = false;
  store().reset();
};

const send = (action: WsClientAction, payload: Record<string, unknown>) => {
  const { roomId } = store();
  if (roomId) chatSocket.send(action, roomId, payload);
};

const sendMediaState = () => {
  const { callId, microphoneOff, cameraOff } = store();
  if (callId) send(WsClientAction.CALL_SIGNAL, { callId, signal: { type: "media", microphoneOff, cameraOff } });
};

const openMedia = async (kind: CallKind): Promise<MediaStream | null> => {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast.error("This browser can't make calls.");
    return null;
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: kind === "video" ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
    });
  } catch (error) {
    const denied = error instanceof DOMException && error.name === "NotAllowedError";
    const what = kind === "video" ? "microphone and camera" : "microphone";
    toast.error(denied ? `Allow the ${what} in your browser to call.` : `No ${what} was found.`);
    return null;
  }
};

const loadIceServers = async (): Promise<boolean> => {
  try {
    const response = await apiRequest<{ data: { iceServers: RTCIceServer[] } }>("/chat/calls/ice-servers");
    iceServers = response.data.iceServers;
    return true;
  } catch (error) {
    toast.error(getErrorMessage(error, "Calls are unavailable right now."));
    return false;
  }
};

/** Resolves once every network route is known (or after GATHER_MAX_MS). */
const gatherRoutes = (connection: RTCPeerConnection) =>
  new Promise<void>((resolve) => {
    if (connection.iceGatheringState === "complete") return resolve();
    const done = () => {
      connection.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (connection.iceGatheringState === "complete") done();
    };
    connection.addEventListener("icegatheringstatechange", check);
    setTimeout(done, GATHER_MAX_MS);
  });

/** The browser-to-browser connection, with this tab's microphone (and camera) on it. */
const createConnection = () => {
  const connection = new RTCPeerConnection({ iceServers });
  peerConnection = connection;
  const { localStream } = store();
  for (const track of localStream?.getTracks() ?? []) connection.addTrack(track, localStream!);

  connection.ontrack = (event) => {
    const stream = event.streams[0] ?? new MediaStream([event.track]);
    store().update({ remoteStream: stream });
  };
  connection.onconnectionstatechange = () => {
    if (peerConnection !== connection) return;
    const state = connection.connectionState;
    if (state === "connected") {
      if (connectTimer) clearTimeout(connectTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      connectTimer = null;
      reconnectTimer = null;
      store().update({ phase: "active", reconnecting: false, connectedAt: store().connectedAt ?? Date.now() });
    } else if (state === "disconnected") {
      store().update({ reconnecting: true });
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          toast.error("The connection was lost. The call ended.");
          hangUp();
        }, RECONNECT_MAX_MS);
      }
    } else if (state === "failed") {
      toast.error(store().connectedAt ? "The connection was lost. The call ended." : "The call couldn't connect.");
      hangUp();
    }
  };
  connectTimer = setTimeout(() => {
    if (store().phase !== "active") {
      toast.error("The call couldn't connect.");
      hangUp();
    }
  }, CONNECT_MAX_MS);
  return connection;
};

const answerOffer = async (sdp: string) => {
  const connection = peerConnection;
  if (!connection) {
    pendingOffer = sdp;
    return;
  }
  await connection.setRemoteDescription({ type: "offer", sdp });
  await connection.setLocalDescription(await connection.createAnswer());
  await gatherRoutes(connection);
  const { callId } = store();
  if (peerConnection !== connection || !callId || !connection.localDescription) return;
  send(WsClientAction.CALL_SIGNAL, { callId, signal: { type: "answer", sdp: connection.localDescription.sdp } });
};

// --- What the person does --------------------------------------------------------------
/** Calls a friend from your conversation with them. */
export const startCall = async (roomId: string, kind: CallKind, peer: CallPeer) => {
  if (store().phase !== "idle") {
    toast.error("You're already in a call.");
    return;
  }
  if (!chatSocket.isConnected()) {
    toast.error("You're offline. Calls need a connection.");
    return;
  }
  store().update({ phase: "preparing", roomId, kind, peer });
  const stream = await openMedia(kind);
  if (!stream) return cleanUp();
  store().update({ localStream: stream });
  if (!(await loadIceServers())) return cleanUp();
  if (store().phase !== "preparing") return; // hung up meanwhile
  store().update({ phase: "outgoing" });
  chatSocket.send(WsClientAction.CALL_INVITE, roomId, { kind });
  // The server answers at once (ringing, busy or refused); silence means it never got it.
  inviteTimer = setTimeout(() => {
    if (store().phase === "outgoing" && !store().callId) {
      toast.error("The call couldn't be started. Please try again.");
      cleanUp();
    }
  }, 10_000);
};

/** Answers the call ringing in this tab. */
export const acceptCall = async () => {
  const { phase, kind, callId } = store();
  if (phase !== "incoming" || !callId) return;
  stopTone();
  store().update({ phase: "connecting" });
  const stream = await openMedia(kind);
  if (!stream) {
    send(WsClientAction.CALL_DECLINE, { callId });
    return cleanUp();
  }
  store().update({ localStream: stream });
  if (!(await loadIceServers())) {
    send(WsClientAction.CALL_DECLINE, { callId });
    return cleanUp();
  }
  if (store().callId !== callId) {
    // It ended while the microphone was starting.
    for (const track of stream.getTracks()) track.stop();
    return;
  }
  acceptedHere = true;
  send(WsClientAction.CALL_ACCEPT, { callId, tabId: TAB_ID });
};

export const declineCall = () => {
  const { callId, phase } = store();
  if (callId && phase === "incoming") send(WsClientAction.CALL_DECLINE, { callId });
  cleanUp();
};

/** Hangs up (or cancels a call that is still ringing). */
export const hangUp = () => {
  const { callId } = store();
  if (callId) send(WsClientAction.CALL_END, { callId });
  cleanUp();
};

export const toggleMicrophone = () => {
  const microphoneOff = !store().microphoneOff;
  for (const track of store().localStream?.getAudioTracks() ?? []) track.enabled = !microphoneOff;
  store().update({ microphoneOff });
  sendMediaState();
};

export const toggleCamera = () => {
  const cameraOff = !store().cameraOff;
  for (const track of store().localStream?.getVideoTracks() ?? []) track.enabled = !cameraOff;
  store().update({ cameraOff });
  sendMediaState();
};

// --- What the server says --------------------------------------------------------------
type EndedData = { callId: string; reason: string; endedByUserId: string | null; lengthSeconds: number };

const endedMessage = (data: EndedData, wasCaller: boolean, name: string): string | null => {
  switch (data.reason) {
    case "busy":
      return `${name} is in another call.`;
    case "unavailable":
      return `${name} isn't online right now.`;
    case "missed":
      return wasCaller ? `${name} didn't answer.` : null;
    case "declined":
      return wasCaller ? `${name} declined the call.` : null;
    case "disconnected":
      return "The call was cut off.";
    case "hung_up":
      return data.endedByUserId && data.endedByUserId === store().peer?.id ? "Call ended." : null;
    default:
      return null;
  }
};

/** Every live message goes through here; only the call ones are used. */
export const handleCallMessage = (message: WsServerMessage) => {
  const { action, roomId, data } = message;
  const state = store();

  if (action === WsServerAction.ERROR && state.phase === "outgoing" && !state.callId) {
    // The server refused the call (the message is shown by the chat's error handler).
    cleanUp();
    return;
  }

  if (action === WsServerAction.CALL_RINGING) {
    if (state.phase !== "outgoing") return;
    if (inviteTimer) clearTimeout(inviteTimer);
    inviteTimer = null;
    store().update({ callId: data.callId });
    startTone("ringback");
    return;
  }

  if (action === WsServerAction.CALL_INCOMING) {
    if (state.phase !== "idle") return;
    store().update({ phase: "incoming", callId: data.callId, roomId, kind: data.kind, peer: data.caller });
    startTone("ring");
    return;
  }

  if (!data?.callId) return;
  const isThisCall = data.callId === state.callId;

  if (action === WsServerAction.CALL_ACCEPTED) {
    if (!isThisCall) return;
    if (state.phase === "outgoing") {
      // The friend answered: send the offer.
      stopTone();
      store().update({ phase: "connecting" });
      const connection = createConnection();
      void (async () => {
        try {
          await connection.setLocalDescription(await connection.createOffer());
          await gatherRoutes(connection);
          if (peerConnection !== connection || !connection.localDescription) return;
          send(WsClientAction.CALL_SIGNAL, {
            callId: data.callId,
            signal: { type: "offer", sdp: connection.localDescription.sdp },
          });
        } catch (error) {
          console.error("[call] Preparing the offer failed", error);
          toast.error("The call couldn't connect.");
          hangUp();
        }
      })();
      return;
    }
    if (acceptedHere && data.answeredByTabId === TAB_ID) {
      // This tab answered: wait for the caller's offer.
      createConnection();
      if (pendingOffer) {
        const offer = pendingOffer;
        pendingOffer = null;
        void answerOffer(offer).catch((error: unknown) => {
          console.error("[call] Answering the offer failed", error);
          hangUp();
        });
      }
      return;
    }
    // Answered in another tab or on another device: stop ringing here.
    cleanUp();
    return;
  }

  if (action === WsServerAction.CALL_SIGNAL) {
    if (!isThisCall) return;
    const signal = data.signal;
    if (signal?.type === "offer") {
      void answerOffer(signal.sdp).catch((error: unknown) => {
        console.error("[call] Answering the offer failed", error);
        toast.error("The call couldn't connect.");
        hangUp();
      });
    } else if (signal?.type === "answer" && peerConnection) {
      void peerConnection.setRemoteDescription({ type: "answer", sdp: signal.sdp }).catch((error: unknown) => {
        console.error("[call] Reading the answer failed", error);
        toast.error("The call couldn't connect.");
        hangUp();
      });
    } else if (signal?.type === "media") {
      store().update({ peerMicrophoneOff: signal.microphoneOff, peerCameraOff: signal.cameraOff });
    }
    return;
  }

  if (action === WsServerAction.CALL_ENDED) {
    // Busy comes before any "ringing", so a call still being placed takes it too.
    const isPlacing = state.phase === "outgoing" && !state.callId;
    if (!isThisCall && !isPlacing) return;
    const wasCaller = state.phase === "outgoing" || (state.phase !== "incoming" && !acceptedHere);
    const message = endedMessage(data as EndedData, wasCaller, state.peer?.username ?? "Your friend");
    cleanUp();
    if (message) toast(message, { id: "call-ended" });
  }
};

/** The live connection dropped: the server has ended the call, so this tab does too. */
export const handleSocketStatus = () => {
  if (!chatSocket.isConnected() && store().phase !== "idle") {
    toast.error("The connection to the server was lost. The call ended.");
    cleanUp();
  }
};
