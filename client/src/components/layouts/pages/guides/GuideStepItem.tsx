//src/components/pages/guides/GuideStepItem.tsx
"use client";

import React from "react";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import type { GuideStep } from "@/lib/features/guideSection/guideQueries";
import { GuideSectionItem } from "./GuideSectionItem";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import TiptapRenderer from "../posts/TiptapRenderer";

interface GuideStepItemProps {
  step: GuideStep;
  index: number;
  isAuthor: boolean;
  postId: string;
  onDeleteStep: () => void;
  onDeleteSection: (sectionId: string) => void;
}

export default function GuideStepItem({
  step,
  index,
  isAuthor,
  postId,
  onDeleteStep,
  onDeleteSection,
}: GuideStepItemProps) {
  return (
    <div className="space-y-12 animate-in fade-in duration-700">
      {/* --- STEP HEADER --- */}
      <div className="relative">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-primary">
              <span className="flex h-6 w-6 items-center justify-center border border-primary">
                {String(index + 1).padStart(2, "0")}
              </span>
              Step
            </div>
            <h2 className="break-words text-xl font-semibold text-foreground">
              {step.title}
            </h2>
          </div>

          {isAuthor && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 border hover:bg-muted"
                >
                  <Settings2 className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="border"
              >
                <DropdownMenuItem
                  asChild
                  className="font-bold text-xs cursor-pointer"
                >
                  <Link href={`/posts/${postId}/steps/${step.id}/edit`}>
                     Edit step
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onDeleteStep}
                  className="font-bold text-xs text-destructive cursor-pointer"
                >
                   Delete step
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* --- STEP INTRODUCTION: a lead paragraph (sections below are boxed) --- */}
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-primary">In this step</p>
          <div className="text-foreground/90 [&_.prose]:text-base md:[&_.prose]:text-lg [&_.prose_p]:leading-relaxed">
            <TiptapRenderer content={step.description} />
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4 py-2">
        <div className="h-px flex-1 bg-border/40" />
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
          {step.sections.length === 1 ? "1 section" : `${step.sections.length} sections`}
        </span>
        <div className="h-px flex-1 bg-border/40" />
      </div>

      {/* --- SECTIONS LIST --- */}
      <div className="space-y-12">
        {step.sections.length > 0 ? (
          <div className="space-y-12">
            {step.sections.map((section, sIndex) => (
              <GuideSectionItem
                key={section.id}
                section={section}
                index={sIndex}
                isAuthor={isAuthor}
                postId={postId}
                stepId={step.id}
                onDelete={() => onDeleteSection(section.id)}
              />
            ))}
          </div>
        ) : (
          <div className="py-16 flex flex-col items-center justify-center border border-dashed border-border/30 bg-muted/10">
            <p className="text-sm font-medium text-muted-foreground">
              No sections have been added to this step yet.
            </p>
          </div>
        )}

        {isAuthor && (
          <div className="flex justify-center pt-6">
            <Button
              asChild
              variant="outline"
              className="border h-11 px-8 font-bold hover:bg-primary/5 transition-colors"
            >
              <Link href={`/posts/${postId}/steps/${step.id}/sections/create`}>
                
                Add section
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
