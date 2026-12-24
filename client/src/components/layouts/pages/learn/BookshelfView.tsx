// src/components/layouts/pages/learn/BookshelfView.tsx
//
// Phase 7: Wooden bookcase view, 3 decorative book covers (Classic Leather, Linen Cloth,
// Ornate Gilded), drag-and-drop slot/shelf reordering, and book/shelf customization
// controls. All wood and cover colors live in client/src/styles/bookshelf.css via CSS
// variables — zero inline hex codes here. Surrounding UI chrome matches Far Farm Land.
"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  GripVertical,
  LayoutGrid,
  Library,
  Link2,
  Loader2,
  MoreVertical,
  NotebookPen,
  Paintbrush,
  Pencil,
  Plus,
  Share2,
  Trash2,
} from "lucide-react";

import {
  formatBytes,
  LEARN_BOOK_COVER_COLOR_LABELS,
  LEARN_BOOK_COVER_COLORS,
  LEARN_BOOK_COVER_STYLE_LABELS,
  LEARN_BOOK_COVER_STYLES,
  LEARN_KIND_LABELS,
  LEARN_SHELF_DECORATION_LABELS,
  LEARN_SHELF_DECORATIONS,
  LEARN_SHELF_WOOD_LABELS,
  LEARN_SHELF_WOOD_TONES,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnDocumentSummary,
  type LearnSearchHit,
  type LearnShelfDecoration,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

// ================================================================ View mode toggle

export type LearnViewMode = "grid" | "bookshelf";

export function ViewModeToggle({
  value,
  onChange,
}: {
  value: LearnViewMode;
  onChange: (next: LearnViewMode) => void;
}) {
  return (
    <div
      className="inline-flex items-center border bg-background p-0.5"
      role="group"
      aria-label="Library view mode"
    >
      <Button
        type="button"
        variant={value === "grid" ? "secondary" : "ghost"}
        size="sm"
        className="h-8 gap-1.5 px-2.5 text-xs font-bold"
        onClick={() => onChange("grid")}
        aria-pressed={value === "grid"}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        Grid
      </Button>
      <Button
        type="button"
        variant={value === "bookshelf" ? "secondary" : "ghost"}
        size="sm"
        className="h-8 gap-1.5 px-2.5 text-xs font-bold"
        onClick={() => onChange("bookshelf")}
        aria-pressed={value === "bookshelf"}
      >
        <BookMarked className="h-3.5 w-3.5" />
        Bookshelf
      </Button>
    </div>
  );
}

// ================================================================ Wood & decoration pickers

export function ShelfWoodPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: LearnShelfWoodTone;
  onChange: (next: LearnShelfWoodTone) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label>Bookshelf wood</Label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Bookshelf wood">
        {LEARN_SHELF_WOOD_TONES.map((tone) => {
          const active = value === tone;
          return (
            <button
              key={tone}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(tone)}
              data-wood={tone}
              className={cn(
                "flex items-center gap-2 border px-2.5 py-2 text-left text-xs font-semibold transition-colors",
                active ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card hover:border-primary/50",
              )}
            >
              <span className="ff-wood-chip h-4 w-4 shrink-0 border border-black/30" aria-hidden />
              <span className="truncate">{LEARN_SHELF_WOOD_LABELS[tone]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ShelfDecorationPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: LearnShelfDecoration;
  onChange: (next: LearnShelfDecoration) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor="shelf-decoration-select">Shelf decoration</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as LearnShelfDecoration)}
        disabled={disabled}
      >
        <SelectTrigger id="shelf-decoration-select" aria-label="Shelf decoration">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {LEARN_SHELF_DECORATIONS.map((dec) => (
            <SelectItem key={dec} value={dec}>
              {LEARN_SHELF_DECORATION_LABELS[dec]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ================================================================ Decorative SVGs (CSS-variable powered)

function BrassCornerCap({ className }: { className: string }) {
  const gradId = useId();
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden className={cn("pointer-events-none h-4 w-4", className)}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="28" y2="28">
          <stop offset="0%" stopColor="var(--ff-brass-light)" stopOpacity="0.92" />
          <stop offset="48%" stopColor="var(--ff-brass-mid)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--ff-brass-dark)" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <path d="M28 0H8C10 5 13 9 18 12C21 14 24 16 28 20V0Z" fill={`url(#${gradId})`} />
      <path
        d="M27.5 0.5H9.5C11.3 4.8 14 8.3 18.4 11.2C21.2 13 24.1 15 27.5 18.6V0.5Z"
        stroke="var(--ff-brass-light)"
        strokeOpacity="0.55"
        strokeWidth="0.8"
      />
      <circle cx="22.5" cy="5.5" r="1.4" fill="var(--ff-brass-light)" opacity="0.85" />
      <circle cx="22.5" cy="5.5" r="0.6" fill="var(--ff-brass-dark)" />
    </svg>
  );
}

function FiligreeCorner({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden className={cn("pointer-events-none h-4 w-4", className)}>
      <path
        d="M2 26V7C2 4.23858 4.23858 2 7 2H26"
        stroke="var(--ff-gold-ink)"
        strokeOpacity="0.85"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M6.5 18V9C6.5 7.61929 7.61929 6.5 9 6.5H18"
        stroke="var(--ff-gold-bright)"
        strokeOpacity="0.52"
        strokeWidth="1"
        strokeLinecap="round"
      />
      <path d="M2 11C5.5 11 11 5.5 11 2" stroke="var(--ff-gold-ink)" strokeOpacity="0.65" strokeWidth="1" />
      <circle cx="6.2" cy="6.2" r="1.6" fill="var(--ff-gold-bright)" opacity="0.95" />
    </svg>
  );
}

function BookmarkRibbon({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 14 20"
      fill="none"
      aria-hidden
      className={cn("pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]", className)}
    >
      <path d="M1 0H13V19L7 14.5L1 19V0Z" fill="var(--ff-ribbon-fill)" />
      <path d="M3 0V16.8M11 0V16.8" stroke="var(--ff-ribbon-trim)" strokeWidth="0.9" opacity="0.72" />
    </svg>
  );
}

function ShelfCornerDecoration({ decoration }: { decoration: LearnShelfDecoration }) {
  if (decoration === "none") return null;

  if (decoration === "ornate") {
    return (
      <>
        <div aria-hidden className="pointer-events-none absolute left-3 top-2 select-none opacity-75 sm:left-4">
          <svg viewBox="0 0 40 40" fill="none" className="h-9 w-9">
            <path d="M2 38V10C2 5.5 5.5 2 10 2H38" stroke="var(--ff-ornate-accent)" strokeWidth="1.6" />
            <path d="M8 28V12C8 9.8 9.8 8 12 8H28" stroke="var(--ff-ornate-accent)" strokeWidth="1" />
            <circle cx="8" cy="8" r="2.2" fill="var(--ff-ornate-accent)" />
          </svg>
        </div>
        <div aria-hidden className="pointer-events-none absolute right-3 top-2 -scale-x-100 select-none opacity-75 sm:right-4">
          <svg viewBox="0 0 40 40" fill="none" className="h-9 w-9">
            <path d="M2 38V10C2 5.5 5.5 2 10 2H38" stroke="var(--ff-ornate-accent)" strokeWidth="1.6" />
            <path d="M8 28V12C8 9.8 9.8 8 12 8H28" stroke="var(--ff-ornate-accent)" strokeWidth="1" />
            <circle cx="8" cy="8" r="2.2" fill="var(--ff-ornate-accent)" />
          </svg>
        </div>
      </>
    );
  }

  const isRight = decoration !== "cobweb_left";
  const withHangingSpider = decoration === "cobweb_spider";
  const withPerchedSpider = decoration === "perched_spider";

  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute top-0 select-none",
        isRight ? "right-2 sm:right-3.5" : "left-2 sm:left-3.5",
      )}
    >
      <svg viewBox="0 0 80 80" fill="none" className={cn("h-14 w-14 sm:h-16 sm:w-16", !isRight && "-scale-x-100")}>
        <g stroke="var(--ff-web-stroke)" strokeWidth="0.7" strokeLinecap="round">
          <line x1="80" y1="0" x2="10" y2="2" />
          <line x1="80" y1="0" x2="16" y2="22" />
          <line x1="80" y1="0" x2="30" y2="42" />
          <line x1="80" y1="0" x2="50" y2="58" />
          <line x1="80" y1="0" x2="76" y2="70" />
        </g>
        <g stroke="var(--ff-web-stroke)" strokeWidth="0.6" fill="none">
          <path d="M62 1 Q63 8 65 9 Q69 15 72 15 Q76 19 79 18" />
          <path d="M47 1.5 Q51 12 52 14 Q57 23 62 24 Q68 31 78 32" />
          <path d="M31 2 Q37 16 38 19 Q45 31 52 33 Q61 42 77 48" />
          <path d="M16 2 Q24 20 25 22 Q34 38 43 42 Q55 53 76 63" />
        </g>
        {withPerchedSpider && (
          <g transform="translate(49, 26) rotate(-18)">
            <g stroke="var(--ff-spider-body)" strokeWidth="0.9" strokeLinecap="round" fill="none">
              <path d="M-2 -1 L-6 -4 L-8 -2" />
              <path d="M-2 0.5 L-7 -0.5 L-9 2" />
              <path d="M-2 2 L-6.5 3.5 L-8 6" />
              <path d="M-1 3.5 L-4.5 6.5 L-5.5 9" />
              <path d="M2 -1 L6 -4 L8 -2" />
              <path d="M2 0.5 L7 -0.5 L9 2" />
              <path d="M2 2 L6.5 3.5 L8 6" />
              <path d="M1 3.5 L4.5 6.5 L5.5 9" />
            </g>
            <ellipse cx="0" cy="-1.2" rx="1.8" ry="1.6" fill="var(--ff-spider-head)" stroke="var(--ff-spider-rim)" strokeWidth="0.35" />
            <ellipse cx="0" cy="2.6" rx="2.7" ry="3.1" fill="var(--ff-spider-body)" stroke="var(--ff-spider-rim)" strokeWidth="0.35" />
          </g>
        )}
      </svg>

      {withHangingSpider && (
        <div className={cn("ff-spider-sway absolute top-[42%]", isRight ? "right-[36%]" : "left-[36%]")}>
          <svg viewBox="0 0 24 38" fill="none" className="h-8 w-5 overflow-visible sm:h-9 sm:w-6">
            <line x1="12" y1="0" x2="12" y2="23" stroke="var(--ff-web-stroke)" strokeWidth="0.7" />
            <g transform="translate(12, 26)">
              <g stroke="var(--ff-spider-body)" strokeWidth="0.95" strokeLinecap="round" fill="none">
                <path d="M-2 -1.5 L-6 -5 L-8.5 -3" />
                <path d="M-2.2 0 L-7 -1.5 L-9.5 1.5" />
                <path d="M-2 1.8 L-6.8 3 L-8.5 6" />
                <path d="M-1.2 3.2 L-5 6.5 L-6 9.5" />
                <path d="M2 -1.5 L6 -5 L8.5 -3" />
                <path d="M2.2 0 L7 -1.5 L9.5 1.5" />
                <path d="M2 1.8 L6.8 3 L8.5 6" />
                <path d="M1.2 3.2 L5 6.5 L6 9.5" />
              </g>
              <ellipse cx="0" cy="-1.8" rx="3" ry="3.4" fill="var(--ff-spider-body)" stroke="var(--ff-spider-rim)" strokeWidth="0.4" />
              <ellipse cx="0" cy="2.4" rx="1.9" ry="1.7" fill="var(--ff-spider-head)" stroke="var(--ff-spider-rim)" strokeWidth="0.35" />
            </g>
          </svg>
        </div>
      )}
    </div>
  );
}

// ================================================================ 3 Book Cover Styles

export function BookCoverArtwork({
  title,
  kindLabel,
  pageCount,
  coverStyle,
  coverColor,
  size = "shelf",
  shared = false,
}: {
  title: string;
  kindLabel: string;
  pageCount: number;
  coverStyle: LearnBookCoverStyle;
  coverColor: LearnBookCoverColor;
  size?: "shelf" | "preview";
  shared?: boolean;
}) {
  const isPreview = size === "preview";
  const dims = isPreview ? "h-52 w-40" : "h-[154px] w-[118px] sm:h-[168px] sm:w-[130px]";

  if (coverStyle === "minimal") {
    return (
      <div className={cn("ff-book-shell relative select-none", dims)} data-cover-color={coverColor}>
        <div className="ff-book-shadow pointer-events-none absolute -bottom-2.5 -right-2 left-1 h-4 rounded-full blur-md" />
        <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[5px] translate-y-[2px] rounded-l-[2px] rounded-r-[4px]" />
        <div className="ff-book-pages pointer-events-none absolute -right-[3px] bottom-[2px] left-3 top-[3px] overflow-hidden rounded-r-[2px]">
          <div className="ff-book-pages-lines absolute inset-y-0 right-0 w-1.5 opacity-65" />
        </div>
        <div className="ff-book-cover-minimal relative h-full w-full overflow-hidden rounded-l-[2px] rounded-r-[4px]">
          <div className="ff-book-linen-weave pointer-events-none absolute inset-0 opacity-40" />
          <div className="ff-book-spine-minimal pointer-events-none absolute bottom-0 left-0 top-0 w-3" />
          <div className="relative z-10 flex h-full flex-col justify-between pb-3 pl-5 pr-2.5 pt-3.5">
            <div className="ff-book-paper-plate p-2">
              <p className={cn("line-clamp-4 break-words font-bold leading-snug", isPreview ? "text-xs" : "text-[11px]")}>
                {title}
              </p>
            </div>
            <div className="flex items-center justify-between gap-1 text-[9px] font-semibold uppercase tracking-wider opacity-85">
              <span className="truncate">{kindLabel}</span>
              {pageCount > 0 && <span className="shrink-0 tabular-nums">{pageCount}p</span>}
            </div>
          </div>
          {shared && (
            <span
              className="absolute right-1.5 top-1.5 z-20 flex h-4 w-4 items-center justify-center bg-black/35 text-white"
              title="Shared"
            >
              <Link2 className="h-2.5 w-2.5" />
            </span>
          )}
        </div>
      </div>
    );
  }

  if (coverStyle === "artistic") {
    return (
      <div className={cn("ff-book-shell relative select-none", dims)} data-cover-color={coverColor}>
        <div className="ff-book-shadow pointer-events-none absolute -bottom-2.5 -right-2 left-1 h-4 rounded-full blur-md" />
        <BookmarkRibbon className="absolute -bottom-3 right-5 h-3.5 w-3" />
        <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[6px] translate-y-[2px] rounded-l-[3px] rounded-r-[5px]" />
        <div className="ff-book-pages-gilded pointer-events-none absolute -right-[4px] bottom-[2px] left-3 top-[4px] overflow-hidden rounded-r-[2px]" />
        <div className="ff-book-cover-artistic relative h-full w-full overflow-hidden rounded-l-[3px] rounded-r-[5px]">
          <div className="ff-book-leather-grain pointer-events-none absolute inset-0 opacity-25" />
          <div className="ff-book-artistic-sheen pointer-events-none absolute inset-0" />
          <div className="ff-book-spine-realistic pointer-events-none absolute bottom-0 left-0 top-0 w-3.5" />
          {/* Astrolabe / botanical ring watermark */}
          <svg
            viewBox="0 0 100 100"
            fill="none"
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 opacity-20"
          >
            <circle cx="50" cy="50" r="38" stroke="var(--ff-gold-bright)" strokeWidth="0.9" />
            <circle cx="50" cy="50" r="26" stroke="var(--ff-gold-bright)" strokeWidth="0.6" strokeDasharray="3 3" />
            <path d="M50 8V92M8 50H92" stroke="var(--ff-gold-bright)" strokeWidth="0.5" />
          </svg>
          {/* Filigree corners */}
          <FiligreeCorner className="absolute left-4 top-1.5 z-10" />
          <FiligreeCorner className="absolute right-1.5 top-1.5 z-10 rotate-90" />
          <FiligreeCorner className="absolute bottom-1.5 right-1.5 z-10 rotate-180" />
          <FiligreeCorner className="absolute bottom-1.5 left-4 z-10 -rotate-90" />

          <div className="relative z-10 flex h-full flex-col items-center justify-between px-3.5 pb-3.5 pl-6 pt-4 text-center">
            <span className="text-[9px] font-bold uppercase tracking-[0.18em] opacity-80">{kindLabel}</span>
            <p
              className={cn(
                "ff-book-serif-title line-clamp-4 break-words font-semibold leading-snug drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]",
                isPreview ? "text-sm" : "text-xs",
              )}
            >
              {title}
            </p>
            <span className="text-[9px] tracking-wider opacity-75">
              {pageCount > 0 ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : "Edition"}
            </span>
          </div>
          {shared && (
            <span
              className="absolute right-2 top-2 z-20 flex h-4 w-4 items-center justify-center bg-black/45 text-white"
              title="Shared"
            >
              <Link2 className="h-2.5 w-2.5" />
            </span>
          )}
        </div>
      </div>
    );
  }

  // Default: "realistic" calfskin leather with 5 raised spine ribs + brass corners + silk ribbon
  return (
    <div className={cn("ff-book-shell relative select-none", dims)} data-cover-color={coverColor}>
      <div className="ff-book-shadow pointer-events-none absolute -bottom-2.5 -right-2 left-1 h-4 rounded-full blur-md" />
      <BookmarkRibbon className="absolute -bottom-3 right-5 h-3.5 w-3" />
      <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[6px] translate-y-[2px] rounded-l-[3px] rounded-r-[5px]" />
      <div className="ff-book-pages pointer-events-none absolute -right-[4px] bottom-[2px] left-3 top-[4px] overflow-hidden rounded-r-[2px]">
        <div className="ff-book-pages-lines absolute inset-y-0 right-0 w-2 opacity-70" />
      </div>
      <div className="ff-book-cover-realistic relative h-full w-full overflow-hidden rounded-l-[3px] rounded-r-[5px]">
        {/* Curved spine + 5 raised leather hubs */}
        <div className="ff-book-spine-realistic pointer-events-none absolute bottom-0 left-0 top-0 w-3.5">
          {[15, 32.5, 50, 67.5, 85].map((pct) => (
            <div key={pct} className="ff-book-spine-hub absolute inset-x-0 h-[3px]" style={{ top: `${pct}%` }} />
          ))}
        </div>
        <div className="ff-book-leather-grain pointer-events-none absolute inset-0 opacity-30" />
        <div className="ff-book-vignette pointer-events-none absolute inset-0" />
        {/* Brass fore-edge corner protectors */}
        <BrassCornerCap className="absolute right-0 top-0 z-20" />
        <BrassCornerCap className="absolute bottom-0 right-0 z-20 rotate-90" />
        {/* Gold-tooled blind-embossed double border */}
        <div className="ff-book-gold-frame pointer-events-none absolute bottom-2 left-5 right-2 top-2 rounded-[2px] border" />
        <div className="ff-book-gold-inner pointer-events-none absolute bottom-3 left-6 right-3 top-3 rounded-[1px] border" />

        <div className="relative z-10 flex h-full flex-col justify-between pb-4 pl-6 pr-3.5 pt-4">
          <p
            className={cn(
              "ff-book-serif-title line-clamp-4 break-words font-semibold leading-snug drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]",
              isPreview ? "text-sm" : "text-xs",
            )}
          >
            {title}
          </p>
          <div className="flex items-center justify-between gap-1 border-t border-white/20 pt-1.5 text-[9px] uppercase tracking-wider opacity-85">
            <span className="truncate">{kindLabel}</span>
            {pageCount > 0 && <span className="shrink-0 tabular-nums">{pageCount}p</span>}
          </div>
        </div>
        {shared && (
          <span
            className="absolute right-2 top-2 z-20 flex h-4 w-4 items-center justify-center bg-black/45 text-white"
            title="Shared"
          >
            <Link2 className="h-2.5 w-2.5" />
          </span>
        )}
      </div>
    </div>
  );
}

// ================================================================ Customize Book Dialog

export function CustomizeBookDialog({
  open,
  onOpenChange,
  document,
  pending,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: LearnDocumentSummary;
  pending: boolean;
  onSave: (values: { coverStyle: LearnBookCoverStyle; coverColor: LearnBookCoverColor }) => Promise<void>;
}) {
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>(document.coverStyle);
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>(document.coverColor);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    await onSave({ coverStyle, coverColor });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Customize book cover</DialogTitle>
          <DialogDescription>
            Choose how &ldquo;{document.title}&rdquo; looks on the wooden bookshelf.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
          <div className="flex justify-center border bg-muted/30 py-6">
            <BookCoverArtwork
              title={document.title}
              kindLabel={LEARN_KIND_LABELS[document.kind]}
              pageCount={document.pageCount}
              coverStyle={coverStyle}
              coverColor={coverColor}
              size="preview"
              shared={Boolean(document.shareToken)}
            />
          </div>

          <div className="space-y-2">
            <Label>Cover style</Label>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Cover style">
              {LEARN_BOOK_COVER_STYLES.map((style) => {
                const active = coverStyle === style;
                return (
                  <button
                    key={style}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setCoverStyle(style)}
                    className={cn(
                      "border px-3 py-2 text-center text-xs font-bold transition-colors",
                      active ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card hover:border-primary/50",
                    )}
                  >
                    {LEARN_BOOK_COVER_STYLE_LABELS[style]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Binding color</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Binding color">
              {LEARN_BOOK_COVER_COLORS.map((color) => {
                const active = coverColor === color;
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setCoverColor(color)}
                    data-cover-color={color}
                    className={cn(
                      "flex items-center gap-2 border px-2.5 py-2 text-left text-xs font-semibold transition-colors",
                      active ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card hover:border-primary/50",
                    )}
                  >
                    <span className="ff-swatch-chip h-4 w-4 shrink-0 border border-black/30" aria-hidden />
                    <span className="truncate">{LEARN_BOOK_COVER_COLOR_LABELS[color]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} className="font-bold">
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save cover
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ================================================================ Wooden Bookcase

const MIN_DRAG_SLOTS = 6;

export interface BookshelfBookActions {
  onCustomize?: (doc: LearnSearchHit) => void;
  onRename?: (doc: LearnSearchHit) => void;
  onMoveShelf?: (doc: LearnSearchHit) => void;
  onShare?: (doc: LearnSearchHit) => void;
  onCopy?: (doc: LearnSearchHit) => void;
  onDelete?: (doc: LearnSearchHit) => void;
}

export interface BookshelfDragState {
  draggingDocId: string | null;
  sourceShelfId: string | null;
}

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
        <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5">
          <BookOpen className="h-4 w-4 shrink-0 opacity-85" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="ff-book-serif-title truncate text-base font-semibold tracking-tight sm:text-lg">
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
        </div>
        {canEdit && (onEditShelf || onShareShelf || onAddFile) && (
          <div className="relative z-10 flex shrink-0 items-center gap-1.5">
            {onEditShelf && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onEditShelf}
                className="h-7 gap-1 px-2 text-xs font-semibold text-current hover:bg-white/10 hover:text-current"
              >
                <Paintbrush className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Decorate</span>
              </Button>
            )}
            {onShareShelf && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onShareShelf}
                className="h-7 gap-1 px-2 text-xs font-semibold text-current hover:bg-white/10 hover:text-current"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Share</span>
              </Button>
            )}
            {onAddFile && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onAddFile}
                className="h-7 gap-1 px-2.5 text-xs font-bold"
              >
                <Plus className="h-3.5 w-3.5" />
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

        {/* Books & slots resting on the shelf deck */}
        <div className="relative z-10 min-h-[210px] px-5 pb-5 pt-7 sm:px-8">
          {documents.length === 0 && !isDragActive ? (
            <div className="flex min-h-[155px] flex-col items-center justify-center gap-2 text-center">
              <p className="ff-bookshelf-crown-muted text-sm font-medium">
                {isSearching ? "No matching books on this shelf." : "This wooden shelf is empty."}
              </p>
              {canEdit && onAddFile && !isSearching && (
                <Button type="button" size="sm" variant="secondary" onClick={onAddFile} className="font-bold">
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> Add your first file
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
                  if (!isDragActive) return null;
                  return (
                    <div
                      key={`empty-${slotIndex}`}
                      data-over={overSlot === slotIndex}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setOverSlot(slotIndex);
                      }}
                      onDragLeave={() => setOverSlot((prev) => (prev === slotIndex ? null : prev))}
                      onDrop={(e) => handleDropOnSlot(e, slotIndex)}
                      className="ff-bookshelf-empty-slot flex h-[154px] w-[118px] flex-col items-center justify-center gap-1 text-center text-xs font-semibold sm:h-[168px] sm:w-[130px]"
                      aria-label={`Drop in slot ${slotIndex + 1}`}
                    >
                      <span>Slot {slotIndex + 1}</span>
                      <span className="text-[10px] opacity-80">Drop here</span>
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
      {/* Top hover action bar (clean Far Farm Land popover style) */}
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
                    <Paintbrush className="mr-2 h-4 w-4" /> Customize cover
                  </DropdownMenuItem>
                )}
                {canReorder && onMoveLeft && (
                  <DropdownMenuItem onClick={onMoveLeft}>
                    <ArrowLeft className="mr-2 h-4 w-4" /> Move left
                  </DropdownMenuItem>
                )}
                {canReorder && onMoveRight && (
                  <DropdownMenuItem onClick={onMoveRight}>
                    <ArrowRight className="mr-2 h-4 w-4" /> Move right
                  </DropdownMenuItem>
                )}
                {(bookActions?.onCustomize || canReorder) && <DropdownMenuSeparator />}
                {bookActions?.onRename && (
                  <DropdownMenuItem onClick={() => bookActions.onRename?.(doc)}>
                    <Pencil className="mr-2 h-4 w-4" /> Rename
                  </DropdownMenuItem>
                )}
                {bookActions?.onMoveShelf && (
                  <DropdownMenuItem onClick={() => bookActions.onMoveShelf?.(doc)}>
                    <Library className="mr-2 h-4 w-4" /> Move to shelf
                  </DropdownMenuItem>
                )}
                {bookActions?.onShare && (
                  <DropdownMenuItem onClick={() => bookActions.onShare?.(doc)}>
                    <Share2 className="mr-2 h-4 w-4" /> Share
                  </DropdownMenuItem>
                )}
                {bookActions?.onCopy && doc.kind !== "note" && (
                  <DropdownMenuItem onClick={() => bookActions.onCopy?.(doc)}>
                    <NotebookPen className="mr-2 h-4 w-4" /> Make an editable copy
                  </DropdownMenuItem>
                )}
                {bookActions?.onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => bookActions.onDelete?.(doc)}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="mr-2 h-4 w-4" /> Delete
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
