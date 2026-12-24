// src/app/(chat)/chat/page.tsx
import { Suspense } from "react";
import ChatLobby from "@/components/layouts/pages/chat/ChatLobby";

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
