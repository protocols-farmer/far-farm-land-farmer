//src/components/layouts/WebSocketContext.tsx
"use client";

import React, { createContext, useContext } from "react";
import { useChatSocketEvents, useChatWebSocket } from "@/hooks/useChatWebSocket";
import { useMe } from "@/lib/features/auth/authQueries";
import CallOverlay from "@/components/layouts/pages/chat/CallOverlay";

// Inherit whatever your hook returns
type WebSocketContextType = ReturnType<typeof useChatWebSocket>;

const WebSocketContext = createContext<WebSocketContextType | null>(null);

export const WebSocketProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const { data: me } = useMe();
  const isAuthenticated = Boolean(me);
  // The tab's one live connection: opened while logged in, its events handled here
  // once for the whole app.
  useChatSocketEvents(isAuthenticated);
  const wsData = useChatWebSocket();

  return (
    <WebSocketContext.Provider value={wsData}>
      {children}
      {/* Calls ring and show over any page while logged in. */}
      {isAuthenticated && <CallOverlay />}
    </WebSocketContext.Provider>
  );
};

export const useWebSocketContext = () => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error(
      "useWebSocketContext must be used within a WebSocketProvider",
    );
  }
  return context;
};
