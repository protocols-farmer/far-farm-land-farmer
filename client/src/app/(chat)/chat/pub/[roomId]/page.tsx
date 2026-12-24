// src/app/(chat)/chat/pub/[roomId]/page.tsx
import ChatRoom from "@/components/layouts/pages/chat/ChatRoom";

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
