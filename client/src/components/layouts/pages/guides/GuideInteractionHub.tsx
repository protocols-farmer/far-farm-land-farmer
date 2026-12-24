//src/components/pages/guides/GuideInteractionHub.tsx
"use client";

import React, { useState } from "react";
import toast from "react-hot-toast";
import { Heart, Bookmark, Share2, Copy, Check } from "lucide-react";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import { useAuthAction } from "@/hooks/useAuthAction";
import {
  useSetPostLike,
  useSetPostSave,
  useSharePost,
} from "@/lib/features/posts/postQueries";
import { getErrorMessage } from "@/lib/api/client";
import { getAbsoluteUrl, getPostHref } from "@/lib/utils/url";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, formatCompactNumber } from "@/lib/utils";
import { CornerFlourish } from "@/components/shared/flourishes";

interface GuideInteractionHubProps {
  post: PostSummary;
}

export default function GuideInteractionHub({
  post,
}: GuideInteractionHubProps) {
  const handleAuthAction = useAuthAction();
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const setLike = useSetPostLike();
  const setSave = useSetPostSave();
  const sharePost = useSharePost();

  const isLiked = post.viewer?.liked ?? false;
  const isSaved = post.viewer?.saved ?? false;
  const postUrl = getAbsoluteUrl(getPostHref(post.id));

  // The screen changes at once (optimistic); a refusal rolls it back.
  const handleToggleLike = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleAuthAction(() => {
      setLike.mutate(
        { postId: post.id, liked: !isLiked },
        { onError: (error) => toast.error(getErrorMessage(error, "Couldn't update your like.")) },
      );
    }, "like");
  };

  const handleToggleSave = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleAuthAction(() => {
      setSave.mutate(
        { postId: post.id, saved: !isSaved },
        { onError: (error) => toast.error(getErrorMessage(error, "Couldn't update your saved posts.")) },
      );
    }, "save");
  };

  const handleShareAndCopy = async () => {
    try {
      await navigator.clipboard.writeText(postUrl);
    } catch {
      toast.error("Could not copy the link.");
      return;
    }
    setLinkCopied(true);
    sharePost.mutate({ postId: post.id, platform: "LINK_COPIED" });
    setTimeout(() => {
      setLinkCopied(false);
      setShowShareDialog(false);
    }, 1500);
  };

  return (
    <TooltipProvider delayDuration={200}>
      <div className="bg-card p-3 flex flex-wrap items-center justify-between gap-3 border">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3 text-xs font-bold text-muted-foreground">
            <span>{formatCompactNumber(post.counts.views)} Views</span>
          </div>
          <div className="flex items-center gap-3 text-xs font-bold text-muted-foreground">
            <span>{formatCompactNumber(post.counts.comments)} Comments</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-9 w-9 border transition-all",
                  isLiked
                    ? "border-destructive/20 bg-destructive/5 text-destructive"
                    : "border-transparent text-muted-foreground hover:border-border hover:bg-muted",
                )}
                onClick={handleToggleLike}
                aria-pressed={isLiked}
                aria-label={isLiked ? "Unlike" : "Like"}
              >
                <Heart className={cn("h-4 w-4", isLiked && "fill-current")} />
                <span className="sr-only">{post.counts.likes} likes</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs font-bold">
              {formatCompactNumber(post.counts.likes)} likes</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-9 w-9 border transition-all",
                  isSaved
                    ? "border-primary/20 bg-primary/5 text-primary"
                    : "border-transparent text-muted-foreground hover:border-border hover:bg-muted",
                )}
                onClick={handleToggleSave}
                aria-pressed={isSaved}
                aria-label={isSaved ? "Remove from saved" : "Save"}
              >
                <Bookmark className={cn("h-4 w-4", isSaved && "fill-current")} />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs font-bold">
              {formatCompactNumber(post.counts.saves)} saves
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9 border border-transparent text-muted-foreground hover:border-border hover:bg-muted transition-all"
                onClick={(e) => {
                  e.stopPropagation();
                  setLinkCopied(false);
                  setShowShareDialog(true);
                }}
              >
                <Share2 className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs font-bold">
              Share</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* SHARE DIALOG (Specialized for Guides) */}
      <Dialog open={showShareDialog} onOpenChange={setShowShareDialog}>
        <DialogContent className="sm:max-w-md border border-border bg-card p-8">
          <CornerFlourish className="-top-1.5 -left-1.5 rotate-0" />
          <CornerFlourish className="-top-1.5 -right-1.5 rotate-90" />
          <CornerFlourish className="-bottom-1.5 -left-1.5 -rotate-90" />
          <CornerFlourish className="-bottom-1.5 -right-1.5 rotate-180" />

          <DialogHeader className="space-y-3">
            <DialogTitle className="font-bold text-3xl">
              Share guide
   </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Copy the link below to share this guide.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center space-x-2 mt-6">
            <Input
              value={postUrl}
              aria-label="Guide link"
              readOnly
              className="flex-1 h-11 text-xs border-dashed border bg-muted/30 focus-visible:ring-primary/40"
            />
            <Button
              className="px-6 h-11 font-bold text-xs"
              onClick={handleShareAndCopy}
            >
              {linkCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-2" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 mr-2" /> Copy
                </>
              )}
            </Button>
          </div>

          <DialogFooter className="sm:justify-start mt-4">
            <DialogClose asChild>
              <Button
                variant="outline"
                className="text-xs font-bold"
              >
                Close dialog
    </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
