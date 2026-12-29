// src/components/layouts/pages/learn/PdfViewer.tsx
//
// Shows a PDF page by page, with selectable text (the AI will read what is selected).
// Only the pages near the screen are drawn; the others keep their place with an empty
// box of the same size, so long books scroll smoothly. Loaded with next/dynamic and
// no SSR: pdf.js needs the browser.
"use client";

import "react-pdf/dist/Page/TextLayer.css";
import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { Loader2, Minus, Plus, ScanLine } from "lucide-react";

import { Button } from "@/components/ui/button";

// Must be set in the module that renders <Document> (react-pdf's own advice).
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;
// Pages drawn before and after the ones on screen.
const PAGES_AROUND = 2;

interface PdfViewerProps {
  data: ArrayBuffer;
  /** Scroll to this page once the PDF is open (a search result's page). */
  initialPage?: number;
  /** Told the page mostly in view (the AI tutor asks about it). */
  onPageChange?: (page: number) => void;
}

export default function PdfViewer({ data, initialPage, onPageChange }: PdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  // Width / height of the first page: every placeholder uses it until its page is drawn.
  const [pageRatio, setPageRatio] = useState(1 / 1.414);
  const [zoom, setZoom] = useState(1);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1]));
  const [currentPage, setCurrentPage] = useState(1);
  const [failed, setFailed] = useState(false);

  // pdf.js takes the bytes over (it moves them to its worker): give it its own copy,
  // made once per mounted PdfViewer (keyed by document.id) so react-pdf never reloads
  // with an identical byte buffer.
  const [file] = useState(() => ({ data: new Uint8Array(data.slice(0)) }));

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setContainerWidth(Math.floor(width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Which pages are on (or near) the screen, and which one is mostly in view.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || pageCount === 0) return;
    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const number = Number((entry.target as HTMLElement).dataset.pageNumber);
          ratios.set(number, entry.isIntersecting ? entry.intersectionRatio : 0);
        }
        const near = new Set<number>();
        let best = 0;
        let bestRatio = 0;
        for (const [number, ratio] of ratios) {
          if (ratio <= 0) continue;
          if (ratio > bestRatio) {
            bestRatio = ratio;
            best = number;
          }
          for (let around = number - PAGES_AROUND; around <= number + PAGES_AROUND; around++) {
            if (around >= 1 && around <= pageCount) near.add(around);
          }
        }
        if (near.size > 0) setVisiblePages(near);
        if (best > 0) {
          setCurrentPage(best);
          onPageChange?.(best);
        }
      },
      { root, threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const element of root.querySelectorAll("[data-page-number]")) observer.observe(element);
    return () => observer.disconnect();
  }, [pageCount, onPageChange]);

  // Jump to the asked page once there are pages to jump to.
  const jumpedRef = useRef(false);
  useEffect(() => {
    if (jumpedRef.current || !initialPage || pageCount === 0 || containerWidth === 0) return;
    jumpedRef.current = true;
    const target = scrollRef.current?.querySelector(`[data-page-number="${initialPage}"]`);
    target?.scrollIntoView({ block: "start" });
  }, [initialPage, pageCount, containerWidth]);

  const pageWidth = Math.max(200, Math.min(containerWidth - 32, 1100) * zoom);
  const placeholderHeight = Math.round(pageWidth / pageRatio);

  if (failed) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <p className="text-sm text-muted-foreground">We couldn&apos;t show this PDF. Download it to open it on your device.</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-card/60 px-3 py-1.5 text-xs">
        <span className="font-medium text-muted-foreground" aria-live="polite">
          {pageCount > 0 ? `Page ${currentPage} of ${pageCount}` : "Opening..."}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}
            disabled={zoom <= MIN_ZOOM}
            aria-label="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <span className="w-12 text-center font-medium tabular-nums">{Math.round(zoom * 100)}%</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}
            disabled={zoom >= MAX_ZOOM}
            aria-label="Zoom in"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setZoom(1)}
            aria-label="Fit to width"
            title="Fit to width"
          >
            <ScanLine className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto bg-muted/30 py-4" data-testid="pdf-scroll">
        <Document
          // Not suspense mode (react-pdf 11's default): our own loading and error
          // states, and the copy of the bytes made above stays the same.
          suspense={false}
          file={file}
          onLoadSuccess={(pdf) => {
            setPageCount(pdf.numPages);
            void pdf.getPage(1).then((page) => {
              const viewport = page.getViewport({ scale: 1 });
              if (viewport.height > 0) setPageRatio(viewport.width / viewport.height);
            });
          }}
          onLoadError={(error) => {
            console.error("[learn] The PDF could not be opened", error);
            setFailed(true);
          }}
          loading={
            <div className="flex justify-center py-16" role="status" aria-label="Opening the PDF">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          }
          className="flex flex-col items-center gap-4"
        >
          {containerWidth > 0 &&
            Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => (
              <div
                key={number}
                data-page-number={number}
                className="relative bg-white shadow-sm"
                style={{ width: pageWidth, minHeight: placeholderHeight }}
                aria-label={`Page ${number}`}
              >
                {visiblePages.has(number) && (
                  <Page
                    pageNumber={number}
                    width={pageWidth}
                    renderAnnotationLayer={false}
                    loading={<div style={{ height: placeholderHeight }} />}
                  />
                )}
              </div>
            ))}
        </Document>
      </div>
    </div>
  );
}
