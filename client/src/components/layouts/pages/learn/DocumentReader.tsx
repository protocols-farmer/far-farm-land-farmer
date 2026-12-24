// src/components/layouts/pages/learn/DocumentReader.tsx
//
// /learn/doc/[documentId]: one of your documents. On the left, the books of its shelf
// (any shelf can be picked); in the middle, the document; on the right, the AI tutor
// (a sheet on phones). Notes can be edited here. Text selected in the document, the
// PDF page in view and a picture of it can go with a question to the AI.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  Download,
  GraduationCap,
  Library,
  Loader2,
  MoreVertical,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Share2,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  learnFileUrl,
  useDeleteDocument,
  useDocument,
  useDocuments,
  useEditableCopy,
  useShelves,
  useUpdateDocument,
} from "@/lib/features/learn/learnQueries";
import { useClassDocuments } from "@/lib/features/learn/learnClassesQueries";
import {
  LEARN_AI_SELECTION_MAX_LENGTH,
  LEARN_KIND_LABELS,
  type LearnDocument,
} from "@/lib/features/learn/learnTypes";
import RichTextEditor from "@/components/layouts/pages/posts/RichTextEditor";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import DocumentContent from "./DocumentContent";
import { KIND_ICONS } from "./LearnLibrary";
import { ConfirmDeleteDialog, MoveDialog, RenameDialog, ShareDialog } from "./LearnDialogs";
import AiTutorPanel from "./AiTutorPanel";
import { DictateButton, DocumentListenBar } from "./LearnAudioControls";
import { transcriptToNoteHtml } from "@/lib/features/learn/learnAudioApi";

// The AI gets a picture of the PDF page at most this wide (smaller files, still legible).
const PAGE_PICTURE_MAX_WIDTH = 1400;

// A JPEG of the drawn PDF page (null when the page isn't drawn yet).
const capturePdfPage = async (page: number): Promise<Blob | null> => {
  const source = window.document.querySelector<HTMLCanvasElement>(`[data-page-number="${page}"] canvas`);
  if (!source || source.width === 0) return null;
  const scale = Math.min(1, PAGE_PICTURE_MAX_WIDTH / source.width);
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.85));
};

const NOTE_MAX_CHARACTERS = 100000;

function ClassShelfBooks({ document }: { document: LearnDocument }) {
  const classId = document.classId!;
  const { data, isLoading } = useClassDocuments(classId, "");
  const books = data?.data.documents ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b p-3">
        <Link
          href={`/learn/classes/${classId}`}
          className="flex items-center gap-2 text-xs font-bold text-foreground transition-colors hover:text-primary"
        >
          <GraduationCap className="h-4 w-4 shrink-0 text-primary" />
          <span className="truncate">{document.className ?? document.shelfName}</span>
        </Link>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Class materials">
        {isLoading && Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="mx-2 my-2 h-5" />)}
        {!isLoading && books.length === 0 && (
          <p className="px-3 py-2 text-xs text-muted-foreground">No materials in this class yet.</p>
        )}
        {books.map((book) => {
          const Icon = KIND_ICONS[book.kind];
          const active = book.id === document.id;
          return (
            <Link
              key={book.id}
              href={`/learn/doc/${book.id}`}
              className={cn(
                "flex items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-accent",
                active ? "bg-accent font-semibold text-foreground" : "text-muted-foreground",
              )}
              aria-current={active ? "page" : undefined}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate" title={book.title}>
                {book.title}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function ShelfBooks({ document }: { document: LearnDocument }) {
  const [shelfId, setShelfId] = useState(document.shelfId);
  const { data: shelvesData } = useShelves();
  const shelves = shelvesData?.data.shelves ?? [];
  const { data, isLoading } = useDocuments(shelfId, "");
  const books = data?.data.documents ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b p-3">
        <Select value={shelfId} onValueChange={setShelfId}>
          <SelectTrigger className="h-9 text-xs font-bold" aria-label="Shelf">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {shelves.map((shelf) => (
              <SelectItem key={shelf.id} value={shelf.id} className="text-xs">
                {shelf.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Books on this shelf">
        {isLoading && Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="mx-2 my-2 h-5" />)}
        {!isLoading && books.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">This shelf is empty.</p>}
        {books.map((book) => {
          const Icon = KIND_ICONS[book.kind];
          const active = book.id === document.id;
          return (
            <Link
              key={book.id}
              href={`/learn/doc/${book.id}`}
              className={cn(
                "flex items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-accent",
                active ? "bg-accent font-semibold text-foreground" : "text-muted-foreground",
              )}
              aria-current={active ? "page" : undefined}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate" title={book.title}>
                {book.title}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export default function DocumentReader({ documentId }: { documentId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPage = Number(searchParams.get("page")) || undefined;

  const { data, isLoading, isError, error } = useDocument(documentId);
  const document = data?.data.document;
  const { data: shelvesData } = useShelves();
  const shelves = shelvesData?.data.shelves ?? [];

  const [sidebarOpen, setSidebarOpen] = useState(true);
  // The AI tutor: a column on wide screens (open at first), a sheet on phones.
  const [aiOpen, setAiOpen] = useState(true);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState<number | undefined>(undefined);
  const [selection, setSelection] = useState("");
  const [editing, setEditing] = useState(searchParams.get("edit") === "1");
  const [draft, setDraft] = useState<string | null>(null);
  const [editorSeed, setEditorSeed] = useState<{ version: number; html: string } | null>(null);
  const [listenOpen, setListenOpen] = useState(false);
  const [dialog, setDialog] = useState<"rename" | "move" | "share" | "delete" | null>(null);

  const updateDocument = useUpdateDocument();
  const deleteDocument = useDeleteDocument();
  const editableCopy = useEditableCopy();

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isError || !document) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="text-xl font-bold">We couldn&apos;t open this document</h1>
        <p className="text-sm text-muted-foreground">{getErrorMessage(error, "It may have been deleted.")}</p>
        <Button asChild variant="outline" className="font-bold">
          <Link href="/learn">Back to your library</Link>
        </Button>
      </div>
    );
  }

  const Icon = KIND_ICONS[document.kind];
  const filePath = `/learn/documents/${document.id}/file`;
  const isNote = document.kind === "note";
  const isPdf = document.kind === "pdf";
  const isClassDoc = document.classId !== null;
  const canEdit = document.canEdit;
  const backHref = isClassDoc ? `/learn/classes/${document.classId}` : `/learn?shelf=${document.shelfId}`;
  const backLabel = isClassDoc ? (document.className ?? document.shelfName) : document.shelfName;
  const isEditing = editing && canEdit && isNote;

  // Text selected in the document is kept for the AI until it's sent or removed
  // (clicking into the question box would otherwise lose it).
  const takeSelection = () => {
    const picked = window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "";
    if (picked.length >= 2) setSelection(picked.slice(0, LEARN_AI_SELECTION_MAX_LENGTH));
  };

  const toggleAi = () => {
    if (window.matchMedia("(min-width: 1024px)").matches) setAiOpen((open) => !open);
    else setAiSheetOpen(true);
  };

  const aiContext = {
    currentPage: isPdf ? currentPage : undefined,
    selection: selection || undefined,
    onClearSelection: () => setSelection(""),
    capturePage: isPdf && currentPage !== undefined ? () => capturePdfPage(currentPage) : undefined,
  };

  const save = async () => {
    try {
      await updateDocument.mutateAsync({ documentId: document.id, html: draft ?? document.bodyHtml ?? "" });
      toast.success("Note saved.");
      setEditing(false);
      setDraft(null);
      if (searchParams.get("edit")) router.replace(`/learn/doc/${document.id}`, { scroll: false });
    } catch (saveError) {
      toast.error(getErrorMessage(saveError, "We couldn't save the note."));
    }
  };

  const cancelEditing = () => {
    if (draft !== null && draft !== document.bodyHtml && !window.confirm("Leave without saving your changes?")) return;
    setEditing(false);
    setDraft(null);
  };

  const makeCopy = async () => {
    try {
      const result = await editableCopy.mutateAsync(document.id);
      toast.success("Editable copy made.");
      router.push(`/learn/doc/${result.data.document.id}?edit=1`);
    } catch (copyError) {
      toast.error(getErrorMessage(copyError, "We couldn't make the copy."));
    }
  };

  const remove = async () => {
    try {
      await deleteDocument.mutateAsync(document.id);
      toast.success("Deleted.");
      router.replace(backHref);
    } catch (deleteError) {
      toast.error(getErrorMessage(deleteError, "We couldn't delete it."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      {sidebarOpen && (
        <aside className="hidden w-64 shrink-0 flex-col border-r bg-card/40 lg:flex" aria-label={isClassDoc ? "Class materials" : "Your books"}>
          {isClassDoc ? (
            <ClassShelfBooks key={document.classId} document={document} />
          ) : (
            <ShelfBooks key={document.shelfId} document={document} />
          )}
        </aside>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <Button asChild variant="ghost" size="icon" className="h-8 w-8 shrink-0 lg:hidden">
            <Link href={backHref} aria-label={isClassDoc ? "Back to the class" : "Back to the shelf"}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden h-8 w-8 shrink-0 lg:inline-flex"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          >
            {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </Button>
          <span className="hidden h-8 w-8 shrink-0 items-center justify-center bg-primary/15 text-primary sm:flex">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-36 flex-1">
            <h1 className="truncate text-sm font-bold md:text-base" title={document.title}>
              {document.title}
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              <Link href={backHref} className="hover:text-foreground hover:underline">
                {backLabel}
              </Link>
              {` · ${LEARN_KIND_LABELS[document.kind]}`}
              {document.pageCount > 0 && ` · ${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}`}
              {!canEdit && " · Read only"}
            </p>
          </div>

          {!isEditing && (
            <>
              <Button
                size="sm"
                variant={listenOpen ? "secondary" : "outline"}
                onClick={() => setListenOpen((open) => !open)}
                className="shrink-0 font-bold"
                aria-label="Listen"
              >
                <Volume2 className="h-3.5 w-3.5 sm:mr-2" />
                <span className="hidden sm:inline">Listen</span>
              </Button>
              <Button
                size="sm"
                variant={aiOpen ? "secondary" : "outline"}
                onClick={toggleAi}
                className="relative shrink-0 font-bold"
                aria-label="AI tutor"
              >
                <Sparkles className="h-3.5 w-3.5 sm:mr-2" />
                <span className="hidden sm:inline">AI tutor</span>
                {selection && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 bg-primary" aria-hidden />}
              </Button>
            </>
          )}
          {isEditing ? (
            <div className="flex shrink-0 gap-2">
              <DictateButton
                label="Dictate"
                disabled={updateDocument.isPending}
                onTranscript={(piece) => {
                  const base = draft ?? document.bodyHtml ?? "";
                  const nextHtml = `${base}${transcriptToNoteHtml(piece)}`;
                  setDraft(nextHtml);
                  setEditorSeed((prev) => ({ version: (prev?.version ?? 0) + 1, html: nextHtml }));
                  toast.success("Dictation added to note.");
                }}
              />
              <Button variant="outline" size="sm" onClick={cancelEditing} disabled={updateDocument.isPending}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void save()} disabled={updateDocument.isPending} className="font-bold">
                {updateDocument.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </div>
          ) : canEdit ? (
            <div className="flex shrink-0 items-center gap-1">
              {isNote ? (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)} className="font-bold">
                  <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void makeCopy()}
                  disabled={editableCopy.isPending}
                  className="hidden font-bold sm:inline-flex"
                >
                  {editableCopy.isPending ? (
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <NotebookPen className="mr-2 h-3.5 w-3.5" />
                  )}
                  Make editable
                </Button>
              )}
              {!isClassDoc && (
                <Button size="sm" variant="ghost" onClick={() => setDialog("share")} className="hidden font-bold sm:inline-flex">
                  <Share2 className="mr-2 h-3.5 w-3.5" /> Share
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Document options">
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setDialog("rename")}>
                    <Pencil className="mr-2 h-4 w-4" /> Rename
                  </DropdownMenuItem>
                  {!isClassDoc && (
                    <DropdownMenuItem onClick={() => setDialog("move")}>
                      <Library className="mr-2 h-4 w-4" /> Move to shelf
                    </DropdownMenuItem>
                  )}
                  {!isClassDoc && (
                    <DropdownMenuItem onClick={() => setDialog("share")} className="sm:hidden">
                      <Share2 className="mr-2 h-4 w-4" /> Share
                    </DropdownMenuItem>
                  )}
                  {!isNote && (
                    <DropdownMenuItem onClick={() => void makeCopy()} className="sm:hidden">
                      <NotebookPen className="mr-2 h-4 w-4" /> Make an editable copy
                    </DropdownMenuItem>
                  )}
                  {document.hasFile && (
                    <DropdownMenuItem asChild>
                      <a href={learnFileUrl(filePath)} download>
                        <Download className="mr-2 h-4 w-4" /> Download the original
                      </a>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setDialog("delete")} className="text-destructive focus:text-destructive">
                    <Trash2 className="mr-2 h-4 w-4" /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : (
            document.hasFile && (
              <Button asChild size="sm" variant="outline" className="shrink-0 font-bold">
                <a href={learnFileUrl(filePath)} download>
                  <Download className="h-3.5 w-3.5 sm:mr-2" />
                  <span className="hidden sm:inline">Download</span>
                </a>
              </Button>
            )
          )}
        </div>

        {listenOpen && !isEditing && (
          <DocumentListenBar
            key={`${document.id}-${currentPage ?? 1}`}
            document={document}
            currentPage={currentPage}
            selection={selection}
            onClose={() => setListenOpen(false)}
          />
        )}

        {isEditing ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8">
              <RichTextEditor
                key={editorSeed?.version ?? 0}
                initialContent={editorSeed?.html ?? document.bodyHtml ?? ""}
                onChange={setDraft}
                maxCharacters={NOTE_MAX_CHARACTERS}
                allowPictures={false}
                pictureRefusedMessage="Pictures can't be added to notes yet."
                placeholder="Write your note... (Markdown can be pasted too)"
              />
            </div>
          </div>
        ) : (
          <div
            className="flex min-h-0 flex-1 flex-col"
            onMouseUp={takeSelection}
            onKeyUp={takeSelection}
            onTouchEnd={takeSelection}
          >
            <DocumentContent
              document={document}
              filePath={filePath}
              initialPage={initialPage}
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </section>

      {aiOpen && !isEditing && (
        <aside className="hidden w-96 shrink-0 flex-col border-l bg-card/40 lg:flex xl:w-[420px]" aria-label="AI tutor">
          <AiTutorPanel
            documentId={document.id}
            documentTitle={document.title}
            context={aiContext}
            onClose={() => setAiOpen(false)}
          />
        </aside>
      )}
      <Sheet open={aiSheetOpen} onOpenChange={setAiSheetOpen}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md [&>button:last-child]:hidden">
          <SheetTitle className="sr-only">AI tutor</SheetTitle>
          <SheetDescription className="sr-only">Ask the AI about this document.</SheetDescription>
          {aiSheetOpen && (
            <AiTutorPanel
              documentId={document.id}
              documentTitle={document.title}
              context={aiContext}
              onClose={() => setAiSheetOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>

      {dialog === "rename" && <RenameDialog open onOpenChange={(open) => !open && setDialog(null)} document={document} />}
      {dialog === "move" && (
        <MoveDialog open onOpenChange={(open) => !open && setDialog(null)} document={document} shelves={shelves} />
      )}
      {dialog === "share" && (
        <ShareDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          target={{ kind: "document", id: document.id, name: document.title, shareToken: document.shareToken }}
        />
      )}
      <ConfirmDeleteDialog
        open={dialog === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Delete this document?"
        description={`"${document.title}" will be deleted for good. Share links to it stop working.`}
        confirmLabel="Delete"
        pending={deleteDocument.isPending}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
