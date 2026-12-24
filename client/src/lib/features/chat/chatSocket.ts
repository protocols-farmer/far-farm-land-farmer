// src/lib/features/chat/chatSocket.ts
//
// The one live chat connection of this browser tab. Every component shares it (through
// useChatWebSocket); WebSocketProvider starts it when someone is logged in and handles
// its events once, for the whole app.
//
// Reconnecting:
//   - 4401: the access token ran out. A cheap authenticated request (GET /auth/me) lets
//     apiRequest refresh the session, then the socket reconnects at once.
//   - 4403: the session is over or the email isn't verified. No reconnect; the same
//     request lets apiRequest end the session if it was revoked.
//   - anything else (network, server restart, 4429): retried with a growing delay
//     (1s, 2s, 4s ... up to 30s, a little random so tabs don't all come back at once).
import { API_URL, apiRequest } from "@/lib/api/client";
import type { WsClientAction, WsServerMessage } from "./chatTypes";

const CLOSE_TOKEN_EXPIRED = 4401;
const CLOSE_SESSION_ENDED = 4403;
const MAX_RETRY_DELAY_MS = 30_000;

type MessageListener = (message: WsServerMessage) => void;
type StatusListener = () => void;

const socketUrl = () => {
  const url = new URL(`${API_URL}/chat/ws`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
};

class ChatSocket {
  private ws: WebSocket | null = null;
  private wanted = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connected = false;
  private messageListeners = new Set<MessageListener>();
  private statusListeners = new Set<StatusListener>();

  /** Opens the connection (once logged in). Safe to call again. */
  start() {
    this.wanted = true;
    if (this.ws || this.retryTimer) return;
    this.open();
  }

  /** Closes it for good (logged out). */
  stop() {
    this.wanted = false;
    this.attempts = 0;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close(1000, "Logged out");
    this.setConnected(false);
  }

  send(action: WsClientAction, roomId: string, payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ action, roomId, payload }));
    } else {
      console.warn(`[chat] Not connected, dropped ${action}.`);
    }
  }

  isConnected = () => this.connected;

  onMessage(listener: MessageListener) {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onStatus = (listener: StatusListener) => {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  private setConnected(value: boolean) {
    if (this.connected === value) return;
    this.connected = value;
    this.statusListeners.forEach((listener) => listener());
  }

  private open() {
    let ws: WebSocket;
    try {
      ws = new WebSocket(socketUrl());
    } catch (error) {
      console.error("[chat] Couldn't open the live connection", error);
      this.scheduleRetry();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      this.setConnected(true);
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let message: WsServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        console.error("[chat] A live message couldn't be read", error);
        return;
      }
      this.messageListeners.forEach((listener) => listener(message));
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setConnected(false);
      if (!this.wanted) return;

      if (event.code === CLOSE_TOKEN_EXPIRED) {
        // Refresh the session (apiRequest does it on the 401), then come straight back.
        apiRequest("/auth/me")
          .then(() => {
            if (this.wanted && !this.ws) this.open();
          })
          .catch(() => {
            // The session is over: apiRequest already told the app.
          });
        return;
      }
      if (event.code === CLOSE_SESSION_ENDED) {
        if (event.reason === "SESSION_REVOKED") {
          apiRequest("/auth/me").catch(() => {});
        }
        this.wanted = false;
        return;
      }
      this.scheduleRetry();
    };

    // onclose always follows; it decides what happens next.
    ws.onerror = () => {};
  }

  private scheduleRetry() {
    if (!this.wanted || this.retryTimer) return;
    const base = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** this.attempts);
    const delay = base / 2 + Math.random() * (base / 2);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.wanted && !this.ws) this.open();
    }, delay);
  }
}

export const chatSocket = new ChatSocket();
