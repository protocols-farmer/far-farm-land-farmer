// src/app/(learn)/learn/ai/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import AiStudy from "@/components/layouts/pages/learn/AiStudy";

export const metadata: Metadata = {
  title: "Ask AI",
  description:
    "Study with your own Gemini, Claude, or OpenAI key across your Far Farm Land library, classes, homework, and community.",
  robots: { index: false, follow: false },
};

export default function LearnAiPage() {
  return (
    // The open chat comes from the address (useSearchParams needs Suspense).
    <Suspense>
      <AiStudy />
    </Suspense>
  );
}
