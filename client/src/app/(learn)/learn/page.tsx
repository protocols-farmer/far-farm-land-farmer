// src/app/(learn)/learn/page.tsx
import { Suspense } from "react";
import LearnLibrary from "@/components/layouts/pages/learn/LearnLibrary";

export default function LearnPage() {
  return (
    // The shelf and the search come from the address (useSearchParams needs Suspense).
    <Suspense>
      <LearnLibrary />
    </Suspense>
  );
}
