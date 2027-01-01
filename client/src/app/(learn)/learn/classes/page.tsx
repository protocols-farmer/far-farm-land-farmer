// src/app/(learn)/learn/classes/page.tsx
import type { Metadata } from "next";
import LearnClasses from "@/components/layouts/pages/learn/LearnClasses";

export const metadata: Metadata = {
  title: "Classes",
  description:
    "Create and join study classes on Far Farm Land with shared materials, private class chat, and homework.",
  robots: { index: false, follow: false },
};

export default function LearnClassesPage() {
  return <LearnClasses />;
}
