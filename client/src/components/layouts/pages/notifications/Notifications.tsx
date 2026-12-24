//src/components/layouts/pages/notifications/Notifications.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import React from "react";
import Link from "next/link";
import {
  useMarkAllAsRead,
  useNotifications,
  useUnreadCount,
} from "@/lib/features/notifications/notificationsQueries";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import NotificationItem from "./NotificationItem";
import { Skeleton } from "@/components/ui/skeleton";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import toast from "react-hot-toast";
import { useMe } from "@/lib/features/auth/authQueries";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";

export default function Notifications() {
  const { data: currentUser, isLoading: isLoadingMe } = useMe();

  // Until we know who is logged in, show nothing rather than "please log in".
  if (isLoadingMe) return null;

  if (!currentUser) {
    return (
      <AuthRequiredCard
        title="Notifications locked"
        description="Please log in to see what happened to your posts and comments."
        actionText="to see your notifications"
      />
    );
  }
  return <NotificationsList />;
}

function NotificationsList() {
  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useNotifications();
  const { data: unreadData } = useUnreadCount();
  const { mutateAsync: markAllAsRead, isPending: isMarkingAll } = useMarkAllAsRead();

  // A notification can move to the top between pages (new activity): show it once.
  const notifications = [];
  const seen = new Set<string>();
  for (const page of data?.pages ?? []) {
    for (const notification of page.data) {
      if (seen.has(notification.id)) continue;
      seen.add(notification.id);
      notifications.push(notification);
    }
  }
  const unreadCount = unreadData?.data?.unreadCount ?? 0;

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  };
  const sentinelRef = useIntersectionObserver({
    onIntersect: loadMore,
    enabled: hasNextPage && !isFetchNextPageError,
  });

  const handleMarkAll = async () => {
    try {
      await markAllAsRead();
      toast.success("All caught up!");
    } catch {
      toast.error("We couldn't update your notifications. Please try again.");
    }
  };

  if (isLoading) return <NotificationsSkeleton />;

  return (
    <Page width="narrow">
      <PageHeader
        title="Notifications"
        description="Follows, likes, saves, comments and mentions on your stuff, plus decisions about it."
        actions={
          notifications.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAll}
              disabled={isMarkingAll || unreadCount === 0}
            >
              {isMarkingAll ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Mark all as read
            </Button>
          )
        }
      />

      {isError && notifications.length === 0 ? (
        <EmptyState
          title="We couldn't load your notifications"
          description="Check your connection and try again."
          action={
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          }
        />
      ) : notifications.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="When someone follows you, likes, saves or comments on your post, replies to you or mentions you, it shows up here."
        />
      ) : (
        <div className="space-y-3">
          {notifications.map((notification) => (
            <NotificationItem key={notification.id} notification={notification} />
          ))}
          {hasNextPage && (
            <div ref={sentinelRef} className="flex justify-center py-4">
              {isFetchNextPageError ? (
                <Button size="sm" variant="outline" onClick={() => fetchNextPage()}>
                  Load more
                </Button>
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              )}
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Notifications are kept for 90 days. Choose which ones you get in{" "}
        <Link href="/settings" className="underline underline-offset-2">
          Settings
        </Link>
        .
      </p>
    </Page>
  );
}

function NotificationsSkeleton() {
  return (
    <Page width="narrow">
      <Skeleton className="h-10 w-56" />
      <div className="space-y-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    </Page>
  );
}
