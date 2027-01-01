// src/app/(learn)/learn/classes/[classId]/homework/[homeworkId]/page.tsx
import type { Metadata } from "next";
import HomeworkDetail from "@/components/layouts/pages/learn/HomeworkDetail";

export const metadata: Metadata = {
  title: "Homework",
  description: "Complete, review, or grade class homework on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function LearnHomeworkDetailPage({
  params,
}: {
  params: Promise<{ classId: string; homeworkId: string }>;
}) {
  const { classId, homeworkId } = await params;
  return <HomeworkDetail key={homeworkId} classId={classId} homeworkId={homeworkId} />;
}
