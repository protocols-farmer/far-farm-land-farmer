// src/app/(learn)/learn/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import LearnLibrary from "@/components/layouts/pages/learn/LearnLibrary";

export const metadata: Metadata = {
  title: "Learn library",
  description:
    "Organize study shelves, upload PDFs and notes, listen aloud, and study with your own AI tutor on Far Farm Land.",
};

export default function LearnPage() {
  return (
    // The shelf and the search come from the address (useSearchParams needs Suspense).
    <Suspense>
      <LearnLibrary />
    </Suspense>
  );
}
