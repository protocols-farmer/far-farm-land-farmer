//src/components/pages/chat/ChatUnreadBadge.tsx
"use client";

// Small unread counters (lib/features/chat/chatUnread.ts):
//   <ChatUnreadBadge />                 the "Chat" link: unread DMs + mentions in rooms
//   <UnreadCount count={n} />           a number
//   <UnreadDot />                       "new messages, nothing for you"
import { useMe } from "@/lib/features/auth/authQueries";
import { useUnread } from "@/lib/features/chat/chatQueries";
import { formatUnreadCount, unreadTotals } from "@/lib/features/chat/chatUnread";
import { cn } from "@/lib/utils";

export function UnreadCount({ count, className, label }: { count: number; className?: string; label?: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={label ?? `${count} unread`}
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center bg-primary px-1.5 text-[11px] font-bold leading-none text-primary-foreground",
        className,
      )}
    >
      {formatUnreadCount(count)}
    </span>
  );
}

export function UnreadDot({ className }: { className?: string }) {
  return (
    <span
      aria-label="New messages"
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full bg-muted-foreground/70", className)}
    />
  );
}

export default function ChatUnreadBadge({ className }: { className?: string }) {
  const { data: me } = useMe();
  const isAuthenticated = Boolean(me);
  const { data } = useUnread(isAuthenticated);
  if (!isAuthenticated) return null;
  const totals = unreadTotals(data?.data);
  return (
    <UnreadCount
      count={totals.total}
      className={className}
      label={`${totals.directMessages} unread direct messages, ${totals.roomMentions} mentions`}
    />
  );
}
