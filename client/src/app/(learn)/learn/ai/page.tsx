// src/app/(learn)/learn/ai/page.tsx
import { Suspense } from "react";
import AiStudy from "@/components/layouts/pages/learn/AiStudy";

export default function LearnAiPage() {
  return (
    // The open chat comes from the address (useSearchParams needs Suspense).
    <Suspense>
      <AiStudy />
    </Suspense>
  );
}
