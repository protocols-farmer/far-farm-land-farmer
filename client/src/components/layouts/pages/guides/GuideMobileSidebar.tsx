"use client";

import React, { useState, useEffect } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { ChevronDown, FileText, PlayCircle, Image as ImageIcon } from "lucide-react";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import type { GuideStepOutline } from "@/lib/features/guideSection/guideQueries";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { Button } from "@/components/ui/button";

interface GuideMobileSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  post: Pick<PostSummary, "id" | "title">;
  steps: GuideStepOutline[];
  activeStepId: string;
  onStepChange: (id: string) => void;
  isAuthor: boolean;
}

/**
 * Scrolls a section to the top of the view (below the sticky header: the section's
 * scroll-margin keeps that room). A section of another step only exists once that step
 * has loaded, so it is looked for again for up to ~3 seconds.
 */
const scrollToSection = (sectionId: string, onFound: () => void, firstDelayMs = 0) => {
  let attempts = 0;
  const tryScroll = () => {
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
      onFound();
      return;
    }
    attempts += 1;
    if (attempts < 30) window.setTimeout(tryScroll, 100);
  };
  window.setTimeout(tryScroll, firstDelayMs);
};

export default function GuideMobileSidebar({
  isOpen,
  onClose,
  post,
  steps,
  activeStepId,
  onStepChange,
  isAuthor,
}: GuideMobileSidebarProps) {
  const [expandedStepIds, setExpandedStepIds] = useState<string[]>([
    activeStepId,
  ]);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);

  // Another step is open, or the drawer opened or closed: keep the step expanded and
  // forget the highlighted section. Done during render, not in an effect, so there is
  // no extra render with the old values.
  const [synced, setSynced] = useState({ stepId: activeStepId, isOpen });
  if (activeStepId !== synced.stepId || isOpen !== synced.isOpen) {
    setSynced({ stepId: activeStepId, isOpen });
    setActiveSectionId(null);
    if (activeStepId !== "overview" && !expandedStepIds.includes(activeStepId)) {
      setExpandedStepIds([...expandedStepIds, activeStepId]);
    }
  }

  // Track: Highlight sections while scrolling
  useEffect(() => {
    if (activeStepId === "overview" || !isOpen) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSectionId(entry.target.id);
          }
        });
      },
      {
        rootMargin: "-20% 0px -70% 0px",
        threshold: 0,
      },
    );

    const currentStep = steps.find((s) => s.id === activeStepId);
    currentStep?.sections.forEach((section) => {
      const el = document.getElementById(section.id);
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [activeStepId, steps, isOpen]);

  const toggleStepExpanded = (stepId: string) => {
    setExpandedStepIds((prev) =>
      prev.includes(stepId)
        ? prev.filter((id) => id !== stepId)
        : [...prev, stepId],
    );
    onStepChange(stepId);
  };

  const handleSectionNavigation = (stepId: string, sectionId: string) => {
    onClose();

    if (activeStepId !== stepId) {
      onStepChange(stepId);
    }
    // Waits for the sheet to finish closing, so the page can scroll again.
    scrollToSection(sectionId, () => setActiveSectionId(sectionId), 300);
  };

  return (
    <Sheet open={isOpen} onOpenChange={onClose}>
      <SheetContent
        side="left"
        className="p-0 w-[85%] max-w-sm bg-card border-r border-border flex flex-col focus:ring-0"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{post.title} Navigation</SheetTitle>
          <SheetDescription>
            Mobile curriculum navigator for {post.title}
          </SheetDescription>
        </SheetHeader>

        {/* 1. HEADER */}
        <div className="p-6 border-b bg-background/50">
          <Link
            href="/posts?category=GUIDE"
            onClick={onClose}
            className="group flex items-center gap-2 text-xs font-bold text-muted-foreground hover:text-primary transition-colors mb-6 w-fit"
          >
            
            Return to guides
         </Link>
         <div className="space-y-1">
            <p className="text-xs font-bold text-primary">Guide</p>
            <h2 className="text-sm font-bold line-clamp-2 text-foreground/90">
              {post.title}
            </h2>
          </div>
        </div>

        {/* 2. CURRICULUM LIST */}
        <div className="flex-1 overflow-y-auto py-4 px-3">
          <nav className="space-y-6">
            {/* INTRODUCTION */}
            <div className="space-y-2">
              <h3 className="px-3 text-xs font-bold text-muted-foreground/40">
                Introduction
              </h3>

              <Link
                href={`/posts/${post.id}`}
                onClick={() => {
                  onStepChange("overview");
                  onClose();
                }}
                className={cn(
                  "group/navlink relative w-full flex items-center gap-3 px-3 py-3 text-left transition-all border ",
                  activeStepId === "overview"
                    ? "bg-primary/10 border-primary/30 text-primary shadow-sm"
                    : "bg-transparent border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <div
                  className={cn(
                    "absolute left-[-3px] h-0 w-1 bg-primary transition-all duration-300 ",
                    activeStepId === "overview"
                      ? "h-6"
                      : "group-hover/navlink:h-4",
                  )}
                />
                <div className="text-xs font-bold">Guide overview & goals</div>
              </Link>
            </div>

            {/* PLOT PROGRESS */}
            <div className="space-y-4">
              <div className="flex flex-col gap-3 px-3">
                <h3 className="text-xs font-bold text-muted-foreground/40">
                  Progress
                </h3>
                {isAuthor && (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="border-dashed w-full h-8 flex items-center justify-center gap-2 font-bold text-xs"
                    onClick={onClose}
                  >
                    <Link href={`/posts/${post.id}/steps/create`}>
                      
                      Add step
                    </Link>
          </Button>
                )}
              </div>

              <div className="space-y-1">
                {steps.length > 0 ? (
                  steps.map((step, index) => {
                    const isActive = activeStepId === step.id;
                    const isExpanded = expandedStepIds.includes(step.id);

                    return (
                      <div key={step.id} className="space-y-1">
                        <Link
                          href={`/posts/${post.id}`}
                          onClick={() => toggleStepExpanded(step.id)}
                          className={cn(
                            "group/navlink relative w-full flex items-center gap-3 px-3 py-3 text-left transition-all border ",
                            isActive
                              ? "bg-card border-primary/40 text-foreground  translate-x-1"
                              : "bg-transparent border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute left-[-3px] h-0 w-1 bg-primary transition-all duration-300 ",
                              isActive ? "h-6" : "group-hover/navlink:h-4",
                            )}
                          />
                          <div
                            className={cn(
                              "h-8 w-8 flex-shrink-0 flex items-center justify-center border  font-bold text-xs",
                              isActive
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-muted/30",
                            )}
                          >
                            {String(index + 1).padStart(2, "0")}
                          </div>
                          <div className="flex-1 min-w-0">
                            <span
                              className={cn(
                                "block text-xs transition-all line-clamp-2",
                                isActive ? "font-bold" : "font-semibold",
                              )}
                            >
                              {step.title}
                            </span>
                          </div>
                          <ChevronDown
                            className={cn(
                              "h-3 w-3 shrink-0 transition-transform duration-300 text-muted-foreground/40",
                              isExpanded && "rotate-180",
                            )}
                          />
                        </Link>

                        {isExpanded && (
                          <div className="ml-7 pl-6 border-l border-dashed border-border/40 py-2 space-y-3 animate-in fade-in slide-in-from-top-1 duration-300">
                            {step.sections && step.sections.length > 0 ? (
                              step.sections.map((section) => {
                                const isSectionActive =
                                  activeSectionId === section.id;
                                return (
                                  <button
                                    key={section.id}
                                    onClick={() =>
                                      handleSectionNavigation(
                                        step.id,
                                        section.id,
                                      )
                                    }
                                    className={cn(
                                      "flex items-center gap-2 transition-all cursor-pointer w-full text-left bg-transparent border-none p-1 ",
                                      isSectionActive
                                        ? "text-primary font-bold bg-primary/5"
                                        : "text-muted-foreground/60 hover:text-primary",
                                    )}
                                  >
                                    {section.hasVideo ? (
                                      <PlayCircle
                                        className={cn(
                                          "h-3 w-3 shrink-0",
                                          isSectionActive && "fill-primary/10",
                                        )}
                                      />
                                    ) : section.hasImage ? (
                                      <ImageIcon className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <FileText className="h-3 w-3 shrink-0" />
                                    )}
                                    <span className="text-xs truncate">
                                      {section.title || "Untitled section"}
                                    </span>
                                  </button>
                                );
                              })
                            ) : (
                              <p className="text-xs font-medium text-muted-foreground/30">
                                No sections added yet
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="py-8 text-center border border-dashed border-border/30 mx-3">
                    <p className="text-xs font-bold text-muted-foreground/40">
                      No steps added yet
                    </p>
                  </div>
                )}
              </div>
            </div>
          </nav>
        </div>

        {/* 3. FOOTER */}
        <div className="p-6 border-t border-border/80 bg-background/50 mt-auto">
          <div className="space-y-3">
            <div className="flex justify-between items-end">
              <span className="text-xs font-bold text-muted-foreground/60">
                Completion
              </span>
              <span className="text-xs font-bold text-primary">
                {steps.length > 0
                  ? Math.round(
                      ((steps.findIndex((s) => s.id === activeStepId) +
                        1) /
                        steps.length) *
                        100,
                    )
                  : 0}
                %
              </span>
            </div>
            <div className="h-2 w-full bg-muted border border-border/40 overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-1000 ease-in-out"
                style={{
                  width: `${
                    steps.length > 0
                      ? ((steps.findIndex((s) => s.id === activeStepId) +
                          1) /
                          steps.length) *
                        100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
