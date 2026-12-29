// src/components/layouts/pages/learn/DocumentContent.tsx
//
// The middle of the reader: a PDF page by page, a Word file, Markdown or a note as
// formatted text, a text file as it is. Used for your own documents and for shared ones.
"use client";

import { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { Download, Loader2 } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { learnFileUrl, useLearnFile } from "@/lib/features/learn/learnQueries";
import type { LearnDocument } from "@/lib/features/learn/learnTypes";
import TiptapRenderer from "@/components/layouts/pages/posts/TiptapRenderer";
import { Button } from "@/components/ui/button";

const PdfViewer = dynamic(() => import("./PdfViewer"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center" role="status" aria-label="Opening the PDF">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  ),
});

export default function DocumentContent({
  document,
  filePath,
  initialPage,
  onPageChange,
}: {
  document: LearnDocument;
  /** Where the original file comes from (yours, or through a share link). */
  filePath: string;
  initialPage?: number;
  /** PDFs: told the page mostly in view. */
  onPageChange?: (page: number) => void;
}) {
  const isPdf = document.kind === "pdf";
  const file = useLearnFile(isPdf ? filePath : null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const onPageChangeRef = useRef(onPageChange);
  const lastReportedPageRef = useRef<number | null>(null);
  const initialScrolledRef = useRef(false);

  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  // For notes / HTML documents that contain PageMarker dividers, track which page
  // section is currently in view as the reader scrolls (and jump to initialPage once).
  useEffect(() => {
    if (isPdf) return;
    const container = scrollRef.current;
    if (!container) return;

    lastReportedPageRef.current = null;
    initialScrolledRef.current = false;

    const getMarkers = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-type="page-marker"]'));

    const updateVisiblePage = () => {
      const markers = getMarkers();
      if (markers.length === 0) return;

      if (!initialScrolledRef.current && initialPage && initialPage > 1) {
        const target = markers.find((el) => Number(el.dataset.page) === initialPage);
        if (target) {
          initialScrolledRef.current = true;
          target.scrollIntoView({ block: "start" });
          lastReportedPageRef.current = initialPage;
          onPageChangeRef.current?.(initialPage);
          return;
        }
      }

      const containerRect = container.getBoundingClientRect();
      const threshold = containerRect.top + Math.min(140, containerRect.height * 0.3);
      let active = Number(markers[0]?.dataset.page) || 1;
      for (const marker of markers) {
        if (marker.getBoundingClientRect().top <= threshold) {
          const parsed = Number(marker.dataset.page);
          if (Number.isInteger(parsed) && parsed >= 1) active = parsed;
        } else {
          break;
        }
      }
      if (lastReportedPageRef.current !== active) {
        lastReportedPageRef.current = active;
        onPageChangeRef.current?.(active);
      }
    };

    const handleScroll = () => updateVisiblePage();
    container.addEventListener("scroll", handleScroll, { passive: true });
    const observer = new MutationObserver(() => updateVisiblePage());
    observer.observe(container, { childList: true, subtree: true });
    updateVisiblePage();

    return () => {
      container.removeEventListener("scroll", handleScroll);
      observer.disconnect();
    };
  }, [isPdf, document.id, document.bodyHtml, initialPage]);

  if (isPdf) {
    if (file.isLoading) {
      return (
        <div className="flex flex-1 items-center justify-center" role="status" aria-label="Opening the PDF">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      );
    }
    if (file.isError || !file.data) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <p className="text-sm text-muted-foreground">{getErrorMessage(file.error, "We couldn't open this PDF.")}</p>
          <Button variant="outline" size="sm" onClick={() => file.refetch()} className="font-bold">
            Try again
          </Button>
        </div>
      );
    }
    return <PdfViewer key={document.id} data={file.data} initialPage={initialPage} onPageChange={onPageChange} />;
  }

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
      {document.kind === "docx" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
          <span>Shown from the Word file. Pictures and some layouts aren&apos;t kept.</span>
          <a
            href={learnFileUrl(filePath)}
            className="inline-flex items-center gap-1 font-bold text-primary hover:underline"
          >
            <Download className="h-3.5 w-3.5" /> Download the original
          </a>
        </div>
      )}
      <article className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
        {document.kind === "text" ? (
          <pre className="whitespace-pre-wrap break-words font-sans text-base leading-relaxed text-foreground/90">
            {document.bodyText}
          </pre>
        ) : document.bodyHtml ? (
          <TiptapRenderer content={document.bodyHtml} />
        ) : (
          <p className="text-center text-sm italic text-muted-foreground">
            {document.kind === "note" ? "This note is empty." : "There's no text in this document."}
          </p>
        )}
      </article>
    </div>
  );
}
