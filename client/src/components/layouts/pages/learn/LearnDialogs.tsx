// src/components/layouts/pages/learn/LearnDialogs.tsx
//
// The library's dialogs: a shelf (new / edit), adding files, a new note, sharing,
// moving, renaming and deleting. Each one owns its form and calls its mutation.
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useDropzone, type FileRejection } from "react-dropzone";
import toast from "react-hot-toast";
import { Check, Loader2, X } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  useCreateNote,
  useCreateShelf,
  useRecordDocumentShare,
  useRecordShelfShare,
  useShareDocument,
  useShareShelf,
  useUpdateDocument,
  useUpdateShelf,
  useUploadDocument,
} from "@/lib/features/learn/learnQueries";
import {
  formatBytes,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_FILE_MAX_BYTES,
  LEARN_SHELF_DESCRIPTION_MAX_LENGTH,
  LEARN_SHELF_NAME_MAX_LENGTH,
  LEARN_UPLOAD_ACCEPT,
  validateLearnLibraryFile,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnShelf,
  type LearnShelfDecoration,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import {
  documentTitleSchema,
  shelfFormSchema,
  type DocumentTitleFormValues,
  type ShelfFormValues,
} from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";
import { BookCoverPicker, ShelfDecorationPicker, ShelfWoodPicker } from "./bookshelf";
import { LearnInlineError } from "./LearnInlineError";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

// ================================================================ shelf

/** New shelf (shelf = null) or edit one. Calls onSaved with the saved shelf. */
export function ShelfDialog({
  open,
  onOpenChange,
  shelf,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelf: LearnShelf | null;
  onSaved?: (shelf: LearnShelf) => void;
}) {
  const createShelf = useCreateShelf();
  const updateShelf = useUpdateShelf();
  const [woodTone, setWoodTone] = useState<LearnShelfWoodTone>(shelf?.woodTone ?? "walnut");
  const [decoration, setDecoration] = useState<LearnShelfDecoration>(shelf?.decoration ?? "none");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<ShelfFormValues>({
    resolver: zodResolver(shelfFormSchema) as Resolver<ShelfFormValues>,
    values: { name: shelf?.name ?? "", description: shelf?.description ?? "" },
  });
  const nameVal = useWatch({ control: form.control, name: "name" }) ?? "";
  const descriptionVal = useWatch({ control: form.control, name: "description" }) ?? "";
  const saving = createShelf.isPending || updateShelf.isPending;

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    onOpenChange(next);
  };

  const onSubmit = async (values: ShelfFormValues) => {
    setSubmitError(null);
    try {
      const result = shelf
        ? await updateShelf.mutateAsync({
            shelfId: shelf.id,
            name: values.name,
            description: values.description,
            woodTone,
            decoration,
          })
        : await createShelf.mutateAsync({
            name: values.name,
            description: values.description,
            woodTone,
            decoration,
          });
      toast.success(shelf ? "Shelf saved." : "Shelf created.");
      onOpenChange(false);
      form.reset();
      onSaved?.(result.data.shelf);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't save the shelf."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{shelf ? "Edit shelf" : "New shelf"}</DialogTitle>
          <DialogDescription>
            A shelf groups your files, for a course, a crop or anything you&apos;re studying.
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
                    <FieldCounter count={nameVal.length} max={LEARN_SHELF_NAME_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Input {...field} placeholder="e.g. Soil science course" maxLength={LEARN_SHELF_NAME_MAX_LENGTH} autoFocus />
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
                    <FieldCounter count={descriptionVal.length} max={LEARN_SHELF_DESCRIPTION_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Textarea {...field} rows={3} maxLength={LEARN_SHELF_DESCRIPTION_MAX_LENGTH} placeholder="What's on this shelf?" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <ShelfWoodPicker value={woodTone} onChange={setWoodTone} disabled={saving} />
            <ShelfDecorationPicker value={decoration} onChange={setDecoration} disabled={saving} />
            <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="font-bold">
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {shelf ? "Save" : "Create shelf"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ upload

type QueuedFile = { file: File; status: "waiting" | "uploading" | "done" | "failed"; error?: string };

const previewKindForFile = (fileName: string): string => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".docx")) return "Word";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "Markdown";
  if (lower.endsWith(".txt")) return "Text";
  return "File";
};

/** Add files to a shelf: dropped or picked, uploaded one after the other. */
export function UploadDialog({
  open,
  onOpenChange,
  shelves,
  defaultShelfId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelves: LearnShelf[];
  defaultShelfId: string | null;
}) {
  const uploadDocument = useUploadDocument();
  const [shelfId, setShelfId] = useState<string>(defaultShelfId ?? shelves[0]?.id ?? "");
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>("realistic");
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>("burgundy");
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [running, setRunning] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const selectedShelfWood: LearnShelfWoodTone =
    shelves.find((shelf) => shelf.id === shelfId)?.woodTone ?? "walnut";
  const firstFile = queue[0]?.file;
  const previewTitle = firstFile ? firstFile.name.replace(/\.[^.]+$/, "") : "Your document";
  const previewKind = firstFile ? previewKindForFile(firstFile.name) : "PDF";

  const onDrop = (accepted: File[], rejected: FileRejection[]) => {
    const reasons: string[] = [];
    for (const rejection of rejected) {
      const tooBig = rejection.errors.some((error) => error.code === "file-too-large");
      reasons.push(
        tooBig
          ? `${rejection.file.name} is larger than 25 MB.`
          : `${rejection.file.name}: you can add PDF, Word (.docx), text and Markdown files.`,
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
      setQueue((current) => [...current, ...valid.map((file) => ({ file, status: "waiting" as const }))]);
    }
  };
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: LEARN_UPLOAD_ACCEPT,
    maxSize: LEARN_FILE_MAX_BYTES,
    disabled: running,
  });

  const close = (next: boolean) => {
    if (running) return;
    if (!next) {
      setQueue([]);
      setDropError(null);
    }
    onOpenChange(next);
  };

  const start = async () => {
    if (!shelfId) return;
    setRunning(true);
    let added = 0;
    for (let index = 0; index < queue.length; index++) {
      if (queue[index].status === "done") continue;
      setQueue((current) => current.map((item, i) => (i === index ? { ...item, status: "uploading" } : item)));
      try {
        await uploadDocument.mutateAsync({ shelfId, file: queue[index].file, coverStyle, coverColor });
        added++;
        setQueue((current) => current.map((item, i) => (i === index ? { ...item, status: "done" } : item)));
      } catch (error) {
        const message = getErrorMessage(error, "We couldn't add this file.");
        setQueue((current) => current.map((item, i) => (i === index ? { ...item, status: "failed", error: message } : item)));
      }
    }
    setRunning(false);
    if (added > 0) toast.success(added === 1 ? "File added." : `${added} files added.`);
  };

  const waiting = queue.filter((item) => item.status === "waiting" || item.status === "failed").length;
  const allDone = queue.length > 0 && queue.every((item) => item.status === "done");

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add files</DialogTitle>
          <DialogDescription>
            PDF or Word (.docx) up to 25 MB; text (.txt) or Markdown (.md) up to 2 MB.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="upload-shelf">Shelf</Label>
          <Select value={shelfId} onValueChange={setShelfId} disabled={running}>
            <SelectTrigger id="upload-shelf" aria-label="Shelf">
              <SelectValue placeholder="Choose a shelf" />
            </SelectTrigger>
            <SelectContent>
              {shelves.map((shelf) => (
                <SelectItem key={shelf.id} value={shelf.id}>
                  {shelf.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div
          {...getRootProps()}
          className={cn(
            "flex cursor-pointer flex-col items-start gap-1 border border-dashed p-5 text-left transition-colors",
            isDragActive ? "border-primary bg-primary/5" : "border-border hover:border-primary/60",
            running && "cursor-not-allowed opacity-60",
          )}
        >
          <input {...getInputProps()} aria-label="Choose files" />
          <p className="text-sm font-medium">{isDragActive ? "Drop the files here" : "Drop files here, or click to choose"}</p>
          <p className="text-xs text-muted-foreground">PDF, DOCX up to 25 MB · TXT, MD up to 2 MB</p>
        </div>

        <LearnInlineError message={dropError} onDismiss={() => setDropError(null)} />

        {queue.length > 0 && (
          <ul className="max-h-40 space-y-1 overflow-y-auto" aria-label="Files to add">
            {queue.map((item, index) => (
              <li key={`${item.file.name}-${index}`} className="flex items-center gap-2 border bg-muted/30 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.file.name}</span>
                  <span className={cn("block text-xs", item.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
                    {item.status === "failed" ? item.error : formatBytes(item.file.size)}
                  </span>
                </span>
                {item.status === "uploading" && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-label="Adding" />}
                {item.status === "done" && <Check className="h-4 w-4 shrink-0 text-primary" aria-label="Added" />}
                {(item.status === "waiting" || item.status === "failed") && !running && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    onClick={() => setQueue((current) => current.filter((_, i) => i !== index))}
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
          woodTone={selectedShelfWood}
          disabled={running}
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={running}>
            {allDone ? "Done" : "Cancel"}
          </Button>
          {!allDone && (
            <Button type="button" onClick={start} disabled={running || waiting === 0 || !shelfId} className="font-bold">
              {running && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {waiting > 1 ? `Add ${waiting} files` : "Add file"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ new note

/** A new note: its title, shelf and cover look, then the editor opens. */
export function NewNoteDialog({
  open,
  onOpenChange,
  shelves,
  defaultShelfId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelves: LearnShelf[];
  defaultShelfId: string | null;
}) {
  const router = useRouter();
  const createNote = useCreateNote();
  const [shelfId, setShelfId] = useState<string>(defaultShelfId ?? shelves[0]?.id ?? "");
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>("realistic");
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>("burgundy");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<DocumentTitleFormValues>({
    resolver: zodResolver(documentTitleSchema) as Resolver<DocumentTitleFormValues>,
    defaultValues: { title: "" },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";
  const selectedShelfWood: LearnShelfWoodTone =
    shelves.find((shelf) => shelf.id === shelfId)?.woodTone ?? "walnut";

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    onOpenChange(next);
  };

  const onSubmit = async (values: DocumentTitleFormValues) => {
    if (!shelfId) return;
    setSubmitError(null);
    try {
      const result = await createNote.mutateAsync({
        shelfId,
        title: values.title,
        html: "",
        coverStyle,
        coverColor,
      });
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
          <DialogTitle>New note</DialogTitle>
          <DialogDescription>Write your own notes, summaries or lessons. You can edit them any time.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between gap-2">
                      <FormLabel htmlFor="note-title">Title</FormLabel>
                      <FieldCounter count={titleVal.length} max={LEARN_DOCUMENT_TITLE_MAX_LENGTH} />
                    </div>
                    <FormControl>
                      <Input
                        id="note-title"
                        {...field}
                        maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH}
                        placeholder="e.g. Week 1 notes"
                        autoFocus
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="space-y-2">
                <Label htmlFor="note-shelf">Shelf</Label>
                <Select value={shelfId} onValueChange={setShelfId}>
                  <SelectTrigger id="note-shelf" aria-label="Shelf">
                    <SelectValue placeholder="Choose a shelf" />
                  </SelectTrigger>
                  <SelectContent>
                    {shelves.map((shelf) => (
                      <SelectItem key={shelf.id} value={shelf.id}>
                        {shelf.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <BookCoverPicker
              coverStyle={coverStyle}
              coverColor={coverColor}
              onStyleChange={setCoverStyle}
              onColorChange={setCoverColor}
              previewTitle={titleVal || "Week 1 notes"}
              previewKindLabel="Note"
              woodTone={selectedShelfWood}
              disabled={createNote.isPending}
            />
            <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createNote.isPending || !titleVal.trim() || !shelfId} className="font-bold">
                {createNote.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create note
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ share

/** Turn a shelf's or a document's secret link on or off, copy it, and track share count like Posts. */
export function ShareDialog({
  open,
  onOpenChange,
  target,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: {
    kind: "shelf" | "document";
    id: string;
    name: string;
    shareToken: string | null;
    sharesCount?: number;
  } | null;
}) {
  const shareShelf = useShareShelf();
  const shareDocument = useShareDocument();
  const recordShelfShare = useRecordShelfShare();
  const recordDocumentShare = useRecordDocumentShare();
  // The latest token and share count, while the lists catch up.
  const [token, setToken] = useState<string | null>(target?.shareToken ?? null);
  const [sharesCount, setSharesCount] = useState<number>(target?.sharesCount ?? 0);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(target?.id ?? null);
  if ((target?.id ?? null) !== shownFor) {
    setShownFor(target?.id ?? null);
    setToken(target?.shareToken ?? null);
    setSharesCount(target?.sharesCount ?? 0);
    setCopied(false);
    setActionError(null);
  }
  const pending = shareShelf.isPending || shareDocument.isPending;
  const link = token && typeof window !== "undefined" ? `${window.location.origin}/learn/shared/${token}` : "";

  const toggle = async (enabled: boolean) => {
    if (!target) return;
    setActionError(null);
    try {
      if (target.kind === "shelf") {
        const result = await shareShelf.mutateAsync({ shelfId: target.id, enabled });
        setToken(result.data.shelf.shareToken);
        setSharesCount(result.data.shelf.sharesCount);
      } else {
        const result = await shareDocument.mutateAsync({ documentId: target.id, enabled });
        setToken(result.data.document.shareToken);
        setSharesCount(result.data.document.sharesCount);
      }
      toast.success(enabled ? "Link turned on." : "Link turned off. It doesn't work anymore.");
    } catch (error) {
      setActionError(getErrorMessage(error, "We couldn't change the sharing."));
    }
  };

  const copy = async () => {
    if (!target || !link) return;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success("Link copied.");
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
      try {
        const res =
          target.kind === "shelf"
            ? await recordShelfShare.mutateAsync(target.id)
            : await recordDocumentShare.mutateAsync(target.id);
        setSharesCount(res.data.sharesCount);
      } catch {
        // Share count is best-effort; copying still succeeded.
      }
    } catch {
      setActionError("We couldn't copy the link. Select it and copy it yourself.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share {target?.kind === "shelf" ? "shelf" : "document"}</DialogTitle>
          <DialogDescription className="break-words">
            Anyone with the link who has a Far Farm Land account can read &ldquo;{target?.name}&rdquo;. They
            can&apos;t change anything. Turn the link off to stop it working.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-3 border bg-muted/30 px-3 py-3">
          <div>
            <Label htmlFor="share-switch" className="text-sm font-medium">
              Share with a link
            </Label>
            {token && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {sharesCount} {sharesCount === 1 ? "share" : "shares"}
              </p>
            )}
          </div>
          <Switch id="share-switch" checked={token !== null} disabled={pending} onCheckedChange={toggle} />
        </div>
        {token && (
          <div className="flex gap-2">
            <Input
              readOnly
              value={link}
              aria-label="Share link"
              className="text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button type="button" variant="outline" onClick={() => void copy()} className="shrink-0 font-bold">
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        )}
        <LearnInlineError message={actionError} onDismiss={() => setActionError(null)} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ move / rename

export function MoveDialog({
  open,
  onOpenChange,
  document,
  shelves,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: { id: string; title: string; shelfId: string } | null;
  shelves: LearnShelf[];
}) {
  const updateDocument = useUpdateDocument();
  const [shelfId, setShelfId] = useState(document?.shelfId ?? "");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(document?.id ?? null);
  if ((document?.id ?? null) !== shownFor) {
    setShownFor(document?.id ?? null);
    setShelfId(document?.shelfId ?? "");
    setSubmitError(null);
  }

  const submit = async () => {
    if (!document) return;
    setSubmitError(null);
    try {
      await updateDocument.mutateAsync({ documentId: document.id, shelfId });
      toast.success(`Moved to ${shelves.find((shelf) => shelf.id === shelfId)?.name ?? "the shelf"}.`);
      onOpenChange(false);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't move it."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to another shelf</DialogTitle>
          <DialogDescription className="break-words">&ldquo;{document?.title}&rdquo;</DialogDescription>
        </DialogHeader>
        <Select value={shelfId} onValueChange={setShelfId}>
          <SelectTrigger aria-label="Shelf">
            <SelectValue placeholder="Choose a shelf" />
          </SelectTrigger>
          <SelectContent>
            {shelves.map((shelf) => (
              <SelectItem key={shelf.id} value={shelf.id}>
                {shelf.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <LearnInlineError message={submitError} onDismiss={() => setSubmitError(null)} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={submit}
            disabled={updateDocument.isPending || !shelfId || shelfId === document?.shelfId}
            className="font-bold"
          >
            {updateDocument.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RenameDialog({
  open,
  onOpenChange,
  document,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: { id: string; title: string } | null;
}) {
  const updateDocument = useUpdateDocument();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm<DocumentTitleFormValues>({
    resolver: zodResolver(documentTitleSchema) as Resolver<DocumentTitleFormValues>,
    values: { title: document?.title ?? "" },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";

  const handleOpenChange = (next: boolean) => {
    setSubmitError(null);
    onOpenChange(next);
  };

  const onSubmit = async (values: DocumentTitleFormValues) => {
    if (!document) return;
    setSubmitError(null);
    try {
      await updateDocument.mutateAsync({ documentId: document.id, title: values.title });
      toast.success("Renamed.");
      onOpenChange(false);
    } catch (error) {
      setSubmitError(getErrorMessage(error, "We couldn't rename it."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename</DialogTitle>
          <DialogDescription>Give the document a title you&apos;ll recognise.</DialogDescription>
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
                      maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH}
                      aria-label="Title"
                      autoFocus
                    />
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
              <Button type="submit" disabled={updateDocument.isPending || !titleVal.trim()} className="font-bold">
                {updateDocument.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ delete

export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
            disabled={pending}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
