// src/components/shared/PostDraftBanner.tsx
//
// Shown at the top of a post page while the post is a draft. Only the author ever
// sees a draft (the API hides it from everyone else), so this always speaks to them:
// what a draft is, and a Publish button (confirmed first, publishing is permanent).
"use client";

import React from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Loader2, PenLine, Send } from "lucide-react";
import { usePublishPost, type PostSummary } from "@/lib/features/posts/postQueries";
import { getErrorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

interface PostDraftBannerProps {
  post: Pick<PostSummary, "id" | "status" | "category">;
  className?: string;
}

export default function PostDraftBanner({ post, className }: PostDraftBannerProps) {
  const publishPost = usePublishPost();

  if (post.status !== "draft") return null;

  const isGuide = post.category === "GUIDE";
  const isProject = post.category === "PROJECT";

  const handlePublish = async () => {
    try {
      await publishPost.mutateAsync(post.id);
      toast.success("Published. Your post is now public.");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't publish the post. Please try again."));
    }
  };

  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-4 border border-dashed border-primary bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div>
        <div className="space-y-1">
          <p className="font-bold">Draft: only you can see this post</p>
          <p className="text-sm text-muted-foreground">
            {isGuide
              ? "Add and polish your steps and sections in private. "
              : isProject
                ? "Fill in the journey in private. "
                : ""}
            Likes, saves, shares and comments start once it is published.
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap gap-2">
        <Button asChild variant="outline" size="sm" className="border font-bold">
          <Link href={`/posts/${post.id}/update`}>
            <PenLine className="mr-1.5 h-4 w-4" />
            Edit
          </Link>
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" disabled={publishPost.isPending} className="font-bold">
              {publishPost.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-4 w-4" />
              )}
              Publish
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="border">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-2xl font-bold">Publish this post?</AlertDialogTitle>
              <AlertDialogDescription className="font-medium">
                Everyone will be able to read, like, save, share and comment on it. A published
                post can&apos;t go back to being a draft (you can still edit or delete it).
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="cursor-pointer border font-bold">Not yet</AlertDialogCancel>
              <AlertDialogAction onClick={handlePublish} className="cursor-pointer font-bold">
                Publish now
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
