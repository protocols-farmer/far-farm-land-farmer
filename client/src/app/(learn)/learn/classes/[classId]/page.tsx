// src/app/(learn)/learn/classes/[classId]/page.tsx
import { Suspense } from "react";
import ClassDetail from "@/components/layouts/pages/learn/ClassDetail";

export default async function LearnClassDetailPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  return (
    <Suspense>
      <ClassDetail key={classId} classId={classId} />
    </Suspense>
  );
}
