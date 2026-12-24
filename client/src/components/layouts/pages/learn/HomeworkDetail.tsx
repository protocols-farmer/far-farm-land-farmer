// src/components/layouts/pages/learn/HomeworkDetail.tsx
//
// /learn/classes/[classId]/homework/[homeworkId]: routes between the owner's draft
// editor, the owner's published grading dashboard, and the participant's take/review UI.
"use client";

import Link from "next/link";
import { ArrowLeft, ClipboardList, Loader2 } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useClassDetail } from "@/lib/features/learn/learnClassesQueries";
import { useHomeworkDetail } from "@/lib/features/learn/learnHomeworkQueries";

import { Button } from "@/components/ui/button";
import HomeworkDraftEditor from "./HomeworkDraftEditor";
import HomeworkGradeView from "./HomeworkGradeView";
import HomeworkTakeView from "./HomeworkTakeView";

export default function HomeworkDetail({ classId, homeworkId }: { classId: string; homeworkId: string }) {
  const { data: classData, isLoading: classLoading } = useClassDetail(classId);
  const { data: hwData, isLoading: hwLoading, isError, error, refetch } = useHomeworkDetail(classId, homeworkId);

  if (classLoading || hwLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const learnClass = classData?.data.class;
  const homework = hwData?.data.homework;

  if (isError || !homework || !learnClass) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center bg-muted text-muted-foreground">
          <ClipboardList className="h-6 w-6" />
        </span>
        <h1 className="text-xl font-bold">We couldn&apos;t open this homework</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {getErrorMessage(error, "It may have been deleted, or it hasn't been published yet.")}
        </p>
        <Button asChild variant="outline" className="font-bold">
          <Link href={`/learn/classes/${classId}?tab=homework`}>Back to class</Link>
        </Button>
      </div>
    );
  }

  const isOwner = learnClass.role === "owner";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <header className="space-y-2">
          <Link
            href={`/learn/classes/${classId}?tab=homework`}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {learnClass.name} · Homework
          </Link>
          <h1 className="break-words text-2xl font-bold leading-tight md:text-3xl">{homework.title}</h1>
        </header>

        {isOwner ? (
          homework.status === "draft" ? (
            <HomeworkDraftEditor key={homework.id} classId={classId} homework={homework} />
          ) : (
            <HomeworkGradeView classId={classId} homework={homework} />
          )
        ) : (
          <HomeworkTakeView
            key={`${homework.mySubmissionDetail?.id ?? "none"}-${homework.mySubmissionDetail?.status ?? "none"}`}
            classId={classId}
            homework={homework}
            onRefresh={() => void refetch()}
          />
        )}
      </div>
    </div>
  );
}
