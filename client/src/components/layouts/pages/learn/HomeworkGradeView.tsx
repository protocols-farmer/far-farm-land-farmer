// src/components/layouts/pages/learn/HomeworkGradeView.tsx
//
// Class owner's view of a published homework: manage deadlines, view locked questions,
// inspect every participant's submission status, grade question-by-question (with MCQ
// auto-scores pre-filled), and resolve student appeals.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Clock,
  Download,
  Flag,
  Loader2,
  Lock,
  Sparkles,
  Timer,
  Trash2,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  homeworkAnswerFileUrl,
  homeworkQuestionFileUrl,
  useAiGradeAllSubmissions,
  useAiGradeSubmission,
  useApproveAllAiDrafts,
  useDeleteHomework,
  useGradeHomework,
  useHomeworkSubmission,
  useResolveHomeworkAppeal,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  formatLateDuration,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS,
  type LearnHomeworkDetail,
  type LearnHomeworkQuestion,
  type LearnHomeworkSubmissionDetail,
} from "@/lib/features/learn/learnTypes";
import FieldCounter from "@/components/shared/FieldCounter";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import HomeworkAnswerSheetPanel, {
  GradingAiModelSelect,
  type SelectedAiModel,
} from "./HomeworkAnswerSheetPanel";
import { LearnInlineError } from "./LearnInlineError";

function SubmissionGradingPanel({
  classId,
  homeworkId,
  submission,
  questions,
  onBack,
}: {
  classId: string;
  homeworkId: string;
  submission: LearnHomeworkSubmissionDetail;
  questions: LearnHomeworkQuestion[];
  onBack: () => void;
}) {
  const { data: aiSettingsData } = useAiSettings();
  const gradeHw = useGradeHomework();
  const resolveAppeal = useResolveHomeworkAppeal();
  const aiGradeSub = useAiGradeSubmission();

  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const answersMap = new Map(submission.answers.map((a) => [a.questionId, a]));

  const aiSettings = aiSettingsData?.data.settings;
  const hasAnyAiKey = aiSettings
    ? aiSettings.providers.gemini.hasKey || aiSettings.providers.claude.hasKey || aiSettings.providers.openai.hasKey
    : false;

  const hasAiDraft = submission.aiDraft !== null;

  const [pointsByQ, setPointsByQ] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const q of questions) {
      const ans = answersMap.get(q.id);
      if (submission.status === "submitted" && ans?.aiDraft) {
        init[q.id] = ans.aiDraft.pointsAwarded;
      } else {
        const existing = ans?.pointsAwarded;
        init[q.id] = existing !== null && existing !== undefined ? existing : 0;
      }
    }
    return init;
  });
  const [feedbackByQ, setFeedbackByQ] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const q of questions) {
      const ans = answersMap.get(q.id);
      if (submission.status === "submitted" && ans?.aiDraft) {
        init[q.id] = ans.aiDraft.feedback;
      } else {
        init[q.id] = ans?.feedback ?? "";
      }
    }
    return init;
  });
  const [overallFeedback, setOverallFeedback] = useState(() =>
    submission.status === "submitted" && submission.aiDraft
      ? submission.aiDraft.overallFeedback
      : submission.overallFeedback,
  );
  const [resolutionNote, setResolutionNote] = useState(submission.resolutionNote ?? "");

  const isAppealed = submission.status === "appealed";
  const canGrade = submission.status === "submitted" || submission.status === "corrected";
  const canEditScores = canGrade || isAppealed;

  const computedTotal = questions.reduce((sum, q) => sum + (Number(pointsByQ[q.id]) || 0), 0);

  const applyAiDraftToForm = (sub: LearnHomeworkSubmissionDetail) => {
    const map = new Map(sub.answers.map((a) => [a.questionId, a]));
    const nextPts: Record<string, number> = {};
    const nextFb: Record<string, string> = {};
    for (const q of questions) {
      const ans = map.get(q.id);
      nextPts[q.id] = ans?.aiDraft ? ans.aiDraft.pointsAwarded : (ans?.pointsAwarded ?? 0);
      nextFb[q.id] = ans?.aiDraft ? ans.aiDraft.feedback : (ans?.feedback ?? "");
    }
    setPointsByQ(nextPts);
    setFeedbackByQ(nextFb);
    if (sub.aiDraft) {
      setOverallFeedback(sub.aiDraft.overallFeedback);
    }
  };

  const handleRunAiGrade = async () => {
    setAiError(null);
    try {
      const res = await aiGradeSub.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        provider: selectedAi?.provider,
        model: selectedAi?.model,
      });
      applyAiDraftToForm(res.data.submission);
      toast.success(
        res.data.submission.aiDraft?.needsReview
          ? "AI draft ready — one or more file answers need manual review."
          : "AI draft grade ready. Review and click Approve & publish grade.",
      );
    } catch (err) {
      setAiError(getErrorMessage(err, "We couldn't run AI grading."));
    }
  };

  const buildGrades = () =>
    questions.map((q) => ({
      questionId: q.id,
      pointsAwarded: Math.max(0, Math.min(q.points, Math.round(Number(pointsByQ[q.id]) || 0))),
      feedback: (feedbackByQ[q.id] ?? "").trim(),
    }));

  const handleSaveGrade = async () => {
    setGradeError(null);
    try {
      await gradeHw.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        grades: buildGrades(),
        overallFeedback: overallFeedback.trim(),
      });
      toast.success("Grade saved and student notified.");
    } catch (err) {
      setGradeError(getErrorMessage(err, "We couldn't save the grade."));
    }
  };

  const handleResolveAppeal = async () => {
    setGradeError(null);
    if (!resolutionNote.trim()) {
      setGradeError("Please add a short resolution note for the student.");
      return;
    }
    try {
      await resolveAppeal.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        resolutionNote: resolutionNote.trim(),
        grades: buildGrades(),
        overallFeedback: overallFeedback.trim(),
      });
      toast.success("Appeal resolved and student notified.");
    } catch (err) {
      setGradeError(getErrorMessage(err, "We couldn't resolve the appeal."));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="px-2 font-bold">
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Back to submissions
        </Button>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="bg-muted px-2.5 py-1">
            {LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[submission.status]}
          </span>
          {submission.isLate && (
            <span className="bg-destructive/15 px-2.5 py-1 text-destructive">
              {formatLateDuration(submission.lateSeconds)}
            </span>
          )}
          {submission.autoSubmitted && (
            <span className="bg-muted px-2.5 py-1 text-muted-foreground">Auto-submitted</span>
          )}
          <span className="bg-primary/15 px-2.5 py-1 text-primary">
            Total: {computedTotal} / {submission.maxScore}
          </span>
        </div>
      </div>

      {/* Student header */}
      <Card className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="h-10 w-10 border">
            <AvatarImage src={submission.student.profileImage || undefined} />
            <AvatarFallback className="bg-muted text-xs font-bold">
              {submission.student.username.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate font-semibold">{submission.student.displayName}</p>
            <p className="truncate text-xs text-muted-foreground">
              @{submission.student.username}
              {submission.submittedAt && ` · Submitted ${format(new Date(submission.submittedAt), "MMM d, HH:mm")}`}
            </p>
          </div>
        </div>
        {canGrade && (
          <div className="flex flex-wrap items-center gap-2">
            <GradingAiModelSelect value={selectedAi} onChange={setSelectedAi} disabled={aiGradeSub.isPending} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasAnyAiKey || aiGradeSub.isPending}
              onClick={() => void handleRunAiGrade()}
              className="h-8 font-bold"
            >
              {aiGradeSub.isPending ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="mr-1.5 h-3.5 w-3.5 text-primary" />
              )}
              {hasAiDraft ? "Re-run AI grade" : "AI grade"}
            </Button>
          </div>
        )}
      </Card>

      <LearnInlineError message={aiError} onDismiss={() => setAiError(null)} />

      {/* AI draft review banner */}
      {submission.aiDraft && (
        <Card
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 border p-4",
            submission.aiDraft.needsReview
              ? "border-destructive/40 bg-destructive/5"
              : "border-primary/40 bg-primary/5",
          )}
        >
          <div className="space-y-0.5 text-xs">
            <p className="inline-flex items-center gap-1.5 font-bold">
              {submission.aiDraft.needsReview ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
                  <span className="text-destructive">AI draft needs manual review</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  <span className="text-primary">AI draft ready for review</span>
                </>
              )}
              <span className="text-muted-foreground">
                · {submission.aiDraft.totalScore}/{submission.maxScore} pts (
                {LEARN_AI_PROVIDER_LABELS[submission.aiDraft.provider]} · {submission.aiDraft.model})
              </span>
            </p>
            <p className="text-muted-foreground">
              {submission.aiDraft.needsReview
                ? "At least one file couldn't be read automatically. Check flagged questions before approving."
                : "Review or edit any score below, then click Approve & publish grade to notify the student."}
            </p>
          </div>
          {canGrade && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyAiDraftToForm(submission)}
              className="h-7 text-xs font-bold"
            >
              Reset to AI draft
            </Button>
          )}
        </Card>
      )}

      {/* Appeal callout */}
      {submission.appealMessage && (
        <Card className="space-y-2 border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-xs font-bold text-destructive">Student appeal</p>
          <p className="whitespace-pre-wrap text-sm">{submission.appealMessage}</p>
        </Card>
      )}

      {/* Question-by-question grading */}
      <div className="space-y-4">
        {questions.map((q) => {
          const ans = answersMap.get(q.id);
          const selected = ans?.selectedOptionIndices ?? [];
          return (
            <Card key={q.id} className="space-y-3 border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">Q{q.position}</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {LEARN_HOMEWORK_KIND_LABELS[q.kind]}
                  </span>
                  {ans?.aiDraft?.needsReview && (
                    <span className="inline-flex items-center gap-1 bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                      <AlertTriangle className="h-3 w-3" /> Needs review
                    </span>
                  )}
                </div>
                <span className="text-xs font-bold text-muted-foreground">Max {q.points} pts</span>
              </div>

              <p className="whitespace-pre-wrap text-sm font-medium">{q.prompt}</p>

              {(q.modelAnswer || q.gradingCriteria) && (
                <div className="space-y-1 border-l-2 border-primary/40 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  {q.modelAnswer && (
                    <p>
                      <span className="font-bold text-foreground">Model answer: </span>
                      {q.modelAnswer}
                    </p>
                  )}
                  {q.gradingCriteria && (
                    <p>
                      <span className="font-bold text-foreground">Criteria: </span>
                      {q.gradingCriteria}
                    </p>
                  )}
                </div>
              )}

              {/* Student's answer */}
              {q.kind === "mcq" && q.options && (
                <div className="space-y-1.5">
                  {q.options.map((opt, idx) => {
                    const picked = selected.includes(idx);
                    const correct = q.correctOptionIndices?.includes(idx) ?? false;
                    return (
                      <div
                        key={idx}
                        className={cn(
                          "flex items-center justify-between gap-2 border px-3 py-2 text-xs",
                          picked && correct && "border-primary bg-primary/10 font-semibold",
                          picked && !correct && "border-destructive/50 bg-destructive/5",
                          !picked && correct && "border-primary/40 bg-primary/5",
                        )}
                      >
                        <span>
                          {picked ? "● " : "○ "}
                          {opt}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {picked && <span className="font-bold">Picked</span>}
                          {correct && <span className="font-bold text-primary">Correct</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {(q.kind === "short" || q.kind === "long") && (
                <p className="whitespace-pre-wrap border bg-muted/30 p-3 text-sm">
                  {ans?.answerText ? ans.answerText : <span className="italic text-muted-foreground">No answer</span>}
                </p>
              )}

              {q.kind === "file" &&
                (ans?.hasFile && ans.fileName ? (
                  <div className="flex items-center justify-between gap-2 border bg-muted/30 px-3 py-2 text-xs">
                    <span className="truncate font-medium">
                      {ans.fileName} ({formatBytes(ans.fileSizeBytes)})
                    </span>
                    <Button asChild size="sm" variant="outline" className="h-7 px-2.5 text-xs font-bold">
                      <a
                        href={homeworkAnswerFileUrl(classId, homeworkId, submission.id, q.id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Download className="mr-1 h-3.5 w-3.5" /> Open file
                      </a>
                    </Button>
                  </div>
                ) : (
                  <p className="border bg-muted/30 p-3 text-xs italic text-muted-foreground">No file uploaded</p>
                ))}

              {/* Grade inputs */}
              <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-[120px_1fr]">
                <div className="space-y-1">
                  <Label htmlFor={`grade-pts-${q.id}`} className="text-xs">
                    Points (0–{q.points})
                  </Label>
                  <Input
                    id={`grade-pts-${q.id}`}
                    type="number"
                    min={0}
                    max={q.points}
                    disabled={!canEditScores}
                    value={pointsByQ[q.id] ?? 0}
                    onChange={(e) => setPointsByQ((prev) => ({ ...prev, [q.id]: Number(e.target.value) }))}
                    className="h-9 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`grade-fb-${q.id}`} className="text-xs">
                      Feedback (optional)
                    </Label>
                    <FieldCounter
                      count={(feedbackByQ[q.id] ?? "").length}
                      max={LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH}
                    />
                  </div>
                  <Input
                    id={`grade-fb-${q.id}`}
                    disabled={!canEditScores}
                    maxLength={LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH}
                    value={feedbackByQ[q.id] ?? ""}
                    onChange={(e) => setFeedbackByQ((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="Comment on this answer..."
                    className="h-9 text-sm"
                  />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Overall feedback & submit button */}
      <Card className="space-y-4 border bg-card p-5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="hw-overall-fb">Overall feedback (optional)</Label>
            <FieldCounter count={overallFeedback.length} max={LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH} />
          </div>
          <Textarea
            id="hw-overall-fb"
            rows={3}
            disabled={!canEditScores}
            maxLength={LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH}
            value={overallFeedback}
            onChange={(e) => setOverallFeedback(e.target.value)}
            placeholder="General notes for the student..."
          />
        </div>

        {isAppealed && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="hw-resolution-note">Resolution note</Label>
              <FieldCounter count={resolutionNote.length} max={LEARN_HOMEWORK_APPEAL_MAX_LENGTH} />
            </div>
            <Textarea
              id="hw-resolution-note"
              rows={2}
              maxLength={LEARN_HOMEWORK_APPEAL_MAX_LENGTH}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="Explain your final decision on the appeal..."
            />
          </div>
        )}

        {submission.status === "resolved" && submission.resolutionNote && (
          <div className="border-l-2 border-primary pl-3 text-xs">
            <p className="font-bold text-primary">Resolution note</p>
            <p className="mt-0.5 text-muted-foreground">{submission.resolutionNote}</p>
          </div>
        )}

        <LearnInlineError message={gradeError} onDismiss={() => setGradeError(null)} />

        <div className="flex justify-end gap-2">
          {canGrade && (
            <Button type="button" onClick={() => void handleSaveGrade()} disabled={gradeHw.isPending} className="font-bold">
              {gradeHw.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {hasAiDraft && submission.status === "submitted"
                ? `Approve & publish grade (${computedTotal}/${submission.maxScore})`
                : `Save grade (${computedTotal}/${submission.maxScore})`}
            </Button>
          )}
          {isAppealed && (
            <Button
              type="button"
              onClick={() => void handleResolveAppeal()}
              disabled={resolveAppeal.isPending}
              className="font-bold"
            >
              {resolveAppeal.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Resolve appeal ({computedTotal}/{submission.maxScore})
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

export default function HomeworkGradeView({
  classId,
  homework,
}: {
  classId: string;
  homework: LearnHomeworkDetail;
}) {
  const router = useRouter();
  const { data: aiSettingsData } = useAiSettings();
  const deleteHomework = useDeleteHomework();
  const aiGradeAll = useAiGradeAllSubmissions();
  const approveAll = useApproveAllAiDrafts();
  const [subTab, setSubTab] = useState<"submissions" | "answer-sheet" | "questions">("submissions");
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string | null>(null);
  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const { data: subData, isLoading: subLoading } = useHomeworkSubmission(
    classId,
    homework.id,
    selectedSubmissionId,
  );

  const aiSettings = aiSettingsData?.data.settings;
  const hasAnyAiKey = aiSettings
    ? aiSettings.providers.gemini.hasKey || aiSettings.providers.claude.hasKey || aiSettings.providers.openai.hasKey
    : false;

  const submittedRows = homework.studentRows.filter((r) => r.submission?.status === "submitted");
  const cleanAiDraftCount = submittedRows.filter(
    (r) => r.submission?.aiDraft !== null && r.submission?.aiDraft !== undefined && !r.submission.aiDraft.needsReview,
  ).length;
  const needsReviewDraftCount = submittedRows.filter((r) => r.submission?.aiDraft?.needsReview === true).length;

  const [aiBatchError, setAiBatchError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const handleGradeAll = async () => {
    setAiBatchError(null);
    try {
      const res = await aiGradeAll.mutateAsync({
        classId,
        homeworkId: homework.id,
        provider: selectedAi?.provider,
        model: selectedAi?.model,
        onlyWithoutDraft: true,
      });
      const b = res.data.batch;
      if (b.failedCount > 0) {
        const detail = b.failures.map((f) => f.message).filter(Boolean).join(" | ");
        setAiBatchError(
          `AI graded ${b.gradedCount}, skipped ${b.skippedCount}, failed ${b.failedCount}${detail ? `: ${detail}` : ""}`,
        );
      } else if (b.gradedCount === 0) {
        toast.success("All submitted work already has an AI draft.");
      } else {
        toast.success(`AI drafted grades for ${b.gradedCount} submission${b.gradedCount === 1 ? "" : "s"}.`);
      }
    } catch (err) {
      setAiBatchError(getErrorMessage(err, "We couldn't run batch AI grading."));
    }
  };

  const handleApproveAll = async () => {
    setAiBatchError(null);
    try {
      const res = await approveAll.mutateAsync({ classId, homeworkId: homework.id });
      const { approvedCount, skippedNeedsReviewCount } = res.data;
      if (skippedNeedsReviewCount > 0) {
        toast.success(
          `Published ${approvedCount} grade${approvedCount === 1 ? "" : "s"} (${skippedNeedsReviewCount} flagged for manual review skipped).`,
        );
      } else {
        toast.success(`Published ${approvedCount} grade${approvedCount === 1 ? "" : "s"} and notified students.`);
      }
    } catch (err) {
      setAiBatchError(getErrorMessage(err, "We couldn't approve those drafts."));
    }
  };

  const handleDelete = async () => {
    setPageError(null);
    try {
      await deleteHomework.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Homework deleted.");
      router.replace(`/learn/classes/${classId}?tab=homework`);
    } catch (err) {
      setDeleteOpen(false);
      setPageError(getErrorMessage(err, "We couldn't delete that homework."));
    }
  };

  if (selectedSubmissionId !== null) {
    if (subLoading || !subData) {
      return (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      );
    }
    return (
      <SubmissionGradingPanel
        key={`${subData.data.submission.id}-${subData.data.submission.status}`}
        classId={classId}
        homeworkId={homework.id}
        submission={subData.data.submission}
        questions={subData.data.questions}
        onBack={() => setSelectedSubmissionId(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Published metadata strip */}
      <Card className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 bg-primary/15 px-2 py-0.5 font-bold text-primary">
            <Lock className="h-3 w-3" /> Published · Questions locked
          </span>
          <span>
            {homework.questionCount} questions · {homework.maxScore} pts
          </span>
          {homework.dueAt && (
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" /> Due {format(new Date(homework.dueAt), "MMM d, HH:mm")}
            </span>
          )}
          {homework.closesAt && homework.closesAt !== homework.dueAt && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> Closes {format(new Date(homework.closesAt), "MMM d, HH:mm")}
            </span>
          )}
          {homework.timeLimitMinutes !== null && (
            <span className="inline-flex items-center gap-1">
              <Timer className="h-3.5 w-3.5" /> {homework.timeLimitMinutes} min
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setDeleteOpen(true)}
          className="text-xs font-bold text-destructive hover:text-destructive"
        >
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
          Delete homework
        </Button>
      </Card>

      <LearnInlineError message={pageError} onDismiss={() => setPageError(null)} />

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "submissions"}
          onClick={() => setSubTab("submissions")}
          className={cn(
            "border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            subTab === "submissions"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Submissions ({homework.studentRows.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "answer-sheet"}
          onClick={() => setSubTab("answer-sheet")}
          className={cn(
            "border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            subTab === "answer-sheet"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Answer sheet
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "questions"}
          onClick={() => setSubTab("questions")}
          className={cn(
            "border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            subTab === "questions"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Questions ({homework.questions.length})
        </button>
      </div>

      {subTab === "submissions" &&
        (homework.studentRows.length === 0 ? (
          <div className="border border-dashed bg-muted/15 p-8 text-left text-sm text-muted-foreground">
            No participants in this class yet. Invite members from the Members tab.
          </div>
        ) : (
          <div className="space-y-4">
            {submittedRows.length > 0 && (
              <Card className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4">
                <div className="space-y-0.5 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-bold">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    AI grading assistant
                  </p>
                  <p className="text-muted-foreground">
                    Drafts grades against your answer sheet for review before students are notified.
                    {needsReviewDraftCount > 0 && ` ${needsReviewDraftCount} flagged for manual review.`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <GradingAiModelSelect
                    value={selectedAi}
                    onChange={setSelectedAi}
                    disabled={aiGradeAll.isPending}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!hasAnyAiKey || aiGradeAll.isPending}
                    onClick={() => void handleGradeAll()}
                    className="h-8 font-bold"
                  >
                    {aiGradeAll.isPending ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="mr-1.5 h-3.5 w-3.5 text-primary" />
                    )}
                    AI grade all submitted ({submittedRows.length})
                  </Button>
                  {cleanAiDraftCount > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={approveAll.isPending}
                      onClick={() => void handleApproveAll()}
                      className="h-8 font-bold"
                    >
                      {approveAll.isPending ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCheck className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Approve all AI drafts ({cleanAiDraftCount})
                    </Button>
                  )}
                </div>
              </Card>
            )}

            <LearnInlineError message={aiBatchError} onDismiss={() => setAiBatchError(null)} />

            <div className="divide-y border bg-card">
              {homework.studentRows.map(({ student, submission }) => (
                <div key={student.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="h-9 w-9 border">
                      <AvatarImage src={student.profileImage || undefined} />
                      <AvatarFallback className="bg-muted text-xs font-bold">
                        {student.username.slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{student.displayName}</p>
                      <p className="truncate text-xs text-muted-foreground">@{student.username}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {submission ? (
                      <>
                        <span
                          className={cn(
                            "px-2 py-0.5 text-xs font-bold",
                            submission.status === "appealed"
                              ? "bg-destructive/15 text-destructive"
                              : submission.status === "corrected" || submission.status === "resolved"
                                ? "bg-primary/15 text-primary"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[submission.status]}
                          {submission.totalScore !== null ? ` · ${submission.totalScore}/${submission.maxScore}` : ""}
                        </span>
                        {submission.aiDraft && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold",
                              submission.aiDraft.needsReview
                                ? "bg-destructive/15 text-destructive"
                                : "bg-primary/10 text-primary",
                            )}
                          >
                            {submission.aiDraft.needsReview ? (
                              <>
                                <AlertTriangle className="h-3 w-3" /> AI draft · Needs review
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3 w-3" /> AI draft: {submission.aiDraft.totalScore}/
                                {submission.maxScore}
                              </>
                            )}
                          </span>
                        )}
                        {submission.isLate && (
                          <span className="bg-destructive/10 px-2 py-0.5 text-xs font-bold text-destructive">
                            {formatLateDuration(submission.lateSeconds)}
                          </span>
                        )}
                        {submission.status !== "pending" && (
                          <Button
                            size="sm"
                            variant={submission.status === "submitted" || submission.status === "appealed" ? "default" : "outline"}
                            onClick={() => setSelectedSubmissionId(submission.id)}
                            className="h-8 font-bold"
                          >
                            {submission.status === "appealed"
                              ? "Review appeal"
                              : submission.status === "submitted"
                                ? submission.aiDraft
                                  ? "Review AI draft"
                                  : "Grade"
                                : "View / edit grade"}
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        Not started
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}

      {subTab === "answer-sheet" && (
        <HomeworkAnswerSheetPanel key={homework.id} classId={classId} homework={homework} />
      )}

      {subTab === "questions" && (
        <div className="space-y-4">
          {homework.questionFile && (
            <Card
              className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4"
              data-testid="hw-owner-question-sheet"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-muted-foreground">Attached question sheet</p>
                <p className="truncate text-sm font-semibold">{homework.questionFile.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(homework.questionFile.fileSizeBytes)}
                  {homework.questionFile.hasText ? " · Text extracted for AI" : " · File only"}
                </p>
              </div>
              <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
                <a href={homeworkQuestionFileUrl(classId, homework.id)} target="_blank" rel="noreferrer">
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Open question sheet
                </a>
              </Button>
            </Card>
          )}
          {homework.questions.map((q) => (
            <Card key={q.id} className="space-y-3 border bg-card p-5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="bg-primary/15 px-2 py-0.5 font-bold text-primary">
                  Q{q.position} · {LEARN_HOMEWORK_KIND_LABELS[q.kind]}
                </span>
                <span className="font-bold text-muted-foreground">{q.points} pts</span>
              </div>
              <p className="whitespace-pre-wrap text-sm font-medium">{q.prompt}</p>
              {q.kind === "mcq" && q.options && (
                <ul className="space-y-1 text-xs">
                  {q.options.map((opt, idx) => {
                    const isCorrect = q.correctOptionIndices?.includes(idx) ?? false;
                    return (
                      <li
                        key={idx}
                        className={cn(
                          "flex items-center gap-2 border px-3 py-2",
                          isCorrect && "border-primary bg-primary/10 font-semibold",
                        )}
                      >
                        {isCorrect && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        <span>{opt}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this homework?"
        description={`"${homework.title}" and all student submissions will be permanently deleted.`}
        confirmLabel="Delete homework"
        pending={deleteHomework.isPending}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
