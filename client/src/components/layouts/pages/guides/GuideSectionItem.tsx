//src/components/pages/guides/GuideSectionItem.tsx
"use client";

import React, { useMemo, useState } from "react";
import {
  getYouTubeEmbedUrl,
  type GuideSection,
} from "@/lib/features/guideSection/guideQueries";
import NextImage from "next/image";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MoreHorizontal, Edit } from "lucide-react";
import TiptapRenderer from "../posts/TiptapRenderer";
import { cn } from "@/lib/utils";

interface GuideSectionItemProps {
  section: GuideSection;
  index: number;
  isAuthor: boolean;
  postId: string;
  stepId: string;
  onDelete: () => void;
}

export function GuideSectionItem({
  section,
  index,
  isAuthor,
  postId,
  stepId,
  onDelete,
}: GuideSectionItemProps) {
  const [imageLoading, setImageLoading] = useState(true);
  const [imageError, setImageError] = useState(false);
  const embedUrl = useMemo(
    () => getYouTubeEmbedUrl(section.videoUrl),
    [section.videoUrl],
  );

  return (
    <div
      id={section.id}
      className="group relative border bg-card p-4 sm:p-6 md:p-8 space-y-6 scroll-mt-28 transition-colors hover:border-primary/40"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-muted-foreground">
            Section {String(index + 1).padStart(2, "0")}
          </div>
          {section.title && (
            <h3 className="text-xl font-bold text-foreground">
              {section.title}
            </h3>
          )}
        </div>

        {isAuthor && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 border opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                aria-label="Section options"
              >
                <MoreHorizontal className="h-4 w-4" />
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
                <Link
                  href={`/posts/${postId}/steps/${stepId}/sections/${section.id}/edit`}
                >
                   Edit section
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={onDelete}
                className="font-bold text-xs text-destructive cursor-pointer"
              >
                 Delete section
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* --- CONTENT AREA --- */}
      <div className="min-w-0 w-full overflow-hidden">
        {" "}
        <TiptapRenderer content={section.content} />
      </div>

      {/* --- MEDIA: IMAGE --- */}
      {section.image && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
             Technical illustration
          </div>
          <div className="relative aspect-video w-full border bg-muted overflow-hidden">
            {imageLoading && (
              <Skeleton className="absolute inset-0 z-10" />
            )}
            {!imageError ? (
              <NextImage
                src={section.image.url}
                alt={section.title || "Section illustration"}
                fill
                className={cn(
                  "object-cover transition-opacity duration-500",
                  imageLoading ? "opacity-0" : "opacity-100",
                )}
                onLoad={() => setImageLoading(false)}
                onError={() => {
                  setImageError(true);
                  setImageLoading(false);
                }}
              />
            ) : (
              <div className="h-full w-full flex items-center justify-center text-xs text-muted-foreground">
                Illustration unavailable
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- MEDIA: VIDEO --- */}
      {embedUrl && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
             Video demonstration
          </div>
          <div className="relative aspect-video w-full border bg-muted">
            <iframe
              src={embedUrl}
              className="absolute top-0 left-0 w-full h-full"
              allowFullScreen
              allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              loading="lazy"
              title={section.title || "Video"}
            />
          </div>
        </div>
      )}
    </div>
  );
}
