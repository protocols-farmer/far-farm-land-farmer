// src/components/layouts/pages/learn/HomeworkDraftEditor.tsx
//
// Draft builder for the class owner. Supports editing metadata (title, instructions,
// due date, late close date, timer) and adding/reordering/editing all 4 question types
// (single-choice and multi-select MCQ, short, long, file). Publishing locks questions.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Plus,
  Save,
  Send,
  Trash2,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  homeworkQuestionFileUrl,
  useDeleteHomework,
  useDeleteHomeworkQuestionFile,
  usePublishHomework,
  useUpdateHomework,
  useUploadHomeworkQuestionFile,
} from "@/lib/features/learn/learnHomeworkQueries";
import {
  formatBytes,
  LEARN_HOMEWORK_ANSWER_FILES_MAX,
  LEARN_HOMEWORK_DOC_ACCEPT,
  LEARN_HOMEWORK_INSTRUCTIONS_TEXT_MAX,
  LEARN_HOMEWORK_KIND_LABELS,
  LEARN_HOMEWORK_OPTION_MAX_LENGTH,
  LEARN_HOMEWORK_PROMPT_MAX_LENGTH,
  LEARN_HOMEWORK_TITLE_MAX_LENGTH,
  type LearnHomeworkDetail,
  type LearnHomeworkQuestionInput,
  type LearnHomeworkQuestionKind,
} from "@/lib/features/learn/learnTypes";
import { DateTimePicker } from "@/components/shared/DatePicker";
import FieldCounter from "@/components/shared/FieldCounter";
import RichTextEditor from "@/components/layouts/pages/posts/RichTextEditor";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import HomeworkAnswerSheetPanel from "./HomeworkAnswerSheetPanel";
import { LearnInlineError } from "./LearnInlineError";
import { HomeworkMarkdownTextarea } from "./HomeworkMarkdown";

type DraftQuestion = {
  localId: string;
  kind: LearnHomeworkQuestionKind;
  prompt: string;
  points: string;
  options: string[];
  allowMultiple: boolean;
  allowMultipleFiles: boolean;
  maxFiles: string;
  correctOptionIndices: number[];
};

const toLocalDatetimeInput = (iso: string | null): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const fromLocalDatetimeInput = (value: string): string | null => {
  if (!value.trim()) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
};

const makeInitialQuestions = (homework: LearnHomeworkDetail): DraftQuestion[] =>
  homework.questions.map((q) => ({
    localId: q.id,
    kind: q.kind,
    prompt: q.prompt,
    points: String(q.points),
    options: q.options ?? ["", ""],
    allowMultiple: q.allowMultiple,
    allowMultipleFiles: q.kind === "file" && (q.maxFiles ?? 1) > 1,
    maxFiles: q.kind === "file" && (q.maxFiles ?? 1) > 1 ? String(q.maxFiles) : "2",
    correctOptionIndices: q.correctOptionIndices ?? [0],
  }));

export default function HomeworkDraftEditor({
  classId,
  homework,
}: {
  classId: string;
  homework: LearnHomeworkDetail;
}) {
  const router = useRouter();
  const updateHomework = useUpdateHomework();
  const publishHomework = usePublishHomework();
  const deleteHomework = useDeleteHomework();
  const uploadQuestionFile = useUploadHomeworkQuestionFile();
  const deleteQuestionFile = useDeleteHomeworkQuestionFile();

  const [title, setTitle] = useState(homework.title);
  const [instructions, setInstructions] = useState(homework.instructions);
  const [dueLocal, setDueLocal] = useState(toLocalDatetimeInput(homework.dueAt));
  const [closesLocal, setClosesLocal] = useState(toLocalDatetimeInput(homework.closesAt));
  const [timeLimitText, setTimeLimitText] = useState(
    homework.timeLimitMinutes !== null ? String(homework.timeLimitMinutes) : "",
  );
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => makeInitialQuestions(homework));
  const [draftTab, setDraftTab] = useState<"builder" | "answer-sheet">("builder");
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [questionSheetError, setQuestionSheetError] = useState<string | null>(null);

  const buildPayloadQuestions = (): LearnHomeworkQuestionInput[] | null => {
    const out: LearnHomeworkQuestionInput[] = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]!;
      const prompt = q.prompt.trim();
      if (!prompt) {
        setEditorError(`Question ${i + 1} needs a prompt.`);
        return null;
      }
      if (q.kind === "mcq") {
        const cleanedOptions = q.options.map((o) => o.trim());
        if (cleanedOptions.length < 2 || cleanedOptions.some((o) => !o)) {
          setEditorError(`Question ${i + 1}: fill in at least 2 non-empty options.`);
          return null;
        }
        const validCorrect = q.correctOptionIndices.filter((idx) => idx >= 0 && idx < cleanedOptions.length);
        if (validCorrect.length === 0) {
          setEditorError(`Question ${i + 1}: select at least one correct option.`);
          return null;
        }
        out.push({
          kind: "mcq",
          prompt,
          points: Math.max(1, Math.min(1000, Math.round(Number(q.points)) || 1)),
          options: cleanedOptions,
          allowMultiple: q.allowMultiple,
          correctOptionIndices: q.allowMultiple ? validCorrect : [validCorrect[0]!],
        });
      } else if (q.kind === "file") {
        const clampedMaxFiles = q.allowMultipleFiles
          ? Math.max(2, Math.min(LEARN_HOMEWORK_ANSWER_FILES_MAX, Math.round(Number(q.maxFiles)) || 2))
          : 1;
        out.push({
          kind: "file",
          prompt,
          points: Math.max(1, Math.min(1000, Math.round(Number(q.points)) || 1)),
          maxFiles: clampedMaxFiles,
        });
      } else {
        out.push({
          kind: q.kind,
          prompt,
          points: Math.max(1, Math.min(1000, Math.round(Number(q.points)) || 1)),
        });
      }
    }
    return out;
  };

  const saveDraft = async (silent = false): Promise<boolean> => {
    setEditorError(null);
    const cleanedTitle = title.trim();
    if (!cleanedTitle) {
      setEditorError("Please give the homework a title.");
      return false;
    }
    const payloadQuestions = buildPayloadQuestions();
    if (payloadQuestions === null) return false;

    const dueAt = fromLocalDatetimeInput(dueLocal);
    const closesAt = fromLocalDatetimeInput(closesLocal);
    if (dueAt && closesAt && new Date(closesAt).getTime() < new Date(dueAt).getTime()) {
      setEditorError("The late close date must be on or after the due date.");
      return false;
    }
    let timeLimitMinutes: number | null = null;
    if (timeLimitText.trim() !== "") {
      const parsed = Number(timeLimitText.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10080) {
        setEditorError("Time limit must be between 1 and 10,080 minutes.");
        return false;
      }
      timeLimitMinutes = parsed;
    }

    try {
      await updateHomework.mutateAsync({
        classId,
        homeworkId: homework.id,
        title: cleanedTitle,
        instructions: instructions.trim(),
        dueAt,
        closesAt,
        timeLimitMinutes,
        questions: payloadQuestions,
      });
      if (!silent) toast.success("Draft saved.");
      return true;
    } catch (err) {
      setEditorError(getErrorMessage(err, "We couldn't save the draft."));
      return false;
    }
  };

  const handlePublish = async () => {
    setEditorError(null);
    if (questions.length === 0) {
      setEditorError("Add at least one question before publishing.");
      setPublishConfirmOpen(false);
      return;
    }
    const ok = await saveDraft(true);
    if (!ok) {
      setPublishConfirmOpen(false);
      return;
    }
    try {
      await publishHomework.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Homework published! Questions are now locked.");
      setPublishConfirmOpen(false);
    } catch (err) {
      setPublishConfirmOpen(false);
      setEditorError(getErrorMessage(err, "We couldn't publish the homework."));
    }
  };

  const handleDelete = async () => {
    setEditorError(null);
    try {
      await deleteHomework.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Draft deleted.");
      router.replace(`/learn/classes/${classId}?tab=homework`);
    } catch (err) {
      setDeleteConfirmOpen(false);
      setEditorError(getErrorMessage(err, "We couldn't delete the draft."));
    }
  };

  const handleUploadQuestionSheet = async (file: File) => {
    setQuestionSheetError(null);
    try {
      await uploadQuestionFile.mutateAsync({ classId, homeworkId: homework.id, file });
      toast.success(`Attached "${file.name}".`);
    } catch (err) {
      setQuestionSheetError(getErrorMessage(err, "We couldn't attach that question sheet."));
    }
  };

  const handleRemoveQuestionSheet = async () => {
    setQuestionSheetError(null);
    try {
      await deleteQuestionFile.mutateAsync({ classId, homeworkId: homework.id });
      toast.success("Question sheet removed.");
    } catch (err) {
      setQuestionSheetError(getErrorMessage(err, "We couldn't remove the question sheet."));
    }
  };

  const addQuestion = (kind: LearnHomeworkQuestionKind) => {
    setQuestions((prev) => [
      ...prev,
      {
        localId: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        prompt: "",
        points: kind === "long" ? "5" : "1",
        options: ["", ""],
        allowMultiple: false,
        allowMultipleFiles: false,
        maxFiles: "2",
        correctOptionIndices: [0],
      },
    ]);
  };

  const updateQuestion = (localId: string, updater: (q: DraftQuestion) => DraftQuestion) => {
    setQuestions((prev) => prev.map((q) => (q.localId === localId ? updater(q) : q)));
  };

  const moveQuestion = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const temp = next[index]!;
      next[index] = next[target]!;
      next[target] = temp;
      return next;
    });
  };

  const removeQuestion = (localId: string) => {
    setQuestions((prev) => prev.filter((q) => q.localId !== localId));
  };

  const totalPoints = questions.reduce(
    (sum, q) => sum + Math.max(0, Math.min(1000, Math.round(Number(q.points)) || 0)),
    0,
  );
  const busy = updateHomework.isPending || publishHomework.isPending;

  return (
    <div className="space-y-6">
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex items-center gap-2">
          <span className="bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground">Draft</span>
          <span className="text-xs text-muted-foreground">
            {questions.length} {questions.length === 1 ? "question" : "questions"} · {totalPoints} pts total
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDeleteConfirmOpen(true)}
            className="font-bold text-destructive hover:text-destructive"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Delete draft
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void saveDraft(false)} className="font-bold">
            {updateHomework.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
            Save draft
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || questions.length === 0}
            onClick={() => setPublishConfirmOpen(true)}
            className="font-bold"
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            Publish homework
          </Button>
        </div>
      </div>

      <LearnInlineError message={editorError} onDismiss={() => setEditorError(null)} />

      {/* Draft sub-tabs: always visible so the owner can upload a marking scheme right away */}
      <div className="flex items-center gap-1 border-b" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={draftTab === "builder"}
          onClick={() => setDraftTab("builder")}
          className={cn(
            "border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            draftTab === "builder"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Questions &amp; settings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={draftTab === "answer-sheet"}
          onClick={() => setDraftTab("answer-sheet")}
          className={cn(
            "border-b-2 px-4 py-2 text-sm font-bold transition-colors",
            draftTab === "answer-sheet"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          Marking scheme
        </button>
      </div>

      {draftTab === "answer-sheet" ? (
        <HomeworkAnswerSheetPanel key={homework.id} classId={classId} homework={homework} />
      ) : (
        <>
      {/* Settings card */}
      <Card className="space-y-4 border bg-card p-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="hw-title">Title</Label>
            <FieldCounter count={title.length} max={LEARN_HOMEWORK_TITLE_MAX_LENGTH} />
          </div>
          <Input
            id="hw-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={LEARN_HOMEWORK_TITLE_MAX_LENGTH}
          />
        </div>
        <div className="space-y-2">
          <Label>Instructions (optional)</Label>
          <div className="min-h-48">
            <RichTextEditor
              initialContent={instructions}
              onChange={setInstructions}
              maxCharacters={LEARN_HOMEWORK_INSTRUCTIONS_TEXT_MAX}
              allowPictures={false}
              allowImageUpload={false}
              minHeightClassName="min-h-[180px]"
              placeholder="Write exam rules, numbered instructions, code format notes, or math guidelines..."
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="hw-due">Due date (optional)</Label>
            <DateTimePicker
              id="hw-due"
              value={dueLocal}
              onChange={setDueLocal}
              defaultTime="23:59"
              placeholder="Pick due date & time"
              aria-label="Due date (optional)"
              clearable
            />
            <p className="text-[11px] text-muted-foreground">Submissions after this are tagged late.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hw-closes">Late close date (optional)</Label>
            <DateTimePicker
              id="hw-closes"
              value={closesLocal}
              onChange={setClosesLocal}
              minDate={dueLocal ? dueLocal.slice(0, 10) : undefined}
              defaultTime="23:59"
              placeholder="Pick close date & time"
              aria-label="Late close date (optional)"
              clearable
            />
            <p className="text-[11px] text-muted-foreground">Hard cutoff after which nobody can submit.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hw-timer">Time limit in minutes (optional)</Label>
            <Input
              id="hw-timer"
              type="number"
              min={1}
              max={10080}
              value={timeLimitText}
              onChange={(e) => setTimeLimitText(e.target.value)}
              placeholder="e.g. 30"
            />
            <p className="text-[11px] text-muted-foreground">Starts on the server when they click Start.</p>
          </div>
        </div>

        {/* Optional teacher question sheet file */}
        <div className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <Label htmlFor="hw-question-sheet">Question sheet file (optional)</Label>
              <p className="text-xs text-muted-foreground">
                Attach a PDF, Word (.docx), text, Markdown, or source code file containing questions, readings, or
                starter code. Students can open it while taking this homework, and AI grading reads it alongside your
                answer sheet.
              </p>
            </div>
          </div>

          {homework.questionFile ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border bg-muted/20 px-3 py-2.5 text-sm"
              data-testid="hw-draft-question-sheet"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{homework.questionFile.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(homework.questionFile.fileSizeBytes)}
                  {homework.questionFile.hasText ? " · Text extracted for AI" : " · File only"}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button asChild type="button" size="sm" variant="outline" className="h-8 text-xs font-bold">
                  <a
                    href={homeworkQuestionFileUrl(classId, homework.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open file
                  </a>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={deleteQuestionFile.isPending}
                  onClick={() => void handleRemoveQuestionSheet()}
                  className="h-8 text-xs font-bold text-destructive hover:text-destructive"
                >
                  {deleteQuestionFile.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Remove
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <Input
              id="hw-question-sheet"
              type="file"
              accept={LEARN_HOMEWORK_DOC_ACCEPT}
              disabled={uploadQuestionFile.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleUploadQuestionSheet(file);
                  e.target.value = "";
                }
              }}
              className="max-w-sm text-xs"
            />
            {uploadQuestionFile.isPending && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading...
              </span>
            )}
          </div>
          <LearnInlineError
            message={questionSheetError}
            onDismiss={() => setQuestionSheetError(null)}
          />
        </div>
      </Card>

      {/* Questions */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-muted-foreground">
              Questions ({questions.length})
            </h2>
            <span className="border bg-muted/40 px-2 py-0.5 text-xs font-bold tabular-nums text-foreground">
              Total: {totalPoints} {totalPoints === 1 ? "pt" : "pts"}
            </span>
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="border border-dashed bg-muted/15 p-8 text-left text-sm text-muted-foreground">
            Add at least one question below before publishing.
          </div>
        ) : (
          <div className="space-y-4">
            {questions.map((q, index) => (
              <Card key={q.localId} className="space-y-4 border bg-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">
                      Q{index + 1}
                    </span>
                    <Select
                      value={q.kind}
                      onValueChange={(val) =>
                        updateQuestion(q.localId, (cur) => ({
                          ...cur,
                          kind: val as LearnHomeworkQuestionKind,
                          options: cur.options.length >= 2 ? cur.options : ["", ""],
                          correctOptionIndices: cur.correctOptionIndices.length > 0 ? cur.correctOptionIndices : [0],
                        }))
                      }
                    >
                      <SelectTrigger className="h-8 w-40 text-xs font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(["mcq", "short", "long", "file"] as LearnHomeworkQuestionKind[]).map((kind) => (
                          <SelectItem key={kind} value={kind} className="text-xs">
                            {LEARN_HOMEWORK_KIND_LABELS[kind]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center gap-2">
                    <Label htmlFor={`pts-${q.localId}`} className="text-xs text-muted-foreground">
                      Points
                    </Label>
                    <Input
                      id={`pts-${q.localId}`}
                      type="number"
                      min={1}
                      max={1000}
                      value={q.points}
                      onChange={(e) =>
                        updateQuestion(q.localId, (cur) => ({ ...cur, points: e.target.value }))
                      }
                      onBlur={() =>
                        updateQuestion(q.localId, (cur) => ({
                          ...cur,
                          points: String(Math.max(1, Math.min(1000, Math.round(Number(cur.points)) || 1))),
                        }))
                      }
                      className="h-8 w-20 text-xs tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={index === 0}
                      onClick={() => moveQuestion(index, -1)}
                      aria-label={`Move question ${index + 1} up`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={index === questions.length - 1}
                      onClick={() => moveQuestion(index, 1)}
                      aria-label={`Move question ${index + 1} down`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => removeQuestion(q.localId)}
                      aria-label={`Remove question ${index + 1}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`prompt-${q.localId}`}>Question</Label>
                    <FieldCounter count={q.prompt.length} max={LEARN_HOMEWORK_PROMPT_MAX_LENGTH} />
                  </div>
                  <HomeworkMarkdownTextarea
                    id={`prompt-${q.localId}`}
                    rows={3}
                    value={q.prompt}
                    maxLength={LEARN_HOMEWORK_PROMPT_MAX_LENGTH}
                    onChange={(next) => updateQuestion(q.localId, (cur) => ({ ...cur, prompt: next }))}
                    placeholder="Write the question... (supports Markdown, `code`, ```code blocks```, lists, and $LaTeX$)"
                  />
                </div>

                {q.kind === "mcq" && (
                  <div className="space-y-3 border-t pt-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`multi-${q.localId}`} className="text-xs font-semibold">
                        Allow multiple correct answers (checkboxes)
                      </Label>
                      <Switch
                        id={`multi-${q.localId}`}
                        checked={q.allowMultiple}
                        onCheckedChange={(checked) =>
                          updateQuestion(q.localId, (cur) => ({
                            ...cur,
                            allowMultiple: checked,
                            correctOptionIndices: checked
                              ? cur.correctOptionIndices
                              : [cur.correctOptionIndices[0] ?? 0],
                          }))
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = q.correctOptionIndices.includes(optIdx);
                        return (
                          <div key={optIdx} className="flex items-center gap-2">
                            <input
                              type={q.allowMultiple ? "checkbox" : "radio"}
                              name={`correct-${q.localId}`}
                              checked={isCorrect}
                              onChange={() =>
                                updateQuestion(q.localId, (cur) => {
                                  if (!cur.allowMultiple) {
                                    return { ...cur, correctOptionIndices: [optIdx] };
                                  }
                                  const exists = cur.correctOptionIndices.includes(optIdx);
                                  const next = exists
                                    ? cur.correctOptionIndices.filter((x) => x !== optIdx)
                                    : [...cur.correctOptionIndices, optIdx].sort((a, b) => a - b);
                                  return { ...cur, correctOptionIndices: next };
                                })
                              }
                              aria-label={`Mark option ${optIdx + 1} correct`}
                              className="h-4 w-4 accent-primary"
                            />
                            <Input
                              value={opt}
                              maxLength={LEARN_HOMEWORK_OPTION_MAX_LENGTH}
                              onChange={(e) =>
                                updateQuestion(q.localId, (cur) => ({
                                  ...cur,
                                  options: cur.options.map((item, i) => (i === optIdx ? e.target.value : item)),
                                }))
                              }
                              placeholder={`Option ${optIdx + 1}`}
                              className="h-9 text-sm"
                            />
                            <FieldCounter
                              count={opt.length}
                              max={LEARN_HOMEWORK_OPTION_MAX_LENGTH}
                              className="shrink-0"
                            />
                            {q.options.length > 2 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 shrink-0"
                                onClick={() =>
                                  updateQuestion(q.localId, (cur) => {
                                    const nextOpts = cur.options.filter((_, i) => i !== optIdx);
                                    const nextCorrect = cur.correctOptionIndices
                                      .filter((x) => x !== optIdx)
                                      .map((x) => (x > optIdx ? x - 1 : x));
                                    return {
                                      ...cur,
                                      options: nextOpts,
                                      correctOptionIndices: nextCorrect.length > 0 ? nextCorrect : [0],
                                    };
                                  })
                                }
                                aria-label={`Remove option ${optIdx + 1}`}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        );
                      })}
                      {q.options.length < 10 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            updateQuestion(q.localId, (cur) => ({ ...cur, options: [...cur.options, ""] }))
                          }
                          className="h-8 text-xs font-bold"
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" /> Add option
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {q.kind === "file" && (
                  <div className="space-y-3 border-t pt-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`multi-files-${q.localId}`} className="text-xs font-semibold">
                        Allow multiple files
                      </Label>
                      <Switch
                        id={`multi-files-${q.localId}`}
                        checked={q.allowMultipleFiles}
                        onCheckedChange={(checked) =>
                          updateQuestion(q.localId, (cur) => ({
                            ...cur,
                            allowMultipleFiles: checked,
                            maxFiles: checked
                              ? Number(cur.maxFiles) >= 2 && Number(cur.maxFiles) <= LEARN_HOMEWORK_ANSWER_FILES_MAX
                                ? cur.maxFiles
                                : "2"
                              : cur.maxFiles,
                          }))
                        }
                      />
                    </div>
                    {q.allowMultipleFiles && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Label htmlFor={`max-files-${q.localId}`} className="text-xs text-muted-foreground">
                          Max files allowed
                        </Label>
                        <Input
                          id={`max-files-${q.localId}`}
                          type="number"
                          min={2}
                          max={LEARN_HOMEWORK_ANSWER_FILES_MAX}
                          value={q.maxFiles}
                          onChange={(e) =>
                            updateQuestion(q.localId, (cur) => ({ ...cur, maxFiles: e.target.value }))
                          }
                          onBlur={() =>
                            updateQuestion(q.localId, (cur) => ({
                              ...cur,
                              maxFiles: String(
                                Math.max(2, Math.min(LEARN_HOMEWORK_ANSWER_FILES_MAX, Math.round(Number(cur.maxFiles)) || 2)),
                              ),
                            }))
                          }
                          className="h-8 w-20 text-xs tabular-nums"
                        />
                        <span className="text-xs text-muted-foreground">
                          (2 to {LEARN_HOMEWORK_ANSWER_FILES_MAX})
                        </span>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {q.allowMultipleFiles
                        ? `Participants can upload up to ${Math.max(2, Math.min(LEARN_HOMEWORK_ANSWER_FILES_MAX, Math.round(Number(q.maxFiles)) || 2))} files: PDF, Word (.docx), images (up to 25 MB), or text/Markdown/code files (.ts, .py, .c, etc., up to 2 MB).`
                        : "Participants can upload 1 file: PDF, Word (.docx), image (up to 25 MB), or text/Markdown/code file (.ts, .py, .c, etc., up to 2 MB)."}
                    </p>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}

        {/* Bottom add-question & save bar: sits directly below the last question */}
        <div className="flex flex-wrap items-center justify-between gap-3 border bg-card/80 p-3">
          <div className="flex flex-wrap gap-1.5">
            {(["mcq", "short", "long", "file"] as LearnHomeworkQuestionKind[]).map((kind) => (
              <Button
                key={kind}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => addQuestion(kind)}
                className="h-8 text-xs font-bold"
              >
                + {LEARN_HOMEWORK_KIND_LABELS[kind]}
              </Button>
            ))}
          </div>
          {questions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="border bg-muted/40 px-2 py-0.5 text-xs font-bold tabular-nums text-foreground">
                Total: {totalPoints} {totalPoints === 1 ? "pt" : "pts"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void saveDraft(false)}
                className="h-8 text-xs font-bold"
              >
                {updateHomework.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                Save draft
              </Button>
            </div>
          )}
        </div>
      </div>
        </>
      )}

      <ConfirmDeleteDialog
        open={publishConfirmOpen}
        onOpenChange={setPublishConfirmOpen}
        title="Publish this homework?"
        description="Once published, questions and the timer are permanently locked so they stay fair for everyone. Class members will be notified."
        confirmLabel="Publish now"
        pending={publishHomework.isPending}
        onConfirm={() => void handlePublish()}
      />

      <ConfirmDeleteDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Delete this draft?"
        description={`"${homework.title}" will be permanently deleted.`}
        confirmLabel="Delete draft"
        pending={deleteHomework.isPending}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
