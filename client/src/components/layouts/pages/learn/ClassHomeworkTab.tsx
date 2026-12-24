// src/components/layouts/pages/learn/ClassHomeworkTab.tsx
//
// The Homework tab on /learn/classes/[classId]. Owners create drafts and see grading /
// appeal counts; participants see published homeworks with their status and score.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import toast from "react-hot-toast";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Loader2,
  Plus,
  Timer,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useClassHomeworks, useCreateHomework } from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatLateDuration,
  LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS,
  type LearnHomeworkSummary,
} from "@/lib/features/learn/learnTypes";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FlourishOrnate } from "@/components/shared/flourishes";

function HomeworkCard({
  homework,
  classId,
  isOwner,
}: {
  homework: LearnHomeworkSummary;
  classId: string;
  isOwner: boolean;
}) {
  const href = `/learn/classes/${classId}/homework/${homework.id}`;
  const sub = homework.mySubmission;

  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-4 transition-colors hover:border-primary/60">
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
          {isOwner ? (
            <>
              <span
                className={
                  homework.status === "published"
                    ? "bg-primary/15 px-2 py-0.5 text-primary"
                    : "bg-muted px-2 py-0.5 text-muted-foreground"
                }
              >
                {homework.status === "published" ? "Published" : "Draft"}
              </span>
              {homework.appealedCount > 0 && (
                <span className="bg-destructive/15 px-2 py-0.5 text-destructive">
                  {homework.appealedCount} {homework.appealedCount === 1 ? "appeal" : "appeals"}
                </span>
              )}
              {homework.submittedCount > 0 && (
                <span className="bg-primary px-2 py-0.5 text-primary-foreground">
                  {homework.submittedCount} to grade
                </span>
              )}
            </>
          ) : sub ? (
            <>
              <span
                className={
                  sub.status === "corrected" || sub.status === "resolved"
                    ? "bg-primary/15 px-2 py-0.5 text-primary"
                    : sub.status === "appealed"
                      ? "bg-destructive/15 px-2 py-0.5 text-destructive"
                      : "bg-muted px-2 py-0.5 text-muted-foreground"
                }
              >
                {LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[sub.status]}
                {(sub.status === "corrected" || sub.status === "resolved") && sub.totalScore !== null
                  ? ` · ${sub.totalScore}/${sub.maxScore}`
                  : ""}
              </span>
              {sub.isLate && (
                <span className="bg-destructive/10 px-2 py-0.5 text-destructive">
                  {formatLateDuration(sub.lateSeconds)}
                </span>
              )}
            </>
          ) : (
            <span className="bg-muted px-2 py-0.5 text-muted-foreground">Not started</span>
          )}
        </div>
        <span className="text-xs font-medium text-muted-foreground">
          {homework.questionCount} {homework.questionCount === 1 ? "question" : "questions"} · {homework.maxScore} pts
        </span>
      </div>

      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary/15 text-primary">
          <ClipboardList className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <Link href={href} className="line-clamp-2 break-words text-base font-semibold hover:text-primary hover:underline">
            <span className="absolute inset-0" aria-hidden />
            {homework.title}
          </Link>
          {homework.instructions && (
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{homework.instructions}</p>
          )}
        </div>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
        {homework.dueAt && (
          <span className="inline-flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5" />
            Due {format(new Date(homework.dueAt), "MMM d, HH:mm")}
          </span>
        )}
        {homework.closesAt && homework.closesAt !== homework.dueAt && (
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" />
            Closes {format(new Date(homework.closesAt), "MMM d, HH:mm")}
          </span>
        )}
        {homework.timeLimitMinutes !== null && (
          <span className="inline-flex items-center gap-1">
            <Timer className="h-3.5 w-3.5" />
            {homework.timeLimitMinutes} min timer
          </span>
        )}
        {isOwner && homework.status === "published" && (
          <span className="ml-auto inline-flex items-center gap-1 font-medium">
            <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
            {homework.gradedCount + homework.submittedCount + homework.appealedCount}/{homework.totalStudents} turned in
          </span>
        )}
      </div>
    </Card>
  );
}

export default function ClassHomeworkTab({ classId, isOwner }: { classId: string; isOwner: boolean }) {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useClassHomeworks(classId);
  const createHomework = useCreateHomework();
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");

  const homeworks = data?.data.homeworks ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    try {
      const res = await createHomework.mutateAsync({ classId, title });
      toast.success("Draft created.");
      setNewOpen(false);
      setNewTitle("");
      router.push(`/learn/classes/${classId}/homework/${res.data.homework.id}`);
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't create the homework."));
    }
  };

  return (
    <section className="space-y-5" aria-label="Class homework">
      {isOwner && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Build homework as a draft, then publish when ready. Questions lock once published.
          </p>
          <Button size="sm" onClick={() => setNewOpen(true)} className="shrink-0 font-bold">
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            New homework
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="space-y-3 border bg-card p-4">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-3 border border-dashed bg-muted/20 p-10 text-center">
          <AlertCircle className="h-5 w-5 text-muted-foreground" />
          <p className="text-sm font-semibold">We couldn&apos;t load the homework list.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()} className="font-bold">
            Retry
          </Button>
        </div>
      ) : homeworks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 border border-dashed bg-muted/15 p-12 text-center">
          <ClipboardList className="h-6 w-6 text-muted-foreground" />
          <div className="space-y-1">
            <p className="font-semibold">No homework yet</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {isOwner
                ? "Create your first homework draft with multiple choice, short/long answers, or file uploads."
                : "The class owner hasn't published any homework yet."}
            </p>
          </div>
          {isOwner && (
            <Button size="sm" onClick={() => setNewOpen(true)} className="mt-1 font-bold">
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Create homework
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {homeworks.map((hw) => (
            <HomeworkCard key={hw.id} homework={hw} classId={classId} isOwner={isOwner} />
          ))}
        </div>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New homework draft</DialogTitle>
            <DialogDescription>
              Start with a title — you&apos;ll add questions, deadlines, and an optional timer next before publishing.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-hw-title">Title</Label>
              <Input
                id="new-hw-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Week 2 Soil Lab Quiz"
                maxLength={150}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createHomework.isPending || !newTitle.trim()} className="font-bold">
                {createHomework.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
