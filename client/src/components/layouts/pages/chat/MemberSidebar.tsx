//src/components/pages/chat/MemberSidebar.tsx
"use client";

import React, { useMemo, useState } from "react";

import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { useSearchRoomMembers } from "@/lib/features/chat/chatQueries";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ChatRole, type RoomRosterMember, type WsClientAction } from "@/lib/features/chat/chatTypes";
import ModerationMenu from "./ModerationMenu";

interface MemberSidebarProps {
  roomId: string;
  /** The room's creator, shown as the owner and never moderated. */
  ownerId: string | null;
  sendWebSocketMessage: (action: WsClientAction, roomId: string, payload: any) => void;
}

const MemberItem = ({
  member,
  isOnline,
  isOwner,
  currentUserId,
  menu,
}: {
  member: RoomRosterMember;
  isOnline: boolean;
  isOwner: boolean;
  currentUserId?: string;
  /** Wraps the row in the member menu (profile, friendship, permissions, moderation). */
  menu: (trigger: React.ReactElement) => React.ReactNode;
}) => {
  const isMe = currentUserId === member.id;
  const isTimedOut = Boolean(member.isMutedUntil && new Date(member.isMutedUntil) > new Date());

  return menu(
    <button
      type="button"
      className={cn(
        "flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted",
        !isOnline && "opacity-60",
      )}
    >
      <span className="relative shrink-0">
        <Avatar className="h-7 w-7 border">
          <AvatarImage src={member.profileImage || undefined} />
          <AvatarFallback className="bg-muted text-xs font-bold">
            {member.username.slice(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 border-2 border-background",
            isOnline ? "bg-primary" : "bg-muted-foreground/40",
          )}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-xs font-bold text-foreground"
          style={member.textColor ? { color: member.textColor } : undefined}
        >
          {member.username}
          {isMe && " (you)"}
        </span>
        {(isOwner || isTimedOut) && (
          <span className="block truncate text-xs text-muted-foreground">
            {[isOwner ? "Owner" : null, isTimedOut ? "Timed out" : null].filter(Boolean).join(", ")}
          </span>
        )}
      </span>
    </button>,
  );
};

export default function MemberSidebar({ roomId, ownerId, sendWebSocketMessage }: MemberSidebarProps) {
  const { data: currentUser } = useMe();
  const roomRoster = useChatStore((state) => state.roomRoster);
  const activeViewers = useChatStore((state) => state.activeViewers);

  const [searchQuery, setSearchQuery] = useState("");

  // Two or more characters: ask the server (members are paged there), and load more
  // results as the list scrolls. One character just filters the members shown.
  const debouncedSearch = useDebounce(searchQuery.trim(), 300);
  const isServerSearch = debouncedSearch.length >= 2;
  const memberSearch = useSearchRoomMembers({ roomId, q: debouncedSearch }, isServerSearch);
  const searchResults = memberSearch.data?.pages.flatMap((page) => page.data) ?? [];
  const searchSentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (memberSearch.hasNextPage && !memberSearch.isFetchingNextPage) {
        memberSearch.fetchNextPage();
      }
    },
    enabled: isServerSearch && !!memberSearch.hasNextPage && !memberSearch.isFetchNextPageError,
    rootMargin: "80px",
  });

  // Room roles only: site admins have no special place in a room's list.
  const groups = useMemo(() => {
    const lower = searchQuery.trim().toLowerCase();
    const shown = roomRoster
      .filter((member) => !lower || member.username.toLowerCase().includes(lower))
      .sort((a, b) => {
        // The owner first, then online people, then A-Z.
        if ((a.id === ownerId) !== (b.id === ownerId)) return a.id === ownerId ? -1 : 1;
        const aOnline = activeViewers[a.id] ? 1 : 0;
        const bOnline = activeViewers[b.id] ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        return a.username.localeCompare(b.username);
      });
    return [
      { key: "red", title: "Red moderators", members: shown.filter((m) => m.role === ChatRole.RED_MOD) },
      { key: "yellow", title: "Yellow moderators", members: shown.filter((m) => m.role === ChatRole.YELLOW_MOD) },
      { key: "members", title: "Members", members: shown.filter((m) => m.role === ChatRole.USER) },
    ];
  }, [roomRoster, activeViewers, searchQuery, ownerId]);

  const totalMembers = roomRoster.length;
  const isSearchEmpty = searchQuery.trim() !== "" && groups.every((group) => group.members.length === 0);

  const renderMember = (member: RoomRosterMember) => (
    <MemberItem
      key={member.id}
      member={member}
      isOnline={!!activeViewers[member.id]}
      isOwner={member.id === ownerId}
      currentUserId={currentUser?.id}
      menu={(trigger) => (
        <ModerationMenu
          roomId={roomId}
          ownerId={ownerId}
          member={member}
          sendWebSocketMessage={sendWebSocketMessage}
        >
          {trigger}
        </ModerationMenu>
      )}
    />
  );

  return (
    <div className="relative flex h-full w-full flex-col border-l border-border bg-sidebar/40">
      <div className="flex shrink-0 flex-col gap-3 border-b bg-background/50 p-4">
        {/* The count sits by the title (the phone drawer's close button is on the right). */}
        <h2 className="flex items-baseline gap-2 text-sm font-bold">
          Room members
          <span className="text-xs text-muted-foreground">{totalMembers}</span>
        </h2>

        <div className="relative flex w-full items-center">
          <Search className="absolute left-2 h-3 w-3 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search members..."
            className="h-8 w-full border bg-background/50 pl-7 text-base md:text-xs focus-visible:ring-1 focus-visible:ring-primary"
          />
        </div>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto py-4">
        {isServerSearch ? (
          memberSearch.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Searching members...
            </div>
          ) : memberSearch.isError && searchResults.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <p className="text-xs font-bold text-muted-foreground">Couldn&apos;t search the members.</p>
              <Button
                variant="link"
                size="sm"
                onClick={() => memberSearch.refetch()}
                className="h-auto p-0 text-xs font-bold"
              >
                Try again
              </Button>
            </div>
          ) : searchResults.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs font-bold text-muted-foreground">
              No members match &quot;{debouncedSearch}&quot;.
            </p>
          ) : (
            <div className="flex flex-col">
              {searchResults.map((result) =>
                renderMember(
                  roomRoster.find((m) => m.id === result.id) ?? {
                    id: result.id,
                    username: result.username,
                    profileImage: result.profileImage,
                    role: ChatRole.USER,
                    permissions: [],
                    isOnline: false,
                  },
                ),
              )}
              <div ref={searchSentinelRef} className="flex min-h-10 items-center justify-center py-2">
                {memberSearch.isFetchingNextPage ? (
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading more...
                  </span>
                ) : memberSearch.isFetchNextPageError ? (
                  <button
                    type="button"
                    onClick={() => memberSearch.fetchNextPage()}
                    className="text-xs font-bold text-destructive/70 hover:underline"
                  >
                    Couldn&apos;t load more. Try again
                  </button>
                ) : null}
              </div>
            </div>
          )
        ) : isSearchEmpty ? (
          <p className="px-4 py-8 text-center text-xs font-bold text-muted-foreground">
            No members found.
          </p>
        ) : (
          groups
            .filter((group) => group.members.length > 0)
            .map((group) => (
              <section key={group.key} className="space-y-1">
                <h3
                  className={cn(
                    "mb-2 flex items-center gap-2 px-4 text-xs font-bold",
                    group.key === "red"
                      ? "text-destructive"
                      : group.key === "yellow"
                        ? "text-amber-600 dark:text-amber-500"
                        : "text-muted-foreground",
                  )}
                >
                  {group.title}
                  <span className="font-medium text-muted-foreground">{group.members.length}</span>
                </h3>
                <div className="flex flex-col">{group.members.map(renderMember)}</div>
              </section>
            ))
        )}
      </div>
    </div>
  );
}
