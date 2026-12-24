// src/app/(learn)/learn/classes/[classId]/homework/[homeworkId]/page.tsx
import HomeworkDetail from "@/components/layouts/pages/learn/HomeworkDetail";

export default async function LearnHomeworkDetailPage({
  params,
}: {
  params: Promise<{ classId: string; homeworkId: string }>;
}) {
  const { classId, homeworkId } = await params;
  return <HomeworkDetail key={homeworkId} classId={classId} homeworkId={homeworkId} />;
}
