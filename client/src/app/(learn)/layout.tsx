// src/app/(learn)/layout.tsx
//
// Learn is its own full-screen section, like chat: no site sidebar, header, footer or
// bottom bar, only its slim top bar. The page never scrolls; each area inside does.
import LearnTopBar from "@/components/layouts/learn/LearnTopBar";
import LearnGate from "@/components/layouts/learn/LearnGate";

export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="relative flex flex-col overflow-hidden"
      style={{
        height:
          "calc(100dvh - var(--maintenance-banner-h, 0px) - var(--announcement-banner-h, 0px) - var(--verification-banner-h, 0px))",
      }}
    >
      <LearnTopBar />
      <main className="flex min-h-0 flex-1 flex-col">
        <LearnGate>{children}</LearnGate>
      </main>
    </div>
  );
}
