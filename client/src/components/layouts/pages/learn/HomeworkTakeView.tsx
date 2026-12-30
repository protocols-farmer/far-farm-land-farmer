// src/components/layouts/pages/learn/HomeworkTakeView.tsx
//
// Participant's view of a published homework: Start screen, timed/untimed taking UI
// with auto-saving answers + live countdown from server expiresAt, read-only submitted
// & graded breakdown, and one-per-submission grade appeal form.
"use client";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FileUp,
  Flag,
  Loader2,
  Lock,
  Play,
  Send,
  Timer,
  Trash2,
  XCircle,
} from "lucide-react";

import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  homeworkAnswerFileUrl,
  homeworkQuestionFileUrl,
  useAppealHomework,
  useDeleteHomeworkAnswerFile,
  useSaveHomeworkAnswer,
  useStartHomework,
  useSubmitHomework,
  useUploadHomeworkAnswerFile,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  formatLateDuration,
  formatPoints,
  LEARN_HOMEWORK_ANSWER_ACCEPT,
  LEARN_HOMEWORK_ANSWER_FILES_MAX,
  LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS,
  validateLearnHomeworkFile,
  type LearnHomeworkDetail,
} from "@/lib/features/learn/learnTypes";
import { homeworkAppealFormSchema } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import { LearnInlineError } from "./LearnInlineError";
import {
  hasHomeworkInstructions,
  HomeworkInstructionsContent,
  HomeworkMarkdown,
  HomeworkMarkdownTextarea,
} from "./HomeworkMarkdown";

const formatCountdown = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
};

function CountdownBadge({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const [remainingMs, setRemainingMs] = useState(() => new Date(expiresAt).getTime() - Date.now());
  const onExpireRef = useRef(onExpire);
  const expiredForRef = useRef<string | null>(null);
  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    const target = new Date(expiresAt).getTime();
    const id = window.setInterval(() => {
      const left = target - Date.now();
      setRemainingMs(left);
      if (left <= 0 && expiredForRef.current !== expiresAt) {
        expiredForRef.current = expiresAt;
        onExpireRef.current();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  const urgent = remainingMs <= 5 * 60 * 1000;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-xs font-bold",
        urgent ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary",
      )}
    >
      <Timer className="h-3.5 w-3.5" />
      {remainingMs <= 0 ? "Time up" : `${formatCountdown(remainingMs)} left`}
    </span>
  );
}

export default function HomeworkTakeView({
  classId,
  homework,
  onRefresh,
}: {
  classId: string;
  homework: LearnHomeworkDetail;
  onRefresh: () => void;
}) {
  const startHw = useStartHomework();
  const saveAnswer = useSaveHomeworkAnswer();
  const uploadFile = useUploadHomeworkAnswerFile();
  const deleteFile = useDeleteHomeworkAnswerFile();
  const submitHw = useSubmitHomework();
  const appealHw = useAppealHomework();

  const sub = homework.mySubmissionDetail;

  // Local text drafts keyed by questionId so typing stays snappy while saving on blur.
  const [textDrafts, setTextDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const a of sub?.answers ?? []) {
      if (a.answerText !== null) init[a.questionId] = a.answerText;
    }
    return init;
  });
  const [savingQuestionId, setSavingQuestionId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [appealMessage, setAppealMessage] = useState("");
  const [appealOpen, setAppealOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});

  const clearQuestionError = (questionId: string) => {
    setQuestionErrors((prev) => {
      if (!(questionId in prev)) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
  };

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const answersByQuestion = new Map(sub?.answers.map((a) => [a.questionId, a]) ?? []);
  const unansweredQuestions = homework.questions.filter((q) => {
    const ans = answersByQuestion.get(q.id);
    if (q.kind === "mcq") return (ans?.selectedOptionIndices?.length ?? 0) === 0;
    if (q.kind === "file") return (ans?.files.length ?? 0) === 0;
    return (textDrafts[q.id] ?? ans?.answerText ?? "").trim() === "";
  });
  const answeredCount = homework.questions.length - unansweredQuestions.length;
  const hardClose = homework.closesAt ?? homework.dueAt;
  const isClosedNow = hardClose !== null && new Date(hardClose).getTime() <= nowMs;
  const isPastDue = homework.dueAt !== null && new Date(homework.dueAt).getTime() <= nowMs;

  const handleStart = async () => {
    setActionError(null);
    try {
      await startHw.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Homework started.");
    } catch (err) {
      setActionError(getErrorMessage(err, "We couldn't start the homework."));
    }
  };

  const handleSaveMcq = async (questionId: string, indices: number[]) => {
    clearQuestionError(questionId);
    setSavingQuestionId(questionId);
    try {
      await saveAnswer.mutateAsync({
        classId,
        homeworkId: homework.id,
        questionId,
        selectedOptionIndices: indices,
      });
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out. Your saved answers were submitted automatically.");
        onRefresh();
      } else {
        setQuestionErrors((prev) => ({
          ...prev,
          [questionId]: getErrorMessage(err, "We couldn't save that answer."),
        }));
      }
    } finally {
      setSavingQuestionId(null);
    }
  };

  const handleSaveText = async (questionId: string, text: string): Promise<boolean> => {
    const existing = answersByQuestion.get(questionId)?.answerText ?? "";
    if (text === existing) return true;
    clearQuestionError(questionId);
    setSavingQuestionId(questionId);
    try {
      await saveAnswer.mutateAsync({
        classId,
        homeworkId: homework.id,
        questionId,
        answerText: text,
      });
      return true;
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out. Your saved answers were submitted automatically.");
        onRefresh();
      } else {
        setQuestionErrors((prev) => ({
          ...prev,
          [questionId]: getErrorMessage(err, "We couldn't save that answer."),
        }));
      }
      return false;
    } finally {
      setSavingQuestionId(null);
    }
  };

  const handleFileUpload = async (questionId: string, maxFiles: number, files: File[]) => {
    if (files.length === 0) return;
    clearQuestionError(questionId);
    const existingCount = answersByQuestion.get(questionId)?.files.length ?? 0;
    const remainingSlots = maxFiles - existingCount;
    if (remainingSlots <= 0) {
      setQuestionErrors((prev) => ({
        ...prev,
        [questionId]:
          maxFiles === 1
            ? "You can upload at most 1 file for this question."
            : `You can upload at most ${maxFiles} files for this question.`,
      }));
      return;
    }
    if (files.length > remainingSlots) {
      setQuestionErrors((prev) => ({
        ...prev,
        [questionId]: `You selected ${files.length} files, but only ${remainingSlots} ${remainingSlots === 1 ? "slot is" : "slots are"} left (max ${maxFiles} ${maxFiles === 1 ? "file" : "files"}).`,
      }));
      return;
    }

    for (const file of files) {
      const problem = validateLearnHomeworkFile(file, { allowImages: true });
      if (problem) {
        setQuestionErrors((prev) => ({ ...prev, [questionId]: problem }));
        return;
      }
    }

    setSavingQuestionId(questionId);
    let uploadedCount = 0;
    try {
      for (const file of files) {
        await uploadFile.mutateAsync({ classId, homeworkId: homework.id, questionId, file });
        uploadedCount++;
      }
      toast.success(
        uploadedCount === 1 ? `Uploaded ${files[0]?.name ?? "file"}.` : `Uploaded ${uploadedCount} files.`,
      );
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out. Your saved answers were submitted automatically.");
        onRefresh();
      } else {
        setQuestionErrors((prev) => ({
          ...prev,
          [questionId]: getErrorMessage(err, "We couldn't upload that file."),
        }));
      }
    } finally {
      setSavingQuestionId(null);
    }
  };

  const handleFileDelete = async (questionId: string, fileId: string, fileName: string) => {
    clearQuestionError(questionId);
    setDeletingFileId(fileId);
    try {
      await deleteFile.mutateAsync({ classId, homeworkId: homework.id, questionId, fileId });
      toast.success(`Removed ${fileName}.`);
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out. Your saved answers were submitted automatically.");
        onRefresh();
      } else {
        setQuestionErrors((prev) => ({
          ...prev,
          [questionId]: getErrorMessage(err, "We couldn't remove that file."),
        }));
      }
    } finally {
      setDeletingFileId(null);
    }
  };

  const handleSubmit = async () => {
    setActionError(null);
    // Flush any unsaved text inputs first; abort submission if any fails so work is never lost.
    for (const q of homework.questions) {
      if (q.kind === "short" || q.kind === "long") {
        const draft = textDrafts[q.id];
        if (draft !== undefined) {
          const ok = await handleSaveText(q.id, draft);
          if (!ok) {
            setSubmitConfirmOpen(false);
            setActionError("One or more written answers couldn't be saved. Fix the highlighted question and try submitting again.");
            return;
          }
        }
      }
    }
    try {
      await submitHw.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Homework submitted.");
      setSubmitConfirmOpen(false);
    } catch (err) {
      setActionError(getErrorMessage(err, "We couldn't submit your homework."));
      setSubmitConfirmOpen(false);
      onRefresh();
    }
  };

  const handleAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setAppealError(null);
    const parsed = homeworkAppealFormSchema.safeParse({ message: appealMessage });
    if (!parsed.success) {
      setAppealError(
        parsed.error.issues[0]?.message ?? "Please write at least 5 characters explaining what you want reviewed.",
      );
      return;
    }
    try {
      await appealHw.mutateAsync({ classId, homeworkId: homework.id, message: parsed.data.message });
      toast.success("Appeal submitted. The class owner will review it.");
      setAppealOpen(false);
      setAppealMessage("");
    } catch (err) {
      setAppealError(getErrorMessage(err, "We couldn't submit your appeal."));
    }
  };

  // --- 1. Not started yet ---
  if (!sub) {
    return (
      <Card className="space-y-5 border bg-card p-6">
        {hasHomeworkInstructions(homework.instructions) && (
          <div className="space-y-1">
            <h2 className="text-xs font-bold text-muted-foreground">Instructions</h2>
            <HomeworkInstructionsContent content={homework.instructions} />
          </div>
        )}

        {homework.questionFile && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 border bg-muted/20 p-3.5"
            data-testid="hw-student-question-sheet"
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-muted-foreground">Question sheet</p>
              <p className="truncate text-sm font-semibold">{homework.questionFile.fileName}</p>
              <p className="text-xs text-muted-foreground">{formatBytes(homework.questionFile.fileSizeBytes)}</p>
            </div>
            <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
              <a href={homeworkQuestionFileUrl(classId, homework.id)} target="_blank" rel="noreferrer">
                Open question sheet
              </a>
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-4 border-y py-3 text-xs text-muted-foreground">
          <span>
            {homework.questionCount} {homework.questionCount === 1 ? "question" : "questions"} · {formatPoints(homework.maxScore)} pts
          </span>
          {homework.dueAt && (
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" />
              Due {format(new Date(homework.dueAt), "MMM d, yyyy HH:mm")}
            </span>
          )}
          {homework.closesAt && homework.closesAt !== homework.dueAt && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Late submissions close {format(new Date(homework.closesAt), "MMM d, yyyy HH:mm")}
            </span>
          )}
          {homework.timeLimitMinutes !== null && (
            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
              <Timer className="h-3.5 w-3.5 text-primary" />
              {homework.timeLimitMinutes} minute timer
            </span>
          )}
        </div>

        {homework.timeLimitMinutes !== null && !isClosedNow && (
          <p className="border-l-2 border-primary bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
            Once you click Start, the {homework.timeLimitMinutes}-minute timer runs continuously on the server and
            automatically submits your saved answers when time runs out.
          </p>
        )}

        {isClosedNow ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
            <AlertTriangle className="h-4 w-4" />
            This homework is closed and no longer accepts submissions.
          </div>
        ) : (
          <div className="space-y-2">
            {isPastDue && (
              <p className="text-xs font-semibold text-destructive">
                The due date has passed. Your submission will be marked late.
              </p>
            )}
            <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />
            <Button onClick={() => void handleStart()} disabled={startHw.isPending} className="font-bold">
              {startHw.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
              Start homework
            </Button>
          </div>
        )}
      </Card>
    );
  }

  const isTaking = sub.status === "pending";
  const showGrade = sub.status === "released" || sub.status === "appealed";
  const canSubmitAppeal = sub.status === "released" && sub.canAppeal;

  return (
    <div className="space-y-6">
      {/* Status / timer banner */}
      <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span
            className={
              showGrade
                ? "bg-primary/15 px-2.5 py-1 text-primary"
                : sub.appealRegradePending
                  ? "bg-[var(--grade-missed-bg)] px-2.5 py-1 text-[var(--grade-missed)]"
                  : "bg-muted px-2.5 py-1 text-foreground"
            }
          >
            {sub.appealRegradePending
              ? "Appeal approved · Re-grading"
              : sub.status === "released"
                ? "Graded"
                : LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[sub.status]}
          </span>
          {showGrade && sub.totalScore !== null && (
            <span className="bg-primary px-2.5 py-1 tabular-nums text-primary-foreground">
              Score: {formatPoints(sub.totalScore)} / {formatPoints(sub.maxScore)}
            </span>
          )}
          {sub.status === "released" && !sub.canAppeal && (
            <span className="inline-flex items-center gap-1 bg-muted px-2.5 py-1 text-muted-foreground">
              <Lock className="h-3 w-3" /> Final · appeals closed
            </span>
          )}
          {sub.isLate && (
            <span className="bg-destructive/15 px-2.5 py-1 text-destructive">
              {formatLateDuration(sub.lateSeconds)}
            </span>
          )}
          {sub.autoSubmitted && (
            <span className="bg-muted px-2.5 py-1 text-muted-foreground">Auto-submitted</span>
          )}
          {isTaking && sub.expiresAt && (
            <CountdownBadge expiresAt={sub.expiresAt} onExpire={onRefresh} />
          )}
        </div>

        <div className="flex items-center gap-2">
          {isTaking && (
            <Button size="sm" onClick={() => setSubmitConfirmOpen(true)} disabled={submitHw.isPending} className="font-bold">
              <Send className="mr-1.5 h-3.5 w-3.5" />
              Submit homework
            </Button>
          )}
          {canSubmitAppeal && (
            <Button size="sm" variant="outline" onClick={() => setAppealOpen((o) => !o)} className="font-bold">
              <Flag className="mr-1.5 h-3.5 w-3.5" />
              {sub.appeals.length > 0 ? "Re-appeal grade" : "Appeal grade"}
            </Button>
          )}
        </div>
      </Card>

      <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />

      {appealOpen && canSubmitAppeal && (
        <Card className="space-y-3 border border-primary/40 bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">{sub.appeals.length > 0 ? "Re-appeal your grade" : "Appeal your grade"}</h3>
            <FieldCounter count={appealMessage.length} max={LEARN_HOMEWORK_APPEAL_MAX_LENGTH} />
          </div>
          <p className="text-xs text-muted-foreground">
            Explain which question(s) you&apos;d like your teacher to review.
          </p>
          <form onSubmit={(e) => void handleAppeal(e)} className="space-y-3">
            <Textarea
              rows={3}
              value={appealMessage}
              onChange={(e) => setAppealMessage(e.target.value)}
              className="max-h-40 overflow-y-auto"
              placeholder="Explain why you think a question deserves another look..."
              maxLength={LEARN_HOMEWORK_APPEAL_MAX_LENGTH}
            />
            <LearnInlineError message={appealError} onDismiss={() => setAppealError(null)} />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setAppealOpen(false);
                  setAppealError(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={appealHw.isPending} className="font-bold">
                {appealHw.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Send appeal
              </Button>
            </div>
          </form>
        </Card>
      )}

      {hasHomeworkInstructions(homework.instructions) && (
        <Card className="space-y-1.5 border bg-card p-4">
          <p className="text-xs font-bold text-muted-foreground">Instructions</p>
          <HomeworkInstructionsContent content={homework.instructions} />
        </Card>
      )}

      {homework.questionFile && (
        <Card
          className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4"
          data-testid="hw-student-question-sheet"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-muted-foreground">Question sheet</p>
            <p className="truncate text-sm font-semibold">{homework.questionFile.fileName}</p>
            <p className="text-xs text-muted-foreground">{formatBytes(homework.questionFile.fileSizeBytes)}</p>
          </div>
          <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
            <a href={homeworkQuestionFileUrl(classId, homework.id)} target="_blank" rel="noreferrer">
              Open question sheet
            </a>
          </Button>
        </Card>
      )}

      {/* Overall feedback / appeal status */}
      {showGrade && sub.overallFeedback && (
        <Card className="space-y-1 border border-primary/30 bg-primary/5 p-4">
          <p className="text-xs font-bold text-primary">Teacher feedback</p>
          <HomeworkMarkdown content={sub.overallFeedback} className="text-sm" />
        </Card>
      )}

      {sub.appealRegradePending && (
        <Card className="space-y-1 border border-[var(--grade-missed-border)] bg-[var(--grade-missed-bg)] p-4">
          <p className="text-xs font-bold text-[var(--grade-missed)]">Appeal approved: re-grading in progress</p>
          <p className="text-sm text-muted-foreground">
            Your teacher approved your appeal and sent your submission back for re-grading. Your updated score will
            appear in Graded once released.
          </p>
        </Card>
      )}

      {sub.appeals.length > 0 && (
        <Card className="space-y-3 border p-4">
          <p className="text-xs font-bold text-muted-foreground">Appeal history ({sub.appeals.length})</p>
          <div className="space-y-3 divide-y">
            {sub.appeals.map((ap) => (
              <div key={ap.id} className="space-y-1 pt-2 first:pt-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold">Appeal #{ap.roundNumber}</span>
                  <span
                    className={cn(
                      "px-2 py-0.5 text-[11px] font-bold",
                      ap.decision === "pending"
                        ? "bg-[var(--grade-missed-bg)] text-[var(--grade-missed)]"
                        : ap.decision === "approved"
                          ? "bg-primary/15 text-primary"
                          : "bg-destructive/15 text-destructive",
                    )}
                  >
                    {ap.decision === "pending"
                      ? "Under review"
                      : ap.decision === "approved"
                        ? ap.newScore !== null
                          ? `Approved (${formatPoints(ap.previousScore ?? 0)} → ${formatPoints(ap.newScore)}/${formatPoints(ap.maxScore)})`
                          : "Approved · Re-grading"
                        : "Not approved"}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm">{ap.studentMessage}</p>
                {ap.teacherComment && (
                  <p className="border-l-2 border-primary pl-2.5 text-xs">
                    <span className="font-bold text-primary">Teacher: </span>
                    {ap.teacherComment}
                  </p>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Questions */}
      <div className="space-y-4">
        {homework.questions.map((q) => {
          const ans = answersByQuestion.get(q.id);
          const selected = ans?.selectedOptionIndices ?? [];
          const textValue = textDrafts[q.id] ?? ans?.answerText ?? "";
          const savingThis = savingQuestionId === q.id;

          return (
            <Card key={q.id} id={`hw-question-${q.id}`} className="scroll-mt-20 space-y-3 border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">Q{q.position}</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {LEARN_HOMEWORK_KIND_LABELS[q.kind]}
                    {q.kind === "mcq" && q.allowMultiple ? " (select all that apply)" : ""}
                    {q.kind === "file" && (q.maxFiles ?? 1) > 1 ? ` (up to ${q.maxFiles} files)` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs font-bold">
                  {savingThis && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                  {showGrade && ans?.pointsAwarded !== null && ans?.pointsAwarded !== undefined ? (
                    <span className="text-primary">
                      {formatPoints(ans.pointsAwarded)} / {formatPoints(q.points)} pts
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{formatPoints(q.points)} pts</span>
                  )}
                </div>
              </div>

              <HomeworkMarkdown content={q.prompt} className="text-sm font-medium" />

              {/* MCQ */}
              {q.kind === "mcq" && q.options && (
                <div className="space-y-2">
                  {q.options.map((opt, idx) => {
                    const isSelected = selected.includes(idx);
                    const isCorrect = q.correctOptionIndices?.includes(idx) ?? false;
                    const pickedRight = showGrade && isSelected && isCorrect;
                    const pickedWrong = showGrade && isSelected && !isCorrect;
                    const missedCorrect = showGrade && !isSelected && isCorrect;
                    const irrelevant = showGrade && !isSelected && !isCorrect;
                    return (
                      <label
                        key={idx}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 border p-3 text-sm transition-colors",
                          !showGrade && (isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/40"),
                          !isTaking && "cursor-default",
                          pickedRight && "border-grade-correct/70 bg-grade-correct/10",
                          pickedWrong && "border-grade-incorrect/70 bg-grade-incorrect/10",
                          missedCorrect && "border-dashed border-grade-missed/80 bg-grade-missed/10",
                          irrelevant && "opacity-60",
                        )}
                      >
                        <input
                          type={q.allowMultiple ? "checkbox" : "radio"}
                          name={`take-${q.id}`}
                          disabled={!isTaking}
                          checked={isSelected}
                          onChange={() => {
                            if (!isTaking) return;
                            const next = q.allowMultiple
                              ? isSelected
                                ? selected.filter((x) => x !== idx)
                                : [...selected, idx].sort((a, b) => a - b)
                              : [idx];
                            void handleSaveMcq(q.id, next);
                          }}
                          className="h-4 w-4 accent-primary"
                        />
                        <HomeworkMarkdown content={opt} inline className="flex-1" />
                        {pickedRight && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-grade-correct">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Correct
                          </span>
                        )}
                        {pickedWrong && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-grade-incorrect">
                            <XCircle className="h-3.5 w-3.5" /> Incorrect
                          </span>
                        )}
                        {missedCorrect && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-grade-missed">
                            Missed · Correct
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Short answer */}
              {q.kind === "short" &&
                (isTaking ? (
                  <div className="space-y-1">
                    <Input
                      value={textValue}
                      maxLength={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH}
                      onChange={(e) => setTextDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      onBlur={() => void handleSaveText(q.id, textValue)}
                      placeholder="Type your answer..."
                    />
                    <div className="flex justify-end">
                      <FieldCounter count={textValue.length} max={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH} />
                    </div>
                  </div>
                ) : (
                  <div className="border bg-muted/30 p-3 text-sm">
                    {ans?.answerText ? (
                      <HomeworkMarkdown content={ans.answerText} inline />
                    ) : (
                      <span className="italic text-muted-foreground">No answer</span>
                    )}
                  </div>
                ))}

              {/* Long answer */}
              {q.kind === "long" &&
                (isTaking ? (
                  <div className="space-y-1">
                    <HomeworkMarkdownTextarea
                      rows={5}
                      value={textValue}
                      maxLength={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH}
                      onChange={(next) => setTextDrafts((prev) => ({ ...prev, [q.id]: next }))}
                      onBlur={() => void handleSaveText(q.id, textValue)}
                      placeholder="Write your response... (supports Markdown, ```code blocks```, and $LaTeX$)"
                    />
                    <div className="flex justify-end">
                      <FieldCounter count={textValue.length} max={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH} />
                    </div>
                  </div>
                ) : (
                  <div className="border bg-muted/30 p-3 text-sm">
                    {ans?.answerText ? (
                      <HomeworkMarkdown content={ans.answerText} />
                    ) : (
                      <span className="italic text-muted-foreground">No answer</span>
                    )}
                  </div>
                ))}

              {/* File upload */}
              {q.kind === "file" && (() => {
                const maxFiles = Math.max(1, Math.min(LEARN_HOMEWORK_ANSWER_FILES_MAX, q.maxFiles ?? 1));
                const allowMultipleFiles = maxFiles > 1;
                const attachedFiles = ans?.files ?? [];
                const canAddMore = attachedFiles.length < maxFiles;
                return (
                  <div className="space-y-2">
                    {attachedFiles.length > 0 && (
                      <div className="space-y-1.5" data-testid={`hw-answer-files-${q.id}`}>
                        {attachedFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center justify-between gap-2 border bg-muted/30 px-3 py-2 text-xs"
                          >
                            <span className="flex min-w-0 items-center gap-2 font-medium">
                              <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                              <span className="truncate">{f.fileName}</span>
                              <span className="shrink-0 text-muted-foreground">({formatBytes(f.fileSizeBytes)})</span>
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs font-bold">
                                <a
                                  href={homeworkAnswerFileUrl(classId, homework.id, sub.id, q.id, f.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Open
                                </a>
                              </Button>
                              {isTaking && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={deletingFileId === f.id || savingThis}
                                  onClick={() => void handleFileDelete(q.id, f.id, f.fileName)}
                                  className="h-7 px-2 text-xs font-bold text-destructive hover:text-destructive"
                                  aria-label={`Remove ${f.fileName}`}
                                >
                                  {deletingFileId === f.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {isTaking && (
                      <div>
                        {canAddMore ? (
                          <>
                            <Label
                              htmlFor={`file-ans-${q.id}`}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-2 border px-3 py-2 text-xs font-bold transition-colors hover:bg-accent",
                                savingThis && "pointer-events-none opacity-60",
                              )}
                            >
                              {savingThis ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                              ) : (
                                <FileUp className="h-3.5 w-3.5 text-primary" />
                              )}
                              {!allowMultipleFiles
                                ? "Upload file"
                                : attachedFiles.length > 0
                                  ? `Add files (${attachedFiles.length}/${maxFiles})`
                                  : `Upload files (0/${maxFiles})`}
                            </Label>
                            <input
                              id={`file-ans-${q.id}`}
                              type="file"
                              multiple={allowMultipleFiles}
                              disabled={savingThis}
                              className="sr-only"
                              accept={LEARN_HOMEWORK_ANSWER_ACCEPT}
                              onChange={(e) => {
                                const picked = Array.from(e.target.files ?? []);
                                if (picked.length > 0) void handleFileUpload(q.id, maxFiles, picked);
                                e.target.value = "";
                              }}
                            />
                            <p className="mt-1.5 text-[11px] text-muted-foreground">
                              {allowMultipleFiles
                                ? `Up to ${maxFiles} files. PDF, Word (.docx), images (up to 25 MB), or text/Markdown/code files (.ts, .py, .c, etc., up to 2 MB).`
                                : "1 file max. PDF, Word (.docx), image (up to 25 MB), or text/Markdown/code file (.ts, .py, .c, etc., up to 2 MB)."}
                            </p>
                          </>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {allowMultipleFiles
                              ? `${maxFiles}/${maxFiles} files attached. Remove a file to upload another.`
                              : "1/1 file attached. Remove it to upload a different file."}
                          </p>
                        )}
                      </div>
                    )}
                    {!isTaking && attachedFiles.length === 0 && (
                      <p className="border bg-muted/30 p-3 text-xs italic text-muted-foreground">
                        {allowMultipleFiles ? "No files uploaded" : "No file uploaded"}
                      </p>
                    )}
                  </div>
                );
              })()}

              {showGrade && ans?.feedback && (
                <div className="border-l-2 border-primary/50 pl-3 text-xs text-muted-foreground">
                  <span className="font-bold text-foreground">Feedback: </span>
                  <HomeworkMarkdown content={ans.feedback} inline />
                </div>
              )}

              {showGrade && q.modelAnswer && q.modelAnswer.trim() !== "" && (
                <div className="border bg-primary/5 px-3 py-2 text-xs">
                  <p className="font-bold text-primary">Model answer</p>
                  <HomeworkMarkdown content={q.modelAnswer} className="mt-1 text-foreground" />
                </div>
              )}

              <LearnInlineError
                message={questionErrors[q.id] ?? null}
                onDismiss={() => clearQuestionError(q.id)}
              />
            </Card>
          );
        })}
      </div>

      {isTaking && (
        <Card className="space-y-3 border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">
                {answeredCount} / {homework.questions.length} answered
              </span>
              {sub.expiresAt && <CountdownBadge expiresAt={sub.expiresAt} onExpire={onRefresh} />}
            </div>
            <Button
              size="sm"
              onClick={() => setSubmitConfirmOpen(true)}
              disabled={submitHw.isPending}
              className="font-bold"
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              Submit homework
            </Button>
          </div>

          {unansweredQuestions.length > 0 && (
            <div className="border border-destructive/40 bg-destructive/5">
              <div className="border-b border-destructive/30 px-3 py-2 text-xs font-bold text-destructive">
                Unanswered questions ({unansweredQuestions.length})
              </div>
              <div className="max-h-48 divide-y divide-destructive/20 overflow-y-auto">
                {unansweredQuestions.map((uq) => (
                  <button
                    key={uq.id}
                    type="button"
                    onClick={() =>
                      document
                        .getElementById(`hw-question-${uq.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-destructive/10"
                  >
                    <span className="shrink-0 font-bold text-destructive">Q{uq.position}</span>
                    <span className="min-w-0 truncate text-destructive/90">
                      {uq.prompt.replace(/\s+/g, " ").trim()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      <ConfirmDeleteDialog
        open={submitConfirmOpen}
        onOpenChange={setSubmitConfirmOpen}
        title="Submit your homework?"
        description={
          unansweredQuestions.length > 0
            ? `You still have ${unansweredQuestions.length} unanswered ${unansweredQuestions.length === 1 ? "question" : "questions"}. Once submitted, you won't be able to change your answers.`
            : "Once submitted, you won't be able to change your answers."
        }
        confirmLabel="Submit"
        pending={submitHw.isPending}
        onConfirm={() => void handleSubmit()}
      />
    </div>
  );
}
