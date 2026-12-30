// src/components/layouts/pages/learn/HomeworkAnswerSheetPanel.tsx
//
// Class owner's Marking Scheme (private to teacher & AI grading):
//   - Primary (quickest): Upload a Marking Scheme file (PDF/DOCX/TXT/MD, max 5)
//   - Optional: Written per-question model answers, grading criteria, and overall notes
//   - Strict AI rule: AI grading for short/long/file questions ONLY runs when a Marking Scheme exists.
"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Download,
  FileText,
  FileUp,
  KeyRound,
  Loader2,
  Save,
  Trash2,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  homeworkReferenceFileUrl,
  useDeleteHomeworkReferenceFile,
  useSaveHomeworkAnswerSheet,
  useSuggestHomeworkAnswerSheet,
  useUploadHomeworkReferenceFile,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  formatPoints,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_HOMEWORK_CRITERIA_MAX_LENGTH,
  LEARN_HOMEWORK_DOC_ACCEPT,
  LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH,
  validateLearnHomeworkFile,
  type LearnAiProvider,
  type LearnHomeworkDetail,
} from "@/lib/features/learn/learnTypes";
import FieldCounter from "@/components/shared/FieldCounter";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ModelPicker } from "./ModelPicker";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import { LearnInlineError } from "./LearnInlineError";
import { HomeworkMarkdown } from "./HomeworkMarkdown";

const AI_PROVIDERS: LearnAiProvider[] = ["gemini", "claude", "openai"];
const MAX_REF_FILES = 5;

export type SelectedAiModel = { provider: LearnAiProvider; model: string } | null;

/** Reusable model selector for AI grading actions using the owner's saved BYOK keys. */
export function GradingAiModelSelect({
  value,
  onChange,
  disabled,
}: {
  value: SelectedAiModel;
  onChange: (next: SelectedAiModel) => void;
  disabled?: boolean;
}) {
  const { data } = useAiSettings();
  const settings = data?.data.settings;
  if (!settings) return null;

  const withKeys = AI_PROVIDERS.filter((p) => settings.providers[p].hasKey);
  if (withKeys.length === 0) {
    return (
      <div className="inline-flex items-center gap-2 border bg-primary/5 px-3 py-1.5 text-xs">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="text-muted-foreground">No AI key saved.</span>
        <Link href="/learn/settings" className="font-bold text-primary underline underline-offset-2">
          Learn settings
        </Link>
      </div>
    );
  }

  let effectiveProvider: LearnAiProvider = settings.provider ?? withKeys[0]!;
  let effectiveModel: string | null = settings.providers[effectiveProvider].model;
  if (value && settings.providers[value.provider].hasKey) {
    effectiveProvider = value.provider;
    effectiveModel = value.model;
  }
  const selectValue = effectiveModel ? `${effectiveProvider}:${effectiveModel}` : undefined;

  const groups = withKeys.map((prov) => ({
    key: prov,
    label: LEARN_AI_PROVIDER_LABELS[prov],
    valuePrefix: `${prov}:`,
    options: settings.providers[prov].models,
  }));

  return (
    <ModelPicker
      value={selectValue}
      groups={groups}
      onValueChange={(raw) => {
        const [prov, ...rest] = raw.split(":");
        onChange({ provider: prov as LearnAiProvider, model: rest.join(":") });
      }}
      placeholder="Pick a model"
      ariaLabel="AI grading model"
      disabled={disabled}
      className="h-8 w-auto max-w-[14rem] gap-1.5 text-xs font-semibold"
    />
  );
}

export default function HomeworkAnswerSheetPanel({
  classId,
  homework,
}: {
  classId: string;
  homework: LearnHomeworkDetail;
}) {
  const { data: aiSettingsData } = useAiSettings();
  const saveSheet = useSaveHomeworkAnswerSheet();
  const suggestSheet = useSuggestHomeworkAnswerSheet();
  const uploadRef = useUploadHomeworkReferenceFile();
  const deleteRef = useDeleteHomeworkReferenceFile();

  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [suggestConfirmOpen, setSuggestConfirmOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [deletingRefFile, setDeletingRefFile] = useState<{ id: string; fileName: string } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [refFileError, setRefFileError] = useState<string | null>(null);
  const [showModelAnswers, setShowModelAnswers] = useState(homework.showModelAnswersAfterGrading);
  const [gradingNotes, setGradingNotes] = useState(homework.gradingNotes);
  const [rubricsByQ, setRubricsByQ] = useState<Record<string, { modelAnswer: string; gradingCriteria: string }>>(() => {
    const init: Record<string, { modelAnswer: string; gradingCriteria: string }> = {};
    for (const q of homework.questions) {
      init[q.id] = {
        modelAnswer: q.modelAnswer ?? "",
        gradingCriteria: q.gradingCriteria ?? "",
      };
    }
    return init;
  });

  const aiSettings = aiSettingsData?.data.settings;
  const hasAnyAiKey = aiSettings
    ? aiSettings.providers.gemini.hasKey || aiSettings.providers.claude.hasKey || aiSettings.providers.openai.hasKey
    : false;

  const hasWrittenScheme =
    gradingNotes.trim() !== "" ||
    homework.questions.some(
      (q) =>
        (rubricsByQ[q.id]?.modelAnswer ?? "").trim() !== "" ||
        (q.kind !== "mcq" && (rubricsByQ[q.id]?.gradingCriteria ?? "").trim() !== ""),
    );

  const handleSave = async () => {
    setSheetError(null);
    try {
      await saveSheet.mutateAsync({
        classId,
        homeworkId: homework.id,
        showModelAnswersAfterGrading: showModelAnswers,
        gradingNotes: gradingNotes.trim(),
        rubrics: homework.questions.map((q) => ({
          questionId: q.id,
          modelAnswer: (rubricsByQ[q.id]?.modelAnswer ?? "").trim(),
          gradingCriteria: q.kind === "mcq" ? "" : (rubricsByQ[q.id]?.gradingCriteria ?? "").trim(),
        })),
      });
      toast.success("Marking scheme saved.");
    } catch (err) {
      setSheetError(getErrorMessage(err, "We couldn't save the marking scheme."));
    }
  };

  const handleSuggest = async () => {
    setAiError(null);
    setSuggestConfirmOpen(false);
    try {
      const res = await suggestSheet.mutateAsync({
        classId,
        homeworkId: homework.id,
        provider: selectedAi?.provider,
        model: selectedAi?.model,
      });
      const suggestion = res.data.suggestion;
      setGradingNotes(suggestion.gradingNotes);
      setRubricsByQ((prev) => {
        const next = { ...prev };
        for (const r of suggestion.rubrics) {
          next[r.questionId] = {
            modelAnswer: r.modelAnswer,
            gradingCriteria: r.gradingCriteria,
          };
        }
        return next;
      });
      toast.success("AI drafted written criteria. Review and click Save marking scheme to keep it.");
    } catch (err) {
      setAiError(getErrorMessage(err, "We couldn't draft a marking scheme."));
    }
  };

  const handleUploadRef = async (file: File) => {
    setRefFileError(null);
    const problem = validateLearnHomeworkFile(file, { allowImages: false });
    if (problem) {
      setRefFileError(problem);
      return;
    }
    try {
      await uploadRef.mutateAsync({ classId, homeworkId: homework.id, file });
      toast.success("Marking scheme file uploaded.");
    } catch (err) {
      setRefFileError(getErrorMessage(err, "We couldn't upload that marking scheme."));
    }
  };

  const handleDeleteRef = async (fileId: string) => {
    setRefFileError(null);
    try {
      await deleteRef.mutateAsync({ classId, homeworkId: homework.id, fileId });
      setDeletingRefFile(null);
      toast.success("Marking scheme file removed.");
    } catch (err) {
      setDeletingRefFile(null);
      setRefFileError(getErrorMessage(err, "We couldn't remove that file."));
    }
  };

  const handleClearAllWritten = () => {
    setGradingNotes("");
    setRubricsByQ(() => {
      const cleared: Record<string, { modelAnswer: string; gradingCriteria: string }> = {};
      for (const q of homework.questions) {
        cleared[q.id] = { modelAnswer: "", gradingCriteria: "" };
      }
      return cleared;
    });
    setClearConfirmOpen(false);
    toast.success("Cleared written rubric fields. Click Save marking scheme to keep changes.");
  };

  return (
    <div className="space-y-5">
      {/* Status banner */}
      <Card
        className={
          homework.hasMarkingScheme
            ? "flex flex-row flex-wrap items-center justify-between gap-3 border border-primary/40 bg-primary/5 p-4"
            : "flex flex-row flex-wrap items-center justify-between gap-3 border bg-card p-4"
        }
      >
        <div className="space-y-0.5">
          <p className="text-sm font-bold">
            {homework.hasMarkingScheme
              ? "Marking scheme ready (AI grading enabled)"
              : "No marking scheme yet (manual grading only)"}
          </p>
          <p className="text-xs text-muted-foreground">
            Multiple choice is always auto-graded. Upload a marking scheme file (quickest) or write criteria below to
            unlock AI grading for short answer, long answer, and file uploads.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => void handleSave()}
          disabled={saveSheet.isPending}
          className="h-8 shrink-0 font-bold"
        >
          {saveSheet.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
          Save marking scheme
        </Button>
      </Card>

      <LearnInlineError message={sheetError} onDismiss={() => setSheetError(null)} />

      {/* 1. Primary (quickest): Marking scheme file upload */}
      <Card className="space-y-3 border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-bold">
              Marking scheme file ({homework.referenceFiles.length}/{MAX_REF_FILES})
            </p>
            <p className="text-xs text-muted-foreground">
              Quickest option: upload your official answer key or reference solution (PDF or DOCX up to 25 MB; TXT, MD,
              or code up to 2 MB). Private, never shown to students.
            </p>
          </div>
          {homework.referenceFiles.length < MAX_REF_FILES && (
            <div>
              <Label
                htmlFor="hw-ref-file-upload"
                className="inline-flex cursor-pointer items-center gap-1.5 border border-primary/50 bg-primary/10 px-3 py-1.5 text-xs font-bold text-foreground transition-colors hover:bg-primary/20"
              >
                {uploadRef.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileUp className="h-3.5 w-3.5 text-primary" />
                )}
                Upload marking scheme
              </Label>
              <input
                id="hw-ref-file-upload"
                type="file"
                className="sr-only"
                accept={LEARN_HOMEWORK_DOC_ACCEPT}
                disabled={uploadRef.isPending}
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) void handleUploadRef(picked);
                  e.target.value = "";
                }}
              />
            </div>
          )}
        </div>

        <LearnInlineError message={refFileError} onDismiss={() => setRefFileError(null)} />

        {homework.referenceFiles.length === 0 ? (
          <p className="border border-dashed bg-muted/15 p-4 text-left text-xs text-muted-foreground">
            No marking scheme file uploaded yet.
          </p>
        ) : (
          <ul className="divide-y border">
            {homework.referenceFiles.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate font-semibold">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate">{f.fileName}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatBytes(f.fileSizeBytes)} ·{" "}
                    {f.hasText ? (
                      "Text ready for AI grading"
                    ) : (
                      <span className="font-semibold text-destructive">
                        No extractable text. AI cannot read this file.
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button asChild size="icon" variant="ghost" className="h-7 w-7" aria-label={`Download ${f.fileName}`}>
                    <a href={homeworkReferenceFileUrl(classId, homework.id, f.id)} target="_blank" rel="noreferrer">
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-destructive hover:text-destructive"
                    aria-label={`Remove ${f.fileName}`}
                    disabled={deleteRef.isPending}
                    onClick={() => setDeletingRefFile({ id: f.id, fileName: f.fileName })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* 2. Optional: Written notes, visibility toggle, and per-question rubric */}
      <Card className="space-y-4 border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="space-y-0.5">
            <p className="text-sm font-bold">Written answer scheme (optional)</p>
            <p className="text-xs text-muted-foreground">
              Add overall notes or per-question model answers &amp; grading criteria, or let AI draft them.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <GradingAiModelSelect value={selectedAi} onChange={setSelectedAi} disabled={suggestSheet.isPending} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (hasWrittenScheme) {
                  setSuggestConfirmOpen(true);
                } else {
                  void handleSuggest();
                }
              }}
              disabled={!hasAnyAiKey || homework.questions.length === 0 || suggestSheet.isPending || saveSheet.isPending}
              className="h-8 font-bold"
            >
              {suggestSheet.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              AI draft rubric
            </Button>
            {hasWrittenScheme && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setClearConfirmOpen(true)}
                disabled={suggestSheet.isPending || saveSheet.isPending}
                className="h-8 font-bold text-destructive hover:text-destructive"
              >
                Clear all fields
              </Button>
            )}
          </div>
        </div>

        <LearnInlineError message={aiError} onDismiss={() => setAiError(null)} />

        <div className="flex items-start justify-between gap-4 border-b pb-4">
          <div className="space-y-0.5">
            <Label htmlFor="hw-show-model-answers" className="text-sm font-bold">
              Show model answers to students after release
            </Label>
            <p className="text-xs text-muted-foreground">
              When turned on, students see written model answers once their grade is released. Marking scheme files and
              private grading criteria are never shown to students.
            </p>
          </div>
          <Switch id="hw-show-model-answers" checked={showModelAnswers} onCheckedChange={setShowModelAnswers} />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="hw-grading-notes">Overall grading notes (private)</Label>
            <FieldCounter count={gradingNotes.length} max={LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH} />
          </div>
          <Textarea
            id="hw-grading-notes"
            rows={2}
            value={gradingNotes}
            onChange={(e) => setGradingNotes(e.target.value)}
            className="max-h-40 overflow-y-auto"
            placeholder="General instructions for grading (e.g. accept equivalent phrasing, award partial credit for clear method)..."
            maxLength={LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH}
          />
        </div>
      </Card>

      {/* Per-question model answers & grading criteria */}
      <div className="space-y-4">
        {homework.questions.map((q) => {
          const entry = rubricsByQ[q.id] ?? { modelAnswer: "", gradingCriteria: "" };
          return (
            <Card key={q.id} className="space-y-3 border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">Q{q.position}</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {LEARN_HOMEWORK_KIND_LABELS[q.kind]}
                  </span>
                </div>
                <span className="text-xs font-bold tabular-nums text-muted-foreground">{formatPoints(q.points)} pts</span>
              </div>

              <HomeworkMarkdown content={q.prompt} className="text-sm font-medium" />

              <div className={q.kind === "mcq" ? "border-t pt-3" : "grid grid-cols-1 gap-3 border-t pt-3 md:grid-cols-2"}>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`rubric-ans-${q.id}`} className="text-xs">
                      {q.kind === "mcq" ? "Explanation (optional, auto-graded)" : "Model answer / explanation"}
                    </Label>
                    <FieldCounter count={entry.modelAnswer.length} max={LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH} />
                  </div>
                  <Textarea
                    id={`rubric-ans-${q.id}`}
                    rows={q.kind === "mcq" ? 2 : 3}
                    maxLength={LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH}
                    value={entry.modelAnswer}
                    onChange={(e) =>
                      setRubricsByQ((prev) => ({
                        ...prev,
                        [q.id]: { ...entry, modelAnswer: e.target.value },
                      }))
                    }
                    placeholder={
                      q.kind === "mcq"
                        ? "Optional explanation of why the correct option(s) are right..."
                        : "Expected ideal answer..."
                    }
                    className="max-h-48 overflow-y-auto text-xs"
                  />
                </div>
                {q.kind !== "mcq" && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`rubric-crit-${q.id}`} className="text-xs">
                        Grading criteria (private)
                      </Label>
                      <FieldCounter count={entry.gradingCriteria.length} max={LEARN_HOMEWORK_CRITERIA_MAX_LENGTH} />
                    </div>
                    <Textarea
                      id={`rubric-crit-${q.id}`}
                      rows={3}
                      maxLength={LEARN_HOMEWORK_CRITERIA_MAX_LENGTH}
                      value={entry.gradingCriteria}
                      onChange={(e) =>
                        setRubricsByQ((prev) => ({
                          ...prev,
                          [q.id]: { ...entry, gradingCriteria: e.target.value },
                        }))
                      }
                      placeholder={`How to award up to ${q.points} pts (key points, partial credit)...`}
                      className="max-h-48 overflow-y-auto text-xs"
                    />
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button type="button" onClick={() => void handleSave()} disabled={saveSheet.isPending} className="font-bold">
          {saveSheet.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save marking scheme
        </Button>
      </div>

      <ConfirmDeleteDialog
        open={suggestConfirmOpen}
        onOpenChange={setSuggestConfirmOpen}
        title="Replace written marking scheme with AI draft?"
        description="This will replace the grading notes, model answers, and grading criteria currently in this form. Your uploaded marking scheme files won't be touched, and nothing is saved until you click Save marking scheme."
        confirmLabel="Draft with AI"
        pending={suggestSheet.isPending}
        onConfirm={() => void handleSuggest()}
      />

      <ConfirmDeleteDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title="Clear all written rubric fields?"
        description="This will empty your overall grading notes, every model answer, and all grading criteria in this form. Your uploaded marking scheme files won't be touched, and nothing is saved until you click Save marking scheme."
        confirmLabel="Clear all fields"
        pending={false}
        onConfirm={handleClearAllWritten}
      />

      <ConfirmDeleteDialog
        open={deletingRefFile !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingRefFile(null);
        }}
        title="Remove marking scheme file?"
        description={
          deletingRefFile
            ? `"${deletingRefFile.fileName}" will be permanently removed from this homework.`
            : ""
        }
        confirmLabel="Remove file"
        pending={deleteRef.isPending}
        onConfirm={() => {
          if (deletingRefFile) void handleDeleteRef(deletingRefFile.id);
        }}
      />
    </div>
  );
}
