//src/components/pages/posts/CommentItem.tsx
"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { formatDistanceToNow, parseISO } from "date-fns";
import { ThumbsUp, ChevronDown, MoreHorizontal, Loader2 } from "lucide-react";

import {
  COMMENT_MAX_DEPTH,
  MENTION_PATTERN,
  useDeleteComment,
  useReplyToComment,
  useSetCommentLike,
  useUpdateComment,
  type Comment,
} from "@/lib/features/comment/commentQueries";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { useAuthAction } from "@/hooks/useAuthAction";
import { canDeleteComment, canEditComment } from "@/lib/utils/postPermissions";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";

import ReportContentDialog from "@/components/shared/ReportContentDialog";
import CommentForm from "./CommentForm";
import RepliesList from "./RepliesList";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn, formatCompactNumber } from "@/lib/utils";

interface CommentItemProps {
  comment: Comment;
  post: Pick<PostSummary, "id" | "author">;
}

/**
 * The comment text with its @mentions coloured. Mentions the API matched to a user
 * link to their profile (under their current username, even after a rename).
 */
const renderText = (comment: Comment) => {
  const usernames = new Map(comment.mentions.map((m) => [m.mentionedAs, m.username]));
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of comment.text.matchAll(MENTION_PATTERN)) {
    const start = match.index ?? 0;
    let name = (match[1] ?? "").toLowerCase();
    // "thanks @john." : the dot ends the sentence (same rule as the API).
    let trailing = "";
    while (name.endsWith(".")) {
      name = name.slice(0, -1);
      trailing += ".";
    }
    const username = usernames.get(name);
    if (!username) continue;
    if (start > last) parts.push(comment.text.slice(last, start));
    const shown = match[0].slice(0, match[0].length - trailing.length);
    parts.push(
      <Link
        key={start}
        href={`/profile/${username}`}
        className="font-semibold text-primary hover:underline"
      >
        {shown}
      </Link>,
    );
    last = start + shown.length;
  }
  if (last < comment.text.length) parts.push(comment.text.slice(last));
  return parts;
};

export default function CommentItem({ comment, post }: CommentItemProps) {
  const { data: me } = useMe();
  const handleAuthAction = useAuthAction();

  const [showReplies, setShowReplies] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reporting, setReporting] = useState(false);

  const updateComment = useUpdateComment(post.id);
  const deleteComment = useDeleteComment(post.id);
  const replyToComment = useReplyToComment(post.id);
  const setLike = useSetCommentLike(post.id);

  const isVisible = comment.state === "visible";
  const canEdit = isVisible && canEditComment(me, comment);
  const canDelete = isVisible && canDeleteComment(me, comment, post.author?.id ?? null);
  // Anyone but the author can report a visible comment (guests are asked to log in).
  const canReport = isVisible && comment.author !== null && comment.author.id !== me?.id;
  const isLiked = comment.viewerLiked ?? false;
  // At the deepest level a reply becomes a sibling, so it starts with "@name ".
  const isDeepest = comment.depth >= COMMENT_MAX_DEPTH;
  const replyPrefill = isDeepest && comment.author ? `@${comment.author.username} ` : "";

  const timeAgo = formatDistanceToNow(parseISO(comment.createdAt), {
    addSuffix: true,
  });

  const text = useMemo(() => renderText(comment), [comment]);

  const handleToggleLike = () => {
    handleAuthAction(() => {
      setLike.mutate(
        { commentId: comment.id, liked: !isLiked },
        { onError: (err) => toast.error(getErrorMessage(err, "Couldn't update your like.")) },
      );
    }, "like");
  };

  const handleUpdate = async (newText: string) => {
    try {
      await updateComment.mutateAsync({ commentId: comment.id, text: newText });
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save your comment."));
      throw err;
    }
    setIsEditing(false);
  };

  const handleDelete = async () => {
    try {
      await deleteComment.mutateAsync(comment);
      toast.success("Comment deleted.");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the comment."));
    }
  };

  const handleReplySubmit = async (replyText: string) => {
    try {
      await replyToComment.mutateAsync({ commentId: comment.id, text: replyText });
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't post your reply."));
      throw err;
    }
    setIsReplying(false);
    // A deepest-level reply lands next to this comment, which is already on screen.
    if (!isDeepest) setShowReplies(true);
  };

  return (
    <div>
      <div className="flex items-start gap-2 sm:gap-3 bg-card border p-2.5 sm:p-3">
        <AuthorLink author={comment.author} className="shrink-0">
          <AuthorAvatar
            author={isVisible ? comment.author : null}
            className="h-7 w-7 sm:h-8 sm:w-8 border hover:opacity-80 transition-opacity"
            fallbackClassName="text-xs font-bold"
          />
        </AuthorLink>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
              {isVisible ? (
                <AuthorLink
                  author={comment.author}
                  className="truncate font-bold text-sm hover:text-primary transition-colors"
                >
                  {authorName(comment.author)}
                </AuthorLink>
              ) : (
                <span className="font-bold text-sm text-muted-foreground">
                  {comment.state === "deleted" ? "Deleted comment" : "Hidden comment"}
                </span>
              )}
              <p className="text-xs text-muted-foreground">
                {timeAgo}
                {isVisible && comment.editedAt && ", edited"}
              </p>
            </div>

            {(canEdit || canDelete || canReport) && !isEditing && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    aria-label="Comment options"
                  >
                    <MoreHorizontal className="h-3 w-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="border">
                  {canEdit && (
                    <DropdownMenuItem
                      onClick={() => setIsEditing(true)}
                      className="font-bold"
                    >
                      Edit
                    </DropdownMenuItem>
                  )}
                  {canDelete && (
                    <DropdownMenuItem
                      onSelect={() => setConfirmDelete(true)}
                      className="text-destructive focus:text-destructive font-bold"
                    >
                      Delete
                    </DropdownMenuItem>
                  )}
                  {canReport && (
                    <DropdownMenuItem
                      onSelect={() => handleAuthAction(() => setReporting(true), "report this")}
                      className="font-bold"
                    >
                      Report
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {isEditing ? (
            <CommentForm
              onSubmit={handleUpdate}
              isLoading={updateComment.isPending}
              initialText={comment.text}
              onCancel={() => setIsEditing(false)}
              submitButtonText="Save"
              compact
              autoFocus
            />
          ) : isVisible ? (
            <p className="text-sm whitespace-pre-line break-words">{text}</p>
          ) : (
            <p className="text-sm italic text-muted-foreground">
              {comment.state === "deleted"
                ? "This comment was deleted."
                : "This comment is hidden."}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground mt-1">
            {isVisible && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleToggleLike}
                aria-pressed={isLiked}
                aria-label={isLiked ? "Unlike comment" : "Like comment"}
                className={cn("h-8 px-2", isLiked && "text-primary")}
              >
                <ThumbsUp
                  className={cn("h-4 w-4 mr-1.5", isLiked && "fill-current")}
                />
                {formatCompactNumber(comment.likesCount)}
              </Button>
            )}

            {isVisible && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleAuthAction(() => setIsReplying(!isReplying), "comment")}
                className="h-8 px-2"
              >
                {isReplying ? "Cancel" : "Reply"}
              </Button>
            )}

            {comment.repliesCount > 0 && (
              <Button
                variant="link"
                size="sm"
                onClick={() => setShowReplies(!showReplies)}
                className="h-8 px-2 text-xs text-primary"
              >
                <ChevronDown
                  className={cn(
                    "h-3 w-3 mr-1 transition-transform",
                    showReplies && "rotate-180",
                  )}
                />
                {showReplies
                  ? "Hide replies"
                  : `View ${comment.repliesCount} ${comment.repliesCount === 1 ? "reply" : "replies"}`}
              </Button>
            )}
          </div>

          {isReplying && (
            <div className="mt-2">
              <CommentForm
                onSubmit={handleReplySubmit}
                isLoading={replyToComment.isPending}
                initialText={replyPrefill}
                placeholder={`Replying to ${authorName(comment.author)}...`}
                onCancel={() => setIsReplying(false)}
                submitButtonText="Reply"
                compact
                autoFocus
              />
            </div>
          )}
        </div>
      </div>

      {showReplies && comment.repliesCount > 0 && (
        <RepliesList parentId={comment.id} post={post} totalReplies={comment.repliesCount} />
      )}

      {canReport && (
        <ReportContentDialog
          target={{ type: "comment", id: comment.id, postId: post.id }}
          open={reporting}
          onOpenChange={setReporting}
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="border">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete comment?</AlertDialogTitle>
            <AlertDialogDescription>
              {comment.repliesCount > 0
                ? "Its replies stay, under a \"deleted comment\" note. This can't be undone."
                : "This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="font-bold">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive hover:bg-destructive/90 font-bold text-foreground"
              disabled={deleteComment.isPending}
            >
              {deleteComment.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
