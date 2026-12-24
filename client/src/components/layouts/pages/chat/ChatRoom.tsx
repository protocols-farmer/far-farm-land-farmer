//src/components/pages/chat/ChatRoom.tsx
"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { useMe } from "@/lib/features/auth/authQueries";
import { useChatStore } from "@/lib/stores/chatStore";
import { useRoom, useRoomMessages } from "@/lib/features/chat/chatQueries";
import { WsClientAction } from "@/lib/features/chat/chatTypes";
import { useChatWebSocket } from "@/hooks/useChatWebSocket";
import { useRoomRead } from "@/hooks/useRoomRead";

import { Loader2 } from "lucide-react";

import ChatRoomLayout from "./ChatRoomLayout";
import MessageFeed from "./MessageFeed";
import ChatInput from "./ChatInput";
import MemberSidebar from "./MemberSidebar";

export default function ChatRoom({ roomId }: { roomId: string }) {
  const router = useRouter();
  const setActiveRoom = useChatStore((state) => state.setActiveRoom);
  const { data: me } = useMe();
  const isAuthenticated = Boolean(me);

  const { data: roomResponse, isError: isRoomMissing } = useRoom(roomId, isAuthenticated);
  const room = roomResponse?.data;
  const isMember = room?.isMember === true;
  // Direct messages have their own page (/chat/dm/...): the effect below sends them there.
  const isDirectMessage = !!room?.isDirectMessage;

  const displayRoomName = room?.name ?? "Loading...";

  // Opened from a link or after a refresh: the room itself says whether this person
  // can be here. Not a member -> the lobby (where they can join); gone -> the lobby.
  useEffect(() => {
    if (isRoomMissing) {
      toast.error("That room doesn't exist any more.", { id: "room-missing" });
      router.replace("/chat");
      return;
    }
    if (!room) return;
    if (room.isDirectMessage) {
      router.replace(`/chat/dm/${roomId}`);
      return;
    }
    if (!room.isMember) {
      toast(`Join ${room.name} to read and send messages.`, { id: "join-first" });
      router.replace("/chat");
    }
  }, [isRoomMissing, room, roomId, router]);

  const { isSuccess: isChatHistoryLoaded } = useRoomMessages(roomId, isMember);

  const { sendWebSocketMessage, isConnected } = useChatWebSocket();
  const { marker: unreadMarker, isNoted: isUnreadNoted } = useRoomRead(roomId, isMember);

  useEffect(() => {
    if (!roomId || !isAuthenticated || !isConnected || !isMember || !isChatHistoryLoaded) return;

    setActiveRoom(roomId);

    sendWebSocketMessage(WsClientAction.SUBSCRIBE_ROOM, roomId, {});

    return () => {
      if (isConnected) {
        sendWebSocketMessage(WsClientAction.UNSUBSCRIBE_ROOM, roomId, {});
      }
      setActiveRoom(null);
    };
  }, [roomId, isAuthenticated, isConnected, isMember, isChatHistoryLoaded, sendWebSocketMessage, setActiveRoom]);

  if (!isAuthenticated) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Authenticating...
        </p>
      </div>
    );
  }

  if (!isMember || !isConnected || !isChatHistoryLoaded || !isUnreadNoted) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-sm font-medium text-muted-foreground">
          Opening {room?.name ?? "the room"}...
        </p>
      </div>
    );
  }

  return (
    <ChatRoomLayout
      roomId={roomId}
      roomName={displayRoomName}
      room={isDirectMessage ? null : room}
      sidebar={
        isDirectMessage ? null : (
          <MemberSidebar
            roomId={roomId}
            ownerId={room?.ownerId ?? null}
            sendWebSocketMessage={sendWebSocketMessage}
          />
        )
      }
      input={<ChatInput roomId={roomId} />}
    >
      <MessageFeed
        roomId={roomId}
        roomName={displayRoomName}
        sendWebSocketMessage={sendWebSocketMessage}
        unreadMarker={unreadMarker}
      />
    </ChatRoomLayout>
  );
}
