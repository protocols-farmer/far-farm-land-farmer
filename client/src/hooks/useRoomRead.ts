// src/hooks/useRoomRead.ts
//
// Opening a room reads it: the unread state is noted first (for the "N new messages"
// line), then the room is marked read. Coming back to the tab reads it again.
// Messages arriving while the room is on screen are read by useChatSocketEvents.
import { useEffect, useState } from "react";
import { useMarkRoomRead, useUnread } from "@/lib/features/chat/chatQueries";

export interface UnreadMarker {
  lastReadAt: string;
  unreadCount: number;
  mentionCount: number;
}

export const useRoomRead = (roomId: string, enabled: boolean) => {
  const { data: unread, isSuccess } = useUnread(enabled);
  // mutate is stable across renders, so the effects below don't re-run for it.
  const { mutate: markRoomRead } = useMarkRoomRead();
  // Noted once per room, before marking it read.
  const [marker, setMarker] = useState<{ roomId: string; value: UnreadMarker | null } | null>(null);

  const row = unread?.data?.find((r) => r.roomId === roomId);
  const isNoted = marker?.roomId === roomId;

  // Noted during render (no extra pass), then marked read once noted.
  if (enabled && isSuccess && !isNoted) {
    setMarker({
      roomId,
      value: row
        ? { lastReadAt: row.lastReadAt, unreadCount: row.unreadCount, mentionCount: row.mentionCount }
        : null,
    });
  }
  useEffect(() => {
    if (enabled && isNoted) markRoomRead(roomId);
  }, [enabled, isNoted, roomId, markRoomRead]);

  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") markRoomRead(roomId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [enabled, roomId, markRoomRead]);

  return { marker: isNoted ? marker.value : null, isNoted };
};
