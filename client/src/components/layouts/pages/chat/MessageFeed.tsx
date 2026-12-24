//src/components/pages/chat/MessageFeed.tsx
"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isToday, isYesterday, format } from "date-fns";
import { useRoomMessages } from "@/lib/features/chat/chatQueries";
import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { ChatMessage, ChatMessageType } from "@/lib/features/chat/chatTypes";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";

import type { UnreadMarker } from "@/hooks/useRoomRead";
import { formatUnreadCount } from "@/lib/features/chat/chatUnread";
import ChatMessageItem from "./ChatMessageItem";
import { ArrowDown, ArrowUp, AtSign, Loader2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface MessageFeedProps {
  roomId: string;
  /** Shown at the very top once the whole history is loaded. */
  roomName?: string;
  sendWebSocketMessage: (action: any, roomId: string, payload: any) => void;
  /** Where the reader stopped last time: the "N new messages" line goes there. */
  unreadMarker?: UnreadMarker | null;
}

// Messages from the same person this close together are drawn as one group.
const GROUP_WINDOW_MS = 5 * 60_000;
// Closer than this to the bottom counts as "reading the latest": new messages scroll in.
const NEAR_BOTTOM_PX = 150;

const dayLabel = (date: Date) => {
  if (isToday(date)) return "Today";
  if (isYesterday(date)) return "Yesterday";
  return format(date, "EEEE, d MMMM yyyy");
};

const MessageSkeleton = ({ mine = false }: { mine?: boolean }) => (
  <div className={mine ? "flex justify-end gap-3" : "flex gap-3"}>
    {!mine && <Skeleton className="h-9 w-9 shrink-0" />}
    <div className={mine ? "flex flex-col items-end gap-2" : "flex flex-col gap-2"}>
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-12 w-64" />
    </div>
  </div>
);

export default function MessageFeed({
  roomId,
  roomName,
  sendWebSocketMessage,
  unreadMarker = null,
}: MessageFeedProps) {
  const { data: currentUser } = useMe();
  const jumpToMessageId = useChatStore((state) => state.jumpToMessageId);
  const setJumpToMessage = useChatStore((state) => state.setJumpToMessage);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useRoomMessages(roomId);

  // pages[0] is the newest page, each page newest first: flatten, drop repeats (a live
  // message can shift a page boundary), then show oldest at the top.
  const messages = useMemo(() => {
    const seen = new Set<string>();
    const newestFirst: ChatMessage[] = [];
    for (const page of data?.pages ?? []) {
      for (const message of page.data) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        newestFirst.push(message);
      }
    }
    return newestFirst.reverse();
  }, [data]);

  // The first message from someone else since the reader last read the room, and the
  // first one for them (mention, reply, @everyone).
  const lastReadMs = unreadMarker && unreadMarker.unreadCount > 0 ? Date.parse(unreadMarker.lastReadAt) : null;
  const isNewForMe = (m: ChatMessage) =>
    lastReadMs !== null &&
    new Date(m.createdAt).getTime() > lastReadMs &&
    m.senderId !== currentUser?.id &&
    (m.type === ChatMessageType.TEXT ||
      m.type === ChatMessageType.POLL ||
      (m.type === ChatMessageType.CALL && m.call?.outcome === "missed")) &&
    !m.isDeleted;
  const firstUnreadId = lastReadMs === null ? null : (messages.find(isNewForMe)?.id ?? null);
  const firstMentionId =
    lastReadMs === null || !currentUser
      ? null
      : (messages.find(
          (m) => isNewForMe(m) && (m.mentionsEveryone || (m.mentionedUserIds ?? []).includes(currentUser.id)),
        )?.id ?? null);
  // Everything loaded is newer than the last read: the line is further up.
  const unreadStartsAbove =
    lastReadMs !== null && messages.length > 0 && new Date(messages[0].createdAt).getTime() > lastReadMs && !!hasNextPage;
  const [isUnreadBarDismissed, setIsUnreadBarDismissed] = useState(false);
  const [isSeekingUnread, setIsSeekingUnread] = useState(false);
  const [isDividerVisible, setIsDividerVisible] = useState(false);
  const dividerRef = useRef<HTMLDivElement>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  // True while scrolling to a jumped-to message: the reader isn't "at the latest" any
  // more, even though the smooth scroll starts there (content loading below would
  // otherwise pull the feed back down).
  const isJumpingRef = useRef(false);
  // Height of the feed just before older messages were asked for, to keep the reader's
  // place when they appear above.
  const heightBeforeOlderRef = useRef<number | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  // Older pages load only after the first scroll to the bottom, or the top of the feed
  // would be "visible" for a moment and load a page nobody asked for.
  const [isReady, setIsReady] = useState(false);

  const loadOlder = () => {
    if (!hasNextPage || isFetchingNextPage) return;
    heightBeforeOlderRef.current = scrollRef.current?.scrollHeight ?? null;
    fetchNextPage();
  };

  const topSentinelRef = useIntersectionObserver({
    onIntersect: loadOlder,
    enabled: !!hasNextPage && !isFetchNextPageError && isReady,
    rootMargin: "0px",
  });

  const pageCount = data?.pages.length ?? 0;

  // Older messages arrived above: move down by exactly what was added.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || heightBeforeOlderRef.current === null || isFetchingNextPage) return;
    el.scrollTop += el.scrollHeight - heightBeforeOlderRef.current;
    heightBeforeOlderRef.current = null;
  }, [pageCount, isFetchingNextPage]);

  // First load, or a new message at the bottom: stay at the latest message if the reader
  // was already there (or wrote it). Otherwise offer a "Jump to latest" button.
  const newest = messages[messages.length - 1];
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !newest) return;
    if (!didInitialScrollRef.current && dividerRef.current) {
      // Opened with unread messages: start at the "N new messages" line, like phone apps.
      el.scrollTop = Math.max(0, dividerRef.current.offsetTop - 80);
      isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
      didInitialScrollRef.current = true;
      setIsReady(true);
      setShowJumpToLatest(!isNearBottomRef.current);
      return;
    }
    if (
      !didInitialScrollRef.current ||
      isNearBottomRef.current ||
      newest.senderId === currentUser?.id
    ) {
      el.scrollTop = el.scrollHeight;
      didInitialScrollRef.current = true;
      setIsReady(true);
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(true);
    }
    // Only when the newest message changes, not when older ones load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest?.id]);

  // Something below grew after it was drawn (a poll or a picture loading): if the reader
  // was at the latest message, keep them there.
  const contentRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current && heightBeforeOlderRef.current === null) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [isLoading]);

  // A search result was clicked: load older pages until the message is there, then
  // centre it and light it up for a moment. (The real API will be able to load the
  // messages around it directly.)
  useEffect(() => {
    if (!jumpToMessageId || isLoading) return;
    if (messages.some((m) => m.id === jumpToMessageId)) {
      const targetId = `chat-message-${jumpToMessageId}`;
      isJumpingRef.current = true;
      isNearBottomRef.current = false;
      document.getElementById(targetId)?.scrollIntoView({ block: "center", behavior: "smooth" });
      // Once it settles, put it back in the middle if something above grew meanwhile.
      setTimeout(() => {
        isJumpingRef.current = false;
        const target = document.getElementById(targetId);
        const feed = scrollRef.current;
        if (!target || !feed) return;
        const box = target.getBoundingClientRect();
        const view = feed.getBoundingClientRect();
        if (box.top < view.top || box.bottom > view.bottom) {
          target.scrollIntoView({ block: "center" });
        }
      }, 900);
      // Lit up on the next frame, together with the scroll that just started.
      const jumpedId = jumpToMessageId;
      requestAnimationFrame(() => setHighlightedId(jumpedId));
      setJumpToMessage(null);
      return;
    }
    if (isFetchingNextPage) return;
    if (hasNextPage && !isFetchNextPageError) {
      loadOlder();
      return;
    }
    toast.error(
      isFetchNextPageError
        ? "Couldn't load the messages around it. Try again."
        : "That message isn't here any more. It may have been deleted.",
    );
    setJumpToMessage(null);
    // loadOlder is recreated every render; the inputs that matter are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToMessageId, messages, isLoading, hasNextPage, isFetchingNextPage, isFetchNextPageError, setJumpToMessage]);

  // Is the "N new messages" line on screen? (Then the bar at the top isn't needed.)
  useEffect(() => {
    const divider = dividerRef.current;
    const root = scrollRef.current;
    if (!divider || !root) return;
    const observer = new IntersectionObserver(([entry]) => setIsDividerVisible(entry.isIntersecting), { root });
    observer.observe(divider);
    return () => observer.disconnect();
  }, [firstUnreadId, isLoading]);

  // "Jump to the first unread": load older pages until the line is there, then go to it.
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  const seekFirstUnread = async () => {
    setIsSeekingUnread(true);
    let more = !!hasNextPage;
    // At most 20 pages (1000 messages): the counts stop at 99+ anyway.
    for (let i = 0; i < 20 && !dividerRef.current && more; i++) {
      heightBeforeOlderRef.current = scrollRef.current?.scrollHeight ?? null;
      const result = await fetchNextPage();
      more = !!result.data?.pages.at(-1)?.nextCursor;
      await nextFrame();
      await nextFrame();
    }
    setIsSeekingUnread(false);
    if (dividerRef.current) {
      isNearBottomRef.current = false;
      dividerRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
    } else {
      toast.error("Couldn't find where you stopped reading.");
    }
  };

  useEffect(() => {
    if (!highlightedId) return;
    const timer = setTimeout(() => setHighlightedId(null), 2500);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || isJumpingRef.current) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setShowJumpToLatest(false);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setShowJumpToLatest(false);
  };

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col justify-end gap-8 overflow-hidden px-3 py-8 sm:px-4 md:px-8">
        <MessageSkeleton />
        <MessageSkeleton mine />
        <MessageSkeleton />
        <p className="flex items-center justify-center gap-2 text-xs font-bold text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading messages...
        </p>
      </div>
    );
  }

  if (isError && messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h3 className="font-bold">Couldn&apos;t load the messages</h3>
        <p className="text-sm text-muted-foreground">Check your connection and try again.</p>
        <Button variant="outline" size="sm" onClick={() => refetch()} className="text-xs font-bold">
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin scrollbar-thumb-primary/20 scrollbar-track-transparent"
      >
        <div
          ref={contentRef}
          className="mx-auto flex min-h-full w-full max-w-4xl flex-col px-2 py-4 sm:px-4 sm:py-6 md:px-8"
        >
          {/* Top of the feed: always the same height, so the list doesn't jump. */}
          <div ref={topSentinelRef} className="flex h-12 shrink-0 items-center justify-center">
            {isFetchingNextPage ? (
              <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                Loading older messages...
              </span>
            ) : isFetchNextPageError ? (
              <span className="flex items-center gap-2 text-xs font-bold text-destructive/70">
                Couldn&apos;t load older messages.
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => fetchNextPage()}
                  className="h-auto p-0 text-xs font-bold"
                >
                  Try again
                </Button>
              </span>
            ) : !hasNextPage && messages.length > 0 ? (
              <span className="text-xs font-bold text-muted-foreground/50">
                This is the start of {roomName ?? "the conversation"}.
              </span>
            ) : null}
          </div>

          {messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 py-20 text-center">
              <h2 className="text-lg font-semibold">No messages yet</h2>
              <p className="text-sm text-muted-foreground">Say hello and get the conversation going.</p>
            </div>
          ) : (
            <div className="mt-auto flex flex-col">
              {messages.map((msg, index) => {
                const previous = messages[index - 1];
                const date = new Date(msg.createdAt);
                const startsNewDay =
                  !previous ||
                  new Date(previous.createdAt).toDateString() !== date.toDateString();
                // Joins in a row (same day) show as one quiet line, on the first of them.
                const isJoin = msg.type === ChatMessageType.JOIN;
                const continuesJoins =
                  isJoin && !startsNewDay && previous?.type === ChatMessageType.JOIN;
                if (continuesJoins) return null;
                const joinedNames: string[] = [];
                if (isJoin) {
                  for (let j = index; j < messages.length; j++) {
                    const next = messages[j];
                    if (next.type !== ChatMessageType.JOIN) break;
                    if (j > index && new Date(next.createdAt).toDateString() !== date.toDateString()) break;
                    joinedNames.push(next.sender.username);
                  }
                }

                const isContinuation =
                  !startsNewDay &&
                  !!previous &&
                  previous.senderId === msg.senderId &&
                  previous.type !== ChatMessageType.SYSTEM &&
                  msg.type !== ChatMessageType.SYSTEM &&
                  previous.type !== ChatMessageType.CALL &&
                  msg.type !== ChatMessageType.CALL &&
                  previous.type !== ChatMessageType.JOIN &&
                  !msg.replyTo &&
                  date.getTime() - new Date(previous.createdAt).getTime() < GROUP_WINDOW_MS;

                return (
                  <React.Fragment key={msg.id}>
                    {msg.id === firstUnreadId && !unreadStartsAbove && (
                      <div ref={dividerRef} className="my-5 flex scroll-mt-20 items-center gap-3" role="separator">
                        <div className="h-px flex-1 bg-destructive/50" />
                        <span className="text-xs font-bold text-destructive">
                          {formatUnreadCount(unreadMarker?.unreadCount ?? 0)} new{" "}
                          {unreadMarker?.unreadCount === 1 ? "message" : "messages"}
                        </span>
                        <div className="h-px flex-1 bg-destructive/50" />
                      </div>
                    )}
                    {startsNewDay && (
                      <div className="my-6 flex items-center gap-4" role="separator">
                        <div className="h-px flex-1 bg-border/60" />
                        <span className="text-xs font-bold text-muted-foreground">
                          {dayLabel(date)}
                        </span>
                        <div className="h-px flex-1 bg-border/60" />
                      </div>
                    )}
                    {isJoin ? (
                      <JoinLine id={msg.id} names={joinedNames} at={date} />
                    ) : (
                      <ChatMessageItem
                        message={msg}
                        currentUser={currentUser ?? null}
                        isContinuation={isContinuation}
                        isHighlighted={msg.id === highlightedId}
                        sendWebSocketMessage={sendWebSocketMessage}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Unread since last time, with the line out of sight: jump to it (or to the first mention). */}
      {unreadMarker && unreadMarker.unreadCount > 0 && !(isDividerVisible && !!firstUnreadId && !unreadStartsAbove) && !isUnreadBarDismissed && !jumpToMessageId && (firstUnreadId || unreadStartsAbove) && (
        <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-1 border bg-card px-2 py-1 text-xs font-bold shadow-md animate-in fade-in">
          <button
            type="button"
            onClick={() => void seekFirstUnread()}
            disabled={isSeekingUnread}
            className="flex items-center gap-1.5 px-2 py-1 hover:bg-muted"
          >
            {isSeekingUnread ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
            {formatUnreadCount(unreadMarker.unreadCount)} new {unreadMarker.unreadCount === 1 ? "message" : "messages"}
          </button>
          {firstMentionId && (
            <button
              type="button"
              onClick={() => setJumpToMessage(firstMentionId)}
              className="flex items-center gap-1 border-l px-2 py-1 text-accent-foreground hover:bg-muted"
            >
              <AtSign className="h-3.5 w-3.5" />
              Jump to mention
            </button>
          )}
          <button
            type="button"
            aria-label="Hide"
            onClick={() => setIsUnreadBarDismissed(true)}
            className="border-l p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {jumpToMessageId && (
        <div className="pointer-events-none absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 border bg-card px-4 py-2 text-xs font-bold shadow-md animate-in fade-in">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          Finding the message...
        </div>
      )}

      {showJumpToLatest && (
        <Button
          size="sm"
          onClick={jumpToLatest}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 gap-2 text-xs font-bold shadow-md animate-in fade-in slide-in-from-bottom-2"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          New messages
        </Button>
      )}
    </div>
  );
}

/** "mei joined", "mei and ben joined", "mei, ben and ana joined", "mei, ben and 3 others joined". */
const joinedText = (names: string[]) => {
  if (names.length === 1) return `${names[0]} joined`;
  if (names.length === 2) return `${names[0]} and ${names[1]} joined`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} joined`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others joined`;
};

// A quiet line for people joining: smaller and fainter than messages, so it never
// buries the conversation.
function JoinLine({ id, names, at }: { id: string; names: string[]; at: Date }) {
  return (
    <div
      id={`chat-message-${id}`}
      className="my-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground/80"
      title={format(at, "PPp")}
    >
      <UserPlus className="h-3 w-3 shrink-0" />
      <span className="truncate">{joinedText(names)}</span>
    </div>
  );
}
