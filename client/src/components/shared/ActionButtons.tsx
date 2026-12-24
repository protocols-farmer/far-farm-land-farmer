//src/components/shared/ActionButtons.tsx
"use client";

import React, { useState } from "react";
import toast from "react-hot-toast";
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
import { Heart, Bookmark, Share2, Check, Copy, Flag } from "lucide-react";
import { useMe } from "@/lib/features/auth/authQueries";
import ReportContentDialog from "./ReportContentDialog";

import { cn, formatCompactNumber } from "@/lib/utils";
import { CornerFlourish, FlourishOrnate, SideFlourish } from "./flourishes";

export default function ActionButtons({ post }: { post: PostSummary }) {
  const handleAuthAction = useAuthAction();
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [reporting, setReporting] = useState(false);
  const { data: me } = useMe();
  // Anyone but the author can report a published post (guests are asked to log in).
  const canReport = post.status === "published" && post.author !== null && post.author.id !== me?.id;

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
      setShowShareDialog(false);
      setLinkCopied(false);
    }, 1500);
  };

  return (
    <TooltipProvider delayDuration={200}>
      <div className="grid grid-cols-3 w-full items-center justify-around border border-border/80 bg-muted/20 p-1 gap-1">
        {/* LIKE */}
        <Button
          variant="ghost"
          size="lg"
          aria-pressed={isLiked}
          aria-label={isLiked ? "Unlike" : "Like"}
          className={cn(
            "h-12 gap-3 hover:bg-transparent hover:text-destructive w-full transition-all duration-300",
            isLiked && "text-destructive bg-destructive/5",
          )}
          onClick={handleToggleLike}
        >
          <Heart
            className={cn(
              "h-5 w-5 transition-all",
              isLiked && "fill-current scale-110",
            )}
          />
          <span className="text-xs font-bold">
            {formatCompactNumber(post.counts.likes)}
          </span>
        </Button>

        {/* SAVE */}
        <Button
          variant="ghost"
          size="lg"
          aria-pressed={isSaved}
          aria-label={isSaved ? "Remove from saved" : "Save"}
          className={cn(
            "h-12 gap-3 hover:bg-transparent hover:text-primary w-full transition-all duration-300",
            isSaved && "text-primary bg-primary/5",
          )}
          onClick={handleToggleSave}
        >
          <Bookmark
            className={cn(
              "h-5 w-5 transition-all",
              isSaved && "fill-current scale-110",
            )}
          />
          <span className="text-xs font-bold">
            {formatCompactNumber(post.counts.saves)}
          </span>
        </Button>

        {/* SHARE: guests can share too. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="lg"
              aria-label="Share"
              className="h-12 gap-3 hover:bg-transparent hover:text-primary w-full transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                setLinkCopied(false);
                setShowShareDialog(true);
              }}
            >
              <Share2 className="h-5 w-5" />
              <span className="text-xs font-bold">
                {formatCompactNumber(post.counts.shares)}
              </span>
            </Button>
          </TooltipTrigger>
          <TooltipContent className="border-dashed">Share link</TooltipContent>
        </Tooltip>
      </div>

      {canReport && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-destructive"
            onClick={() => handleAuthAction(() => setReporting(true), "report this")}
          >
            <Flag className="h-3.5 w-3.5" />
            Report
          </Button>
          <ReportContentDialog target={{ type: "post", id: post.id }} open={reporting} onOpenChange={setReporting} />
        </div>
      )}

      {/* SHARE DIALOG */}
      <Dialog open={showShareDialog} onOpenChange={setShowShareDialog}>
        <DialogContent className="sm:max-w-md border border-border bg-card">
          <CornerFlourish className="-top-1 -left-1 rotate-0 z-20" />
          <CornerFlourish className="-top-1 -right-1 rotate-90 z-20" />
          <CornerFlourish className="-bottom-1 -left-1 -rotate-90 z-20" />
          <CornerFlourish className="-bottom-1 -right-1 rotate-180 z-20" />

          <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
          <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
          <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
          <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />

          <SideFlourish className="-top-2 left-1/2 -translate-x-1/2 bg-card px-2 z-20" />
          <SideFlourish className="-bottom-2 left-1/2 -translate-x-1/2 rotate-180 bg-card px-2 z-20" />
          <SideFlourish className="-left-[14px] top-1/2 -translate-y-1/2 -rotate-90 bg-card px-2 z-20" />
          <SideFlourish className="-right-[14px] top-1/2 -translate-y-1/2 rotate-90 bg-card px-2 z-20" />

          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-bold text-xl">
              Share post
            </DialogTitle>
            <DialogDescription>
              Copy the link below to share the post.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-2 mt-4">
            <Input
              value={postUrl}
              readOnly
              aria-label="Post link"
              className="flex-1 h-10 text-xs border-dashed focus-visible:ring-primary/50"
            />
            <Button
              size="sm"
              className="px-4 h-10 font-bold"
              onClick={handleShareAndCopy}
            >
              {linkCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-1.5" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy
                </>
              )}
            </Button>
          </div>

          <DialogFooter className="sm:justify-start mt-2">
            <DialogClose asChild>
              <Button
                variant="outline"
                size="sm"
                className="font-bold border-dashed"
              >
                Close
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
