//src/components/pages/guides/GuideContentStage.tsx
"use client";

import React from "react";
import { formatDistanceToNow } from "date-fns";
import { cn, formatLabel } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { getPostDate, type PostSummary } from "@/lib/features/posts/postQueries";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";

interface GuideContentStageProps {
  post: PostSummary;
  title: string;
  isOverview?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export default function GuideContentStage({
  post,
  title,
  isOverview = false,
  actions,
  children,
}: GuideContentStageProps) {
  const timeAgo = formatDistanceToNow(new Date(getPostDate(post)), {
    addSuffix: true,
  });

  return (
    <div className="mx-auto w-full space-y-8">
      {/* --- HEADER SECTION --- */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-primary">
              {formatLabel(post.category)}
            </span>
            <span aria-hidden className="inline-block w-3" />
            {isOverview ? post.status === "draft"
                ? `Draft started ${timeAgo}`
                : `Published ${timeAgo}` : "Current section"}
          </p>

          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>

        {/* --- TITLE --- */}
        <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
          {title}
        </h1>

        {/* --- AUTHOR FOOTER (Overview only) --- */}
        {isOverview && (
          <div className="flex items-center justify-between py-2 border-t pt-5">
            <AuthorLink
              author={post.author}
              className="flex items-center gap-3 group"
            >
              <AuthorAvatar
                author={post.author}
                className="h-10 w-10 border transition-transform"
                fallbackClassName="font-bold bg-muted text-xs"
              />
              <div>
                <p className="text-sm font-bold group-hover:text-primary transition-colors">
                  {authorName(post.author)}
                </p>
                {post.author && (
                  <p className="text-xs font-semibold text-muted-foreground">
                    @{post.author.username}
                  </p>
                )}
              </div>
            </AuthorLink>
          </div>
        )}
      </header>

      {/* --- CONTENT CONTAINER --- */}
      <div
        className={cn(
          " transition-all duration-500 border  bg-card",
          "p-4 sm:p-6 md:p-10 lg:p-12",
          "min-h-75",
        )}
      >
        <div className="max-w-none">{children}</div>
      </div>

      {/* --- SEGMENT FOOTER --- */}
      {!isOverview && (
        <div className="flex justify-center w-full bg-card h-12 items-center border shadow-sm">
          <p className="text-xs font-bold text-muted-foreground">
            End of segment</p>
        </div>
      )}
    </div>
  );
}
