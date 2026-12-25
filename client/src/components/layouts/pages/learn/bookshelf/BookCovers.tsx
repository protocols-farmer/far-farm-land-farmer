// src/components/layouts/pages/learn/bookshelf/BookCovers.tsx
//
// Three distinct hardcover book designs inspired by the books/ reference:
//   - realistic: Classic Leather (5 spine hubs, brass corner caps, recessed title plate, silk ribbon)
//   - minimal:   Clean Modern (woven linen cloth, Swiss rule, bright white gallery pages)
//   - artistic:  Ornate Gilded (collector's taller edition, gilded pages, baroque filigree, cartouche)
// All binding colors and textures live in client/src/styles/bookshelf.css.
"use client";

import { useId } from "react";

import type { LearnBookCoverColor, LearnBookCoverStyle } from "@/lib/features/learn/learnTypes";
import { cn } from "@/lib/utils";

function BrassCornerCap({ className, preview }: { className: string; preview?: boolean }) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden
      className={cn("pointer-events-none", preview ? "h-5 w-5" : "h-4 w-4", className)}
    >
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

function FiligreeCorner({ className, preview }: { className: string; preview?: boolean }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden
      className={cn("pointer-events-none", preview ? "h-5 w-5" : "h-4 w-4", className)}
    >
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

function BookmarkRibbon({ className, gold = false }: { className: string; gold?: boolean }) {
  return (
    <svg
      viewBox="0 0 14 20"
      fill="none"
      aria-hidden
      className={cn("pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]", className)}
    >
      <path d="M1 0H13V19L7 14.5L1 19V0Z" fill={gold ? "var(--ff-ribbon-gold-fill)" : "var(--ff-ribbon-fill)"} />
      <path d="M3 0V16.8M11 0V16.8" stroke="var(--ff-ribbon-trim)" strokeWidth="0.9" opacity="0.72" />
    </svg>
  );
}

export interface BookCoverArtworkProps {
  title: string;
  kindLabel: string;
  pageCount: number;
  coverStyle: LearnBookCoverStyle;
  coverColor: LearnBookCoverColor;
  size?: "shelf" | "preview";
  shared?: boolean;
}

export function BookCoverArtwork({
  title,
  kindLabel,
  pageCount,
  coverStyle,
  coverColor,
  size = "shelf",
  shared = false,
}: BookCoverArtworkProps) {
  const isPreview = size === "preview";
  const subtitle = pageCount > 0 ? `${kindLabel} · ${pageCount}p` : kindLabel;

  // --- Design 2: Clean Modern (woven linen cloth, Swiss rule, bright gallery pages) ---
  if (coverStyle === "minimal") {
    const dims = isPreview ? "h-48 w-36" : "h-[138px] w-[108px] sm:h-[150px] sm:w-[116px]";
    return (
      <div
        className={cn("ff-book-shell ff-book-shell-minimal relative select-none", dims)}
        data-cover-color={coverColor}
      >
        <div className="ff-book-shadow-soft pointer-events-none absolute -bottom-2.5 -right-1.5 left-1.5 h-4 rounded-full blur-md" />
        <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[5px] translate-y-[1.5px] rounded-l-[3px] rounded-r-lg" />
        <div className="ff-book-pages-minimal pointer-events-none absolute -right-[3.5px] bottom-[1.5px] left-3 top-[3px] overflow-hidden rounded-r-[3px]">
          <div className="ff-book-pages-lines-cool absolute inset-y-0 right-0 w-1.5 opacity-55" />
        </div>
        <div className="ff-book-cover-minimal relative h-full w-full overflow-hidden rounded-l-[3px] rounded-r-lg">
          <div className="ff-book-spine-minimal pointer-events-none absolute bottom-0 left-0 top-0 w-2.5" />
          <div className="ff-book-linen-weave pointer-events-none absolute inset-0 opacity-30" />
          <div className="ff-book-minimal-glaze pointer-events-none absolute inset-0" />
          <div
            className={cn(
              "relative z-10 flex h-full flex-col justify-between text-left",
              isPreview ? "pb-4 pl-5 pr-3.5 pt-4" : "pb-3 pl-4 pr-2.5 pt-3",
            )}
          >
            <div className="h-[2px] w-full rounded-full bg-white/65" />
            <div className="my-auto py-1">
              <p
                className={cn(
                  "line-clamp-4 break-words font-bold leading-snug drop-shadow-[0_1px_3px_rgba(0,0,0,0.34)]",
                  isPreview ? "text-sm" : "text-[11px] sm:text-xs",
                )}
              >
                {title}
              </p>
            </div>
            <div className="flex items-center justify-between gap-1 border-t border-white/25 pt-1.5 text-[10px] font-medium opacity-90">
              <span className="truncate">{subtitle}</span>
              {shared && <span className="shrink-0 font-semibold">Shared</span>}
            </div>
          </div>
          <div className="ff-book-sheen ff-book-sheen-cool pointer-events-none absolute inset-0" />
        </div>
      </div>
    );
  }

  // --- Design 3: Ornate Gilded (taller collector's edition, gilded pages, baroque filigree) ---
  if (coverStyle === "artistic") {
    const dims = isPreview ? "h-56 w-44" : "h-[158px] w-[126px] sm:h-[176px] sm:w-[140px]";
    return (
      <div
        className={cn("ff-book-shell ff-book-shell-artistic relative select-none", dims)}
        data-cover-color={coverColor}
      >
        <div className="ff-book-shadow pointer-events-none absolute -bottom-3 -right-2.5 left-1.5 h-5 rounded-full blur-lg" />
        <BookmarkRibbon
          gold
          className={cn("absolute", isPreview ? "-bottom-3.5 right-7 h-5 w-4" : "-bottom-2.5 right-6 h-3.5 w-3")}
        />
        <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[7px] translate-y-[2.5px] rounded-l-[4px] rounded-r-xl" />
        <div className="ff-book-pages-gilded pointer-events-none absolute -right-[5px] bottom-[2.5px] left-3 top-[5px] overflow-hidden rounded-r-[4px]">
          <div className="ff-book-pages-lines absolute inset-y-0 right-0 w-2 opacity-55" />
        </div>
        <div className="ff-book-cover-artistic relative h-full w-full overflow-hidden rounded-l-[4px] rounded-r-xl">
          <div
            className={cn(
              "ff-book-spine-artistic pointer-events-none absolute bottom-0 left-0 top-0",
              isPreview ? "w-4" : "w-3.5",
            )}
          >
            {[14, 21, 50, 79, 86].map((pct) => (
              <div
                key={pct}
                className="ff-book-spine-band-gold absolute inset-x-0 h-[1.5px]"
                style={{ top: `${pct}%` }}
              />
            ))}
          </div>
          <div className="ff-book-leather-grain pointer-events-none absolute inset-0 opacity-20" />
          <div className="ff-book-artistic-sheen pointer-events-none absolute inset-0" />

          {/* Celestial astrolabe ring watermark */}
          <svg
            viewBox="0 0 120 150"
            fill="none"
            aria-hidden
            className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.15]"
          >
            <circle cx="66" cy="75" r="42" stroke="var(--ff-brass-light)" strokeWidth="0.9" strokeDasharray="3 3" />
            <circle cx="66" cy="75" r="30" stroke="var(--ff-brass-light)" strokeWidth="0.6" />
            <path
              d="M66 25V125M18 75H114M34 43L98 107M98 43L34 107"
              stroke="var(--ff-brass-light)"
              strokeWidth="0.5"
              opacity="0.7"
            />
          </svg>

          {/* Gold filigree border + 4 baroque corners */}
          <div
            className={cn(
              "ff-book-artistic-frame pointer-events-none absolute rounded-lg border",
              isPreview ? "bottom-3 left-6 right-3 top-3" : "bottom-2 left-5 right-2 top-2",
            )}
          >
            <FiligreeCorner preview={isPreview} className="absolute -left-0.5 -top-0.5" />
            <FiligreeCorner preview={isPreview} className="absolute -right-0.5 -top-0.5 rotate-90" />
            <FiligreeCorner preview={isPreview} className="absolute -bottom-0.5 -right-0.5 rotate-180" />
            <FiligreeCorner preview={isPreview} className="absolute -bottom-0.5 -left-0.5 -rotate-90" />
          </div>

          <div
            className={cn(
              "relative z-10 flex h-full flex-col justify-between text-center",
              isPreview ? "pb-6 pl-7 pr-4 pt-6" : "pb-4 pl-6 pr-3.5 pt-4",
            )}
          >
            <p
              className={cn(
                "ff-book-serif-title ff-book-title-glow line-clamp-3 break-words font-bold leading-snug",
                isPreview ? "text-base" : "text-xs",
              )}
            >
              {title}
            </p>
            <div className="ff-book-artistic-cartouche rounded-[4px] px-2 py-1 text-[10px] font-medium">
              <p className="ff-book-serif-title truncate">
                {subtitle}
                {shared ? " · Shared" : ""}
              </p>
            </div>
          </div>
          <div className="ff-book-sheen ff-book-sheen-warm pointer-events-none absolute inset-0" />
        </div>
      </div>
    );
  }

  // --- Design 1: Classic Leather (calfskin grain, 5 spine hubs, brass corners, title plate) ---
  const dims = isPreview ? "h-52 w-40" : "h-[148px] w-[118px] sm:h-[164px] sm:w-[130px]";
  return (
    <div
      className={cn("ff-book-shell ff-book-shell-realistic relative select-none", dims)}
      data-cover-color={coverColor}
    >
      <div className="ff-book-shadow pointer-events-none absolute -bottom-2.5 -right-2 left-1 h-4 rounded-full blur-md" />
      <BookmarkRibbon
        className={cn("absolute", isPreview ? "-bottom-3.5 right-6 h-5 w-3.5" : "-bottom-2.5 right-5 h-3.5 w-3")}
      />
      <div className="ff-book-backboard pointer-events-none absolute inset-0 translate-x-[6px] translate-y-[2px] rounded-l-[3px] rounded-r-md" />
      <div className="ff-book-pages pointer-events-none absolute -right-[4px] bottom-[2px] left-3 top-[4px] overflow-hidden rounded-r-[2px]">
        <div className="ff-book-pages-lines absolute inset-y-0 right-0 w-2 opacity-70" />
      </div>
      <div className="ff-book-cover-realistic relative h-full w-full overflow-hidden rounded-l-[3px] rounded-r-md">
        <div
          className={cn(
            "ff-book-spine-realistic pointer-events-none absolute bottom-0 left-0 top-0",
            isPreview ? "w-4" : "w-3.5",
          )}
        >
          {[15, 32.5, 50, 67.5, 85].map((pct) => (
            <div key={pct} className="ff-book-spine-hub absolute inset-x-0 h-[3px]" style={{ top: `${pct}%` }} />
          ))}
        </div>
        <div className="ff-book-leather-grain pointer-events-none absolute inset-0 opacity-30" />
        <div className="ff-book-vignette pointer-events-none absolute inset-0" />
        <BrassCornerCap preview={isPreview} className="absolute right-0 top-0 z-20" />
        <BrassCornerCap preview={isPreview} className="absolute bottom-0 right-0 z-20 rotate-90" />
        <div
          className={cn(
            "ff-book-gold-frame pointer-events-none absolute rounded-[3px] border",
            isPreview ? "bottom-3.5 left-6 right-3.5 top-3.5" : "bottom-2.5 left-5 right-2.5 top-2.5",
          )}
        />
        <div
          className={cn(
            "ff-book-gold-inner pointer-events-none absolute rounded-[2px] border",
            isPreview ? "bottom-4 left-7 right-4 top-4" : "bottom-3.5 left-6 right-3.5 top-3.5",
          )}
        />

        <div
          className={cn(
            "relative z-10 flex h-full flex-col justify-between text-center",
            isPreview ? "pb-5 pl-7 pr-4 pt-5" : "pb-4 pl-6 pr-3.5 pt-4",
          )}
        >
          <div className="ff-book-leather-plate rounded-[3px] px-1.5 py-2">
            <p
              className={cn(
                "ff-book-serif-title line-clamp-3 break-words font-bold leading-snug drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]",
                isPreview ? "text-sm" : "text-[11px] sm:text-xs",
              )}
            >
              {title}
            </p>
          </div>
          <p className="ff-book-serif-title truncate px-1 text-[10px] italic opacity-90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
            {subtitle}
            {shared ? " · Shared" : ""}
          </p>
        </div>
        <div className="ff-book-sheen ff-book-sheen-warm pointer-events-none absolute inset-0" />
      </div>
    </div>
  );
}
