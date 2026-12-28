// src/components/layouts/pages/learn/HomeworkTakeView.tsx
//
// Participant's view of a published homework: Start screen, timed/untimed taking UI
// with auto-saving answers + live countdown from server expiresAt, read-only submitted
// & graded breakdown, and one-per-submission grade appeal form.
"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileUp,
  Flag,
  Loader2,
  Play,
  Send,
  Timer,
} from "lucide-react";

import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  homeworkAnswerFileUrl,
  homeworkQuestionFileUrl,
  useAppealHomework,
  useSaveHomeworkAnswer,
  useStartHomework,
  useSubmitHomework,
  useUploadHomeworkAnswerFile,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  formatLateDuration,
  LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS,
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

  useEffect(() => {
    const target = new Date(expiresAt).getTime();
    let expiredFired = false;
    const id = window.setInterval(() => {
      const left = target - Date.now();
      setRemainingMs(left);
      if (left <= 0 && !expiredFired) {
        expiredFired = true;
        onExpire();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt, onExpire]);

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

  const [nowMs] = useState(() => Date.now());
  const answersByQuestion = new Map(sub?.answers.map((a) => [a.questionId, a]) ?? []);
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
        setActionError("Time ran out — your saved answers were submitted automatically.");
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

  const handleSaveText = async (questionId: string, text: string) => {
    const existing = answersByQuestion.get(questionId)?.answerText ?? "";
    if (text === existing) return;
    clearQuestionError(questionId);
    setSavingQuestionId(questionId);
    try {
      await saveAnswer.mutateAsync({
        classId,
        homeworkId: homework.id,
        questionId,
        answerText: text,
      });
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out — your saved answers were submitted automatically.");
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

  const handleFileUpload = async (questionId: string, file: File) => {
    clearQuestionError(questionId);
    setSavingQuestionId(questionId);
    try {
      await uploadFile.mutateAsync({ classId, homeworkId: homework.id, questionId, file });
      toast.success(`Uploaded ${file.name}.`);
    } catch (err) {
      if (isApiError(err) && err.code === "HOMEWORK_AUTO_SUBMITTED") {
        setActionError("Time ran out — your saved answers were submitted automatically.");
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

  const handleSubmit = async () => {
    setActionError(null);
    // Flush any unsaved text inputs first.
    for (const q of homework.questions) {
      if (q.kind === "short" || q.kind === "long") {
        const draft = textDrafts[q.id];
        if (draft !== undefined) {
          await handleSaveText(q.id, draft);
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
        {homework.instructions && (
          <div className="space-y-1">
            <h2 className="text-xs font-bold text-muted-foreground">Instructions</h2>
            <p className="whitespace-pre-wrap text-sm">{homework.instructions}</p>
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
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Open question sheet
              </a>
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-4 border-y py-3 text-xs text-muted-foreground">
          <span>
            {homework.questionCount} {homework.questionCount === 1 ? "question" : "questions"} · {homework.maxScore} pts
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
                The due date has passed — your submission will be marked late.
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
  const showGrade = sub.status === "corrected" || sub.status === "appealed" || sub.status === "resolved";

  return (
    <div className="space-y-6">
      {/* Status / timer banner */}
      <Card className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span
            className={
              showGrade
                ? "bg-primary/15 px-2.5 py-1 text-primary"
                : "bg-muted px-2.5 py-1 text-foreground"
            }
          >
            {LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[sub.status]}
          </span>
          {showGrade && sub.totalScore !== null && (
            <span className="bg-primary px-2.5 py-1 text-primary-foreground">
              Score: {sub.totalScore} / {sub.maxScore}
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
          {sub.status === "corrected" && (
            <Button size="sm" variant="outline" onClick={() => setAppealOpen((o) => !o)} className="font-bold">
              <Flag className="mr-1.5 h-3.5 w-3.5" />
              Appeal grade
            </Button>
          )}
        </div>
      </Card>

      <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />

      {homework.questionFile && (
        <Card
          className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4"
          data-testid="hw-student-question-sheet"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-muted-foreground">Question sheet</p>
            <p className="truncate text-sm font-semibold">{homework.questionFile.fileName}</p>
            <p className="text-xs text-muted-foreground">{formatBytes(homework.questionFile.fileSizeBytes)}</p>
          </div>
          <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
            <a href={homeworkQuestionFileUrl(classId, homework.id)} target="_blank" rel="noreferrer">
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Open question sheet
            </a>
          </Button>
        </Card>
      )}

      {/* Overall feedback / appeal status */}
      {showGrade && sub.overallFeedback && (
        <Card className="space-y-1 border border-primary/30 bg-primary/5 p-4">
          <p className="text-xs font-bold text-primary">Teacher feedback</p>
          <p className="whitespace-pre-wrap text-sm">{sub.overallFeedback}</p>
        </Card>
      )}

      {sub.appealMessage && (
        <Card className="space-y-2 border p-4">
          <p className="text-xs font-bold text-muted-foreground">Your appeal</p>
          <p className="whitespace-pre-wrap text-sm">{sub.appealMessage}</p>
          {sub.resolutionNote && (
            <div className="border-t pt-2">
              <p className="text-xs font-bold text-primary">Resolution</p>
              <p className="mt-0.5 whitespace-pre-wrap text-sm">{sub.resolutionNote}</p>
            </div>
          )}
        </Card>
      )}

      {appealOpen && sub.status === "corrected" && (
        <Card className="space-y-3 border border-primary/40 bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">Appeal your grade</h3>
            <FieldCounter count={appealMessage.length} max={LEARN_HOMEWORK_APPEAL_MAX_LENGTH} />
          </div>
          <p className="text-xs text-muted-foreground">
            Explain which question(s) you&apos;d like the owner to review. You can submit one appeal per homework.
          </p>
          <form onSubmit={(e) => void handleAppeal(e)} className="space-y-3">
            <Textarea
              rows={3}
              value={appealMessage}
              onChange={(e) => setAppealMessage(e.target.value)}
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

      {/* Questions */}
      <div className="space-y-4">
        {homework.questions.map((q) => {
          const ans = answersByQuestion.get(q.id);
          const selected = ans?.selectedOptionIndices ?? [];
          const textValue = textDrafts[q.id] ?? ans?.answerText ?? "";
          const savingThis = savingQuestionId === q.id;

          return (
            <Card key={q.id} className="space-y-3 border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">Q{q.position}</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {LEARN_HOMEWORK_KIND_LABELS[q.kind]}
                    {q.kind === "mcq" && q.allowMultiple ? " (select all that apply)" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs font-bold">
                  {savingThis && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                  {showGrade && ans?.pointsAwarded !== null && ans?.pointsAwarded !== undefined ? (
                    <span className="text-primary">
                      {ans.pointsAwarded} / {q.points} pts
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{q.points} pts</span>
                  )}
                </div>
              </div>

              <p className="whitespace-pre-wrap text-sm font-medium">{q.prompt}</p>

              {/* MCQ */}
              {q.kind === "mcq" && q.options && (
                <div className="space-y-2">
                  {q.options.map((opt, idx) => {
                    const isSelected = selected.includes(idx);
                    const isCorrect = q.correctOptionIndices?.includes(idx) ?? false;
                    return (
                      <label
                        key={idx}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 border p-3 text-sm transition-colors",
                          isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/40",
                          !isTaking && "cursor-default",
                          showGrade && isCorrect && "border-primary bg-primary/10",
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
                        <span className="flex-1">{opt}</span>
                        {showGrade && isCorrect && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-primary">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Correct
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
                  <p className="border bg-muted/30 p-3 text-sm">
                    {ans?.answerText ? ans.answerText : <span className="italic text-muted-foreground">No answer</span>}
                  </p>
                ))}

              {/* Long answer */}
              {q.kind === "long" &&
                (isTaking ? (
                  <div className="space-y-1">
                    <Textarea
                      rows={4}
                      value={textValue}
                      maxLength={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH}
                      onChange={(e) => setTextDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      onBlur={() => void handleSaveText(q.id, textValue)}
                      placeholder="Write your response..."
                    />
                    <div className="flex justify-end">
                      <FieldCounter count={textValue.length} max={LEARN_HOMEWORK_ANSWER_TEXT_MAX_LENGTH} />
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap border bg-muted/30 p-3 text-sm">
                    {ans?.answerText ? ans.answerText : <span className="italic text-muted-foreground">No answer</span>}
                  </p>
                ))}

              {/* File upload */}
              {q.kind === "file" && (
                <div className="space-y-2">
                  {ans?.hasFile && ans.fileName && (
                    <div className="flex items-center justify-between gap-2 border bg-muted/30 px-3 py-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="truncate">{ans.fileName}</span>
                        <span className="shrink-0 text-muted-foreground">({formatBytes(ans.fileSizeBytes)})</span>
                      </span>
                      <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs font-bold">
                        <a href={homeworkAnswerFileUrl(classId, homework.id, sub.id, q.id)} target="_blank" rel="noreferrer">
                          <Download className="mr-1 h-3.5 w-3.5" /> Open
                        </a>
                      </Button>
                    </div>
                  )}
                  {isTaking && (
                    <div>
                      <Label
                        htmlFor={`file-ans-${q.id}`}
                        className="inline-flex cursor-pointer items-center gap-2 border px-3 py-2 text-xs font-bold transition-colors hover:bg-accent"
                      >
                        <FileUp className="h-3.5 w-3.5 text-primary" />
                        {ans?.hasFile ? "Replace file" : "Upload file"}
                      </Label>
                      <input
                        id={`file-ans-${q.id}`}
                        type="file"
                        className="sr-only"
                        accept=".pdf,.docx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp"
                        onChange={(e) => {
                          const picked = e.target.files?.[0];
                          if (picked) void handleFileUpload(q.id, picked);
                          e.target.value = "";
                        }}
                      />
                    </div>
                  )}
                  {!isTaking && !ans?.hasFile && (
                    <p className="border bg-muted/30 p-3 text-xs italic text-muted-foreground">No file uploaded</p>
                  )}
                </div>
              )}

              {showGrade && ans?.feedback && (
                <div className="border-l-2 border-primary/50 pl-3 text-xs text-muted-foreground">
                  <span className="font-bold text-foreground">Feedback: </span>
                  {ans.feedback}
                </div>
              )}

              {showGrade && q.modelAnswer && q.modelAnswer.trim() !== "" && (
                <div className="border bg-primary/5 px-3 py-2 text-xs">
                  <p className="font-bold text-primary">Model answer</p>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{q.modelAnswer}</p>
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

      <ConfirmDeleteDialog
        open={submitConfirmOpen}
        onOpenChange={setSubmitConfirmOpen}
        title="Submit your homework?"
        description="Once submitted, you won't be able to change your answers."
        confirmLabel="Submit"
        pending={submitHw.isPending}
        onConfirm={() => void handleSubmit()}
      />
    </div>
  );
}
