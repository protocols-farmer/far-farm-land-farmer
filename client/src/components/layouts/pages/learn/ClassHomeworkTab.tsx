// src/components/layouts/pages/learn/ClassHomeworkTab.tsx
//
// Dedicated Homework tabs inside a class (/learn/classes/[classId]?tab=homework&hwTab=...):
//   - Teacher (6 tabs): Drafts | Published | Ungraded | Graded | Released | Appeals
//   - Student (4 tabs): Pending | Submitted | Graded | Appeals
// Horizontally scrollable tab strip on mobile; zero filter dropdown clutter.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import {
  AlertCircle,
  Clock,
  Loader2,
  Plus,
  Send,
  Timer,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  useCreateHomework,
  useDecideHomeworkAppeal,
  useHomeworkWorkspace,
  useReleaseAllHomeworkGrades,
  useReleaseHomeworkSubmission,
  useSetAllHomeworkAppealAccess,
  useSetHomeworkAppealAccess,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatLateDuration,
  formatPoints,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_TITLE_MAX_LENGTH,
  type LearnHomeworkAppeal,
  type LearnHomeworkSubmissionSummary,
  type LearnHomeworkSummary,
} from "@/lib/features/learn/learnTypes";
import { homeworkTitleFormSchema, type HomeworkTitleFormValues } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { LearnInlineError } from "./LearnInlineError";

type TeacherHwTab = "drafts" | "published" | "ungraded" | "graded" | "released" | "appeals";
type StudentHwTab = "homeworks" | "submitted" | "graded" | "appeals";
type StudentSortMode = "all" | "due" | "latest";

const TEACHER_TABS: readonly { id: TeacherHwTab; label: string }[] = [
  { id: "drafts", label: "Drafts" },
  { id: "published", label: "Published" },
  { id: "ungraded", label: "Ungraded" },
  { id: "graded", label: "Graded" },
  { id: "released", label: "Released" },
  { id: "appeals", label: "Appeals" },
];

const STUDENT_TABS: readonly { id: StudentHwTab; label: string }[] = [
  { id: "homeworks", label: "Pending" },
  { id: "submitted", label: "Submitted" },
  { id: "graded", label: "Graded" },
  { id: "appeals", label: "Appeals" },
];

const formatDateShort = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const isDueSoonOrOverdue = (dueAt: string | null, nowMs: number): "overdue" | "soon" | null => {
  if (!dueAt) return null;
  const diff = new Date(dueAt).getTime() - nowMs;
  if (diff <= 0) return "overdue";
  if (diff <= 24 * 60 * 60 * 1000) return "soon";
  return null;
};

// ================================================================ Teacher Homework Card (Drafts & Published)

function TeacherHomeworkCard({ classId, hw }: { classId: string; hw: LearnHomeworkSummary }) {
  const isDraft = hw.status === "draft";
  return (
    <Card className="border bg-card p-4 transition-colors hover:border-primary/40">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/learn/classes/${classId}/homework/${hw.id}`}
              className="truncate text-base font-bold transition-colors hover:text-primary"
            >
              {hw.title}
            </Link>
            <span
              className={cn(
                "px-2 py-0.5 text-[11px] font-bold",
                isDraft ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary",
              )}
            >
              {isDraft ? "Draft" : "Published"}
            </span>
            {hw.hasMarkingScheme ? (
              <span className="border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-semibold text-primary">
                Marking scheme ready
              </span>
            ) : (
              <span className="border px-2 py-0.5 text-[11px] text-muted-foreground">No marking scheme</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              {hw.questionCount} {hw.questionCount === 1 ? "question" : "questions"} · {formatPoints(hw.maxScore)} pts
            </span>
            {hw.dueAt && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" /> Due {formatDateShort(hw.dueAt)}
              </span>
            )}
            {hw.timeLimitMinutes !== null && (
              <span className="inline-flex items-center gap-1">
                <Timer className="h-3 w-3" /> {hw.timeLimitMinutes} min limit
              </span>
            )}
          </div>

          {!isDraft && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-muted-foreground">
              <span>{hw.submittedCount} ungraded</span>
              <span>{hw.gradedCount} graded</span>
              <span>
                {hw.releasedCount}/{hw.totalStudents} released
              </span>
              {hw.appealedCount > 0 && (
                <span className="font-bold text-destructive">
                  {hw.appealedCount} {hw.appealedCount === 1 ? "appeal" : "appeals"}
                </span>
              )}
            </div>
          )}
        </div>

        <Button asChild size="sm" variant={isDraft ? "default" : "outline"} className="shrink-0 font-bold">
          <Link href={`/learn/classes/${classId}/homework/${hw.id}`}>{isDraft ? "Edit draft" : "Open"}</Link>
        </Button>
      </div>
    </Card>
  );
}

// ================================================================ Teacher Appeal Card

function TeacherAppealCard({
  classId,
  appeal,
  onError,
}: {
  classId: string;
  appeal: LearnHomeworkAppeal;
  onError: (msg: string | null) => void;
}) {
  const decideAppeal = useDecideHomeworkAppeal();
  const [comment, setComment] = useState("");
  const [allowReappeal, setAllowReappeal] = useState(false);

  const handleDecision = async (decision: "approved" | "rejected") => {
    onError(null);
    if (decision === "rejected" && !comment.trim()) {
      onError("Please write a short comment explaining why the appeal was not approved.");
      return;
    }
    try {
      await decideAppeal.mutateAsync({
        classId,
        homeworkId: appeal.homeworkId,
        submissionId: appeal.submissionId,
        decision,
        teacherComment: comment.trim(),
        allowReappeal: decision === "rejected" ? allowReappeal : false,
      });
      toast.success(
        decision === "approved"
          ? "Appeal approved. Moved to Ungraded for re-grading."
          : allowReappeal
            ? "Appeal not approved. Student notified (further appeal allowed)."
            : "Appeal not approved. Appeals closed for this submission.",
      );
    } catch (err) {
      onError(getErrorMessage(err, "We couldn't save that appeal decision."));
    }
  };

  return (
    <Card className="space-y-4 border border-[var(--grade-missed-border)] bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="h-9 w-9 shrink-0 border">
            <AvatarImage src={appeal.student.profileImage || undefined} />
            <AvatarFallback className="bg-muted text-xs font-bold">
              {appeal.student.username.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">
              {appeal.student.displayName}{" "}
              <span className="font-normal text-muted-foreground">@{appeal.student.username}</span>
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {appeal.homeworkTitle} · Appeal #{appeal.roundNumber} · Current score:{" "}
              <span className="font-semibold text-foreground tabular-nums">
                {formatPoints(appeal.previousScore ?? 0)}/{formatPoints(appeal.maxScore)}
              </span>
            </p>
          </div>
        </div>
        <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
          <Link href={`/learn/classes/${classId}/homework/${appeal.homeworkId}?sub=${appeal.submissionId}`}>
            View submission
          </Link>
        </Button>
      </div>

      <div className="border bg-muted/25 p-3">
        <p className="text-[11px] font-bold text-muted-foreground">
          Student&apos;s appeal · {formatDistanceToNow(new Date(appeal.createdAt), { addSuffix: true })}
        </p>
        <p className="mt-1 whitespace-pre-wrap text-sm">{appeal.studentMessage}</p>
      </div>

      <div className="space-y-3 border-t pt-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`appeal-comment-${appeal.id}`} className="text-xs font-bold">
              Teacher comment (optional for approve, required for not approved)
            </Label>
            <FieldCounter count={comment.length} max={LEARN_HOMEWORK_APPEAL_MAX_LENGTH} />
          </div>
          <Textarea
            id={`appeal-comment-${appeal.id}`}
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={LEARN_HOMEWORK_APPEAL_MAX_LENGTH}
            className="max-h-36 overflow-y-auto text-sm"
            placeholder="Explain your decision to the student..."
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={allowReappeal} onCheckedChange={(v) => setAllowReappeal(v === true)} />
          <span>If not approved, allow student to appeal again (leave unchecked to close further appeals)</span>
        </label>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={decideAppeal.isPending}
            onClick={() => void handleDecision("rejected")}
            className="font-bold text-destructive hover:text-destructive"
          >
            {decideAppeal.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {allowReappeal ? "Not approved (allow re-appeal)" : "Not approved (close appeals)"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={decideAppeal.isPending}
            onClick={() => void handleDecision("approved")}
            className="font-bold"
          >
            {decideAppeal.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Approve &amp; move to Ungraded
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ================================================================ Teacher Graded Submission Card (Pre-Release)

function TeacherGradedRowCard({
  classId,
  sub,
  onError,
}: {
  classId: string;
  sub: LearnHomeworkSubmissionSummary;
  onError: (msg: string | null) => void;
}) {
  const releaseSub = useReleaseHomeworkSubmission();
  const [canAppeal, setCanAppeal] = useState(false);

  const handleRelease = async () => {
    onError(null);
    try {
      await releaseSub.mutateAsync({
        classId,
        homeworkId: sub.homeworkId,
        submissionId: sub.id,
        canAppeal,
      });
      toast.success(
        canAppeal
          ? `Released ${sub.student.displayName}'s mark (appeals open).`
          : `Released ${sub.student.displayName}'s final mark (appeals closed).`,
      );
    } catch (err) {
      onError(getErrorMessage(err, "We couldn't release that mark."));
    }
  };

  return (
    <Card className="border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="h-9 w-9 shrink-0 border">
            <AvatarImage src={sub.student.profileImage || undefined} />
            <AvatarFallback className="bg-muted text-xs font-bold">
              {sub.student.username.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-bold">{sub.student.displayName}</p>
              <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold tabular-nums text-primary">
                {formatPoints(sub.totalScore ?? 0)} / {formatPoints(sub.maxScore)}
              </span>
              {sub.appealRegradePending && (
                <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                  Appeal re-grade
                </span>
              )}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {sub.homeworkTitle}
              {sub.gradedAt && ` · Graded ${formatDistanceToNow(new Date(sub.gradedAt), { addSuffix: true })}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox checked={canAppeal} onCheckedChange={(v) => setCanAppeal(v === true)} />
            <span>{sub.appealRegradePending ? "Allow re-appeal" : "Allow appeal"}</span>
          </label>
          <Button asChild size="sm" variant="outline" className="font-bold">
            <Link href={`/learn/classes/${classId}/homework/${sub.homeworkId}?sub=${sub.id}`}>Edit grade</Link>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={releaseSub.isPending}
            onClick={() => void handleRelease()}
            className="font-bold"
          >
            {releaseSub.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="mr-1.5 h-3.5 w-3.5" />
            )}
            Release
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ================================================================ Main Component

export default function ClassHomeworkTab({ classId, isOwner }: { classId: string; isOwner: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data, isLoading, isError, refetch } = useHomeworkWorkspace(classId);
  const createHomework = useCreateHomework();
  const releaseAll = useReleaseAllHomeworkGrades();
  const setAppealAccess = useSetHomeworkAppealAccess();
  const setAllAppealAccess = useSetAllHomeworkAppealAccess();

  const [newOpen, setNewOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [releaseAllCanAppeal, setReleaseAllCanAppeal] = useState(false);
  const [studentSort, setStudentSort] = useState<StudentSortMode>("all");
  const [togglingSubId, setTogglingSubId] = useState<string | null>(null);
  const [bulkAppealTarget, setBulkAppealTarget] = useState<"open" | "close" | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const form = useForm<HomeworkTitleFormValues>({
    resolver: zodResolver(homeworkTitleFormSchema) as Resolver<HomeworkTitleFormValues>,
    defaultValues: { title: "" },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";

  const rawHwTab = searchParams.get("hwTab");
  const teacherTab: TeacherHwTab = TEACHER_TABS.some((t) => t.id === rawHwTab)
    ? (rawHwTab as TeacherHwTab)
    : "published";
  const studentTab: StudentHwTab = STUDENT_TABS.some((t) => t.id === rawHwTab)
    ? (rawHwTab as StudentHwTab)
    : "homeworks";

  const setHwTab = (next: string) => {
    setActionError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "homework");
    params.set("hwTab", next);
    router.replace(`/learn/classes/${classId}?${params.toString()}`, { scroll: false });
    void refetch();
  };

  const handleOpenChange = (next: boolean) => {
    setCreateError(null);
    if (!next) form.reset();
    setNewOpen(next);
  };

  const onSubmit = async (values: HomeworkTitleFormValues) => {
    setCreateError(null);
    try {
      const res = await createHomework.mutateAsync({ classId, title: values.title });
      toast.success("Draft created.");
      setNewOpen(false);
      form.reset();
      router.push(`/learn/classes/${classId}/homework/${res.data.homework.id}`);
    } catch (err) {
      setCreateError(getErrorMessage(err, "We couldn't create the homework."));
    }
  };

  const handleReleaseAll = async () => {
    setActionError(null);
    try {
      const res = await releaseAll.mutateAsync({ classId, canAppeal: releaseAllCanAppeal });
      toast.success(
        res.data.releasedCount === 1
          ? "1 grade released to student."
          : `${res.data.releasedCount} grades released to students.`,
      );
    } catch (err) {
      setActionError(getErrorMessage(err, "We couldn't release those grades."));
    }
  };

  const handleToggleReleasedAppeal = async (sub: LearnHomeworkSubmissionSummary, nextCanAppeal: boolean) => {
    setActionError(null);
    setTogglingSubId(sub.id);
    try {
      await setAppealAccess.mutateAsync({
        classId,
        homeworkId: sub.homeworkId,
        submissionId: sub.id,
        canAppeal: nextCanAppeal,
      });
      toast.success(nextCanAppeal ? "Appeals re-opened for this student." : "Appeals closed (mark is now final).");
    } catch (err) {
      setActionError(getErrorMessage(err, "We couldn't update appeal access."));
    } finally {
      setTogglingSubId(null);
    }
  };

  const handleSetAllReleasedAppeals = async (nextCanAppeal: boolean) => {
    setActionError(null);
    setBulkAppealTarget(nextCanAppeal ? "open" : "close");
    try {
      const res = await setAllAppealAccess.mutateAsync({ classId, canAppeal: nextCanAppeal });
      const n = res.data.updatedCount;
      if (n === 0) {
        toast.success(nextCanAppeal ? "Appeals are already open on all released marks." : "Appeals are already closed on all released marks.");
      } else {
        toast.success(
          nextCanAppeal
            ? `Opened appeals on ${n} released ${n === 1 ? "mark" : "marks"}.`
            : `Closed appeals on ${n} released ${n === 1 ? "mark" : "marks"}.`,
        );
      }
    } catch (err) {
      setActionError(getErrorMessage(err, "We couldn't update appeal access."));
    } finally {
      setBulkAppealTarget(null);
    }
  };

  const workspace = data?.data.workspace;

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (isError || !workspace) {
    return (
      <div className="flex flex-col items-start gap-2 border border-dashed p-6 text-left">
        <p className="text-sm font-semibold">We couldn&apos;t load homework.</p>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  // ================================================================ TEACHER 6-TAB VIEW
  if (isOwner && workspace.role === "owner") {
    const counts: Record<TeacherHwTab, number> = {
      drafts: workspace.drafts.length,
      published: workspace.published.length,
      ungraded: workspace.ungraded.length,
      graded: workspace.graded.length,
      released: workspace.released.length,
      appeals: workspace.appeals.length,
    };

    return (
      <section className="space-y-5" aria-label="Teacher homework workspace">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex max-w-full items-center gap-1 overflow-x-auto border-b pb-1"
            role="tablist"
            aria-label="Homework workflow tabs"
          >
            {TEACHER_TABS.map((tab) => {
              const active = teacherTab === tab.id;
              const count = counts[tab.id];
              const urgent = (tab.id === "appeals" || tab.id === "ungraded") && count > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setHwTab(tab.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors",
                    active
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      "px-1.5 py-px text-[10px] font-bold tabular-nums",
                      urgent
                        ? "bg-destructive/15 text-destructive"
                        : active
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <Button size="sm" onClick={() => setNewOpen(true)} className="shrink-0 font-bold">
            <Plus className="mr-1.5 h-3.5 w-3.5" /> New homework
          </Button>
        </div>

        <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />

        {/* Tab 1: Drafts */}
        {teacherTab === "drafts" && (
          <div className="space-y-3">
            {workspace.drafts.length === 0 ? (
              <div className="flex flex-col items-start gap-3 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">No drafts</h3>
                <p className="max-w-md text-sm text-muted-foreground">
                  Create a draft to write instructions, add questions, set points, and upload a marking scheme before
                  publishing.
                </p>
                <Button size="sm" onClick={() => setNewOpen(true)} className="font-bold">
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> New homework
                </Button>
              </div>
            ) : (
              workspace.drafts.map((hw) => <TeacherHomeworkCard key={hw.id} classId={classId} hw={hw} />)
            )}
          </div>
        )}

        {/* Tab 2: Published */}
        {teacherTab === "published" && (
          <div className="space-y-3">
            {workspace.published.length === 0 ? (
              <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">No published homework yet</h3>
                <p className="max-w-md text-sm text-muted-foreground">
                  Publish a draft from the Drafts tab so students can start answering.
                </p>
              </div>
            ) : (
              workspace.published.map((hw) => <TeacherHomeworkCard key={hw.id} classId={classId} hw={hw} />)
            )}
          </div>
        )}

        {/* Tab 3: Ungraded */}
        {teacherTab === "ungraded" && (
          <div className="space-y-3">
            {workspace.ungraded.length === 0 ? (
              <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">All caught up</h3>
                <p className="text-sm text-muted-foreground">No submitted work is waiting to be graded right now.</p>
              </div>
            ) : (
              workspace.ungraded.map((sub) => (
                <Card
                  key={sub.id}
                  className={cn(
                    "border bg-card p-4",
                    sub.appealRegradePending && "border-[var(--grade-missed-border)] bg-[var(--grade-missed-bg)]",
                  )}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="h-9 w-9 shrink-0 border">
                        <AvatarImage src={sub.student.profileImage || undefined} />
                        <AvatarFallback className="bg-muted text-xs font-bold">
                          {sub.student.username.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold">{sub.student.displayName}</p>
                          {sub.appealRegradePending && (
                            <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                              Approved appeal (re-grade)
                            </span>
                          )}
                          {sub.isLate && (
                            <span className="bg-destructive/15 px-1.5 py-0.5 text-[11px] font-bold text-destructive">
                              {formatLateDuration(sub.lateSeconds)}
                            </span>
                          )}
                          {sub.aiDraft && (
                            <span className="bg-primary/15 px-1.5 py-0.5 text-[11px] font-bold text-primary">
                              AI draft: {formatPoints(sub.aiDraft.totalScore)}/{formatPoints(sub.maxScore)}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {sub.homeworkTitle}
                          {sub.submittedAt &&
                            ` · Submitted ${formatDistanceToNow(new Date(sub.submittedAt), { addSuffix: true })}`}
                          {sub.hasMarkingScheme ? " · Manual or AI grade" : " · Manual grade only"}
                        </p>
                      </div>
                    </div>
                    <Button asChild size="sm" className="shrink-0 font-bold">
                      <Link href={`/learn/classes/${classId}/homework/${sub.homeworkId}?sub=${sub.id}`}>
                        Grade now
                      </Link>
                    </Button>
                  </div>
                </Card>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Graded (editable before release) */}
        {teacherTab === "graded" && (
          <div className="space-y-4">
            {workspace.graded.length > 0 && (
              <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-muted/20 p-4">
                <div className="space-y-0.5">
                  <p className="text-sm font-bold">
                    {workspace.graded.length} {workspace.graded.length === 1 ? "submission" : "submissions"} ready to
                    release
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Students cannot see these marks until you release them. Edit any grade first if needed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={releaseAllCanAppeal}
                      onCheckedChange={(v) => setReleaseAllCanAppeal(v === true)}
                    />
                    <span>Allow appeals</span>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    disabled={releaseAll.isPending}
                    onClick={() => void handleReleaseAll()}
                    className="font-bold"
                  >
                    {releaseAll.isPending ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Release all ({workspace.graded.length})
                  </Button>
                </div>
              </Card>
            )}

            {workspace.graded.length === 0 ? (
              <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">No graded work waiting for release</h3>
                <p className="text-sm text-muted-foreground">
                  Grades you save in Ungraded appear here so you can double-check or edit them before releasing marks to
                  students.
                </p>
              </div>
            ) : (
              workspace.graded.map((sub) => (
                <TeacherGradedRowCard key={sub.id} classId={classId} sub={sub} onError={setActionError} />
              ))
            )}
          </div>
        )}

        {/* Tab 5: Released */}
        {teacherTab === "released" && (
          <div className="space-y-4">
            {workspace.released.length > 0 && (() => {
              const appealsOpenCount = workspace.released.filter((s) => s.canAppeal).length;
              const totalReleased = workspace.released.length;
              const bulkBusy = setAllAppealAccess.isPending;
              return (
                <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-muted/20 p-4">
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold">
                      Appeals open on {appealsOpenCount} of {totalReleased} released{" "}
                      {totalReleased === 1 ? "mark" : "marks"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Allow or close appeals across every released mark in this class at once.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={bulkBusy || appealsOpenCount === totalReleased}
                      onClick={() => void handleSetAllReleasedAppeals(true)}
                      className="font-bold"
                    >
                      {bulkBusy && bulkAppealTarget === "open" && (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      )}
                      Allow all appeals
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={bulkBusy || appealsOpenCount === 0}
                      onClick={() => void handleSetAllReleasedAppeals(false)}
                      className="font-bold"
                    >
                      {bulkBusy && bulkAppealTarget === "close" && (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      )}
                      Close all appeals
                    </Button>
                  </div>
                </Card>
              );
            })()}

            {workspace.released.length === 0 ? (
              <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">No released marks yet</h3>
                <p className="text-sm text-muted-foreground">
                  Once you release grades from the Graded tab, students see their scores and they appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {workspace.released.map((sub) => {
                  const busy = togglingSubId === sub.id || setAllAppealAccess.isPending;
                  return (
                    <Card key={sub.id} className="border bg-card p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar className="h-9 w-9 shrink-0 border">
                            <AvatarImage src={sub.student.profileImage || undefined} />
                            <AvatarFallback className="bg-muted text-xs font-bold">
                              {sub.student.username.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-sm font-bold">{sub.student.displayName}</p>
                              <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold tabular-nums text-primary">
                                {formatPoints(sub.totalScore ?? 0)} / {formatPoints(sub.maxScore)}
                              </span>
                              {sub.latestAppealDecision === "approved" && (
                                <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                                  Re-graded
                                </span>
                              )}
                              {sub.latestAppealDecision === "rejected" && (
                                <span className="bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                                  Appeal not approved
                                </span>
                              )}
                              <span
                                className={cn(
                                  "px-2 py-0.5 text-[11px] font-semibold",
                                  sub.canAppeal
                                    ? "border text-muted-foreground"
                                    : "bg-muted text-muted-foreground",
                                )}
                              >
                                {sub.canAppeal ? "Appeals open" : "Final · appeals closed"}
                              </span>
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {sub.homeworkTitle}
                              {sub.releasedAt &&
                                ` · Released ${formatDistanceToNow(new Date(sub.releasedAt), { addSuffix: true })}`}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-2">
                            <Label htmlFor={`appeal-switch-${sub.id}`} className="text-xs text-muted-foreground">
                              Allow appeal
                            </Label>
                            <Switch
                              id={`appeal-switch-${sub.id}`}
                              checked={sub.canAppeal}
                              disabled={busy}
                              onCheckedChange={(checked) => void handleToggleReleasedAppeal(sub, checked)}
                            />
                          </div>
                          <Button asChild size="sm" variant="outline" className="font-bold">
                            <Link href={`/learn/classes/${classId}/homework/${sub.homeworkId}?sub=${sub.id}`}>View</Link>
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 6: Appeals */}
        {teacherTab === "appeals" && (
          <div className="space-y-4">
            {workspace.appeals.length === 0 ? (
              <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                <h3 className="text-base font-bold">No pending appeals</h3>
                <p className="text-sm text-muted-foreground">
                  When a student appeals a released mark, you can approve it (sending it back to Ungraded) or decline it
                  with feedback here.
                </p>
              </div>
            ) : (
              workspace.appeals.map((appeal) => (
                <TeacherAppealCard key={appeal.id} classId={classId} appeal={appeal} onError={setActionError} />
              ))
            )}
          </div>
        )}

        {/* New homework modal */}
        <Dialog open={newOpen} onOpenChange={handleOpenChange}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>New homework</DialogTitle>
              <DialogDescription>
                Give your assignment a title. You&apos;ll write instructions, add questions, and optionally upload a
                marking scheme on the next screen.
              </DialogDescription>
            </DialogHeader>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
                  name="title"
                  render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between gap-2">
                        <FormLabel>Title</FormLabel>
                        <FieldCounter count={titleVal.length} max={LEARN_HOMEWORK_TITLE_MAX_LENGTH} />
                      </div>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="e.g. JavaScript & TypeScript Assessment"
                          maxLength={LEARN_HOMEWORK_TITLE_MAX_LENGTH}
                          autoFocus
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <LearnInlineError message={createError} onDismiss={() => setCreateError(null)} />
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={createHomework.isPending} className="font-bold">
                    {createHomework.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Create draft
                  </Button>
                </DialogFooter>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      </section>
    );
  }

  // ================================================================ STUDENT 4-TAB VIEW
  if (workspace.role !== "participant") return null;

  const urgentHomeworkCount = workspace.homeworks.filter((hw) => isDueSoonOrOverdue(hw.dueAt, nowMs) !== null).length;

  const studentCounts: Record<StudentHwTab, number> = {
    homeworks: workspace.homeworks.length,
    submitted: workspace.submitted.length,
    graded: workspace.graded.length,
    appeals: workspace.appeals.length,
  };

  const visibleStudentHomeworks = (() => {
    const items = [...workspace.homeworks];
    if (studentSort === "due") {
      return items
        .filter((hw) => hw.dueAt !== null)
        .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime());
    }
    if (studentSort === "latest") {
      return items.sort(
        (a, b) =>
          new Date(b.publishedAt ?? b.createdAt).getTime() - new Date(a.publishedAt ?? a.createdAt).getTime(),
      );
    }
    return items;
  })();

  return (
    <section className="space-y-5" aria-label="Student homework workspace">
      <div
        className="flex max-w-full items-center gap-1 overflow-x-auto border-b pb-1"
        role="tablist"
        aria-label="Your homework tabs"
      >
        {STUDENT_TABS.map((tab) => {
          const active = studentTab === tab.id;
          const count = studentCounts[tab.id];
          const showRed = tab.id === "homeworks" && urgentHomeworkCount > 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setHwTab(tab.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors",
                active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {showRed && <span className="h-2 w-2 bg-destructive" aria-hidden />}
              <span>{tab.label}</span>
              <span
                className={cn(
                  "px-1.5 py-px text-[10px] font-bold tabular-nums",
                  showRed
                    ? "bg-destructive/15 text-destructive"
                    : active
                      ? "bg-primary/15 text-primary"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Student Tab 1: Homeworks (open / to-do) */}
      {studentTab === "homeworks" && (
        <div className="space-y-4">
          {workspace.homeworks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "due", label: "Due soon" },
                  { id: "latest", label: "Latest" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStudentSort(opt.id)}
                  className={cn(
                    "border px-2.5 py-1 text-xs font-bold transition-colors",
                    studentSort === opt.id
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {visibleStudentHomeworks.length === 0 ? (
            <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
              <h3 className="text-base font-bold">
                {studentSort === "due" ? "No homework with a due date" : "No pending homework"}
              </h3>
              <p className="text-sm text-muted-foreground">
                {studentSort === "due"
                  ? "Switch to All to see assignments without a deadline."
                  : "You're all caught up. New assignments from your teacher will appear here."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleStudentHomeworks.map((hw) => {
                const urgency = isDueSoonOrOverdue(hw.dueAt, nowMs);
                const inProgress = hw.mySubmission?.status === "pending";
                return (
                  <Card
                    key={hw.id}
                    className={cn(
                      "border bg-card p-4 transition-colors hover:border-primary/40",
                      urgency !== null && "border-l-2 border-l-destructive",
                    )}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/learn/classes/${classId}/homework/${hw.id}`}
                            className="truncate text-base font-bold hover:text-primary"
                          >
                            {hw.title}
                          </Link>
                          {urgency === "overdue" && (
                            <span className="inline-flex items-center gap-1 bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                              <AlertCircle className="h-3 w-3" /> Past due
                            </span>
                          )}
                          {urgency === "soon" && (
                            <span className="inline-flex items-center gap-1 bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                              <AlertCircle className="h-3 w-3" /> Due soon
                            </span>
                          )}
                          {inProgress && (
                            <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                              In progress
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>
                            {hw.questionCount} {hw.questionCount === 1 ? "question" : "questions"} · {formatPoints(hw.maxScore)} pts
                          </span>
                          {hw.dueAt && (
                            <span className={cn("inline-flex items-center gap-1", urgency && "font-semibold text-destructive")}>
                              <Clock className="h-3 w-3" /> Due {formatDateShort(hw.dueAt)}
                            </span>
                          )}
                          {hw.timeLimitMinutes !== null && (
                            <span className="inline-flex items-center gap-1">
                              <Timer className="h-3 w-3" /> {hw.timeLimitMinutes} min limit
                            </span>
                          )}
                        </div>
                      </div>
                      <Button asChild size="sm" className="shrink-0 font-bold">
                        <Link href={`/learn/classes/${classId}/homework/${hw.id}`}>
                          {inProgress ? "Continue" : "Start"}
                        </Link>
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Student Tab 2: Submitted (awaiting grading/release, including approved appeals being re-graded) */}
      {studentTab === "submitted" && (
        <div className="space-y-3">
          {workspace.submitted.length === 0 ? (
            <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
              <h3 className="text-base font-bold">Nothing waiting for grades</h3>
              <p className="text-sm text-muted-foreground">
                Assignments you submit appear here until your teacher releases your mark.
              </p>
            </div>
          ) : (
            workspace.submitted.map((sub) => (
              <Card
                key={sub.id}
                className={cn(
                  "border bg-card p-4",
                  sub.appealRegradePending && "border-[var(--grade-missed-border)] bg-[var(--grade-missed-bg)]",
                )}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/learn/classes/${classId}/homework/${sub.homeworkId}`}
                        className="truncate text-base font-bold hover:text-primary"
                      >
                        {sub.homeworkTitle}
                      </Link>
                      {sub.appealRegradePending ? (
                        <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                          Appeal approved · Re-grading
                        </span>
                      ) : (
                        <span className="bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                          Awaiting grade release
                        </span>
                      )}
                      {sub.isLate && (
                        <span className="bg-destructive/15 px-1.5 py-0.5 text-[11px] font-bold text-destructive">
                          {formatLateDuration(sub.lateSeconds)}
                        </span>
                      )}
                    </div>
                    {sub.appealRegradePending && sub.latestTeacherComment && (
                      <p className="text-xs text-muted-foreground">Teacher: {sub.latestTeacherComment}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {sub.appealRegradePending
                        ? "Your teacher approved your appeal and is re-grading your work."
                        : sub.submittedAt
                          ? `Submitted ${formatDistanceToNow(new Date(sub.submittedAt), { addSuffix: true })}`
                          : "Submitted"}{" "}
                      · {formatPoints(sub.maxScore)} pts possible
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
                    <Link href={`/learn/classes/${classId}/homework/${sub.homeworkId}`}>View submission</Link>
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Student Tab 3: Graded (released marks) */}
      {studentTab === "graded" && (
        <div className="space-y-3">
          {workspace.graded.length === 0 ? (
            <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
              <h3 className="text-base font-bold">No graded marks yet</h3>
              <p className="text-sm text-muted-foreground">
                Once your teacher releases your mark, your total score and feedback show up here.
              </p>
            </div>
          ) : (
            workspace.graded.map((sub) => (
              <Card key={sub.id} className="border bg-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/learn/classes/${classId}/homework/${sub.homeworkId}`}
                        className="truncate text-base font-bold hover:text-primary"
                      >
                        {sub.homeworkTitle}
                      </Link>
                      <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold tabular-nums text-primary">
                        {formatPoints(sub.totalScore ?? 0)} / {formatPoints(sub.maxScore)}
                      </span>
                      {sub.status === "appealed" ? (
                        <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                          Appeal under review
                        </span>
                      ) : (
                        <>
                          {sub.latestAppealDecision === "approved" && (
                            <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                              Re-graded
                            </span>
                          )}
                          {sub.latestAppealDecision === "rejected" && (
                            <span className="bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                              Appeal not approved
                            </span>
                          )}
                          {sub.canAppeal ? (
                            <span className="border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                              {sub.latestAppealDecision ? "Re-appeal available" : "Appeal available"}
                            </span>
                          ) : (
                            <span className="bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                              Final · no appeals
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    {sub.status !== "appealed" && sub.latestAppealDecision === "rejected" && sub.latestTeacherComment && (
                      <p className="text-xs text-muted-foreground">Teacher: {sub.latestTeacherComment}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {sub.releasedAt
                        ? `Released ${formatDistanceToNow(new Date(sub.releasedAt), { addSuffix: true })}`
                        : "Graded"}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
                    <Link href={`/learn/classes/${classId}/homework/${sub.homeworkId}`}>
                      {sub.status === "appealed"
                        ? "View appeal"
                        : sub.canAppeal
                          ? sub.latestAppealDecision
                            ? "View / Re-appeal"
                            : "View / Appeal"
                          : "View grade"}
                    </Link>
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Student Tab 4: Appeals (active pending appeals only) */}
      {studentTab === "appeals" && (
        <div className="space-y-3">
          {workspace.appeals.length === 0 ? (
            <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
              <h3 className="text-base font-bold">No pending appeals</h3>
              <p className="text-sm text-muted-foreground">
                When you appeal a released grade, it appears here until your teacher responds. Approved appeals return
                to Submitted while being re-graded.
              </p>
            </div>
          ) : (
            workspace.appeals.map((ap) => (
              <Card key={ap.id} className="space-y-2.5 border border-[var(--grade-missed-border)] bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/learn/classes/${classId}/homework/${ap.homeworkId}`}
                        className="truncate text-sm font-bold hover:text-primary"
                      >
                        {ap.homeworkTitle}
                      </Link>
                      <span className="border px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                        Appeal #{ap.roundNumber}
                      </span>
                      <span className="bg-[var(--grade-missed-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--grade-missed)]">
                        Under review
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {ap.previousScore !== null && (
                        <span className="tabular-nums">
                          Score at appeal: {formatPoints(ap.previousScore)}/{formatPoints(ap.maxScore)}
                        </span>
                      )}
                      {" · "}
                      {formatDistanceToNow(new Date(ap.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
                    <Link href={`/learn/classes/${classId}/homework/${ap.homeworkId}`}>View work</Link>
                  </Button>
                </div>

                <p className="border-l-2 border-muted-foreground/30 pl-3 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Your appeal:</span> {ap.studentMessage}
                </p>
              </Card>
            ))
          )}
        </div>
      )}
    </section>
  );
}
