//src/components/pages/posts/CommentSection.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";
import {
  useComments,
  useCreateComment,
  type CommentSort,
} from "@/lib/features/comment/commentQueries";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import CommentItem from "./CommentItem";
import CommentForm from "./CommentForm";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const sortOptions: { value: CommentSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "top", label: "Most liked" },
];

interface CommentSectionProps {
  post: Pick<PostSummary, "id" | "author">;
}

const CommentSection: React.FC<CommentSectionProps> = ({ post }) => {
  const { data: me } = useMe();
  const [sort, setSort] = useState<CommentSort>("newest");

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
  } = useComments(post.id, sort);

  const createComment = useCreateComment(post.id);

  const handleCreateComment = async (text: string) => {
    try {
      await createComment.mutateAsync(text);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't post your comment."));
      throw err;
    }
  };

  const comments = data?.pages.flatMap((page) => page.comments) ?? [];

  return (
    <section aria-label="Comments" className="w-full flex flex-col gap-6">
      <div className="bg-card border p-3">
        {me ? (
          <CommentForm
            onSubmit={handleCreateComment}
            isLoading={createComment.isPending}
          />
        ) : (
          <Card className="text-center border">
            <CardContent className="p-6">
              <p className="text-muted-foreground">
                Please{" "}
                <Link
                  href="/login"
                  className="text-primary font-medium underline"
                >
                  log in
                </Link>{" "}
                to post a comment.
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="flex items-center justify-end">
        <Select
          value={sort}
          onValueChange={(value) => {
            const next = sortOptions.find((option) => option.value === value);
            if (next) setSort(next.value);
          }}
        >
          <SelectTrigger className="h-9 w-40 text-xs font-bold" aria-label="Sort comments">
            <SelectValue placeholder="Sort" />
          </SelectTrigger>
          <SelectContent>
            {sortOptions.map((option) => (
              <SelectItem key={option.value} value={option.value} className="text-xs font-medium">
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex gap-3 border bg-card p-3">
              <Skeleton className="h-8 w-8 shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3 w-1/4" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            </div>
          ))}
        </div>
      ) : isError ? (
        <Alert variant="destructive" className="border">
          <AlertTitle>Couldn&apos;t load the comments</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            {getErrorMessage(error)}
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="space-y-4">
          {comments.length > 0 ? (
            comments.map((comment) => (
              <CommentItem key={comment.id} comment={comment} post={post} />
            ))
          ) : (
            <p className="text-center text-muted-foreground">
              Be the first to share your thoughts!
            </p>
          )}

          {hasNextPage && (
            <div className="flex flex-col items-center gap-2 pt-2">
              {isFetchNextPageError && !isFetchingNextPage && (
                <p className="text-xs font-bold text-destructive/70">
                  Couldn&apos;t load more comments.
                </p>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="font-bold text-xs"
              >
                {isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isFetchingNextPage
                  ? "Loading comments..."
                  : isFetchNextPageError
                    ? "Try again"
                    : "Load more comments"}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default CommentSection;
