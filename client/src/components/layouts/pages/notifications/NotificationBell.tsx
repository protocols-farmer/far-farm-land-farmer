//src/components/layouts/pages/notifications/NotificationBell.tsx
"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useUnreadCount } from "@/lib/features/notifications/notificationsQueries";
import { useMe } from "@/lib/features/auth/authQueries";

// The count stays live through the socket (useChatWebSocket refetches it on
// NOTIFICATION / NOTIFICATIONS_READ), so there is no polling here.
export default function NotificationBell() {
  const { data: currentUser } = useMe();

  const { data } = useUnreadCount(Boolean(currentUser));

  const unreadCount = data?.data?.unreadCount || 0;

  return (
    <Link
      href="/notifications"
      className="relative flex h-9 w-9 items-center justify-center border bg-background transition-colors hover:bg-muted"
      aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
    >
      <Bell className="h-5 w-5 text-foreground" />

      {unreadCount > 0 && (
        <span
          data-testid="notification-count"
          className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center bg-primary px-0.5 text-xs font-bold text-primary-foreground animate-in zoom-in"
        >
          {unreadCount > 9 ? "9+" : unreadCount}
        </span>
      )}
    </Link>
  );
}
