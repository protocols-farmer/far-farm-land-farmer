// src/app/(chat)/chat/pub/[roomId]/page.tsx
import type { Metadata } from "next";
import ChatRoom from "@/components/layouts/pages/chat/ChatRoom";

export const metadata: Metadata = {
  title: "Chat room",
  description: "Live community or class chat room on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function ChatRoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <ChatRoom roomId={roomId} />
    </div>
  );
}
