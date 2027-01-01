// src/app/(chat)/chat/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import ChatLobby from "@/components/layouts/pages/chat/ChatLobby";

export const metadata: Metadata = {
  title: "Chat",
  description: "Public rooms, private class chats, direct messages, and voice/video calls on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default function ChatPage() {
  return (
    // The lobby scrolls under chat's top bar (the page itself doesn't).
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      {/* useSearchParams inside the lobby (tab, search, category) needs a Suspense boundary. */}
      <Suspense>
        <ChatLobby />
      </Suspense>
    </div>
  );
}
