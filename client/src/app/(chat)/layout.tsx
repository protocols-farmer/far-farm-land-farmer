// src/app/(chat)/layout.tsx
//
// Chat is its own full-screen section: no site sidebar, header, footer or bottom bar.
// The page never scrolls; inside a room only the messages and the member list do,
// and the lobby scrolls in the area under the bar. Providers come from the root layout.
import ChatTopBar from "@/components/layouts/chat/ChatTopBar";

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="relative flex flex-col overflow-hidden"
      style={{
        height:
          "calc(100dvh - var(--maintenance-banner-h, 0px) - var(--announcement-banner-h, 0px) - var(--verification-banner-h, 0px))",
      }}
    >
      <ChatTopBar />
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}
