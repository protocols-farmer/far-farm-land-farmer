// src/components/layouts/pages/learn/bookshelf/BookshelfCase.tsx
//
// Wooden bookcase container with smooth horizontal slot placement (empty slots stay open
// as real horizontal spacers on desktop, and light up as drop zones while dragging) plus
// cross-shelf drag-and-drop and keyboard Move Left / Move Right actions.
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { GripVertical, MoreVertical } from "lucide-react";

import {
  formatBytes,
  LEARN_KIND_LABELS,
  type LearnSearchHit,
  type LearnShelfDecoration,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { BookCoverArtwork } from "./BookCovers";
import { ShelfCornerDecoration } from "./ShelfDecorations";
import type { BookshelfBookActions, BookshelfDragState } from "./bookTypes";

const MIN_DRAG_SLOTS = 6;

export function BookshelfCase({
  shelfId,
  title,
  description,
  woodTone,
  decoration,
  documents,
  hrefForDocument,
  canEdit = false,
  canReorder = false,
  isSearching = false,
  dragState,
  onDragStartDoc,
  onDragEndDoc,
  onDropAtSlot,
  onEditShelf,
  onShareShelf,
  onAddFile,
  bookActions,
}: {
  shelfId: string;
  title: string;
  description?: string;
  woodTone: LearnShelfWoodTone;
  decoration: LearnShelfDecoration;
  documents: LearnSearchHit[];
  hrefForDocument: (doc: LearnSearchHit) => string;
  canEdit?: boolean;
  canReorder?: boolean;
  isSearching?: boolean;
  dragState?: BookshelfDragState;
  onDragStartDoc?: (docId: string, fromShelfId: string) => void;
  onDragEndDoc?: () => void;
  onDropAtSlot?: (docId: string, targetShelfId: string, targetSlot: number) => void;
  onEditShelf?: () => void;
  onShareShelf?: () => void;
  onAddFile?: () => void;
  bookActions?: BookshelfBookActions;
}) {
  const [overSlot, setOverSlot] = useState<number | null>(null);
  const [isShelfOver, setIsShelfOver] = useState(false);

  const isDragActive = Boolean(canReorder && dragState?.draggingDocId);

  // Resolve documents into clean non-overlapping slot indices ordered by shelfOrder.
  const { slotMap, maxSlot, orderedDocs } = useMemo(() => {
    const sorted = [...documents].sort((a, b) => {
      if (a.shelfOrder !== b.shelfOrder) return a.shelfOrder - b.shelfOrder;
      return a.createdAt.localeCompare(b.createdAt);
    });
    const map = new Map<number, LearnSearchHit>();
    let highest = -1;
    for (const doc of sorted) {
      let slot = Number.isInteger(doc.shelfOrder) && doc.shelfOrder >= 0 ? doc.shelfOrder : 0;
      while (map.has(slot)) {
        slot += 1;
      }
      map.set(slot, doc);
      if (slot > highest) highest = slot;
    }
    return { slotMap: map, maxSlot: highest, orderedDocs: sorted };
  }, [documents]);

  const totalSlots = isDragActive ? Math.max(MIN_DRAG_SLOTS, maxSlot + 2) : Math.max(maxSlot + 1, 0);

  const handleDropOnSlot = (event: React.DragEvent, slotIndex: number) => {
    event.preventDefault();
    event.stopPropagation();
    setOverSlot(null);
    setIsShelfOver(false);
    if (!canReorder || !onDropAtSlot) return;
    const droppedId = event.dataTransfer.getData("text/plain") || dragState?.draggingDocId;
    if (!droppedId) return;
    onDropAtSlot(droppedId, shelfId, slotIndex);
  };

  const handleDropOnShelf = (event: React.DragEvent) => {
    event.preventDefault();
    setOverSlot(null);
    setIsShelfOver(false);
    if (!canReorder || !onDropAtSlot) return;
    const droppedId = event.dataTransfer.getData("text/plain") || dragState?.draggingDocId;
    if (!droppedId) return;
    const nextOpen = maxSlot + 1;
    onDropAtSlot(droppedId, shelfId, nextOpen);
  };

  const moveByStep = (doc: LearnSearchHit, delta: -1 | 1) => {
    if (!canReorder || !onDropAtSlot) return;
    const currentSlot = [...slotMap.entries()].find(([, d]) => d.id === doc.id)?.[0] ?? doc.shelfOrder;
    const target = Math.max(0, currentSlot + delta);
    if (target === currentSlot) return;
    onDropAtSlot(doc.id, shelfId, target);
  };

  const hasActions = Boolean(
    canEdit &&
      bookActions &&
      (bookActions.onCustomize ||
        bookActions.onRename ||
        bookActions.onMoveShelf ||
        bookActions.onShare ||
        bookActions.onCopy ||
        bookActions.onDelete),
  );

  return (
    <section
      aria-label={title}
      data-wood={woodTone}
      data-decoration={decoration}
      data-testid={`bookshelf-${shelfId}`}
      onDragOver={(e) => {
        if (!canReorder) return;
        e.preventDefault();
        setIsShelfOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsShelfOver(false);
          setOverSlot(null);
        }
      }}
      onDrop={handleDropOnShelf}
      className={cn("ff-bookshelf", isDragActive && isShelfOver && "ff-bookshelf-drop-active")}
    >
      {/* Wooden crown rail */}
      <div className="ff-bookshelf-crown flex flex-wrap items-center justify-between gap-2 overflow-hidden px-4 py-3 sm:px-5">
        <div className="ff-bookshelf-grain pointer-events-none absolute inset-0 opacity-20" />
        <div className="relative z-10 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="ff-book-serif-title truncate text-base font-semibold sm:text-lg">
              {title}
            </h2>
            <span className="border border-white/15 bg-black/30 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">
              {documents.length}
            </span>
          </div>
          {description && (
            <p className="ff-bookshelf-crown-muted truncate text-xs">{description}</p>
          )}
        </div>
        {canEdit && (onEditShelf || onShareShelf || onAddFile) && (
          <div className="relative z-10 flex shrink-0 items-center gap-1.5">
            {onEditShelf && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onEditShelf}
                className="h-7 px-2 text-xs font-semibold text-current hover:bg-white/10 hover:text-current"
              >
                Decorate
              </Button>
            )}
            {onShareShelf && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onShareShelf}
                className="h-7 px-2 text-xs font-semibold text-current hover:bg-white/10 hover:text-current"
              >
                Share
              </Button>
            )}
            {onAddFile && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onAddFile}
                className="h-7 px-2.5 text-xs font-bold"
              >
                Add
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Recessed timber cubby interior */}
      <div className="relative">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="ff-bookshelf-back absolute inset-0" />
          <div className="ff-bookshelf-grain absolute inset-0 opacity-25" />
          <div className="ff-bookshelf-planks absolute inset-0 opacity-35" />
          <div className="ff-bookshelf-light absolute inset-0" />
          <div className="absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-black/45 via-black/15 to-transparent" />
          <ShelfCornerDecoration decoration={decoration} />
          <div className="ff-bookshelf-stile-left absolute bottom-0 left-0 top-0 w-2 sm:w-3.5" />
          <div className="ff-bookshelf-stile-right absolute bottom-0 right-0 top-0 w-2 sm:w-3.5" />
          <div className="ff-bookshelf-deck absolute inset-x-2 bottom-0 h-7 sm:inset-x-3.5" />
        </div>

        {/* Books & horizontal slots resting on the shelf deck */}
        <div className="relative z-10 min-h-[214px] px-5 pb-5 pt-7 sm:px-8">
          {documents.length === 0 && !isDragActive ? (
            <div className="flex min-h-[155px] flex-col items-start justify-center gap-2 text-left">
              <p className="ff-bookshelf-crown-muted text-sm font-medium">
                {isSearching ? "No matching books on this shelf." : "This wooden shelf is empty."}
              </p>
              {canEdit && onAddFile && !isSearching && (
                <Button type="button" size="sm" variant="secondary" onClick={onAddFile} className="font-bold">
                  Add your first file
                </Button>
              )}
            </div>
          ) : isSearching ? (
            <div className="flex flex-wrap items-end gap-x-5 gap-y-8">
              {orderedDocs.map((doc) => (
                <BookshelfBookItem
                  key={doc.id}
                  doc={doc}
                  slotIndex={doc.shelfOrder}
                  href={hrefForDocument(doc)}
                  canReorder={false}
                  isDragging={false}
                  isOver={false}
                  hasActions={hasActions}
                  bookActions={bookActions}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-x-5 gap-y-8">
              {Array.from({ length: totalSlots }).map((_, slotIndex) => {
                const doc = slotMap.get(slotIndex);
                if (!doc) {
                  // When idle, empty slots keep horizontal spacing on desktop so books placed
                  // in slot 3 or 5 stay horizontally positioned; while dragging, every open
                  // slot highlights as a clear drop target.
                  return (
                    <div
                      key={`empty-${slotIndex}`}
                      data-over={isDragActive && overSlot === slotIndex}
                      data-testid={`bookshelf-slot-${shelfId}-${slotIndex}`}
                      onDragOver={(e) => {
                        if (!isDragActive) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setOverSlot(slotIndex);
                      }}
                      onDragLeave={() => setOverSlot((prev) => (prev === slotIndex ? null : prev))}
                      onDrop={(e) => handleDropOnSlot(e, slotIndex)}
                      className={cn(
                        "h-[148px] w-[118px] flex-col items-center justify-center gap-1 text-center text-xs font-semibold sm:h-[164px] sm:w-[130px]",
                        isDragActive
                          ? "ff-bookshelf-empty-slot flex"
                          : "pointer-events-none hidden sm:flex",
                      )}
                      aria-label={isDragActive ? `Drop in slot ${slotIndex + 1}` : undefined}
                      aria-hidden={!isDragActive}
                    >
                      {isDragActive && (
                        <>
                          <span>Slot {slotIndex + 1}</span>
                          <span className="text-[10px] opacity-85">
                            {overSlot === slotIndex ? "Place here" : "Drop here"}
                          </span>
                        </>
                      )}
                    </div>
                  );
                }

                return (
                  <BookshelfBookItem
                    key={doc.id}
                    doc={doc}
                    slotIndex={slotIndex}
                    href={hrefForDocument(doc)}
                    canReorder={canReorder}
                    isDragging={dragState?.draggingDocId === doc.id}
                    isOver={isDragActive && overSlot === slotIndex && dragState?.draggingDocId !== doc.id}
                    hasActions={hasActions}
                    bookActions={bookActions}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", doc.id);
                      e.dataTransfer.effectAllowed = "move";
                      onDragStartDoc?.(doc.id, shelfId);
                    }}
                    onDragEnd={() => {
                      setOverSlot(null);
                      setIsShelfOver(false);
                      onDragEndDoc?.();
                    }}
                    onDragOver={(e) => {
                      if (!canReorder) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setOverSlot(slotIndex);
                    }}
                    onDragLeave={() => setOverSlot((prev) => (prev === slotIndex ? null : prev))}
                    onDrop={(e) => handleDropOnSlot(e, slotIndex)}
                    onMoveLeft={slotIndex > 0 ? () => moveByStep(doc, -1) : undefined}
                    onMoveRight={() => moveByStep(doc, 1)}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Thick wooden ledge lip with brass cabinet studs */}
      <div className="ff-bookshelf-ledge flex h-5 items-center justify-between px-4 sm:px-6" aria-hidden>
        <span className="ff-bookshelf-stud h-2 w-2 rounded-full" />
        <span className="ff-bookshelf-stud h-2 w-2 rounded-full" />
      </div>
    </section>
  );
}

function BookshelfBookItem({
  doc,
  slotIndex,
  href,
  canReorder,
  isDragging,
  isOver,
  hasActions,
  bookActions,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onMoveLeft,
  onMoveRight,
}: {
  doc: LearnSearchHit;
  slotIndex: number;
  href: string;
  canReorder: boolean;
  isDragging: boolean;
  isOver: boolean;
  hasActions: boolean;
  bookActions?: BookshelfBookActions;
  onDragStart?: (event: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (event: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (event: React.DragEvent) => void;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
}) {
  return (
    <div
      draggable={canReorder}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      data-over={isOver}
      data-testid={`bookshelf-book-${doc.id}`}
      data-cover-style={doc.coverStyle}
      data-cover-color={doc.coverColor}
      data-shelf-order={slotIndex}
      className={cn(
        "ff-bookshelf-book-slot ff-book-interactive group relative flex flex-col items-center",
        canReorder && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-40",
      )}
    >
      {/* Top hover action bar */}
      {(hasActions || canReorder) && (
        <div className="absolute -top-3 right-0 z-30 flex items-center gap-0.5 opacity-95 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          {canReorder && (
            <span
              className="flex h-6 w-6 items-center justify-center border bg-popover/95 text-popover-foreground shadow-sm"
              title="Drag to reorder"
              aria-hidden
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
          )}
          {hasActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="h-6 w-6 border bg-popover/95 text-popover-foreground shadow-sm hover:bg-accent"
                  aria-label={`Options for ${doc.title}`}
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {bookActions?.onCustomize && (
                  <DropdownMenuItem onClick={() => bookActions.onCustomize?.(doc)}>
                    Customize cover
                  </DropdownMenuItem>
                )}
                {canReorder && onMoveLeft && (
                  <DropdownMenuItem onClick={onMoveLeft}>Move left</DropdownMenuItem>
                )}
                {canReorder && onMoveRight && (
                  <DropdownMenuItem onClick={onMoveRight}>Move right</DropdownMenuItem>
                )}
                {(bookActions?.onCustomize || canReorder) && <DropdownMenuSeparator />}
                {bookActions?.onRename && (
                  <DropdownMenuItem onClick={() => bookActions.onRename?.(doc)}>Rename</DropdownMenuItem>
                )}
                {bookActions?.onMoveShelf && (
                  <DropdownMenuItem onClick={() => bookActions.onMoveShelf?.(doc)}>
                    Move to shelf
                  </DropdownMenuItem>
                )}
                {bookActions?.onShare && (
                  <DropdownMenuItem onClick={() => bookActions.onShare?.(doc)}>Share</DropdownMenuItem>
                )}
                {bookActions?.onCopy && doc.kind !== "note" && (
                  <DropdownMenuItem onClick={() => bookActions.onCopy?.(doc)}>
                    Make an editable copy
                  </DropdownMenuItem>
                )}
                {bookActions?.onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => bookActions.onDelete?.(doc)}
                      className="text-destructive focus:text-destructive"
                    >
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      {/* Book cover link */}
      <Link
        href={href}
        draggable={false}
        className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        title={`${doc.title} (${LEARN_KIND_LABELS[doc.kind]}${doc.pageCount > 0 ? `, ${doc.pageCount} pages` : ""}${doc.sizeBytes > 0 ? `, ${formatBytes(doc.sizeBytes)}` : ""})`}
      >
        <BookCoverArtwork
          title={doc.title}
          kindLabel={LEARN_KIND_LABELS[doc.kind]}
          pageCount={doc.pageCount}
          coverStyle={doc.coverStyle}
          coverColor={doc.coverColor}
          shared={Boolean(doc.shareToken)}
        />
      </Link>

      {/* Search snippet pill when searching */}
      {doc.match && (
        <p
          className="mt-2 max-w-[130px] line-clamp-2 border bg-popover/95 px-1.5 py-1 text-[10px] text-popover-foreground shadow-sm [&_mark]:bg-primary/25 [&_mark]:text-foreground"
          dangerouslySetInnerHTML={{ __html: `p${doc.match.pageNumber}: ${doc.match.snippet}` }}
        />
      )}
    </div>
  );
}
