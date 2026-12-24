//src/components/pages/chat/ChatSearchDrawer.tsx
"use client";

import React, { useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { useSearchMessages } from "@/lib/features/chat/chatQueries";
import { ChatMessage } from "@/lib/features/chat/chatTypes";
import { useChatStore } from "@/lib/stores/chatStore";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { X, Search as SearchIcon, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

interface ChatSearchDrawerProps {
  roomId: string;
  searchQuery: string;
  isOpen: boolean;
  onClose: () => void;
}

const MIN_QUERY_LENGTH = 2;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const renderHighlightedText = (text: string, highlight: string) => {
  if (!highlight.trim()) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegExp(highlight)})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === highlight.toLowerCase() ? (
          <mark key={i} className="bg-primary/25 px-0.5 font-bold text-foreground">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
};

export default function ChatSearchDrawer({
  roomId,
  searchQuery: initialQuery,
  isOpen,
  onClose,
}: ChatSearchDrawerProps) {
  const setJumpToMessage = useChatStore((state) => state.setJumpToMessage);
  const [localQuery, setLocalQuery] = useState(initialQuery);
  const debouncedQuery = useDebounce(localQuery.trim(), 400);
  const isSearching = debouncedQuery.length >= MIN_QUERY_LENGTH;

  const {
    data,
    isLoading,
    isFetching,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useSearchMessages({ roomId, q: debouncedQuery }, isOpen && isSearching);

  const results: ChatMessage[] = [];
  const seen = new Set<string>();
  for (const page of data?.pages ?? []) {
    for (const message of page.data) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      results.push(message);
    }
  }
  const totalFound = data?.pages[0]?.meta.totalFound ?? null;

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  };
  const sentinelRef = useIntersectionObserver({
    onIntersect: loadMore,
    enabled: !!hasNextPage && !isFetchNextPageError,
    rootMargin: "100px",
  });

  const jumpTo = (message: ChatMessage) => {
    setJumpToMessage(message.id);
    onClose();
  };

  const isRefreshing = isFetching && !isFetchingNextPage && !isLoading;

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-40 bg-background/80 backdrop-blur-sm transition-opacity duration-300",
          isOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-label="Search messages"
        className={cn(
          "fixed right-0 top-0 z-50 flex h-full w-full flex-col border-l bg-card transition-transform duration-300 ease-in-out sm:w-[450px]",
          isOpen ? "translate-x-0" : "translate-x-full",
        )}
      >
        <header className="flex shrink-0 items-center justify-between border-b px-5 py-4">
          <h2 className="text-lg font-bold">Search messages</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close search">
            <X className="h-5 w-5" />
          </Button>
        </header>

        <div className="shrink-0 border-b px-5 py-4">
          <div className="relative">
            <SearchIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder="Search messages in this room..."
              className="h-10 border pl-9 text-base md:text-sm"
            />
            {isRefreshing && (
              <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-primary" />
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {!isSearching
              ? `Type at least ${MIN_QUERY_LENGTH} characters.`
              : totalFound === null
                ? "Searching..."
                : totalFound === 0
                  ? "No matches."
                  : `${totalFound} ${totalFound === 1 ? "match" : "matches"}. Click one to jump to it.`}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin scrollbar-thumb-primary/20">
          {!isSearching ? null : isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="space-y-2 border p-3">
                  <Skeleton className="h-3 w-32" />
                  <Skeleton className="h-4 w-full" />
                </div>
              ))}
            </div>
          ) : isError && results.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <p className="text-sm font-bold">Couldn&apos;t search the messages.</p>
              <Button variant="outline" size="sm" onClick={() => refetch()} className="text-xs font-bold">
                Try again
              </Button>
            </div>
          ) : results.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Nothing matches &quot;{debouncedQuery}&quot;.
            </p>
          ) : (
            <>
              <ul className="space-y-3">
                {results.map((msg) => (
                  <li key={msg.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(msg)}
                      className="w-full border bg-background p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:border-primary focus-visible:outline-none"
                    >
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar className="h-6 w-6 border">
                            <AvatarImage src={msg.sender.profileImage || undefined} />
                            <AvatarFallback className="text-xs font-bold">
                              {msg.sender.username.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <span className="truncate text-sm font-bold">{msg.sender.username}</span>
                        </div>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatDistanceToNowStrict(new Date(msg.createdAt))} ago
                        </span>
                      </div>
                      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {renderHighlightedText(msg.content, debouncedQuery)}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>

              <div ref={sentinelRef} className="flex min-h-16 items-center justify-center py-4">
                {isFetchingNextPage ? (
                  <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    Loading more results...
                  </span>
                ) : isFetchNextPageError ? (
                  <span className="flex items-center gap-2 text-xs font-bold text-destructive/70">
                    Couldn&apos;t load more results.
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => fetchNextPage()}
                      className="h-auto p-0 text-xs font-bold"
                    >
                      Try again
                    </Button>
                  </span>
                ) : !hasNextPage ? (
                  <span className="text-xs font-bold text-muted-foreground/50">No more results</span>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
