// src/components/layouts/pages/learn/HomeworkGradeView.tsx
//
// Class owner's view of a published homework: inspect submissions, grade manually or with
// AI (only when a marking scheme is set), release marks to students, and review appeals.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Clock,
  FileCheck2,
  Loader2,
  Lock,
  Timer,
  Trash2,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  homeworkAnswerFileUrl,
  homeworkQuestionFileUrl,
  homeworkReferenceFileUrl,
  useAiGradeAllSubmissions,
  useAiGradeSubmission,
  useApproveAllAiDrafts,
  useDecideHomeworkAppeal,
  useDeleteHomework,
  useGradeHomework,
  useHomeworkSubmission,
  useSetAllHomeworkAppealAccess,
  useSetHomeworkAppealAccess,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  formatLateDuration,
  formatPoints,
  hasAtMostTwoDecimals,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_HOMEWORK_APPEAL_MAX_LENGTH,
  LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH,
  LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS,
  roundPoints,
  type LearnHomeworkDetail,
  type LearnHomeworkQuestion,
  type LearnHomeworkReferenceFile,
  type LearnHomeworkSubmissionDetail,
} from "@/lib/features/learn/learnTypes";
import FieldCounter from "@/components/shared/FieldCounter";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import HomeworkAnswerSheetPanel, {
  GradingAiModelSelect,
  type SelectedAiModel,
} from "./HomeworkAnswerSheetPanel";
import {
  hasHomeworkInstructions,
  HomeworkInstructionsContent,
  HomeworkMarkdown,
  HomeworkMarkdownTextarea,
} from "./HomeworkMarkdown";
import { LearnInlineError } from "./LearnInlineError";

function SubmissionGradingPanel({
  classId,
  homeworkId,
  hasMarkingScheme,
  referenceFiles,
  gradingNotes,
  submission,
  questions,
  onOpenMarkingScheme,
  onBack,
}: {
  classId: string;
  homeworkId: string;
  hasMarkingScheme: boolean;
  referenceFiles: LearnHomeworkReferenceFile[];
  gradingNotes: string;
  submission: LearnHomeworkSubmissionDetail;
  questions: LearnHomeworkQuestion[];
  onOpenMarkingScheme: () => void;
  onBack: () => void;
}) {
  const { data: aiSettingsData } = useAiSettings();
  const gradeHw = useGradeHomework();
  const setAppealAccess = useSetHomeworkAppealAccess();
  const decideAppeal = useDecideHomeworkAppeal();
  const aiGradeSub = useAiGradeSubmission();

  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [resetAiConfirmOpen, setResetAiConfirmOpen] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const answersMap = new Map(submission.answers.map((a) => [a.questionId, a]));

  const aiSettings = aiSettingsData?.data.settings;
  const hasAnyAiKey = aiSettings
    ? aiSettings.providers.gemini.hasKey || aiSettings.providers.claude.hasKey || aiSettings.providers.openai.hasKey
    : false;

  const hasAiDraft = submission.aiDraft !== null;

  const [initialFormSnapshot] = useState(() => {
    const pts: Record<string, string> = {};
    const fb: Record<string, string> = {};
    for (const q of questions) {
      const ans = answersMap.get(q.id);
      if (submission.status === "submitted" && ans?.aiDraft) {
        pts[q.id] = String(ans.aiDraft.pointsAwarded);
        fb[q.id] = ans.aiDraft.feedback;
      } else {
        const existing = ans?.pointsAwarded;
        pts[q.id] = String(existing !== null && existing !== undefined ? existing : 0);
        fb[q.id] = ans?.feedback ?? "";
      }
    }
    const overall =
      submission.status === "submitted" && submission.aiDraft
        ? submission.aiDraft.overallFeedback
        : submission.overallFeedback;
    return { pts, fb, overall };
  });

  const [pointsByQ, setPointsByQ] = useState<Record<string, string>>(initialFormSnapshot.pts);
  const [feedbackByQ, setFeedbackByQ] = useState<Record<string, string>>(initialFormSnapshot.fb);
  const [previewFeedbackByQ, setPreviewFeedbackByQ] = useState<Record<string, boolean>>({});
  const [overallFeedback, setOverallFeedback] = useState(initialFormSnapshot.overall);
  const [teacherComment, setTeacherComment] = useState("");
  const [allowReappeal, setAllowReappeal] = useState(false);

  const isAppealed = submission.status === "appealed";
  const isGraded = submission.status === "graded";
  const isReleased = submission.status === "released";
  const canGrade = submission.status === "submitted" || submission.status === "graded";
  const canEditScores = canGrade;

  const hasManualFormEdits =
    overallFeedback !== initialFormSnapshot.overall ||
    questions.some(
      (q) =>
        (pointsByQ[q.id] ?? "0") !== (initialFormSnapshot.pts[q.id] ?? "0") ||
        (feedbackByQ[q.id] ?? "") !== (initialFormSnapshot.fb[q.id] ?? ""),
    );
  const needsAiOverwriteConfirm = isGraded || hasManualFormEdits;

  const computedTotal =
    questions.reduce((sum, q) => {
      const n = Number(pointsByQ[q.id]);
      if (!Number.isFinite(n) || n <= 0) return sum;
      return sum + Math.round(Math.min(q.points, n) * 100);
    }, 0) / 100;

  const applyAiDraftToForm = (sub: LearnHomeworkSubmissionDetail) => {
    const map = new Map(sub.answers.map((a) => [a.questionId, a]));
    const nextPts: Record<string, string> = {};
    const nextFb: Record<string, string> = {};
    for (const q of questions) {
      const ans = map.get(q.id);
      nextPts[q.id] = String(ans?.aiDraft ? ans.aiDraft.pointsAwarded : (ans?.pointsAwarded ?? 0));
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
    setAiConfirmOpen(false);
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
          ? "AI draft ready. One or more file answers need manual review."
          : "AI draft ready. Review scores and save to Graded.",
      );
    } catch (err) {
      setAiError(getErrorMessage(err, "We couldn't run AI grading."));
    }
  };

  const buildGrades = (): { questionId: string; pointsAwarded: number; feedback: string }[] | null => {
    const out: { questionId: string; pointsAwarded: number; feedback: string }[] = [];
    for (const q of questions) {
      const rawText = (pointsByQ[q.id] ?? "0").trim();
      const raw = rawText === "" ? 0 : Number(rawText);
      if (!Number.isFinite(raw) || raw < 0 || raw > q.points) {
        setGradeError(`Q${q.position}: points must be between 0 and ${formatPoints(q.points)}.`);
        return null;
      }
      if (!hasAtMostTwoDecimals(raw)) {
        setGradeError(`Q${q.position}: use at most 2 decimal places (e.g. 0.5, 0.25, 3.5).`);
        return null;
      }
      out.push({
        questionId: q.id,
        pointsAwarded: roundPoints(raw),
        feedback: (feedbackByQ[q.id] ?? "").trim(),
      });
    }
    return out;
  };

  const handleSaveGrade = async () => {
    setGradeError(null);
    const grades = buildGrades();
    if (!grades) return;
    try {
      await gradeHw.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        grades,
        overallFeedback: overallFeedback.trim(),
      });
      toast.success("Saved to Graded. Go to the Graded tab to release marks when ready.");
    } catch (err) {
      setGradeError(getErrorMessage(err, "We couldn't save the grade."));
    }
  };

  const handleToggleAppealAccess = async (checked: boolean) => {
    setGradeError(null);
    try {
      await setAppealAccess.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        canAppeal: checked,
      });
      toast.success(checked ? "Student can now appeal this mark." : "Further appeals closed for this mark.");
    } catch (err) {
      setGradeError(getErrorMessage(err, "We couldn't update appeal settings."));
    }
  };

  const handleDecideAppeal = async (decision: "approved" | "rejected") => {
    setGradeError(null);
    if (decision === "rejected" && !teacherComment.trim()) {
      setGradeError("Please add a comment explaining why the appeal was not approved.");
      return;
    }
    try {
      await decideAppeal.mutateAsync({
        classId,
        homeworkId,
        submissionId: submission.id,
        decision,
        teacherComment: teacherComment.trim(),
        allowReappeal: decision === "rejected" ? allowReappeal : false,
      });
      setTeacherComment("");
      if (decision === "approved") {
        toast.success("Appeal approved. Moved back to Ungraded for re-grading.");
      } else {
        toast.success(
          allowReappeal
            ? "Appeal not approved. Student may submit a re-appeal."
            : "Appeal not approved. Further appeals closed.",
        );
      }
    } catch (err) {
      setGradeError(getErrorMessage(err, "We couldn't submit your appeal decision."));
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
          {submission.appealRegradePending && submission.status === "submitted" && (
            <span className="bg-primary/15 px-2.5 py-1 text-primary">Appeal re-grade</span>
          )}
          {submission.isLate && (
            <span className="bg-destructive/15 px-2.5 py-1 text-destructive">
              {formatLateDuration(submission.lateSeconds)}
            </span>
          )}
          {submission.autoSubmitted && (
            <span className="bg-muted px-2.5 py-1 text-muted-foreground">Auto-submitted</span>
          )}
          <span className="bg-primary/15 px-2.5 py-1 text-primary tabular-nums">
            Total: {formatPoints(computedTotal)} / {formatPoints(submission.maxScore)}
          </span>
        </div>
      </div>

      {/* Student header */}
      <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4">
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
            {hasMarkingScheme ? (
              <>
                <GradingAiModelSelect value={selectedAi} onChange={setSelectedAi} disabled={aiGradeSub.isPending} />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!hasAnyAiKey || aiGradeSub.isPending}
                  onClick={() => {
                    if (needsAiOverwriteConfirm) {
                      setAiConfirmOpen(true);
                    } else {
                      void handleRunAiGrade();
                    }
                  }}
                  className="h-8 font-bold"
                >
                  {aiGradeSub.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  {hasAiDraft ? "Re-run AI grade" : "AI grade"}
                </Button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Manual grading · no marking scheme</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenMarkingScheme}
                  className="h-8 text-xs font-bold"
                >
                  <FileCheck2 className="mr-1.5 h-3.5 w-3.5" />
                  Add marking scheme for AI
                </Button>
              </div>
            )}
          </div>
        )}
        {isReleased && (
          <div className="flex items-center gap-2.5 text-xs">
            <Label htmlFor="hw-panel-appeal-toggle" className="cursor-pointer font-semibold">
              Allow appeal
            </Label>
            <Switch
              id="hw-panel-appeal-toggle"
              checked={submission.canAppeal}
              disabled={setAppealAccess.isPending}
              onCheckedChange={(checked) => void handleToggleAppealAccess(checked)}
            />
          </div>
        )}
      </Card>

      <LearnInlineError message={aiError} onDismiss={() => setAiError(null)} />

      {/* Marking scheme reference bar (lets teacher open uploaded PDFs/notes right while reviewing) */}
      {hasMarkingScheme && (referenceFiles.length > 0 || gradingNotes.trim() !== "") && (
        <Card className="space-y-2.5 border bg-card p-4" data-testid="hw-grading-marking-scheme">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-muted-foreground">
              Marking scheme{referenceFiles.length > 0 ? ` (${referenceFiles.length} ${referenceFiles.length === 1 ? "file" : "files"})` : ""}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenMarkingScheme}
              className="h-7 px-2 text-xs font-bold"
            >
              Edit marking scheme
            </Button>
          </div>
          {referenceFiles.length > 0 && (
            <div className="space-y-1.5">
              {referenceFiles.map((rf) => (
                <div
                  key={rf.id}
                  className="flex items-center justify-between gap-2 border bg-muted/20 px-3 py-1.5 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <span className="truncate">{rf.fileName}</span>
                    <span className="shrink-0 text-muted-foreground">({formatBytes(rf.fileSizeBytes)})</span>
                    {!rf.hasText && (
                      <span className="shrink-0 bg-destructive/15 px-1.5 py-0.5 text-[11px] font-bold text-destructive">
                        No readable text
                      </span>
                    )}
                  </span>
                  <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs font-bold">
                    <a href={homeworkReferenceFileUrl(classId, homeworkId, rf.id)} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  </Button>
                </div>
              ))}
            </div>
          )}
          {gradingNotes.trim() !== "" && (
            <p className="whitespace-pre-wrap border-l-2 border-primary/40 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-bold text-foreground">Grading notes: </span>
              {gradingNotes}
            </p>
          )}
        </Card>
      )}

      {/* Approved appeal re-grade notice */}
      {submission.status === "submitted" && submission.appealRegradePending && (
        <Card className="border border-primary/40 bg-primary/5 p-4 text-xs">
          <p className="font-bold text-primary">Approved appeal: re-grading in progress</p>
          <p className="mt-1 text-muted-foreground">
            Update any question scores below, save to Graded, then release the updated mark (you can choose whether to allow further appeals when releasing).
          </p>
        </Card>
      )}

      {/* AI draft review banner */}
      {submission.aiDraft && (
        <Card
          className={cn(
            "flex flex-row flex-wrap items-center justify-between gap-3 border p-4",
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
                <span className="text-primary">AI draft ready for review</span>
              )}
              <span className="text-muted-foreground">
                · {formatPoints(submission.aiDraft.totalScore)}/{formatPoints(submission.maxScore)} pts (
                {LEARN_AI_PROVIDER_LABELS[submission.aiDraft.provider]} · {submission.aiDraft.model})
              </span>
            </p>
            <p className="text-muted-foreground">
              {submission.aiDraft.needsReview
                ? "At least one file couldn't be read automatically. Check flagged questions before saving."
                : "Review or edit any score below, then save to Graded (students won't see marks until you release them)."}
            </p>
          </div>
          {canGrade && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setResetAiConfirmOpen(true)}
              className="h-7 text-xs font-bold"
            >
              Reset to AI draft
            </Button>
          )}
        </Card>
      )}

      {/* Active appeal callout */}
      {isAppealed && submission.appealMessage && (
        <Card className="space-y-2 border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-xs font-bold text-destructive">Active student appeal</p>
          <p className="whitespace-pre-wrap text-sm">{submission.appealMessage}</p>
        </Card>
      )}

      {/* Appeal history */}
      {submission.appeals.length > 0 && (
        <Card className="space-y-2.5 border bg-card p-4">
          <p className="text-xs font-bold text-muted-foreground">
            Appeal history ({submission.appeals.length})
          </p>
          <div className="space-y-2">
            {submission.appeals.map((a) => (
              <div key={a.id} className="space-y-1 border-l-2 border-border pl-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">Round {a.roundNumber}</span>
                  <span
                    className={cn(
                      "px-1.5 py-0.5 font-bold",
                      a.decision === "approved"
                        ? "bg-primary/15 text-primary"
                        : a.decision === "rejected"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {a.decision === "approved"
                      ? "Approved"
                      : a.decision === "rejected"
                        ? a.allowReappeal
                          ? "Not approved · Re-appeal open"
                          : "Not approved · Closed"
                        : "Pending review"}
                  </span>
                  {a.previousScore !== null && (
                    <span className="text-muted-foreground tabular-nums">
                      Score: {formatPoints(a.previousScore)}
                      {a.newScore !== null ? ` → ${formatPoints(a.newScore)}` : ""} / {formatPoints(submission.maxScore)}
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-foreground/90">{a.studentMessage}</p>
                {a.teacherComment && (
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    <span className="font-semibold text-foreground">Teacher: </span>
                    {a.teacherComment}
                  </p>
                )}
              </div>
            ))}
          </div>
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
                    {q.kind === "mcq" && q.allowMultiple ? " (select all that apply)" : ""}
                    {q.kind === "file" && (q.maxFiles ?? 1) > 1 ? ` (up to ${q.maxFiles} files)` : ""}
                  </span>
                  {ans?.aiDraft?.needsReview && (
                    <span className="inline-flex items-center gap-1 bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                      <AlertTriangle className="h-3 w-3" /> Needs review
                    </span>
                  )}
                </div>
                <span className="text-xs font-bold text-muted-foreground tabular-nums">Max {formatPoints(q.points)} pts</span>
              </div>

              <HomeworkMarkdown content={q.prompt} className="text-sm font-medium" />

              {(q.modelAnswer || q.gradingCriteria) && (
                <div className="space-y-1.5 border-l-2 border-primary/40 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  {q.modelAnswer && (
                    <div className="space-y-0.5">
                      <span className="font-bold text-foreground">Model answer:</span>
                      <HomeworkMarkdown content={q.modelAnswer} className="text-xs" />
                    </div>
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
                          picked && correct && "border-grade-correct/70 bg-grade-correct/10 font-semibold",
                          picked && !correct && "border-grade-incorrect/70 bg-grade-incorrect/10",
                          !picked && correct && "border-dashed border-grade-missed/80 bg-grade-missed/10",
                          !picked && !correct && "opacity-60",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type={q.allowMultiple ? "checkbox" : "radio"}
                            disabled
                            readOnly
                            checked={picked}
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 accent-primary"
                          />
                          <HomeworkMarkdown content={opt} inline className="min-w-0" />
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-bold">
                          {picked && correct && <span className="text-grade-correct">Picked · Correct</span>}
                          {picked && !correct && <span className="text-grade-incorrect">Picked · Incorrect</span>}
                          {!picked && correct && <span className="text-grade-missed">Missed · Correct</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {(q.kind === "short" || q.kind === "long") && (
                <div className="border bg-muted/30 p-3 text-sm">
                  {ans?.answerText ? (
                    <HomeworkMarkdown content={ans.answerText} inline={q.kind === "short"} />
                  ) : (
                    <span className="italic text-muted-foreground">No answer</span>
                  )}
                </div>
              )}

              {q.kind === "file" &&
                (ans && ans.files.length > 0 ? (
                  <div className="space-y-1.5" data-testid={`hw-grade-files-${q.id}`}>
                    {ans.files.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 border bg-muted/30 px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium">
                          {f.fileName} ({formatBytes(f.fileSizeBytes)})
                        </span>
                        <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs font-bold">
                          <a
                            href={homeworkAnswerFileUrl(classId, homeworkId, submission.id, q.id, f.id)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open
                          </a>
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="border bg-muted/30 p-3 text-xs italic text-muted-foreground">No files uploaded</p>
                ))}

              {/* Grade inputs */}
              <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-[120px_1fr]">
                <div className="space-y-1">
                  <Label htmlFor={`grade-pts-${q.id}`} className="text-xs">
                    Points (0–{formatPoints(q.points)})
                  </Label>
                  <Input
                    id={`grade-pts-${q.id}`}
                    type="number"
                    min={0}
                    max={q.points}
                    step="any"
                    disabled={!canEditScores}
                    value={pointsByQ[q.id] ?? "0"}
                    onChange={(e) => setPointsByQ((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    onBlur={() =>
                      setPointsByQ((prev) => {
                        const rawText = (prev[q.id] ?? "").trim();
                        if (rawText === "") return { ...prev, [q.id]: "0" };
                        const raw = Number(rawText);
                        if (!Number.isFinite(raw) || raw < 0) return { ...prev, [q.id]: "0" };
                        if (raw > q.points) return { ...prev, [q.id]: formatPoints(q.points) };
                        return prev;
                      })
                    }
                    className="h-9 text-sm tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`grade-fb-${q.id}`} className="text-xs">
                      Feedback (optional)
                    </Label>
                    <div className="flex items-center gap-2">
                      {canEditScores && (feedbackByQ[q.id] ?? "").trim() !== "" && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewFeedbackByQ((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                          }
                          className="border px-2 py-0.5 text-[11px] font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          {previewFeedbackByQ[q.id] ? "Edit" : "Preview"}
                        </button>
                      )}
                      <FieldCounter
                        count={(feedbackByQ[q.id] ?? "").length}
                        max={LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH}
                      />
                    </div>
                  </div>
                  {!canEditScores || previewFeedbackByQ[q.id] ? (
                    <div className="min-h-9 border bg-muted/20 px-3 py-2 text-sm">
                      {(feedbackByQ[q.id] ?? "").trim() !== "" ? (
                        <HomeworkMarkdown content={feedbackByQ[q.id] ?? ""} inline />
                      ) : (
                        <span className="italic text-muted-foreground">No feedback</span>
                      )}
                    </div>
                  ) : (
                    <Input
                      id={`grade-fb-${q.id}`}
                      maxLength={LEARN_HOMEWORK_FEEDBACK_MAX_LENGTH}
                      value={feedbackByQ[q.id] ?? ""}
                      onChange={(e) => setFeedbackByQ((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder="Comment on this answer..."
                      className="h-9 text-sm"
                    />
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Overall feedback & actions */}
      <Card className="space-y-4 border bg-card p-5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="hw-overall-fb">Overall feedback (optional)</Label>
            <FieldCounter count={overallFeedback.length} max={LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH} />
          </div>
          {canEditScores ? (
            <HomeworkMarkdownTextarea
              id="hw-overall-fb"
              rows={3}
              maxLength={LEARN_HOMEWORK_OVERALL_FEEDBACK_MAX_LENGTH}
              value={overallFeedback}
              onChange={setOverallFeedback}
              placeholder="General notes for the student... (Markdown, `code`, and $LaTeX$ supported)"
              className="max-h-40 overflow-y-auto"
            />
          ) : (
            <div className="border bg-muted/20 p-3 text-sm">
              {overallFeedback.trim() !== "" ? (
                <HomeworkMarkdown content={overallFeedback} />
              ) : (
                <span className="italic text-muted-foreground">No overall feedback</span>
              )}
            </div>
          )}
        </div>

        {isAppealed && (
          <div className="space-y-3 border-t pt-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="hw-appeal-comment">Teacher comment (required if not approving)</Label>
                <FieldCounter count={teacherComment.length} max={LEARN_HOMEWORK_APPEAL_MAX_LENGTH} />
              </div>
              <Textarea
                id="hw-appeal-comment"
                rows={2}
                maxLength={LEARN_HOMEWORK_APPEAL_MAX_LENGTH}
                value={teacherComment}
                onChange={(e) => setTeacherComment(e.target.value)}
                className="max-h-40 overflow-y-auto"
                placeholder="Explain your decision to the student..."
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={allowReappeal}
                onCheckedChange={(checked) => setAllowReappeal(checked === true)}
              />
              <span>If not approved, still allow student to submit another appeal</span>
            </label>
          </div>
        )}

        <LearnInlineError message={gradeError} onDismiss={() => setGradeError(null)} />

        {canGrade && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              {isGraded ? (
                <>
                  Saved in <span className="font-semibold text-foreground">Graded</span> privately. Choose appeal access
                  and release from the Graded tab.
                </>
              ) : (
                <>
                  Saving moves this to <span className="font-semibold text-foreground">Graded</span> privately. Release
                  marks from the Graded tab when ready.
                </>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {isGraded && (
                <Button asChild type="button" variant="outline" className="font-bold">
                  <Link href={`/learn/classes/${classId}?tab=homework&hwTab=graded`}>Go to Graded tab</Link>
                </Button>
              )}
              <Button
                type="button"
                onClick={() => void handleSaveGrade()}
                disabled={gradeHw.isPending}
                className="font-bold"
              >
                {gradeHw.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isGraded
                  ? `Update grade (${formatPoints(computedTotal)}/${formatPoints(submission.maxScore)})`
                  : `Save to Graded (${formatPoints(computedTotal)}/${formatPoints(submission.maxScore)})`}
              </Button>
            </div>
          </div>
        )}

        {isAppealed && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleDecideAppeal("rejected")}
              disabled={decideAppeal.isPending}
              className="font-bold text-destructive hover:text-destructive"
            >
              {decideAppeal.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Not approved
            </Button>
            <Button
              type="button"
              onClick={() => void handleDecideAppeal("approved")}
              disabled={decideAppeal.isPending}
              className="font-bold"
            >
              {decideAppeal.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Approve &amp; move to Ungraded
            </Button>
          </div>
        )}

        {isReleased && (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            {submission.canAppeal
              ? "Mark is released and visible to the student. Appeals are currently open."
              : "Mark is released and marked final (no appeals allowed)."}
          </p>
        )}
      </Card>

      <ConfirmDeleteDialog
        open={aiConfirmOpen}
        onOpenChange={setAiConfirmOpen}
        title="Replace current scores & feedback with AI draft?"
        description={
          isGraded
            ? "This submission already has saved grades in Graded. Running AI grading will replace the scores and feedback in this form with a new AI draft (nothing is saved until you click Update grade)."
            : "You have edited scores or feedback in this form. Running AI grading will replace your current edits with an AI draft."
        }
        confirmLabel="Run AI grade"
        pending={aiGradeSub.isPending}
        onConfirm={() => void handleRunAiGrade()}
      />

      <ConfirmDeleteDialog
        open={resetAiConfirmOpen}
        onOpenChange={setResetAiConfirmOpen}
        title="Reset all scores & feedback to AI draft?"
        description="This will overwrite every score and feedback edit currently in this form with the AI draft values."
        confirmLabel="Reset to AI draft"
        pending={false}
        onConfirm={() => {
          applyAiDraftToForm(submission);
          setResetAiConfirmOpen(false);
          toast.success("Form reset to AI draft.");
        }}
      />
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
  const searchParams = useSearchParams();
  const initialSubId = searchParams.get("sub");
  const initialSubTab = searchParams.get("subTab");

  const { data: aiSettingsData } = useAiSettings();
  const deleteHomework = useDeleteHomework();
  const aiGradeAll = useAiGradeAllSubmissions();
  const approveAll = useApproveAllAiDrafts();
  const setAllAppealAccess = useSetAllHomeworkAppealAccess();
  const [subTab, setSubTab] = useState<"submissions" | "answer-sheet" | "questions">(
    initialSubTab === "marking-scheme" ? "answer-sheet" : "submissions",
  );
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string | null>(initialSubId);
  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [bulkAppealTarget, setBulkAppealTarget] = useState<"open" | "close" | null>(null);

  const {
    data: subData,
    isLoading: subLoading,
    isError: subIsError,
    error: subError,
    refetch: refetchSub,
  } = useHomeworkSubmission(
    classId,
    homework.id,
    selectedSubmissionId,
  );

  const aiSettings = aiSettingsData?.data.settings;
  const hasAnyAiKey = aiSettings
    ? aiSettings.providers.gemini.hasKey || aiSettings.providers.claude.hasKey || aiSettings.providers.openai.hasKey
    : false;

  const submittedRows = homework.studentRows.filter((r) => r.submission?.status === "submitted");
  const submittedWithoutDraftCount = submittedRows.filter(
    (r) => r.submission?.aiDraft === null || r.submission?.aiDraft === undefined,
  ).length;
  const gradedRows = homework.studentRows.filter((r) => r.submission?.status === "graded");
  const releasedRows = homework.studentRows.filter((r) => r.submission?.status === "released");
  const releasedAppealsOpenCount = releasedRows.filter((r) => r.submission?.canAppeal === true).length;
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
          `Moved ${approvedCount} AI draft${approvedCount === 1 ? "" : "s"} to Graded (${skippedNeedsReviewCount} flagged for review skipped). Release when ready.`,
        );
      } else {
        toast.success(
          `Moved ${approvedCount} AI draft${approvedCount === 1 ? "" : "s"} to Graded. Release when ready for students.`,
        );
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

  const handleSetAllAppeals = async (nextCanAppeal: boolean) => {
    setPageError(null);
    setBulkAppealTarget(nextCanAppeal ? "open" : "close");
    try {
      const res = await setAllAppealAccess.mutateAsync({
        classId,
        homeworkId: homework.id,
        canAppeal: nextCanAppeal,
      });
      const n = res.data.updatedCount;
      if (n === 0) {
        toast.success(
          nextCanAppeal
            ? "Appeals are already open on all released marks."
            : "Appeals are already closed on all released marks.",
        );
      } else {
        toast.success(
          nextCanAppeal
            ? `Opened appeals on ${n} released ${n === 1 ? "mark" : "marks"}.`
            : `Closed appeals on ${n} released ${n === 1 ? "mark" : "marks"}.`,
        );
      }
    } catch (err) {
      setPageError(getErrorMessage(err, "We couldn't update appeal access."));
    } finally {
      setBulkAppealTarget(null);
    }
  };

  if (selectedSubmissionId !== null) {
    if (subLoading) {
      return (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      );
    }
    if (subIsError || !subData) {
      return (
        <Card className="space-y-3 border p-6">
          <p className="text-sm font-bold">We couldn&apos;t load that submission.</p>
          <p className="text-xs text-muted-foreground">
            {getErrorMessage(subError, "It may have been deleted or is no longer available.")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void refetchSub()} className="font-bold">
              Try again
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectedSubmissionId(null);
                router.replace(`/learn/classes/${classId}/homework/${homework.id}`, { scroll: false });
              }}
            >
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
              Back to submissions
            </Button>
          </div>
        </Card>
      );
    }
    return (
      <SubmissionGradingPanel
        key={`${subData.data.submission.id}-${subData.data.submission.status}-${subData.data.submission.canAppeal ? "a" : "f"}-${subData.data.submission.appeals.length}`}
        classId={classId}
        homeworkId={homework.id}
        hasMarkingScheme={homework.hasMarkingScheme}
        referenceFiles={homework.referenceFiles}
        gradingNotes={homework.gradingNotes}
        submission={subData.data.submission}
        questions={subData.data.questions}
        onOpenMarkingScheme={() => {
          setSelectedSubmissionId(null);
          setSubTab("answer-sheet");
          router.replace(`/learn/classes/${classId}/homework/${homework.id}`, { scroll: false });
        }}
        onBack={() => {
          setSelectedSubmissionId(null);
          router.replace(`/learn/classes/${classId}/homework/${homework.id}`, { scroll: false });
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Published metadata strip */}
      <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 bg-primary/15 px-2 py-0.5 font-bold text-primary">
            <Lock className="h-3 w-3" /> Published · Questions locked
          </span>
          <span>
            {homework.questionCount} questions · {formatPoints(homework.maxScore)} pts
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
      <div className="flex items-center gap-1 overflow-x-auto border-b" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "submissions"}
          onClick={() => setSubTab("submissions")}
          className={cn(
            "shrink-0 border-b-2 px-4 py-2 text-sm font-bold transition-colors",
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
            "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            subTab === "answer-sheet"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Marking scheme
          {homework.hasMarkingScheme && <CheckCircle2 className="h-3.5 w-3.5 text-primary" />}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "questions"}
          onClick={() => setSubTab("questions")}
          className={cn(
            "shrink-0 border-b-2 px-4 py-2 text-sm font-bold transition-colors",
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
            {submittedRows.length > 0 &&
              (homework.hasMarkingScheme ? (
                <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4">
                  <div className="space-y-0.5 text-xs">
                    <p className="font-bold">AI grading (using marking scheme)</p>
                    <p className="text-muted-foreground">
                      Drafts grades against your marking scheme. Approved drafts move to Graded privately until you release them.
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
                      {aiGradeAll.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      AI grade all submitted ({submittedWithoutDraftCount > 0 ? submittedWithoutDraftCount : submittedRows.length})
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
                        Move AI drafts to Graded ({cleanAiDraftCount})
                      </Button>
                    )}
                  </div>
                </Card>
              ) : (
                <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-muted/20 p-4">
                  <div className="space-y-0.5 text-xs">
                    <p className="font-bold">Manual grading active</p>
                    <p className="text-muted-foreground">
                      Multiple choice is auto-graded on submission. Upload or write a marking scheme to unlock AI grading for short, long, and file answers.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSubTab("answer-sheet")}
                    className="h-8 shrink-0 font-bold"
                  >
                    <FileCheck2 className="mr-1.5 h-3.5 w-3.5" />
                    Add marking scheme
                  </Button>
                </Card>
              ))}

            {gradedRows.length > 0 && (
              <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border border-primary/30 bg-primary/5 p-4">
                <div className="space-y-0.5 text-xs">
                  <p className="font-bold text-primary">
                    {gradedRows.length} graded mark{gradedRows.length === 1 ? "" : "s"} ready in Graded
                  </p>
                  <p className="text-muted-foreground">
                    Choose appeal access and release marks from the Graded tab when ready.
                  </p>
                </div>
                <Button asChild size="sm" variant="outline" className="h-8 shrink-0 font-bold">
                  <Link href={`/learn/classes/${classId}?tab=homework&hwTab=graded`}>Go to Graded tab</Link>
                </Button>
              </Card>
            )}

            {releasedRows.length > 0 && (
              <Card className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-muted/20 p-4">
                <div className="space-y-0.5 text-xs">
                  <p className="font-bold">
                    Appeals open on {releasedAppealsOpenCount} of {releasedRows.length} released{" "}
                    {releasedRows.length === 1 ? "mark" : "marks"}
                  </p>
                  <p className="text-muted-foreground">
                    Allow or close appeals across all released marks for this homework at once.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={setAllAppealAccess.isPending || releasedAppealsOpenCount === releasedRows.length}
                    onClick={() => void handleSetAllAppeals(true)}
                    className="h-8 font-bold"
                  >
                    {setAllAppealAccess.isPending && bulkAppealTarget === "open" && (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    )}
                    Allow all appeals
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={setAllAppealAccess.isPending || releasedAppealsOpenCount === 0}
                    onClick={() => void handleSetAllAppeals(false)}
                    className="h-8 font-bold"
                  >
                    {setAllAppealAccess.isPending && bulkAppealTarget === "close" && (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    )}
                    Close all appeals
                  </Button>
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
                            "px-2 py-0.5 text-xs font-bold tabular-nums",
                            submission.status === "appealed"
                              ? "bg-destructive/15 text-destructive"
                              : submission.status === "released"
                                ? "bg-primary/15 text-primary"
                                : submission.status === "graded"
                                  ? "border border-primary/40 bg-primary/5 text-primary"
                                  : "bg-muted text-muted-foreground",
                          )}
                        >
                          {LEARN_HOMEWORK_SUBMISSION_STATUS_LABELS[submission.status]}
                          {submission.totalScore !== null ? ` · ${formatPoints(submission.totalScore)}/${formatPoints(submission.maxScore)}` : ""}
                        </span>
                        {submission.appealRegradePending && submission.status === "submitted" && (
                          <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">
                            Appeal re-grade
                          </span>
                        )}
                        {submission.status === "released" && !submission.canAppeal && (
                          <span className="bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                            Final
                          </span>
                        )}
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
                                AI draft: {formatPoints(submission.aiDraft.totalScore)}/{formatPoints(submission.maxScore)}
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
                                : submission.status === "graded"
                                  ? "Edit grade"
                                  : "View mark"}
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
          {hasHomeworkInstructions(homework.instructions) && (
            <Card className="space-y-2 border bg-card p-5">
              <p className="text-xs font-bold text-muted-foreground">Instructions</p>
              <HomeworkInstructionsContent content={homework.instructions} />
            </Card>
          )}
          {homework.questionFile && (
            <Card
              className="flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4"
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
                  {q.kind === "mcq" && q.allowMultiple ? " · select all that apply" : ""}
                  {q.kind === "file" && (q.maxFiles ?? 1) > 1 ? ` · up to ${q.maxFiles} files` : ""}
                </span>
                <span className="font-bold text-muted-foreground tabular-nums">{formatPoints(q.points)} pts</span>
              </div>
              <HomeworkMarkdown content={q.prompt} className="text-sm font-medium" />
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
                        <HomeworkMarkdown content={opt} inline className="min-w-0" />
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
