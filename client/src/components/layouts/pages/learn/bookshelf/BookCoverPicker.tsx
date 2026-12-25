// src/components/layouts/pages/learn/bookshelf/BookCoverPicker.tsx
//
// Reusable picker for the 3 book cover designs + 8 binding colors with a live wooden-shelf
// preview. Used when uploading files, creating notes, or customizing an existing book.
"use client";

import {
  LEARN_BOOK_COVER_COLOR_LABELS,
  LEARN_BOOK_COVER_COLORS,
  LEARN_BOOK_COVER_STYLE_LABELS,
  LEARN_BOOK_COVER_STYLES,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { BookCoverArtwork } from "./BookCovers";

const STYLE_HINTS: Record<LearnBookCoverStyle, string> = {
  realistic: "Leather spine ribs & brass corners",
  minimal: "Woven linen cloth & clean rule",
  artistic: "Gilded pages & filigree border",
};

export function BookCoverPicker({
  coverStyle,
  coverColor,
  onStyleChange,
  onColorChange,
  previewTitle,
  previewKindLabel,
  previewPageCount = 0,
  previewShared = false,
  woodTone = "walnut",
  compact = false,
  disabled = false,
}: {
  coverStyle: LearnBookCoverStyle;
  coverColor: LearnBookCoverColor;
  onStyleChange: (next: LearnBookCoverStyle) => void;
  onColorChange: (next: LearnBookCoverColor) => void;
  previewTitle: string;
  previewKindLabel: string;
  previewPageCount?: number;
  previewShared?: boolean;
  woodTone?: LearnShelfWoodTone;
  compact?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={cn("grid grid-cols-1 gap-4", !compact && "md:grid-cols-[1fr_210px]")}>
      <div className="space-y-4">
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
                  disabled={disabled}
                  onClick={() => onStyleChange(style)}
                  className={cn(
                    "border px-2.5 py-2 text-left transition-colors disabled:opacity-50",
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-card hover:border-primary/50",
                  )}
                >
                  <span className="block text-xs font-bold">{LEARN_BOOK_COVER_STYLE_LABELS[style]}</span>
                  {!compact && (
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                      {STYLE_HINTS[style]}
                    </span>
                  )}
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
                  disabled={disabled}
                  onClick={() => onColorChange(color)}
                  data-cover-color={color}
                  className={cn(
                    "flex items-center gap-2 border px-2 py-1.5 text-left text-xs font-semibold transition-colors disabled:opacity-50",
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-card hover:border-primary/50",
                  )}
                >
                  <span className="ff-swatch-chip h-4 w-4 shrink-0 border border-black/30" aria-hidden />
                  <span className="truncate">{LEARN_BOOK_COVER_COLOR_LABELS[color]}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Wooden shelf live preview stage */}
      <div
        data-wood={woodTone}
        className={cn(
          "ff-book-preview-stage flex flex-col items-center justify-end px-4 pt-3",
          compact ? "min-h-[196px] pb-5" : "min-h-[240px] pb-6",
        )}
      >
        <div className="ff-bookshelf-grain pointer-events-none absolute inset-0 opacity-25" />
        <div className="ff-bookshelf-light pointer-events-none absolute inset-0" />
        <span className="ff-bookshelf-crown-muted relative z-10 mb-auto self-start text-[11px] font-medium">
          Live preview
        </span>
        <div className="ff-book-preview-deck pointer-events-none absolute inset-x-0 bottom-3 h-6" />
        <div className={cn("relative z-10 mb-1 origin-bottom", compact ? "scale-[0.82]" : "scale-[0.88]")}>
          <BookCoverArtwork
            title={previewTitle.trim() || "Book title"}
            kindLabel={previewKindLabel}
            pageCount={previewPageCount}
            coverStyle={coverStyle}
            coverColor={coverColor}
            size={compact ? "shelf" : "preview"}
            shared={previewShared}
          />
        </div>
        <div className="ff-book-preview-ledge pointer-events-none absolute inset-x-0 bottom-0 h-3" />
      </div>
    </div>
  );
}
