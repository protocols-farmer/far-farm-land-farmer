// src/components/layouts/pages/learn/LearnLibrary.tsx
//
// /learn: the library. Shelves on the left (a menu on phones), the chosen shelf's
// documents (or all of them) on the right, with search over titles and the text
// inside the files. The shelf and the search live in the address (?shelf=, ?q=).
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import toast from "react-hot-toast";
import {
  FolderPlus,
  MoreVertical,
  Search,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useDebounce } from "@/hooks/useDebounce";
import { useAiSettings, useUpdateAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  useDeleteDocument,
  useDeleteShelf,
  useDocuments,
  useEditableCopy,
  useReorderDocument,
  useShelves,
  useUpdateDocument,
} from "@/lib/features/learn/learnQueries";
import {
  formatBytes,
  LEARN_KIND_LABELS,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnSearchHit,
  type LearnShelf,
} from "@/lib/features/learn/learnTypes";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FlourishOrnate } from "@/components/shared/flourishes";
import { cn } from "@/lib/utils";
import {
  ConfirmDeleteDialog,
  MoveDialog,
  NewNoteDialog,
  RenameDialog,
  ShareDialog,
  ShelfDialog,
  UploadDialog,
} from "./LearnDialogs";
import { VoiceNoteDialog } from "./LearnAudioControls";
import { LearnInlineError } from "./LearnInlineError";
import {
  BookshelfCase,
  CustomizeBookDialog,
  ViewModeToggle,
  type BookshelfDragState,
  type LearnViewMode,
} from "./bookshelf";

type ShareTarget = {
  kind: "shelf" | "document";
  id: string;
  name: string;
  shareToken: string | null;
  sharesCount: number;
};

function DocumentCard({
  document,
  onCustomize,
  onRename,
  onMove,
  onShare,
  onCopy,
  onDelete,
}: {
  document: LearnSearchHit;
  onCustomize: () => void;
  onRename: () => void;
  onMove: () => void;
  onShare: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const href = `/learn/doc/${document.id}${document.match ? `?page=${document.match.pageNumber}` : ""}`;
  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-4 transition-colors hover:border-primary/60">
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={href} className="line-clamp-2 break-words font-semibold hover:text-primary hover:underline">
            {/* The whole card opens the document. */}
            <span className="absolute inset-0" aria-hidden />
            {document.title}
          </Link>
          <p className="text-xs text-muted-foreground">
            {LEARN_KIND_LABELS[document.kind]}
            {document.pageCount > 0 && ` · ${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}`}
            {document.sizeBytes > 0 && ` · ${formatBytes(document.sizeBytes)}`}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative z-10 h-8 w-8 shrink-0" aria-label={`Options for ${document.title}`}>
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onCustomize}>Customize cover</DropdownMenuItem>
            <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
            <DropdownMenuItem onClick={onMove}>Move to shelf</DropdownMenuItem>
            <DropdownMenuItem onClick={onShare}>Share</DropdownMenuItem>
            {document.kind !== "note" && (
              <DropdownMenuItem onClick={onCopy}>Make an editable copy</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {document.match && (
        <p
          className="line-clamp-3 border-l-2 border-primary/40 pl-2 text-xs text-muted-foreground [&_mark]:bg-primary/25 [&_mark]:text-foreground"
          // Sanitized by the API: only <mark> can be in it.
          dangerouslySetInnerHTML={{ __html: `Page ${document.match.pageNumber}: …${document.match.snippet}…` }}
        />
      )}
      <div className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Updated {formatDistanceToNowStrict(new Date(document.updatedAt), { addSuffix: true })}</span>
        {document.shareToken && (
          <span className="font-medium text-primary tabular-nums">
            {document.sharesCount > 0 ? `Shared · ${document.sharesCount}` : "Shared"}
          </span>
        )}
      </div>
    </Card>
  );
}

export default function LearnLibrary() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const shelfParam = searchParams.get("shelf");
  const [searchTerm, setSearchTerm] = useState(searchParams.get("q") ?? "");
  const q = useDebounce(searchTerm, 400).trim();

  const { data: shelvesData, isLoading: shelvesLoading, isError: shelvesError, refetch: refetchShelves } = useShelves();
  const shelves = shelvesData?.data.shelves ?? [];
  const usage = shelvesData?.data.usage;
  const activeShelf = shelves.find((shelf) => shelf.id === shelfParam) ?? null;
  const shelfId = activeShelf?.id ?? null;

  const {
    data: documentsData,
    isLoading: documentsLoading,
    isError: documentsError,
    error: documentsErrObj,
    refetch: refetchDocuments,
    isFetching,
  } = useDocuments(shelfId, q);
  const documents = documentsError ? [] : (documentsData?.data.documents ?? []);

  // Keep the shelf and the search in the address.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (q) params.set("q", q);
    else params.delete("q");
    const next = params.toString();
    if (next !== window.location.search.replace(/^\?/, "")) {
      router.replace(`${pathname}${next ? `?${next}` : ""}`, { scroll: false });
    }
  }, [q, pathname, router]);

  const chooseShelf = (id: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (id) params.set("shelf", id);
    else params.delete("shelf");
    const next = params.toString();
    router.replace(`${pathname}${next ? `?${next}` : ""}`, { scroll: false });
  };

  // Dialogs: only one is open at a time.
  const [shelfDialog, setShelfDialog] = useState<{ shelf: LearnShelf | null } | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadShelfId, setUploadShelfId] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [voiceNoteOpen, setVoiceNoteOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [moveTarget, setMoveTarget] = useState<LearnSearchHit | null>(null);
  const [renameTarget, setRenameTarget] = useState<LearnSearchHit | null>(null);
  const [customizeTarget, setCustomizeTarget] = useState<LearnSearchHit | null>(null);
  const [deleteDocTarget, setDeleteDocTarget] = useState<LearnSearchHit | null>(null);
  const [deleteShelfTarget, setDeleteShelfTarget] = useState<LearnShelf | null>(null);

  const { data: aiSettingsData } = useAiSettings();
  const updateAiSettings = useUpdateAiSettings();
  const [optimisticViewMode, setOptimisticViewMode] = useState<LearnViewMode | null>(null);
  const viewMode: LearnViewMode =
    optimisticViewMode ?? aiSettingsData?.data.settings.libraryViewMode ?? "grid";
  const [dragState, setDragState] = useState<BookshelfDragState>({ draggingDocId: null, sourceShelfId: null });
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const changeViewMode = (next: LearnViewMode) => {
    if (next === viewMode) return;
    setLibraryError(null);
    setOptimisticViewMode(next);
    updateAiSettings.mutate(
      { libraryViewMode: next },
      {
        onSettled: () => setOptimisticViewMode(null),
        onError: (error) => setLibraryError(getErrorMessage(error, "We couldn't save your view preference.")),
      },
    );
  };

  const deleteDocument = useDeleteDocument();
  const deleteShelf = useDeleteShelf();
  const editableCopy = useEditableCopy();
  const updateDocument = useUpdateDocument();
  const reorderDocument = useReorderDocument();

  const saveCover = async (values: { coverStyle: LearnBookCoverStyle; coverColor: LearnBookCoverColor }) => {
    if (!customizeTarget) return;
    setLibraryError(null);
    try {
      await updateDocument.mutateAsync({ documentId: customizeTarget.id, ...values });
      toast.success("Book cover saved.");
      setCustomizeTarget(null);
    } catch (error) {
      setCustomizeTarget(null);
      setLibraryError(getErrorMessage(error, "We couldn't update the cover."));
    }
  };

  const handleDropAtSlot = async (docId: string, targetShelfId: string, targetSlot: number) => {
    setDragState({ draggingDocId: null, sourceShelfId: null });
    setLibraryError(null);
    try {
      await reorderDocument.mutateAsync({
        documentId: docId,
        shelfId: targetShelfId,
        shelfOrder: targetSlot,
      });
    } catch (error) {
      setLibraryError(getErrorMessage(error, "We couldn't move that book."));
    }
  };

  const makeCopy = async (document: LearnSearchHit) => {
    setLibraryError(null);
    try {
      const result = await editableCopy.mutateAsync(document.id);
      toast.success("Editable copy made.");
      router.push(`/learn/doc/${result.data.document.id}`);
    } catch (error) {
      setLibraryError(getErrorMessage(error, "We couldn't make the copy."));
    }
  };

  const confirmDeleteDocument = async () => {
    if (!deleteDocTarget) return;
    setLibraryError(null);
    try {
      await deleteDocument.mutateAsync(deleteDocTarget.id);
      toast.success("Deleted.");
      setDeleteDocTarget(null);
    } catch (error) {
      setDeleteDocTarget(null);
      setLibraryError(getErrorMessage(error, "We couldn't delete it."));
    }
  };

  const confirmDeleteShelf = async () => {
    if (!deleteShelfTarget) return;
    setLibraryError(null);
    try {
      await deleteShelf.mutateAsync(deleteShelfTarget.id);
      toast.success("Shelf deleted.");
      if (shelfId === deleteShelfTarget.id) chooseShelf(null);
      setDeleteShelfTarget(null);
    } catch (error) {
      setDeleteShelfTarget(null);
      setLibraryError(getErrorMessage(error, "We couldn't delete the shelf."));
    }
  };

  const hasShelves = shelves.length > 0;
  const usedPercent = usage ? Math.min(100, Math.round((usage.usedBytes / usage.maxBytes) * 100)) : 0;

  return (
    <div className="flex min-h-0 flex-1">
      {/* Shelves (desktop) */}
      <aside className="hidden w-72 shrink-0 flex-col border-r bg-card/40 md:flex" aria-label="Shelves">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-sm font-bold">Your shelves</h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => setShelfDialog({ shelf: null })}
            aria-label="New shelf"
            title="New shelf"
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Your shelves">
          <button
            type="button"
            onClick={() => chooseShelf(null)}
            className={cn(
              "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
              shelfId === null ? "bg-accent font-semibold text-foreground" : "text-muted-foreground",
            )}
          >
            <span className="flex-1 truncate">All documents</span>
            {usage && <span className="text-xs tabular-nums">{usage.documentCount}</span>}
          </button>
          {shelvesLoading &&
            Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="mx-3 my-2 h-5" />)}
          {shelves.map((shelf) => (
            <div
              key={shelf.id}
              className={cn(
                "group/shelf flex items-center transition-colors hover:bg-accent",
                shelfId === shelf.id && "bg-accent",
              )}
            >
              <button
                type="button"
                onClick={() => chooseShelf(shelf.id)}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm",
                  shelfId === shelf.id ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
                aria-current={shelfId === shelf.id ? "true" : undefined}
              >
                <span className="flex-1 truncate" title={shelf.name}>
                  {shelf.name}
                </span>
                {shelf.shareToken && (
                  <span
                    className="shrink-0 text-[11px] font-medium text-primary tabular-nums"
                    aria-label="Shared"
                  >
                    {shelf.sharesCount > 0 ? `Shared · ${shelf.sharesCount}` : "Shared"}
                  </span>
                )}
                <span className="text-xs tabular-nums">{shelf.documentCount}</span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="mr-1 h-7 w-7 shrink-0" aria-label={`Options for shelf ${shelf.name}`}>
                    <MoreVertical className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setShelfDialog({ shelf })}>Edit shelf</DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      setShareTarget({
                        kind: "shelf",
                        id: shelf.id,
                        name: shelf.name,
                        shareToken: shelf.shareToken,
                        sharesCount: shelf.sharesCount,
                      })
                    }
                  >
                    Share shelf
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setDeleteShelfTarget(shelf)} className="text-destructive focus:text-destructive">
                    Delete shelf
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </nav>
        {usage && (
          <div className="space-y-1.5 border-t px-4 py-3 text-xs text-muted-foreground">
            <div className="flex justify-between">
              <span>Storage</span>
              <span className="tabular-nums">
                {formatBytes(usage.usedBytes)} of {formatBytes(usage.maxBytes)}
              </span>
            </div>
            <Progress value={usedPercent} className="h-1.5" aria-label="Storage used" />
          </div>
        )}
      </aside>

      {/* Documents */}
      <div className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
        <div className="mx-auto w-full max-w-6xl space-y-6">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-2">
              <p className="text-sm font-medium text-primary">Library</p>
              <h1 className="break-words text-3xl font-bold leading-tight md:text-4xl">
                {activeShelf ? activeShelf.name : "All documents"}
              </h1>
              <p className="max-w-2xl text-base text-muted-foreground">
                {activeShelf
                  ? activeShelf.description || "No description yet."
                  : "Your books, course files and notes, on shelves you make."}
              </p>
            </div>
            {hasShelves && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => setVoiceNoteOpen(true)} className="font-bold">
                  Voice note
                </Button>
                <Button variant="outline" onClick={() => setNoteOpen(true)} className="font-bold">
                  New note
                </Button>
                <Button onClick={() => setUploadOpen(true)} className="font-bold">
                  Add files
                </Button>
              </div>
            )}
          </header>

          <LearnInlineError message={libraryError} onDismiss={() => setLibraryError(null)} />

          {/* Shelves (phones) */}
          {hasShelves && (
            <div className="flex gap-2 md:hidden">
              <Select value={shelfId ?? "all"} onValueChange={(value) => chooseShelf(value === "all" ? null : value)}>
                <SelectTrigger className="h-11 flex-1" aria-label="Shelf">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All documents</SelectItem>
                  {shelves.map((shelf) => (
                    <SelectItem key={shelf.id} value={shelf.id}>
                      {shelf.name} ({shelf.documentCount})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="icon" className="h-11 w-11" onClick={() => setShelfDialog({ shelf: null })} aria-label="New shelf">
                <FolderPlus className="h-4 w-4" />
              </Button>
              {activeShelf && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" className="h-11 w-11" aria-label={`Options for shelf ${activeShelf.name}`}>
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setShelfDialog({ shelf: activeShelf })}>
                      Edit shelf
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        setShareTarget({
                          kind: "shelf",
                          id: activeShelf.id,
                          name: activeShelf.name,
                          shareToken: activeShelf.shareToken,
                          sharesCount: activeShelf.sharesCount,
                        })
                      }
                    >
                      Share shelf
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setDeleteShelfTarget(activeShelf)} className="text-destructive focus:text-destructive">
                      Delete shelf
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}

          {shelvesError ? (
            <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/20 p-8 text-left">
              <h3 className="font-bold">Connection error</h3>
              <p className="text-xs font-medium text-muted-foreground">We couldn&apos;t load your library.</p>
              <Button onClick={() => refetchShelves()} variant="outline" size="sm" className="mt-2 text-xs font-bold">
                Try again
              </Button>
            </div>
          ) : !shelvesLoading && !hasShelves ? (
            <div className="flex flex-col items-start gap-4 border border-dashed bg-muted/20 p-8 text-left">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold">Start with a shelf</h3>
                <p className="max-w-md text-sm text-muted-foreground">
                  Make a shelf for a course, a crop or a topic, then add your PDFs, Word files and notes to it.
                </p>
              </div>
              <Button onClick={() => setShelfDialog({ shelf: null })} className="font-bold">
                Create your first shelf
              </Button>
            </div>
          ) : (
            <>
              <Card className="border bg-card p-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/50" />
                  <Input
                    placeholder={activeShelf ? `Search in ${activeShelf.name}...` : "Search titles and the text inside your files..."}
                    className="h-11 border bg-background/50 pl-9 text-base md:text-sm"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    aria-label="Search your library"
                  />
                  {searchTerm && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 hover:bg-transparent"
                      onClick={() => setSearchTerm("")}
                      aria-label="Clear search"
                    >
                      <X className="h-3 w-3 text-muted-foreground/60" />
                    </Button>
                  )}
                </div>
              </Card>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-muted-foreground/60">
                  {isFetching && !documentsLoading
                    ? "Searching..."
                    : documents.length === 0
                      ? "No documents"
                      : `${documents.length} ${documents.length === 1 ? "document" : "documents"}`}
                </p>
                <ViewModeToggle value={viewMode} onChange={changeViewMode} />
              </div>

              {documentsLoading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <div key={index} className="flex flex-col gap-3 border bg-card p-4">
                      <Skeleton className="h-10 w-10" />
                      <Skeleton className="h-4 w-2/3" />
                      <Skeleton className="h-3 w-1/3" />
                    </div>
                  ))}
                </div>
              ) : viewMode === "bookshelf" ? (
                <div className="space-y-6">
                  {(activeShelf ? [activeShelf] : shelves).map((shelf) => {
                    const shelfDocs = documents.filter((doc) => doc.shelfId === shelf.id);
                    if (q && shelfDocs.length === 0) return null;
                    return (
                      <BookshelfCase
                        key={shelf.id}
                        shelfId={shelf.id}
                        title={shelf.name}
                        description={shelf.description}
                        woodTone={shelf.woodTone}
                        decoration={shelf.decoration}
                        documents={shelfDocs}
                        hrefForDocument={(doc) =>
                          `/learn/doc/${doc.id}${doc.match ? `?page=${doc.match.pageNumber}` : ""}`
                        }
                        canEdit
                        canReorder={!q}
                        isSearching={Boolean(q)}
                        dragState={dragState}
                        onDragStartDoc={(docId, fromShelfId) =>
                          setDragState({ draggingDocId: docId, sourceShelfId: fromShelfId })
                        }
                        onDragEndDoc={() => setDragState({ draggingDocId: null, sourceShelfId: null })}
                        onDropAtSlot={(docId, targetShelfId, slot) =>
                          void handleDropAtSlot(docId, targetShelfId, slot)
                        }
                        onEditShelf={() => setShelfDialog({ shelf })}
                        onShareShelf={() =>
                          setShareTarget({
                            kind: "shelf",
                            id: shelf.id,
                            name: shelf.name,
                            shareToken: shelf.shareToken,
                            sharesCount: shelf.sharesCount,
                          })
                        }
                        onAddFile={() => {
                          setUploadShelfId(shelf.id);
                          setUploadOpen(true);
                        }}
                        bookActions={{
                          onCustomize: (doc) => setCustomizeTarget(doc),
                          onRename: (doc) => setRenameTarget(doc),
                          onMoveShelf: (doc) => setMoveTarget(doc),
                          onShare: (doc) =>
                            setShareTarget({
                              kind: "document",
                              id: doc.id,
                              name: doc.title,
                              shareToken: doc.shareToken,
                              sharesCount: doc.sharesCount,
                            }),
                          onCopy: (doc) => void makeCopy(doc),
                          onDelete: (doc) => setDeleteDocTarget(doc),
                        }}
                      />
                    );
                  })}
                  {q && documents.length === 0 && (
                    <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/20 p-8 text-left">
                      <h3 className="font-semibold">Nothing matches</h3>
                      <p className="text-sm text-muted-foreground">Try other words.</p>
                    </div>
                  )}
                </div>
              ) : documentsError ? (
                <div className="flex flex-col items-start gap-3 border border-dashed bg-muted/20 p-8 text-left">
                  <h3 className="font-semibold">We couldn&apos;t load your documents</h3>
                  <p className="text-sm text-muted-foreground">
                    {getErrorMessage(documentsErrObj, "Something went wrong while loading this shelf.")}
                  </p>
                  <Button onClick={() => void refetchDocuments()} variant="outline" size="sm" className="font-bold">
                    Try again
                  </Button>
                </div>
              ) : documents.length === 0 ? (
                <div className="flex flex-col items-start gap-3 border border-dashed bg-muted/20 p-8 text-left">
                  <h3 className="font-semibold">{q ? "Nothing matches" : "This shelf is empty"}</h3>
                  <p className="text-sm text-muted-foreground">
                    {q ? "Try other words." : "Add files or write a note to fill it."}
                  </p>
                  {!q && (
                    <Button onClick={() => setUploadOpen(true)} variant="outline" className="font-bold">
                      Add files
                    </Button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {documents.map((document) => (
                    <DocumentCard
                      key={document.id}
                      document={document}
                      onCustomize={() => setCustomizeTarget(document)}
                      onRename={() => setRenameTarget(document)}
                      onMove={() => setMoveTarget(document)}
                      onShare={() =>
                        setShareTarget({
                          kind: "document",
                          id: document.id,
                          name: document.title,
                          shareToken: document.shareToken,
                          sharesCount: document.sharesCount,
                        })
                      }
                      onCopy={() => void makeCopy(document)}
                      onDelete={() => setDeleteDocTarget(document)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {shelfDialog && (
        <ShelfDialog
          open
          onOpenChange={(open) => !open && setShelfDialog(null)}
          shelf={shelfDialog.shelf}
          onSaved={(shelf) => {
            if (!shelfDialog.shelf) chooseShelf(shelf.id);
          }}
        />
      )}
      {uploadOpen && (
        <UploadDialog
          open
          onOpenChange={(open) => {
            setUploadOpen(open);
            if (!open) setUploadShelfId(null);
          }}
          shelves={shelves}
          defaultShelfId={uploadShelfId ?? shelfId}
        />
      )}
      {customizeTarget && (
        <CustomizeBookDialog
          key={customizeTarget.id}
          open
          onOpenChange={(open) => !open && setCustomizeTarget(null)}
          document={customizeTarget}
          woodTone={shelves.find((s) => s.id === customizeTarget.shelfId)?.woodTone ?? "walnut"}
          pending={updateDocument.isPending}
          onSave={saveCover}
        />
      )}
      {noteOpen && <NewNoteDialog open onOpenChange={setNoteOpen} shelves={shelves} defaultShelfId={shelfId} />}
      {voiceNoteOpen && (
        <VoiceNoteDialog
          open
          onOpenChange={setVoiceNoteOpen}
          shelves={shelves}
          defaultShelfId={shelfId ?? undefined}
          onCreated={(docId) => router.push(`/learn/doc/${docId}`)}
        />
      )}
      {shareTarget && <ShareDialog open onOpenChange={(open) => !open && setShareTarget(null)} target={shareTarget} />}
      {moveTarget && (
        <MoveDialog open onOpenChange={(open) => !open && setMoveTarget(null)} document={moveTarget} shelves={shelves} />
      )}
      {renameTarget && (
        <RenameDialog open onOpenChange={(open) => !open && setRenameTarget(null)} document={renameTarget} />
      )}
      <ConfirmDeleteDialog
        open={deleteDocTarget !== null}
        onOpenChange={(open) => !open && setDeleteDocTarget(null)}
        title="Delete this document?"
        description={`"${deleteDocTarget?.title ?? ""}" will be deleted for good. Share links to it stop working.`}
        confirmLabel="Delete"
        pending={deleteDocument.isPending}
        onConfirm={() => void confirmDeleteDocument()}
      />
      <ConfirmDeleteDialog
        open={deleteShelfTarget !== null}
        onOpenChange={(open) => !open && setDeleteShelfTarget(null)}
        title="Delete this shelf?"
        description={`"${deleteShelfTarget?.name ?? ""}" and its ${deleteShelfTarget?.documentCount ?? 0} ${
          deleteShelfTarget?.documentCount === 1 ? "document" : "documents"
        } will be deleted for good.`}
        confirmLabel="Delete shelf"
        pending={deleteShelf.isPending}
        onConfirm={() => void confirmDeleteShelf()}
      />
    </div>
  );
}
