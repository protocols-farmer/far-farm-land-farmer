// src/components/layouts/pages/chat/ActivityLog.tsx
"use client";

import { useState } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import {
  Ban,
  Clock,
  Flag,
  Loader2,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  Timer,
  Trash2,
  Undo2,
  UserX,
  type LucideIcon,
  Pencil,
  Crown,
} from "lucide-react";

import { useRoomActivity } from "@/lib/features/chat/chatQueries";
import {
  ACTIVITY_GROUP_LABELS,
  ACTIVITY_GROUPS,
  ACTIVITY_RETENTION_DAYS,
  type ActivityGroup,
  type ActivityKind,
  type ChatActivityEntry,
} from "@/lib/features/chat/chatActivity";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const KIND_ICON: Record<ActivityKind, LucideIcon> = {
  JOIN: LogIn,
  LEAVE: LogOut,
  KICK: UserX,
  BAN: Ban,
  UNBAN: Undo2,
  TIMEOUT: Clock,
  UNTIMEOUT: Undo2,
  PERMISSIONS: ShieldCheck,
  MESSAGE_DELETED: Trash2,
  REPORT_HANDLED: Flag,
  REPORT_DISMISSED: Flag,
  SLOW_MODE: Timer,
  ROOM_EDITED: Pencil,
  OWNERSHIP_TRANSFERRED: Crown,
};

// Sanctions get the warning colours; everything else stays quiet.
const KIND_TONE: Partial<Record<ActivityKind, string>> = {
  BAN: "text-destructive",
  KICK: "text-destructive",
  TIMEOUT: "text-amber-500",
  MESSAGE_DELETED: "text-destructive",
};

/** The entry as a sentence, with the people's names in bold. */
function Sentence({ entry }: { entry: ChatActivityEntry }) {
  const actor = <b className="font-semibold text-foreground">{entry.actor?.username ?? "Someone"}</b>;
  const target = <b className="font-semibold text-foreground">{entry.target?.username ?? "someone"}</b>;
  switch (entry.kind) {
    case "JOIN":
      return <>{target} joined</>;
    case "LEAVE":
      return <>{target} left</>;
    case "KICK":
      return <>{actor} kicked {target}</>;
    case "BAN":
      return <>{actor} banned {target}</>;
    case "UNBAN":
      return <>{actor} removed {target}&apos;s ban</>;
    case "TIMEOUT":
      return <>{actor} timed out {target}</>;
    case "UNTIMEOUT":
      return <>{actor} removed {target}&apos;s timeout</>;
    case "PERMISSIONS":
      return <>{actor} changed {target}&apos;s permissions</>;
    case "MESSAGE_DELETED":
      return <>{actor} deleted a message from {target}</>;
    case "REPORT_HANDLED":
      return <>{actor} handled a report about {target}</>;
    case "REPORT_DISMISSED":
      return <>{actor} dismissed a report about {target}</>;
    case "SLOW_MODE":
      return entry.detail === "Off" ? (
        <>{actor} turned slow mode off</>
      ) : (
        <>{actor} set slow mode to {entry.detail}</>
      );
    case "ROOM_EDITED":
      return <>{actor} edited the room</>;
    case "OWNERSHIP_TRANSFERRED":
      return <>{actor} handed the room to {target}</>;
  }
}

/** The extra line under the sentence, when there is one. */
const detailText = (entry: ChatActivityEntry) => {
  if (!entry.detail || entry.kind === "SLOW_MODE") return null;
  if (entry.kind === "PERMISSIONS") return `Now: ${entry.detail}`;
  if (entry.kind === "ROOM_EDITED") return `Changed: ${entry.detail}`;
  if (entry.kind === "REPORT_HANDLED") return `Note: ${entry.detail}`;
  return entry.detail;
};

/**
 * The History tab: everything that happened in the room, newest first, for every
 * moderator. Search by username, filter by kind, and it loads more as it scrolls.
 */
export default function ActivityLog({ roomId }: { roomId: string }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [group, setGroup] = useState<ActivityGroup | null>(null);
  const q = useDebounce(searchTerm, 300).trim();

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useRoomActivity({ roomId, q, group });
  const entries = data?.pages.flatMap((page) => page.data) ?? [];

  const sentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (hasNextPage && !isFetchingNextPage) fetchNextPage();
    },
    enabled: !!hasNextPage && !isFetchNextPageError,
    rootMargin: "200px",
  });

  const filters: { value: ActivityGroup | null; label: string }[] = [
    { value: null, label: "All" },
    ...(Object.keys(ACTIVITY_GROUPS) as ActivityGroup[]).map((value) => ({
      value,
      label: ACTIVITY_GROUP_LABELS[value],
    })),
  ];

  return (
    <div className="space-y-3">
      <div className="relative flex items-center">
        <Search className="absolute left-3 h-4 w-4 text-muted-foreground" />
        <Input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search by username..."
          aria-label="Search the activity by username"
          className="h-9 bg-background/50 pl-9 text-base md:text-sm"
        />
      </div>

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Filter">
        {filters.map((filter) => (
          <button
            key={filter.label}
            type="button"
            onClick={() => setGroup(filter.value)}
            aria-pressed={group === filter.value}
            className={cn(
              "shrink-0 border px-3 py-1 text-xs font-medium transition-colors",
              group === filter.value
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-3 border border-dashed border-border p-6 text-center">
          <p className="text-sm font-medium">Couldn&apos;t load the activity.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <div className="border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {q || group ? "Nothing matches." : "Nothing has happened here yet."}
        </div>
      ) : (
        <ol className="divide-y divide-border/60 border border-border/60 bg-card/50">
          {entries.map((entry) => {
            const Icon = KIND_ICON[entry.kind];
            const at = new Date(entry.createdAt);
            const detail = detailText(entry);
            return (
              <li key={entry.id} className="flex gap-3 px-3 py-2.5">
                <Icon
                  className={cn("mt-0.5 h-4 w-4 shrink-0", KIND_TONE[entry.kind] ?? "text-muted-foreground")}
                  aria-hidden
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="min-w-0 break-words text-sm text-muted-foreground">
                      <Sentence entry={entry} />
                    </p>
                    <time
                      dateTime={entry.createdAt}
                      title={format(at, "PPpp")}
                      className="shrink-0 text-xs text-muted-foreground/80"
                    >
                      {formatDistanceToNowStrict(at, { addSuffix: true })}
                    </time>
                  </div>
                  {detail && <p className="break-words text-xs text-muted-foreground">{detail}</p>}
                  {entry.messageText && (
                    <p className="line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-border bg-muted/30 px-2 py-1 text-xs">
                      {entry.messageText}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {entries.length > 0 && (
        <div ref={sentinelRef} className="flex min-h-8 items-center justify-center text-xs text-muted-foreground">
          {isFetchingNextPage ? (
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading more...
            </span>
          ) : isFetchNextPageError ? (
            <button type="button" onClick={() => fetchNextPage()} className="font-medium text-destructive hover:underline">
              Couldn&apos;t load more. Try again
            </button>
          ) : !hasNextPage ? (
            <span>
              That&apos;s everything. Joins and leaves are kept {ACTIVITY_RETENTION_DAYS.PEOPLE} days, the
              rest {ACTIVITY_RETENTION_DAYS.OTHER} days.
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
