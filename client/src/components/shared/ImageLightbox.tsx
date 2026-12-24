// src/components/shared/ImageLightbox.tsx
//
// Full-screen image viewer: post galleries and pictures inside content.
// Arrow keys or swipe move between pictures, Escape (or tapping outside) closes.
"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type LightboxImage = {
  url: string;
  alt?: string;
};

interface ImageLightboxProps {
  images: LightboxImage[];
  /** The picture shown, or null when closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  title?: string;
}

export default function ImageLightbox({
  images,
  index,
  onIndexChange,
  onClose,
  title,
}: ImageLightboxProps) {
  const isOpen = index !== null && images.length > 0;
  const safeIndex = Math.min(Math.max(index ?? 0, 0), Math.max(images.length - 1, 0));
  const current = images[safeIndex];
  const hasMany = images.length > 1;

  // Which picture finished loading: the spinner shows until the current one has.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const isLoading = current !== undefined && loadedUrl !== current.url && failedUrl !== current.url;
  const touchStartX = useRef<number | null>(null);

  const showPrevious = () => {
    if (!hasMany) return;
    onIndexChange((safeIndex - 1 + images.length) % images.length);
  };
  const showNext = () => {
    if (!hasMany) return;
    onIndexChange((safeIndex + 1) % images.length);
  };

  useEffect(() => {
    if (!isOpen || !hasMany) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onIndexChange((safeIndex - 1 + images.length) % images.length);
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        onIndexChange((safeIndex + 1) % images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, hasMany, safeIndex, images.length, onIndexChange]);

  const navButton =
    "absolute top-1/2 z-10 h-10 w-10 -translate-y-1/2 border bg-background/80 backdrop-blur hover:bg-primary hover:text-primary-foreground";

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[92vh] w-[96vw] max-w-[96vw] sm:max-w-[96vw] flex-col gap-3 border bg-background/95 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3 pr-8">
          <DialogTitle className="truncate text-sm font-bold">
            {current?.alt || title || "Image"}
          </DialogTitle>
          {hasMany && (
            <span className="shrink-0 border px-2 py-0.5 text-xs font-bold text-muted-foreground">
              {safeIndex + 1} / {images.length}
            </span>
          )}
        </div>
        <DialogDescription className="sr-only">
          Full size image. Use the arrow keys to move between images.
        </DialogDescription>

        <div
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/40"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const start = touchStartX.current;
            const end = e.changedTouches[0]?.clientX;
            touchStartX.current = null;
            if (start === null || end === undefined) return;
            if (end - start > 50) showPrevious();
            if (start - end > 50) showNext();
          }}
        >
          {isLoading && (
            <Loader2 className="absolute h-8 w-8 animate-spin text-primary" />
          )}
          {current && failedUrl === current.url && (
            <p className="text-sm font-bold text-muted-foreground">This image couldn&apos;t be loaded.</p>
          )}
          {current && failedUrl !== current.url && (
            // A plain <img>: content pictures can come from any https host, which
            // next/image would have to allow one by one.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={current.url}
              src={current.url}
              alt={current.alt || title || "Image"}
              onLoad={() => setLoadedUrl(current.url)}
              onError={() => setFailedUrl(current.url)}
              className={cn(
                "max-h-full max-w-full object-contain transition-opacity duration-200 select-none",
                isLoading ? "opacity-0" : "opacity-100",
              )}
              draggable={false}
            />
          )}

          {hasMany && (
            <>
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Previous image"
                onClick={showPrevious}
                className={cn(navButton, "left-2")}
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Next image"
                onClick={showNext}
                className={cn(navButton, "right-2")}
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          {hasMany ? (
            <div className="flex min-w-0 gap-2 overflow-x-auto pb-1 custom-scrollbar">
              {images.map((image, i) => (
                <button
                  key={`${image.url}-${i}`}
                  type="button"
                  onClick={() => onIndexChange(i)}
                  aria-label={`Show image ${i + 1}`}
                  aria-current={i === safeIndex}
                  className={cn(
                    "h-12 w-12 shrink-0 overflow-hidden border transition-opacity",
                    i === safeIndex ? "border-primary opacity-100" : "opacity-50 hover:opacity-100",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image.url} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          {current && (
            <Button asChild variant="outline" size="sm" className="shrink-0 border font-bold">
              <a href={current.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1 h-3.5 w-3.5" />
                Open original
              </a>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
