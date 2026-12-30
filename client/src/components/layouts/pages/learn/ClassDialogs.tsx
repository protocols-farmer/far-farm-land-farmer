// src/components/layouts/pages/learn/ClassDialogs.tsx
//
// Dialogs for Learn Classes: create / edit a class, manage its join link, upload
// files, write a note, copy a document from your personal library, and rename a
// class document. Matches LearnDialogs.tsx in layout and style.
"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useDropzone, type FileRejection } from "react-dropzone";
import toast from "react-hot-toast";
import { Check, ChevronDown, ChevronRight, Loader2, Search, X } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useDocuments, useShelves } from "@/lib/features/learn/learnQueries";
import {
  useCopyDocumentToClass,
  useCreateClass,
  useCreateClassNote,
  useUpdateClass,
  useUpdateClassDocument,
  useUpdateClassJoinLink,
  useUploadClassDocument,
} from "@/lib/features/learn/learnClassesQueries";
import {
  formatBytes,
  LEARN_CLASS_DESCRIPTION_MAX_LENGTH,
  LEARN_CLASS_NAME_MAX_LENGTH,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_FILE_MAX_BYTES,
  LEARN_KIND_LABELS,
  LEARN_UPLOAD_ACCEPT,
  validateLearnLibraryFile,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnClass,
  type LearnDocumentSummary,
  type LearnShelfDecoration,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import {
  classFormSchema,
  documentTitleSchema,
  type ClassFormValues,
  type DocumentTitleFormValues,
} from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";
import { BookCoverPicker, ShelfDecorationPicker, ShelfWoodPicker } from "./bookshelf";
import { LearnInlineError } from "./LearnInlineError";

import { Button } from "@/components/ui/button";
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

// ================================================================ create / edit class

export function ClassFormDialog({
  open,
  onOpenChange,
  learnClass,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  learnClass: LearnClass | null;
  onSaved?: (saved: LearnClass) => void;
}) {
  const createClass = useCreateClass();
  const updateClass = useUpdateClass();
  const [requiresApproval, setRequiresApproval] = useState(learnClass?.joinLinkRequiresApproval ?? false);
  const [shelfWoodTone, setShelfWoodTone] = useState<LearnShelfWoodTone>(learnClass?.shelfWoodTone ?? "walnut");
  const [shelfDecoration, setShelfDecoration] = useState<LearnShelfDecoration>(learnClass?.shelfDecoration ?? "none");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<ClassFormValues>({
    resolver: zodResolver(classFormSchema) as Resolver<ClassFormValues>,
    values: { name: learnClass?.name ?? "", description: learnClass?.description ?? "" },
  });
  const nameVal = useWatch({ control: form.control, name: "name" }) ?? "";
  const descriptionVal = useWatch({ control: form.control, name: "description" }) ?? "";
  const saving = createClass.isPending || updateClass.isPending;

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    if (!next) {
      form.reset({ name: learnClass?.name ?? "", description: learnClass?.description ?? "" });
      setRequiresApproval(learnClass?.joinLinkRequiresApproval ?? false);
      setShelfWoodTone(learnClass?.shelfWoodTone ?? "walnut");
      setShelfDecoration(learnClass?.shelfDecoration ?? "none");
    }
    onOpenChange(next);
  };

  const onSubmit = async (values: ClassFormValues) => {
    setSubmitError(null);
    try {
      const result = learnClass
        ? await updateClass.mutateAsync({
            classId: learnClass.id,
            name: values.name,
            description: values.description,
            shelfWoodTone,
            shelfDecoration,
          })
        : await createClass.mutateAsync({
            name: values.name,
            description: values.description,
            joinLinkEnabled: true,
            joinLinkRequiresApproval: requiresApproval,
          });
      toast.success(learnClass ? "Class saved." : "Class created.");
      form.reset();
      setRequiresApproval(false);
      onOpenChange(false);
      onSaved?.(result.data.class);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't save the class."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{learnClass ? "Edit class" : "New class"}</DialogTitle>
          <DialogDescription>
            {learnClass
              ? "Changing the name or description updates the class shelf and class chat too."
              : "Every class gets its own shelf for materials and a private chat room for its members."}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel>Name</FormLabel>
                    <FieldCounter count={nameVal.length} max={LEARN_CLASS_NAME_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder="e.g. Organic Composting Group"
                      maxLength={LEARN_CLASS_NAME_MAX_LENGTH}
                      autoFocus
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel>Description (optional)</FormLabel>
                    <FieldCounter count={descriptionVal.length} max={LEARN_CLASS_DESCRIPTION_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={3}
                      maxLength={LEARN_CLASS_DESCRIPTION_MAX_LENGTH}
                      className="max-h-40 overflow-y-auto"
                      placeholder="What is this class about?"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {learnClass ? (
              <>
                <ShelfWoodPicker value={shelfWoodTone} onChange={setShelfWoodTone} disabled={saving} />
                <ShelfDecorationPicker value={shelfDecoration} onChange={setShelfDecoration} disabled={saving} />
              </>
            ) : (
              <div className="flex items-center justify-between gap-4 border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="create-class-approval" className="text-sm font-semibold">
                    Require my approval for join link
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    When on, people opening the link send a request you approve first.
                  </p>
                </div>
                <Switch
                  id="create-class-approval"
                  checked={requiresApproval}
                  onCheckedChange={setRequiresApproval}
                />
              </div>
            )}
            <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="font-bold">
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {learnClass ? "Save" : "Create class"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ join link settings

export function ClassJoinLinkDialog({
  open,
  onOpenChange,
  learnClass,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  learnClass: LearnClass;
}) {
  const updateLink = useUpdateClassJoinLink();
  const [copied, setCopied] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const linkUrl =
    learnClass.joinToken && typeof window !== "undefined"
      ? `${window.location.origin}/learn/classes/join/${learnClass.joinToken}`
      : "";

  const handleOpenChange = (next: boolean) => {
    setActionError(null);
    if (!next) setConfirmReplace(false);
    onOpenChange(next);
  };

  const toggleEnabled = async (enabled: boolean) => {
    setActionError(null);
    setConfirmReplace(false);
    try {
      await updateLink.mutateAsync({ classId: learnClass.id, enabled });
      toast.success(enabled ? "Join link turned on." : "Join link turned off.");
    } catch (error) {
      setActionError(getErrorMessage(error, "We couldn't update the join link."));
    }
  };

  const toggleApproval = async (requiresApproval: boolean) => {
    setActionError(null);
    try {
      await updateLink.mutateAsync({ classId: learnClass.id, requiresApproval });
      toast.success(requiresApproval ? "Join requests will need your approval." : "People with the link can join right away.");
    } catch (error) {
      setActionError(getErrorMessage(error, "We couldn't update the join link."));
    }
  };

  const regenerate = async () => {
    setActionError(null);
    try {
      await updateLink.mutateAsync({ classId: learnClass.id, regenerate: true });
      setConfirmReplace(false);
      toast.success("New join link created. The old one stopped working.");
    } catch (error) {
      setActionError(getErrorMessage(error, "We couldn't replace the join link."));
    }
  };

  const copyLink = async () => {
    if (!linkUrl) return;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
      toast.success("Join link copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError("Couldn't copy the link. Select it and copy it by hand.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Join link</DialogTitle>
          <DialogDescription>
            Share this link so members can join {learnClass.name}. You can turn it off or replace it at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="join-link-enabled" className="text-sm font-semibold">
                Allow joining by link
              </Label>
              <p className="text-xs text-muted-foreground">
                Turning this off stops the current link from working.
              </p>
            </div>
            <Switch
              id="join-link-enabled"
              checked={learnClass.joinToken !== null}
              disabled={updateLink.isPending}
              onCheckedChange={(checked) => void toggleEnabled(checked)}
            />
          </div>

          <div className="flex items-center justify-between gap-4 border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="join-link-approval" className="text-sm font-semibold">
                Require my approval
              </Label>
              <p className="text-xs text-muted-foreground">
                Review each request under Members before they enter the class or its chat.
              </p>
            </div>
            <Switch
              id="join-link-approval"
              checked={learnClass.joinLinkRequiresApproval}
              disabled={updateLink.isPending}
              onCheckedChange={(checked) => void toggleApproval(checked)}
            />
          </div>

          {learnClass.joinToken && (
            <div className="space-y-2">
              <Label htmlFor="class-join-url" className="text-xs font-semibold text-muted-foreground">
                Invite link
              </Label>
              <div className="flex gap-2">
                <Input id="class-join-url" value={linkUrl} readOnly className="font-mono text-xs" />
                <Button type="button" variant="outline" onClick={() => void copyLink()} className="shrink-0 font-bold">
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              {confirmReplace ? (
                <div className="space-y-2.5 border border-destructive/40 bg-destructive/10 p-3">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-destructive">Are you sure you want to replace this link?</p>
                    <p className="text-xs text-muted-foreground">
                      The old link will stop working right away and anyone using it won&apos;t be able to join. Current
                      members stay in the class.
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={updateLink.isPending}
                      onClick={() => setConfirmReplace(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={updateLink.isPending}
                      onClick={() => void regenerate()}
                      className="font-bold"
                    >
                      {updateLink.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      Yes, replace link
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmReplace(true)}
                  disabled={updateLink.isPending}
                  className="font-bold"
                >
                  Replace link
                </Button>
              )}
            </div>
          )}

          <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ upload to class shelf

type QueuedFile = { file: File; status: "waiting" | "uploading" | "done" | "failed"; error?: string };

const previewKindForClassFile = (fileName: string): string => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".docx")) return "Word";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "Markdown";
  if (lower.endsWith(".txt")) return "Text";
  return "File";
};

export function ClassUploadDialog({
  open,
  onOpenChange,
  classId,
  woodTone = "walnut",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  woodTone?: LearnShelfWoodTone;
}) {
  const uploadDocument = useUploadClassDocument();
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>("realistic");
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>("burgundy");
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const firstFile = queue[0]?.file;
  const previewTitle = firstFile ? firstFile.name.replace(/\.[^.]+$/, "") : "Class document";
  const previewKind = firstFile ? previewKindForClassFile(firstFile.name) : "PDF";

  const onDrop = (accepted: File[], rejected: FileRejection[]) => {
    const reasons: string[] = [];
    for (const bad of rejected) {
      const tooLarge = bad.errors.some((e) => e.code === "file-too-large");
      reasons.push(
        tooLarge
          ? `${bad.file.name} is over 25 MB.`
          : `${bad.file.name} isn't a supported type (PDF, Word .docx, .txt or .md).`,
      );
    }
    const valid: File[] = [];
    for (const file of accepted) {
      const problem = validateLearnLibraryFile(file);
      if (problem) {
        reasons.push(problem);
      } else {
        valid.push(file);
      }
    }
    setDropError(reasons.length > 0 ? reasons.join("\n") : null);
    if (valid.length > 0) {
      setQueue((previous) => [...previous, ...valid.map((file) => ({ file, status: "waiting" as const }))]);
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: LEARN_UPLOAD_ACCEPT,
    maxSize: LEARN_FILE_MAX_BYTES,
    disabled: uploading,
  });

  const removeQueued = (index: number) => setQueue((previous) => previous.filter((_, i) => i !== index));

  const startUpload = async () => {
    if (queue.length === 0) return;
    setUploading(true);
    let succeeded = 0;
    const next = [...queue];
    for (let index = 0; index < next.length; index++) {
      const item = next[index];
      if (!item || item.status === "done") continue;
      next[index] = { ...item, status: "uploading", error: undefined };
      setQueue([...next]);
      try {
        await uploadDocument.mutateAsync({ classId, file: item.file, coverStyle, coverColor });
        next[index] = { ...item, status: "done" };
        succeeded++;
      } catch (error) {
        next[index] = { ...item, status: "failed", error: getErrorMessage(error, "Upload failed.") };
      }
      setQueue([...next]);
    }
    setUploading(false);
    if (succeeded > 0) {
      toast.success(succeeded === 1 ? "File added to class." : `${succeeded} files added to class.`);
    }
    if (next.every((item) => item.status === "done")) {
      setQueue([]);
      onOpenChange(false);
    }
  };

  const handleClose = (nextOpen: boolean) => {
    if (uploading) return;
    if (!nextOpen) {
      setQueue([]);
      setDropError(null);
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add files to class</DialogTitle>
          <DialogDescription>
            PDF or Word (.docx) up to 25 MB; text (.txt) or Markdown (.md) up to 2 MB. All class members can read them.
          </DialogDescription>
        </DialogHeader>

        <div
          {...getRootProps()}
          className={cn(
            "flex cursor-pointer flex-col items-start gap-1 border border-dashed p-5 text-left transition-colors",
            isDragActive ? "border-primary bg-primary/5" : "border-border hover:border-primary/60",
            uploading && "pointer-events-none opacity-60",
          )}
        >
          <input {...getInputProps()} />
          <p className="text-sm font-semibold">Drop files here, or click to pick</p>
          <p className="text-xs text-muted-foreground">PDF, DOCX up to 25 MB · TXT, MD up to 2 MB</p>
        </div>

        <LearnInlineError message={dropError} onDismiss={() => setDropError(null)} />

        {queue.length > 0 && (
          <ul className="max-h-40 space-y-2 overflow-y-auto">
            {queue.map((item, index) => (
              <li key={`${item.file.name}-${index}`} className="flex items-center gap-2 border px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{item.file.name}</p>
                  <p className="text-muted-foreground">
                    {formatBytes(item.file.size)}
                    {item.status === "uploading" && " · Uploading..."}
                    {item.status === "done" && " · Added"}
                    {item.status === "failed" && (
                      <span className="text-destructive"> · {item.error}</span>
                    )}
                  </p>
                </div>
                {item.status === "uploading" && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />}
                {item.status === "done" && <Check className="h-4 w-4 shrink-0 text-primary" />}
                {!uploading && item.status !== "done" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    onClick={() => removeQueued(index)}
                    aria-label={`Remove ${item.file.name}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <BookCoverPicker
          coverStyle={coverStyle}
          coverColor={coverColor}
          onStyleChange={setCoverStyle}
          onColorChange={setCoverColor}
          previewTitle={previewTitle}
          previewKindLabel={previewKind}
          woodTone={woodTone}
          disabled={uploading}
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={uploading}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void startUpload()}
            disabled={uploading || queue.every((q) => q.status === "done")}
            className="font-bold"
          >
            {uploading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ new class note

export function ClassNewNoteDialog({
  open,
  onOpenChange,
  classId,
  woodTone = "walnut",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  woodTone?: LearnShelfWoodTone;
}) {
  const router = useRouter();
  const createNote = useCreateClassNote();
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>("realistic");
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>("burgundy");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<DocumentTitleFormValues>({
    resolver: zodResolver(documentTitleSchema) as Resolver<DocumentTitleFormValues>,
    defaultValues: { title: "" },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    if (!next) {
      form.reset();
      setCoverStyle("realistic");
      setCoverColor("burgundy");
    }
    onOpenChange(next);
  };

  const onSubmit = async (values: DocumentTitleFormValues) => {
    setSubmitError(null);
    try {
      const result = await createNote.mutateAsync({
        classId,
        title: values.title,
        html: "",
        coverStyle,
        coverColor,
      });
      toast.success("Note created.");
      onOpenChange(false);
      form.reset();
      router.push(`/learn/doc/${result.data.document.id}?edit=1`);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't create the note."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New class note</DialogTitle>
          <DialogDescription>
            Write a note for everyone in this class. You&apos;ll edit it right after creating it.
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
                    <FieldCounter count={titleVal.length} max={LEARN_DOCUMENT_TITLE_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder="e.g. Week 1 syllabus"
                      maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH}
                      autoFocus
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <BookCoverPicker
              coverStyle={coverStyle}
              coverColor={coverColor}
              onStyleChange={setCoverStyle}
              onColorChange={setCoverColor}
              previewTitle={titleVal || "Week 1 syllabus"}
              previewKindLabel="Note"
              woodTone={woodTone}
              disabled={createNote.isPending}
            />
            <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createNote.isPending} className="font-bold">
                {createNote.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create &amp; write
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ copy from personal library

export function CopyFromLibraryDialog({
  open,
  onOpenChange,
  classId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [openShelves, setOpenShelves] = useState<Record<string, boolean>>({});
  const { data: shelvesData, isLoading: shelvesLoading } = useShelves();
  const { data, isLoading: docsLoading } = useDocuments(null, "");
  const isLoading = shelvesLoading || docsLoading;
  const copyDoc = useCopyDocumentToClass();
  const [copiedIds, setCopiedIds] = useState<string[]>([]);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const term = searchTerm.trim().toLowerCase();

  const shelfGroups = useMemo(() => {
    const shelves = shelvesData?.data.shelves ?? [];
    const allDocs = data?.data.documents ?? [];
    const docsByShelf = new Map<string, typeof allDocs>();
    for (const doc of allDocs) {
      const bucket = docsByShelf.get(doc.shelfId) ?? [];
      bucket.push(doc);
      docsByShelf.set(doc.shelfId, bucket);
    }

    const groups: Array<{ id: string; name: string; documents: typeof allDocs }> = [];
    for (const shelf of shelves) {
      const shelfDocs = docsByShelf.get(shelf.id) ?? [];
      if (shelfDocs.length === 0) continue;
      if (term) {
        const shelfMatches = shelf.name.toLowerCase().includes(term);
        const filteredDocs = shelfMatches
          ? shelfDocs
          : shelfDocs.filter((doc) => doc.title.toLowerCase().includes(term));
        if (filteredDocs.length > 0) {
          groups.push({ id: shelf.id, name: shelf.name, documents: filteredDocs });
        }
      } else {
        groups.push({ id: shelf.id, name: shelf.name, documents: shelfDocs });
      }
    }

    return groups;
  }, [shelvesData, data, term]);

  const isShelfOpen = (shelfId: string) => {
    if (term) return true;
    if (shelfId in openShelves) return openShelves[shelfId];
    return shelfGroups.length === 1;
  };

  const toggleShelf = (shelfId: string, currentlyOpen: boolean) => {
    setOpenShelves((current) => ({ ...current, [shelfId]: !currentlyOpen }));
  };

  const handleOpenChange = (next: boolean) => {
    setCopyError(null);
    if (!next) {
      setSearchTerm("");
      setCopiedIds([]);
      setOpenShelves({});
    }
    onOpenChange(next);
  };

  const handleCopy = async (documentId: string, title: string) => {
    setCopyError(null);
    setCopyingId(documentId);
    try {
      await copyDoc.mutateAsync({ classId, documentId });
      setCopiedIds((previous) => (previous.includes(documentId) ? previous : [...previous, documentId]));
      toast.success(`Added "${title}" to the class.`);
    } catch (error) {
      setCopyError(getErrorMessage(error, "We couldn't copy that document."));
    } finally {
      setCopyingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add from my library</DialogTitle>
          <DialogDescription>
            Open a shelf and copy a document or note from your personal library into this class. Deleting it later won&apos;t affect your personal copy.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search shelves or documents..."
            className="pl-9"
            aria-label="Search shelves or documents"
          />
        </div>

        <LearnInlineError message={copyError} onDismiss={() => setCopyError(null)} />

        <div className="max-h-72 divide-y overflow-y-auto border" aria-label="Your personal library shelves">
          {isLoading && (
            <div className="space-y-2 p-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          )}
          {!isLoading && shelfGroups.length === 0 && (
            <div className="flex flex-col items-start gap-2 p-6 text-left">
              <p className="text-xs text-muted-foreground">
                {term ? "No shelves or documents match your search." : "Your personal library is empty."}
              </p>
            </div>
          )}
          {!isLoading &&
            shelfGroups.map((group) => {
              const expanded = isShelfOpen(group.id);
              const addedInShelf = group.documents.filter((doc) => copiedIds.includes(doc.id)).length;
              return (
                <div key={group.id}>
                  <button
                    type="button"
                    onClick={() => toggleShelf(group.id, expanded)}
                    aria-expanded={expanded}
                    className="flex w-full items-center gap-2 bg-muted/25 px-3 py-2.5 text-left text-xs font-bold transition-colors hover:bg-accent"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{group.name}</span>
                    {addedInShelf > 0 && (
                      <span className="shrink-0 bg-primary/15 px-1.5 py-px text-[11px] font-semibold text-primary tabular-nums">
                        {addedInShelf} added
                      </span>
                    )}
                    <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums">
                      {group.documents.length}
                    </span>
                  </button>
                  {expanded && (
                    <div className="divide-y border-t bg-background/40">
                      {group.documents.map((doc) => {
                        const isCopying = copyingId === doc.id;
                        const isCopied = copiedIds.includes(doc.id);
                        return (
                          <div key={doc.id} className="flex items-center gap-3 px-3 py-2.5 pl-7">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold" title={doc.title}>
                                {doc.title}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {LEARN_KIND_LABELS[doc.kind]}
                                {doc.pageCount > 0 && ` · ${doc.pageCount} ${doc.pageCount === 1 ? "page" : "pages"}`}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant={isCopied ? "secondary" : "outline"}
                              disabled={copyingId !== null}
                              onClick={() => void handleCopy(doc.id, doc.title)}
                              className="shrink-0 font-bold"
                            >
                              {isCopying ? (
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                              ) : isCopied ? (
                                <Check className="mr-1.5 h-3.5 w-3.5 text-primary" />
                              ) : null}
                              {isCopied ? "Added" : "Add"}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ rename class document

export function ClassRenameDocumentDialog({
  open,
  onOpenChange,
  classId,
  document,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  document: LearnDocumentSummary;
}) {
  const updateDoc = useUpdateClassDocument();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<DocumentTitleFormValues>({
    resolver: zodResolver(documentTitleSchema) as Resolver<DocumentTitleFormValues>,
    values: { title: document.title },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    onOpenChange(next);
  };

  const onSubmit = async (values: DocumentTitleFormValues) => {
    setSubmitError(null);
    try {
      await updateDoc.mutateAsync({ classId, documentId: document.id, title: values.title });
      toast.success("Renamed.");
      onOpenChange(false);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't rename that document."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename document</DialogTitle>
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
                    <FieldCounter count={titleVal.length} max={LEARN_DOCUMENT_TITLE_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Input {...field} maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH} autoFocus />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateDoc.isPending} className="font-bold">
                {updateDoc.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
