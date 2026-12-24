//src/components/pages/posts/RepliesList.tsx
"use client";

import React from "react";
import { useReplies } from "@/lib/features/comment/commentQueries";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import { getErrorMessage } from "@/lib/api/client";
import CommentItem from "./CommentItem";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

interface RepliesListProps {
  parentId: string;
  post: Pick<PostSummary, "id" | "author">;
  /** Replies the API knows of but that are not loaded yet (for the button text). */
  totalReplies: number;
}

/** The direct replies of one comment, oldest first, 5 at a time. */
export default function RepliesList({ parentId, post, totalReplies }: RepliesListProps) {
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useReplies(post.id, parentId, true);

  const replies = data?.pages.flatMap((page) => page.comments) ?? [];
  const remaining = Math.max(0, totalReplies - replies.length);

  return (
    <div className="mt-3 ml-3 sm:ml-6 space-y-3 border-l border-dashed pl-2 sm:pl-4">
      {isLoading && <Loader2 className="h-5 w-5 animate-spin text-primary" />}

      {isError && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          {getErrorMessage(error, "Couldn't load the replies.")}
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      )}

      {replies.map((reply) => (
        <CommentItem key={reply.id} comment={reply} post={post} />
      ))}

      {hasNextPage && isFetchNextPageError && !isFetchingNextPage && (
        <p className="text-xs font-bold text-destructive/70">Couldn&apos;t load more replies.</p>
      )}

      {hasNextPage && (
        <Button
          variant="link"
          size="sm"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
          className="h-auto p-0 text-xs"
        >
          {isFetchingNextPage && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
          {isFetchingNextPage
            ? "Loading replies..."
            : isFetchNextPageError
              ? "Try again"
              : remaining > 0
                ? `Load ${remaining} more ${remaining === 1 ? "reply" : "replies"}`
                : "Load more replies"}
        </Button>
      )}
    </div>
  );
}
