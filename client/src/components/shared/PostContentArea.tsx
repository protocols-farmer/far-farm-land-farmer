// src/components/shared/PostContentArea.tsx
//
// A post's rich content with its table of contents. With two or more headings, the
// contents list sits beside the text on wide screens (sticky, the section being read
// is highlighted) and folds above the text on phones. Each entry links to its heading
// (#h-...), so a section can be shared directly.
"use client";

import React, { useEffect, useState } from "react";
import { ChevronDown, Link2, ListTree } from "lucide-react";
import TiptapRenderer from "@/components/layouts/pages/posts/TiptapRenderer";
import type { ContentHeading } from "@/lib/editor/headingIds";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import toast from "react-hot-toast";

const MIN_HEADINGS_FOR_TOC = 2;

/** The heading the reader is at: the last one that scrolled past the top area. */
const useActiveHeading = (headings: ContentHeading[]) => {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (headings.length < MIN_HEADINGS_FOR_TOC) return;
    const elements = headings
      .map((heading) => document.getElementById(heading.id))
      .filter((element): element is HTMLElement => element !== null);
    if (elements.length === 0) return;

    const update = () => {
      let current: string | null = elements[0]?.id ?? null;
      for (const element of elements) {
        if (element.getBoundingClientRect().top <= 140) current = element.id;
      }
      setActiveId(current);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [headings]);

  return activeId;
};

function ContentsList({
  headings,
  activeId,
  onNavigate,
}: {
  headings: ContentHeading[];
  activeId: string | null;
  onNavigate?: () => void;
}) {
  const topLevel = Math.min(...headings.map((h) => h.level));

  const goTo = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    event.preventDefault();
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    // The address now points at the section, without a page jump or history entry.
    window.history.replaceState(null, "", `#${id}`);
    onNavigate?.();
  };

  return (
    <ol className="space-y-2 text-sm">
      {headings.map((heading) => (
        <li key={heading.id} style={{ paddingLeft: `${(heading.level - topLevel) * 0.85}rem` }}>
          <a
            href={`#${heading.id}`}
            onClick={(e) => goTo(e, heading.id)}
            aria-current={activeId === heading.id ? "location" : undefined}
            className={cn(
              "block border-l-2 py-1 pl-2.5 leading-snug transition-colors",
              activeId === heading.id
                ? "border-primary font-bold text-primary"
                : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
            )}
            title={heading.text}
          >
            <span className="line-clamp-2">{heading.text}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

interface PostContentAreaProps {
  content: string;
  className?: string;
}

export default function PostContentArea({ content, className }: PostContentAreaProps) {
  const [headings, setHeadings] = useState<ContentHeading[]>([]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeId = useActiveHeading(headings);
  const showContents = headings.length >= MIN_HEADINGS_FOR_TOC;

  const copySectionLink = async () => {
    if (!activeId) return;
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${activeId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link to this section copied.");
    } catch (err) {
      console.error("[PostContentArea] Copying the section link failed", err);
      toast.error("Couldn't copy the link.");
    }
  };

  return (
    <div
      className={cn(
        "grid w-full gap-6",
        showContents && "lg:grid-cols-[minmax(0,1fr)_15rem]",
        className,
      )}
    >
      {showContents && (
        <Collapsible
          open={mobileOpen}
          onOpenChange={setMobileOpen}
          className="border bg-card lg:hidden"
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-bold">
            <span className="inline-flex items-center gap-2">
              <ListTree className="h-4 w-4 text-primary" />
              On this page
              <span className="text-xs font-medium text-muted-foreground">
                ({headings.length} sections)
              </span>
            </span>
            <ChevronDown className={cn("h-4 w-4 transition-transform", mobileOpen && "rotate-180")} />
          </CollapsibleTrigger>
          <CollapsibleContent className="border-t px-3 py-3">
            <ContentsList headings={headings} activeId={activeId} onNavigate={() => setMobileOpen(false)} />
          </CollapsibleContent>
        </Collapsible>
      )}

      <div className="min-w-0 border bg-background p-4 sm:p-6">
        <TiptapRenderer content={content} onHeadingsChange={setHeadings} />
      </div>

      {showContents && (
        <aside className="hidden lg:block">
          <nav
            aria-label="On this page"
            className="sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto border bg-card p-4 custom-scrollbar"
          >
            <p className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              <ListTree className="h-4 w-4 text-primary" />
              On this page
            </p>
            <ContentsList headings={headings} activeId={activeId} />
            {activeId && (
              <button
                type="button"
                onClick={copySectionLink}
                className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-primary"
              >
                <Link2 className="h-3.5 w-3.5" />
                Copy link to this section
              </button>
            )}
          </nav>
        </aside>
      )}
    </div>
  );
}
