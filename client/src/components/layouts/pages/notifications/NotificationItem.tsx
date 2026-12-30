//src/components/layouts/pages/notifications/NotificationItem.tsx
"use client";

import React from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Bell, CheckCircle2, GraduationCap, ShieldAlert, X } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import {
  useDeleteNotification,
  useMarkAsRead,
  type Notification,
} from "@/lib/features/notifications/notificationsQueries";
import { cn } from "@/lib/utils";

interface NotificationItemProps {
  notification: Notification;
}

/** "Jonas", "Jonas and Mei", "Jonas and 4 others". */
const actorNames = (notification: Notification) => {
  const first = notification.actors[0];
  const firstName = first?.displayName || first?.username || "Someone";
  const others = notification.actorCount - 1;
  if (others <= 0) return firstName;
  const second = notification.actors[1];
  if (others === 1 && second) return `${firstName} and ${second.displayName || second.username}`;
  return `${firstName} and ${others} others`;
};

const quoted = (title: string | undefined) => (title ? ` "${title}"` : "");

const describe = (n: Notification): { text: string; link: string } => {
  const postLink = n.post ? `/posts/${n.post.id}` : "/notifications";
  switch (n.type) {
    case "NEW_FOLLOWER":
      return {
        text: "started following you",
        link: n.actors[0] ? `/profile/${n.actors[0].username}` : "/notifications",
      };
    case "POST_LIKE":
      return { text: `liked your post${quoted(n.post?.title)}`, link: postLink };
    case "POST_SAVE":
      return { text: `saved your post${quoted(n.post?.title)}`, link: postLink };
    case "POST_COMMENT":
      return { text: `commented on your post${quoted(n.post?.title)}`, link: postLink };
    case "COMMENT_REPLY":
      return { text: `replied to your comment on${quoted(n.post?.title) || " a post"}`, link: postLink };
    case "COMMENT_MENTION":
      return { text: `mentioned you in a comment on${quoted(n.post?.title) || " a post"}`, link: postLink };
    case "COMMENT_LIKE":
      return { text: `liked your comment on${quoted(n.post?.title) || " a post"}`, link: postLink };
    default:
      return { text: n.title ?? "", link: n.link ?? "/notifications" };
  }
};

const isNotice = (n: Notification) => n.title !== null;

export default function NotificationItem({ notification }: NotificationItemProps) {
  const { mutate: markAsRead } = useMarkAsRead();
  const { mutate: deleteNotification, isPending: isDeleting } = useDeleteNotification();

  const handleItemClick = () => {
    if (!notification.read) {
      markAsRead(notification.id);
    }
  };

  const content = describe(notification);
  const notice = isNotice(notification);
  const firstActor = notification.actors[0];
  const goodNews =
    notification.type === "CONTENT_RESTORED" ||
    notification.type === "OPPORTUNITY_APPROVED" ||
    notification.type === "ISSUE_REPORT_HANDLED" ||
    notification.type === "LEARN_CLASS_REQUEST_APPROVED" ||
    notification.type === "LEARN_CLASS_MEMBER_UNBANNED" ||
    notification.type === "LEARN_HOMEWORK_GRADED" ||
    notification.type === "LEARN_HOMEWORK_APPEAL_RESOLVED";
  const classNotice =
    notification.type === "LEARN_CLASS_INVITE" ||
    notification.type === "LEARN_CLASS_JOIN_REQUEST" ||
    notification.type === "LEARN_CLASS_MEMBER_JOINED" ||
    notification.type === "LEARN_CLASS_INVITE_DECLINED" ||
    notification.type === "LEARN_CLASS_MEMBER_LEFT" ||
    notification.type === "LEARN_HOMEWORK_PUBLISHED" ||
    notification.type === "LEARN_HOMEWORK_APPEALED";

  return (
    <div
      data-testid="notification-item"
      className={cn(
        "group relative flex items-start gap-4 border p-4 transition-colors hover:bg-muted/50",
        notification.read ? "bg-card" : "border-primary/30 bg-primary/5",
      )}
    >
      <Link href={content.link} onClick={handleItemClick} className="flex min-w-0 flex-1 items-start gap-4">
        {notice ? (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border bg-muted">
            {goodNews ? (
              <CheckCircle2 className="h-5 w-5 text-primary" />
            ) : classNotice ? (
              <GraduationCap className="h-5 w-5 text-primary" />
            ) : notification.type === "CONTENT_REMOVED" ||
              notification.type === "OPPORTUNITY_REJECTED" ||
              notification.type === "LEARN_CLASS_REQUEST_DECLINED" ||
              notification.type === "LEARN_CLASS_MEMBER_KICKED" ||
              notification.type === "LEARN_CLASS_MEMBER_BANNED" ? (
              <ShieldAlert className="h-5 w-5 text-destructive" />
            ) : (
              <Bell className="h-5 w-5" />
            )}
          </div>
        ) : (
          <div className="relative shrink-0">
            <Avatar className="h-10 w-10 border">
              <AvatarImage src={firstActor?.avatarUrl || ""} />
              <AvatarFallback>{(firstActor?.displayName || firstActor?.username || "?").charAt(0)}</AvatarFallback>
            </Avatar>
            {notification.actorCount > 1 && (
              <span className="absolute -bottom-1 -right-1 border bg-background px-1 text-[10px] font-bold">
                +{notification.actorCount - 1}
              </span>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1">
          {notice ? (
            <p className="text-sm font-medium leading-snug text-foreground">{content.text}</p>
          ) : (
            <p className="text-sm leading-snug">
              <span className="font-bold text-foreground">{actorNames(notification)}</span>{" "}
              <span className="text-muted-foreground">{content.text}</span>
            </p>
          )}
          {notice && notification.body && (
            <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{notification.body}</p>
          )}
          {!notice && notification.comment && (
            <p className="mt-1 line-clamp-2 border-l-2 pl-2 text-sm text-muted-foreground">
              {notification.comment.excerpt}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(notification.updatedAt), { addSuffix: true })}
          </p>
        </div>

        {!notification.read && <div className="mt-2 h-2 w-2 shrink-0 bg-primary" aria-label="Unread" />}
      </Link>

      <button
        type="button"
        onClick={() => deleteNotification(notification.id)}
        disabled={isDeleting}
        className="shrink-0 p-1 text-muted-foreground opacity-60 transition-opacity hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
        aria-label="Remove notification"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
