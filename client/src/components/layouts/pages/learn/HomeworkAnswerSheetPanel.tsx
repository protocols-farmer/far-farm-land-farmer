// src/components/layouts/pages/learn/HomeworkAnswerSheetPanel.tsx
//
// Class owner's teacher answer sheet & grading guide (phase 5):
//   - Editable per-question model answers & grading criteria (works in draft or published)
//   - Optional class shelf reference docs (up to 5)
//   - Private teacher-only grading reference file uploads (PDF/DOCX/TXT/MD, max 5)
//   - "Show model answers to students after grading" toggle
//   - "AI suggest answer sheet" powered by the owner's own Gemini/Claude key
"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  BookOpen,
  Download,
  FileText,
  FileUp,
  KeyRound,
  Loader2,
  Lock,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiSettings } from "@/lib/features/learn/learnAiQueries";
import { useClassDocuments } from "@/lib/features/learn/learnClassesQueries";
import {
  homeworkReferenceFileUrl,
  useDeleteHomeworkReferenceFile,
  useSaveHomeworkAnswerSheet,
  useSuggestHomeworkAnswerSheet,
  useUploadHomeworkReferenceFile,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_HOMEWORK_CRITERIA_MAX_LENGTH,
  LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH,
  type LearnAiProvider,
  type LearnHomeworkDetail,
} from "@/lib/features/learn/learnTypes";
import FieldCounter from "@/components/shared/FieldCounter";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ModelPicker } from "./ModelPicker";
import { LearnInlineError } from "./LearnInlineError";

const AI_PROVIDERS: LearnAiProvider[] = ["gemini", "claude", "openai"];
const MAX_CONTEXT_DOCS = 5;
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
  const { data: classDocsData } = useClassDocuments(classId, "");
  const saveSheet = useSaveHomeworkAnswerSheet();
  const suggestSheet = useSuggestHomeworkAnswerSheet();
  const uploadRef = useUploadHomeworkReferenceFile();
  const deleteRef = useDeleteHomeworkReferenceFile();

  const [selectedAi, setSelectedAi] = useState<SelectedAiModel>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [refFileError, setRefFileError] = useState<string | null>(null);
  const [contextDocError, setContextDocError] = useState<string | null>(null);
  const [showModelAnswers, setShowModelAnswers] = useState(homework.showModelAnswersAfterGrading);
  const [gradingNotes, setGradingNotes] = useState(homework.gradingNotes);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>(() => homework.contextDocuments.map((d) => d.id));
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
  const classDocs = classDocsData?.data.documents ?? [];

  const toggleContextDoc = (docId: string) => {
    setContextDocError(null);
    setSelectedDocIds((prev) => {
      if (prev.includes(docId)) {
        return prev.filter((id) => id !== docId);
      }
      if (prev.length >= MAX_CONTEXT_DOCS) {
        setContextDocError(`You can attach at most ${MAX_CONTEXT_DOCS} class documents.`);
        return prev;
      }
      return [...prev, docId];
    });
  };

  const handleSave = async () => {
    setSheetError(null);
    try {
      await saveSheet.mutateAsync({
        classId,
        homeworkId: homework.id,
        showModelAnswersAfterGrading: showModelAnswers,
        gradingNotes: gradingNotes.trim(),
        contextDocumentIds: selectedDocIds,
        rubrics: homework.questions.map((q) => ({
          questionId: q.id,
          modelAnswer: (rubricsByQ[q.id]?.modelAnswer ?? "").trim(),
          gradingCriteria: (rubricsByQ[q.id]?.gradingCriteria ?? "").trim(),
        })),
      });
      toast.success("Answer sheet saved.");
    } catch (err) {
      setSheetError(getErrorMessage(err, "We couldn't save the answer sheet."));
    }
  };

  const handleSuggest = async () => {
    setAiError(null);
    try {
      // Save attached class docs first so AI reads the latest selection.
      await saveSheet.mutateAsync({
        classId,
        homeworkId: homework.id,
        contextDocumentIds: selectedDocIds,
      });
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
      toast.success("AI suggested an answer sheet. Review and click Save answer sheet to keep it.");
    } catch (err) {
      setAiError(getErrorMessage(err, "We couldn't generate an answer sheet."));
    }
  };

  const handleUploadRef = async (file: File) => {
    setRefFileError(null);
    try {
      await uploadRef.mutateAsync({ classId, homeworkId: homework.id, file });
      toast.success("Private grading document uploaded.");
    } catch (err) {
      setRefFileError(getErrorMessage(err, "We couldn't upload that file."));
    }
  };

  const handleDeleteRef = async (fileId: string) => {
    setRefFileError(null);
    try {
      await deleteRef.mutateAsync({ classId, homeworkId: homework.id, fileId });
      toast.success("Reference document removed.");
    } catch (err) {
      setRefFileError(getErrorMessage(err, "We couldn't remove that file."));
    }
  };

  return (
    <div className="space-y-5">
      {/* Top toolbar: AI suggest + Save */}
      <Card className="flex flex-wrap items-center justify-between gap-3 border bg-card p-4">
        <div className="space-y-0.5">
          <p className="text-sm font-bold">Teacher answer sheet &amp; grading guide</p>
          <p className="text-xs text-muted-foreground">
            Used by AI grading. Editable anytime without changing the homework questions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GradingAiModelSelect value={selectedAi} onChange={setSelectedAi} disabled={suggestSheet.isPending} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSuggest()}
            disabled={!hasAnyAiKey || homework.questions.length === 0 || suggestSheet.isPending || saveSheet.isPending}
            className="h-8 font-bold"
          >
            {suggestSheet.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="mr-1.5 h-3.5 w-3.5 text-primary" />
            )}
            AI suggest answer sheet
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSave()}
            disabled={saveSheet.isPending}
            className="h-8 font-bold"
          >
            {saveSheet.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="mr-1.5 h-3.5 w-3.5" />
            )}
            Save answer sheet
          </Button>
        </div>
      </Card>

      <LearnInlineError message={aiError} onDismiss={() => setAiError(null)} />
      <LearnInlineError message={sheetError} onDismiss={() => setSheetError(null)} />

      {/* Visibility toggle & overall grading notes */}
      <Card className="space-y-4 border bg-card p-5">
        <div className="flex items-start justify-between gap-4 border-b pb-4">
          <div className="space-y-0.5">
            <Label htmlFor="hw-show-model-answers" className="text-sm font-bold">
              Show model answers to students after grading
            </Label>
            <p className="text-xs text-muted-foreground">
              When turned on, students see each question&apos;s model answer once their submission is graded. Grading
              criteria and private reference files are never shown to students.
            </p>
          </div>
          <Switch
            id="hw-show-model-answers"
            checked={showModelAnswers}
            onCheckedChange={setShowModelAnswers}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="hw-grading-notes">Overall grading notes (teacher &amp; AI only)</Label>
            <FieldCounter count={gradingNotes.length} max={LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH} />
          </div>
          <Textarea
            id="hw-grading-notes"
            rows={2}
            value={gradingNotes}
            onChange={(e) => setGradingNotes(e.target.value)}
            placeholder="General instructions for grading this assignment (e.g. accept equivalent phrasing, award partial credit for clear method)..."
            maxLength={LEARN_HOMEWORK_GRADING_NOTES_MAX_LENGTH}
          />
        </div>
      </Card>

      {/* Reference material: Private teacher files + Class shelf docs */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Private teacher-only grading files */}
        <Card className="space-y-3 border bg-card p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 text-sm font-bold">
                <Lock className="h-3.5 w-3.5 text-primary" />
                Private grading docs ({homework.referenceFiles.length}/{MAX_REF_FILES})
              </p>
              <p className="text-xs text-muted-foreground">
                Upload an answer key or marking scheme (PDF, DOCX, TXT, MD). Hidden from students.
              </p>
            </div>
            {homework.referenceFiles.length < MAX_REF_FILES && (
              <div>
                <Label
                  htmlFor="hw-ref-file-upload"
                  className="inline-flex cursor-pointer items-center gap-1.5 border px-2.5 py-1.5 text-xs font-bold transition-colors hover:bg-accent"
                >
                  {uploadRef.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileUp className="h-3.5 w-3.5 text-primary" />
                  )}
                  Upload
                </Label>
                <input
                  id="hw-ref-file-upload"
                  type="file"
                  className="sr-only"
                  accept=".pdf,.docx,.txt,.md,.markdown"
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
              No private grading documents uploaded yet.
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
                      {formatBytes(f.fileSizeBytes)} · {f.hasText ? "Text ready for AI" : "No extractable text"}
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
                      onClick={() => void handleDeleteRef(f.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Class shelf reference documents */}
        <Card className="space-y-3 border bg-card p-5">
          <div>
            <p className="inline-flex items-center gap-1.5 text-sm font-bold">
              <BookOpen className="h-3.5 w-3.5 text-primary" />
              Class shelf references ({selectedDocIds.length}/{MAX_CONTEXT_DOCS})
            </p>
            <p className="text-xs text-muted-foreground">
              Optionally attach lesson documents from this class shelf for AI grading context.
            </p>
          </div>

          <LearnInlineError message={contextDocError} onDismiss={() => setContextDocError(null)} />

          {classDocs.length === 0 ? (
            <p className="border border-dashed bg-muted/15 p-4 text-left text-xs text-muted-foreground">
              No documents on this class shelf yet.
            </p>
          ) : (
            <ul className="max-h-48 divide-y overflow-y-auto border">
              {classDocs.map((doc) => {
                const checked = selectedDocIds.includes(doc.id);
                return (
                  <li key={doc.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
                    <Checkbox
                      id={`ctx-doc-${doc.id}`}
                      checked={checked}
                      onCheckedChange={() => toggleContextDoc(doc.id)}
                    />
                    <Label htmlFor={`ctx-doc-${doc.id}`} className="min-w-0 flex-1 cursor-pointer truncate font-medium">
                      {doc.title}
                    </Label>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {doc.pageCount} {doc.pageCount === 1 ? "pg" : "pgs"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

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
                <span className="text-xs font-bold text-muted-foreground">{q.points} pts</span>
              </div>

              <p className="whitespace-pre-wrap text-sm font-medium">{q.prompt}</p>

              <div className="grid grid-cols-1 gap-3 border-t pt-3 md:grid-cols-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`rubric-ans-${q.id}`} className="text-xs">
                      Model answer / explanation
                    </Label>
                    <FieldCounter count={entry.modelAnswer.length} max={LEARN_HOMEWORK_MODEL_ANSWER_MAX_LENGTH} />
                  </div>
                  <Textarea
                    id={`rubric-ans-${q.id}`}
                    rows={3}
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
                    className="text-xs"
                  />
                </div>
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
                    className="text-xs"
                  />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button type="button" onClick={() => void handleSave()} disabled={saveSheet.isPending} className="font-bold">
          {saveSheet.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Save className="mr-2 h-4 w-4" />
          )}
          Save answer sheet
        </Button>
      </div>
    </div>
  );
}
