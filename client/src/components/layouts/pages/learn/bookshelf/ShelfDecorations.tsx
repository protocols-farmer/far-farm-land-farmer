// src/components/layouts/pages/learn/bookshelf/ShelfDecorations.tsx
//
// Shelf wood-tone & corner-decoration pickers and decorative corner SVGs.
// All wood swatches and spider/ornament colors are CSS-variable powered in bookshelf.css.
"use client";

import {
  LEARN_SHELF_DECORATION_LABELS,
  LEARN_SHELF_DECORATIONS,
  LEARN_SHELF_WOOD_LABELS,
  LEARN_SHELF_WOOD_TONES,
  type LearnShelfDecoration,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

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

export function ShelfCornerDecoration({ decoration }: { decoration: LearnShelfDecoration }) {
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
