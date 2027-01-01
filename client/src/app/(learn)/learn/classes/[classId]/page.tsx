// src/app/(learn)/learn/classes/[classId]/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import ClassDetail from "@/components/layouts/pages/learn/ClassDetail";

export const metadata: Metadata = {
  title: "Class",
  description: "Study materials, class members, private chat, and homework on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function LearnClassDetailPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  return (
    <Suspense>
      <ClassDetail key={classId} classId={classId} />
    </Suspense>
  );
}
