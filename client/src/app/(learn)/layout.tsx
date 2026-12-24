// src/app/(learn)/layout.tsx
//
// Learn is its own full-screen section, like chat: no site sidebar, header, footer or
// bottom bar, only its slim top bar. The page never scrolls; each area inside does.
import LearnTopBar from "@/components/layouts/learn/LearnTopBar";
import LearnGate from "@/components/layouts/learn/LearnGate";

export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <LearnTopBar />
      <main className="flex min-h-0 flex-1 flex-col">
        <LearnGate>{children}</LearnGate>
      </main>
    </div>
  );
}
