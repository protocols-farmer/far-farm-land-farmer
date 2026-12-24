//src/components/pages/posts/PostCard.tsx
"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

import { useAuthAction } from "@/hooks/useAuthAction";
import {
  useSetPostLike,
  useSetPostSave,
  useSharePost,
  getPostDate,
  type PostCategory,
  type PostSummary,
} from "@/lib/features/posts/postQueries";
import { getErrorMessage } from "@/lib/api/client";
import { getAbsoluteUrl, getTagHref } from "@/lib/utils/url";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";

import { Card, CardContent, CardFooter, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { Heart, Bookmark, Share2, Copy, Check, Eye, MessageSquare } from "lucide-react";

import { cn, formatLabel } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { formatCompactNumber } from "@/lib/utils";
import {
  CornerFlourish,
  FlourishOrnate,
  SideFlourish,
} from "@/components/shared/flourishes";

const FALLBACK_POST_IMAGE = "/images/background.webp";

interface PostCardProps {
  post: PostSummary;
}

const TagsDisplay = ({ tags }: { tags: string[] }) => {
  if (!tags || tags.length === 0) return null;
  const maxTagsToShow = 2;
  const remainingTags = tags.length - maxTagsToShow;
  const tagsToShow = tags.slice(0, maxTagsToShow);

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1">
      {tagsToShow.map((tag) => (
        <Link key={tag} href={getTagHref(tag)}>
          <Badge
            variant="outline"
            className="text-xs px-1.5 py-0 h-4 border-dashed border-primary/40 text-primary bg-transparent hover:bg-primary/10"
          >
            {tag}
          </Badge>
        </Link>
      ))}
      {tags.length > maxTagsToShow && (
        <Badge
          variant="outline"
          className="text-xs px-1.5 py-0 h-4 border-dashed border-muted-foreground/40 text-muted-foreground bg-transparent"
        >
          +{remainingTags}
        </Badge>
      )}
    </div>
  );
};

const getPostAction = (post: PostSummary) => {
  return { href: `/posts/${post.id}` };
};

const getSmartActionText = (category: PostCategory): string => {
  const actionTextMap: Record<PostCategory, string> = {
    ARTICLE: "Read article",
    BLOG: "Read blog",
    PROJECT: "Explore project",
    SHOWCASE: "View showcase",
    GUIDE: "Start guide",
    RESOURCE: "Get resource",
    DISCUSSION: "Join discussion",
  };
  return actionTextMap[category] || "View post";
};

export default function PostCard({ post }: PostCardProps) {
  const router = useRouter();
  const handleAuthAction = useAuthAction();

  const [showShareDialog, setShowShareDialog] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const setLike = useSetPostLike();
  const setSave = useSetPostSave();
  const sharePost = useSharePost();

  const isLiked = post.viewer?.liked ?? false;
  const isSaved = post.viewer?.saved ?? false;

  // The screen changes at once (optimistic); a refusal rolls it back.
  const handleToggleSave = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleAuthAction(() => {
      setSave.mutate(
        { postId: post.id, saved: !isSaved },
        { onError: (error) => toast.error(getErrorMessage(error, "Couldn't update your saved posts.")) },
      );
    }, "save");
  };

  const handleToggleLike = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleAuthAction(() => {
      setLike.mutate(
        { postId: post.id, liked: !isLiked },
        { onError: (error) => toast.error(getErrorMessage(error, "Couldn't update your like.")) },
      );
    }, "like");
  };

  const handleOpenShareDialog = (e: React.MouseEvent) => {
    e.stopPropagation();
    setLinkCopied(false);
    setShowShareDialog(true);
  };

  const postUrl = getAbsoluteUrl(getPostAction(post).href);

  const handleShareAndCopy = async () => {
    try {
      await navigator.clipboard.writeText(postUrl);
    } catch {
      toast.error("Could not copy the link.");
      return;
    }
    setLinkCopied(true);
    sharePost.mutate({ postId: post.id, platform: "LINK_COPIED" });
    setTimeout(() => setShowShareDialog(false), 1500);
  };

  const isDraft = post.status === "draft";
  const timeAgo = formatDistanceToNow(new Date(getPostDate(post)), {
    addSuffix: true,
  });
  const { href } = getPostAction(post);
  const smartActionText = getSmartActionText(post.category);

  return (
    <TooltipProvider delayDuration={200}>
      <Card className="relative flex flex-col h-full group overflow-visible border border-border/80 bg-card hover:border-primary/60 transition-colors duration-300 shadow-sm">
        <CornerFlourish className="-top-1.5 -left-1.5 rotate-0" />
        <CornerFlourish className="-top-1.5 -right-1.5 rotate-90" />
        <CornerFlourish className="-bottom-1.5 -left-1.5 -rotate-90" />
        <CornerFlourish className="-bottom-1.5 -right-1.5 rotate-180" />

        <FlourishOrnate className="-top-2 -left-2 -rotate-90" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180" />

        <SideFlourish className="-top-2 left-1/2 -translate-x-1/2 bg-card px-2" />
        <SideFlourish className="-bottom-2 left-1/2 -translate-x-1/2 rotate-180 bg-card px-2" />
        <SideFlourish className="-left-3.5 top-1/2 -translate-y-1/2 -rotate-90 bg-card px-2" />
        <SideFlourish className="-right-3.5 top-1/2 -translate-y-1/2 rotate-90 bg-card px-2" />

        <Link
          href={href}
          className="relative block aspect-video w-full overflow-hidden bg-secondary border-b border-border/80"
        >
          <Image
            src={post.images?.[0]?.url || FALLBACK_POST_IMAGE}
            alt={post.title}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            className="object-cover"
          />
          {isDraft && (
            <Badge className="absolute left-2 top-2 border bg-background text-foreground">
              Draft
            </Badge>
          )}

        </Link>

        {isDraft ? (
          <div className="px-3 py-2 border-b border-dashed border-border/60 bg-muted/20 text-xs text-muted-foreground">
            Only you can see this draft. Publish it to open likes, saves and comments.
          </div>
        ) : (
        <div className="flex items-center justify-between px-2 py-1 border-b border-dashed border-border/60 bg-muted/20">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                "h-7 px-2 gap-1.5 hover:bg-transparent hover:text-destructive",
                isLiked && "text-destructive",
              )}
              onClick={handleToggleLike}
              aria-pressed={isLiked}
              aria-label={isLiked ? "Unlike" : "Like"}
            >
              <Heart
                className={cn(
                  "h-3 w-3 transition-all",
                  isLiked && "fill-current scale-110",
                )}
              />
              <span className="text-xs font-bold">
                {formatCompactNumber(post.counts.likes)}
              </span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                "h-7 px-2 gap-1.5 hover:bg-transparent hover:text-primary",
                isSaved && "text-primary",
              )}
              onClick={handleToggleSave}
              aria-pressed={isSaved}
              aria-label={isSaved ? "Remove from saved" : "Save"}
            >
              <Bookmark
                className={cn(
                  "h-3 w-3 transition-all",
                  isSaved && "fill-current scale-110",
                )}
              />
              <span className="text-xs font-bold">
                {formatCompactNumber(post.counts.saves)}
              </span>
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 gap-1.5 hover:bg-transparent hover:text-primary"
            onClick={handleOpenShareDialog}
            aria-label="Share"
          >
            <Share2 className="h-3 w-3" />
            <span className="text-xs font-bold">
              {formatCompactNumber(post.counts.shares)}
            </span>
          </Button>
        </div>
        )}

        <CardContent className="p-4 flex flex-col grow space-y-2">
          <p className="text-sm font-medium leading-none text-primary">
            {formatLabel(post.category)}
          </p>
          <CardTitle className="text-lg leading-snug font-semibold line-clamp-1">
            <Link
              href={href}
              className="hover:text-primary transition-colors"
              title={post.title}
            >
              {post.title}
            </Link>
          </CardTitle>

          <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
            {post.description}
          </p>

          <TagsDisplay tags={post.tags} />

          <div className="flex items-end justify-between mt-auto pt-3 border-t border-dashed border-border/40">
            <AuthorLink
              author={post.author}
              className="flex items-center gap-2 group/author min-w-0"
            >
              <AuthorAvatar
                author={post.author}
                className="w-7 h-7 shrink-0 border border-border group-hover/author:border-primary transition-colors"
                imageClassName="object-cover transition-all"
                fallbackClassName="text-xs bg-card border border-border font-bold text-foreground"
              />
              <div className="min-w-0">
                <span className="text-xs font-bold block truncate group-hover/author:text-primary transition-colors">
                  {authorName(post.author)}
                </span>
                <span className="text-xs text-muted-foreground block">
                  {isDraft ? `Draft started ${timeAgo}` : timeAgo}
                </span>
              </div>
            </AuthorLink>

            <div className="flex items-center text-muted-foreground text-xs gap-3 shrink-0">
              <span className="flex items-center gap-1" title="Views">
                <Eye className="h-3 w-3" />
                {formatCompactNumber(post.counts.views)}
              </span>
              <span className="flex items-center gap-1" title="Comments">
                <MessageSquare className="h-3 w-3" />
                {formatCompactNumber(post.counts.comments)}
              </span>
            </div>
          </div>
        </CardContent>

        <CardFooter className="p-3 pt-0">
          <Button
            variant="outline"
            className="cursor-pointer w-full h-9 border transition-colors"
            onClick={() => router.push(href)}
          >
            {smartActionText}
          </Button>
        </CardFooter>
      </Card>

      <Dialog open={showShareDialog} onOpenChange={setShowShareDialog}>
        <DialogContent className="sm:max-w-md border border-border bg-card">
          <CornerFlourish className="-top-1.5 -left-1.5 rotate-0" />
          <CornerFlourish className="-top-1.5 -right-1.5 rotate-90" />
          <CornerFlourish className="-bottom-1.5 -left-1.5 -rotate-90" />
          <CornerFlourish className="-bottom-1.5 -right-1.5 rotate-180" />

          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
               Share post
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Copy the link below to share this post.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center space-x-2 mt-4">
            <Input
              value={postUrl}
              readOnly
              aria-label="Post link"
              className="flex-1 h-10 text-xs border-dashed focus-visible:ring-primary/50"
            />
            <Button
              size="sm"
              className="px-4 h-10 font-bold text-xs"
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
                type="button"
                variant="outline"
                size="sm"
                className="font-bold text-xs border-dashed"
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
