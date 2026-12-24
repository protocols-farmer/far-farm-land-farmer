// src/app/(chat)/chat/dm/[roomId]/page.tsx
import DirectMessageRoom from "@/components/layouts/pages/chat/DirectMessageRoom";

export default async function DirectMessagePage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-background">
      <DirectMessageRoom roomId={roomId} />
    </div>
  );
}
