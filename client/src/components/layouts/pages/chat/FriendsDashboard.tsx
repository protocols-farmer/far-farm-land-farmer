//src/components/pages/chat/FriendsDashboard.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";
import { BellOff, Loader2, MessageSquare, Mic, MoreVertical, Paperclip, Phone, Search, Video } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";

import { useChatStore } from "@/lib/stores/chatStore";
import {
  useBlockedUserList,
  useBlockUser,
  useCancelFriendRequest,
  useConversations,
  useFriendList,
  useGetOrCreateDmRoom,
  usePendingRequests,
  useReceivedFriendRequests,
  useRemoveFriend,
  useRespondToFriendRequest,
  useSentFriendRequests,
  useUnblockUser,
  useUnread,
} from "@/lib/features/chat/chatQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { isMuted, muteLabel, unreadTotals } from "@/lib/features/chat/chatUnread";
import { UnreadCount } from "./ChatUnreadBadge";
import type {
  ChatUserSnippet,
  FriendListItemDto,
  FriendshipDto,
} from "@/lib/features/chat/chatTypes";
import { describeCall } from "@/lib/features/chat/chatTypes";
import { useDebounce } from "@/hooks/useDebounce";
import { profileHref } from "@/lib/features/profile/profileReturn";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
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
import { cn } from "@/lib/utils";

type FriendsList = "CHATS" | "FRIENDS" | "RECEIVED" | "SENT" | "BLOCKED";

const LISTS: { value: FriendsList; label: string }[] = [
  { value: "CHATS", label: "Chats" },
  { value: "FRIENDS", label: "Friends" },
  { value: "RECEIVED", label: "Received" },
  { value: "SENT", label: "Sent" },
  { value: "BLOCKED", label: "Blocked" },
];

const isFriendsList = (value: string | null): value is FriendsList =>
  LISTS.some((list) => list.value === value);

const SEARCH_PLACEHOLDERS: Record<FriendsList, string> = {
  CHATS: "Search your chats...",
  FRIENDS: "Search your friends...",
  RECEIVED: "Search received requests...",
  SENT: "Search sent requests...",
  BLOCKED: "Search blocked people...",
};

// ------------------------------------------------------------------ shared pieces

/** What every list's infinite query gives back, as the list needs it. */
type PagedList<T> = {
  items: T[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => void;
};

function PersonRow({
  user,
  isOnline,
  subtitle,
  children,
}: {
  user: ChatUserSnippet;
  isOnline?: boolean;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-5 sm:py-3.5">
      <Link href={`/profile/${user.username}`} className="relative shrink-0">
        <Avatar className="h-10 w-10 border">
          <AvatarImage src={user.profileImage || undefined} />
          <AvatarFallback className="bg-muted text-xs font-bold">
            {user.username.slice(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        {isOnline !== undefined && (
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-3 w-3 border-2 border-card",
              isOnline ? "bg-primary" : "bg-muted-foreground/40",
            )}
            title={isOnline ? "Online" : "Offline"}
          />
        )}
      </Link>
      <div className="min-w-0 flex-1">
        <Link
          href={`/profile/${user.username}`}
          className="block truncate text-sm font-bold hover:underline"
        >
          {user.username}
        </Link>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </li>
  );
}

function ListBody<T>({
  list,
  q,
  emptyTitle,
  emptyText,
  getKey,
  renderItem,
}: {
  list: PagedList<T>;
  q: string;
  emptyTitle: string;
  emptyText: string;
  getKey: (item: T) => string;
  renderItem: (item: T) => React.ReactNode;
}) {
  const sentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) list.fetchNextPage();
    },
    enabled: list.hasNextPage && !list.isFetchNextPageError,
  });

  if (list.isLoading) {
    return (
      <ul className="divide-y">
        {Array.from({ length: 5 }).map((_, i) => (
          <li key={i} className="flex items-center gap-4 px-5 py-3.5">
            <Skeleton className="h-10 w-10" />
            <Skeleton className="h-4 w-40" />
          </li>
        ))}
      </ul>
    );
  }

  if (list.isError && list.items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="text-sm font-bold">Couldn&apos;t load this list.</p>
        <Button variant="outline" size="sm" onClick={list.refetch}>
          Try again
        </Button>
      </div>
    );
  }

  if (list.items.length === 0) {
    return (
      <div className="px-6 py-14 text-center">
        <p className="font-bold">{q ? `No one matches "${q}"` : emptyTitle}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {q ? "Check the spelling or try part of the username." : emptyText}
        </p>
      </div>
    );
  }

  return (
    <>
      <ul className="divide-y">
        {list.items.map((item) => (
          <React.Fragment key={getKey(item)}>{renderItem(item)}</React.Fragment>
        ))}
      </ul>
      <div ref={sentinelRef} className="flex min-h-14 items-center justify-center border-t py-4">
        {list.isFetchingNextPage ? (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            Loading more...
          </span>
        ) : list.isFetchNextPageError ? (
          <span className="flex items-center gap-3 text-xs">
            <span className="font-bold text-destructive/70">Couldn&apos;t load more.</span>
            <Button variant="outline" size="sm" onClick={list.fetchNextPage}>
              Try again
            </Button>
          </span>
        ) : !list.hasNextPage ? (
          <span className="text-xs font-bold text-muted-foreground/50">That&apos;s everyone</span>
        ) : null}
      </div>
    </>
  );
}

/** Flattens an infinite query result into what ListBody needs. */
function toPagedList<T>(result: {
  data?: { pages: { data: T[] }[] };
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
  hasNextPage?: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => unknown;
}): PagedList<T> {
  return {
    items: result.data?.pages.flatMap((page) => page.data) ?? [],
    isLoading: result.isLoading,
    isError: result.isError,
    refetch: () => void result.refetch(),
    hasNextPage: !!result.hasNextPage,
    isFetchingNextPage: result.isFetchingNextPage,
    isFetchNextPageError: result.isFetchNextPageError,
    fetchNextPage: () => void result.fetchNextPage(),
  };
}

// ------------------------------------------------------------------ the four lists

// Your conversations, latest first, like a phone's chat list.
function ChatsList({ q }: { q: string }) {
  const { data: currentUser } = useMe();
  const activeViewers = useChatStore((state) => state.activeViewers);
  const { data, isLoading, isError, refetch } = useConversations();
  const needle = q.toLowerCase();
  const conversations = (data?.data ?? []).filter(
    (c) => c.lastMessage !== null && (!needle || c.friend.username.toLowerCase().includes(needle)),
  );

  if (isLoading) {
    return (
      <ul className="divide-y">
        {[0, 1, 2].map((i) => (
          <li key={i} className="flex items-center gap-4 px-5 py-4">
            <Skeleton className="h-10 w-10" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-56" />
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (isError) {
    return (
      <div className="flex flex-col items-center gap-3 p-10 text-center">
        <p className="text-sm text-muted-foreground">Couldn&apos;t load your chats.</p>
        <Button size="sm" variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (conversations.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1 p-10 text-center">
        <h3 className="font-semibold">{q ? "No chats match" : "No chats yet"}</h3>
        <p className="text-sm text-muted-foreground">
          {q ? "Try another name." : "Message a friend from Friends and your conversations show up here."}
        </p>
      </div>
    );
  }

  return (
    <ul className="divide-y">
      {conversations.map((c) => {
        const muted = isMuted(c.mutedUntil);
        const last = c.lastMessage!;
        const mine = last.senderId === currentUser?.id;
        let preview = last.isDeleted ? "Message deleted" : last.preview;
        if (!preview && last.hasAttachments) preview = "Files";
        // Calls read for each side ("Missed voice call" / "Voice call · No answer").
        const callText = last.call ? describeCall(last.call, mine) : null;
        if (callText) preview = callText.detail ? `${callText.title} · ${callText.detail}` : callText.title;
        const hasUnread = c.unreadCount > 0;
        return (
          <li key={c.roomId}>
            <Link
              href={`/chat/dm/${c.roomId}`}
              className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-muted/50 sm:gap-4 sm:px-5 sm:py-3.5"
            >
              <span className="relative shrink-0">
                <Avatar className="h-10 w-10 border">
                  <AvatarImage src={c.friend.profileImage || undefined} />
                  <AvatarFallback className="bg-muted text-xs font-bold">
                    {c.friend.username.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {activeViewers[c.friend.id] && (
                  <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 border-2 border-card bg-primary" title="Online" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn("truncate text-sm", hasUnread ? "font-bold" : "font-semibold")}>
                    {c.friend.username}
                  </span>
                  <time
                    dateTime={last.createdAt}
                    className={cn("shrink-0 text-xs", hasUnread && !muted ? "font-bold text-primary" : "text-muted-foreground")}
                  >
                    {formatDistanceToNowStrict(new Date(last.createdAt))}
                  </time>
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "flex min-w-0 items-center gap-1 truncate text-sm",
                      hasUnread ? "text-foreground" : "text-muted-foreground",
                      last.isDeleted && "italic",
                    )}
                  >
                    {callText ? (
                      last.call?.kind === "video" ? (
                        <Video className={cn("h-3.5 w-3.5 shrink-0", callText.missed && "text-destructive")} />
                      ) : (
                        <Phone className={cn("h-3.5 w-3.5 shrink-0", callText.missed && "text-destructive")} />
                      )
                    ) : last.isVoice && !last.isDeleted ? (
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      last.hasAttachments && !last.isDeleted && <Paperclip className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {mine && !callText && "You: "}
                      {preview}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {muted && <BellOff className="h-3.5 w-3.5 text-muted-foreground" aria-label={muteLabel(c.mutedUntil)} />}
                    {hasUnread && (
                      <UnreadCount
                        count={c.unreadCount}
                        className={muted ? "bg-muted-foreground/60" : undefined}
                      />
                    )}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function FriendList({ q }: { q: string }) {
  const router = useRouter();
  const activeViewers = useChatStore((state) => state.activeViewers);
  const list = toPagedList<FriendListItemDto>(useFriendList(q));
  const { data: unreadData } = useUnread();
  const unreadByRoom = unreadTotals(unreadData?.data).byRoom;

  const { mutateAsync: getOrCreateDm } = useGetOrCreateDmRoom();
  const { mutateAsync: removeFriend } = useRemoveFriend();
  const { mutateAsync: blockUser } = useBlockUser();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{
    kind: "REMOVE" | "BLOCK";
    user: ChatUserSnippet;
  } | null>(null);

  const openDm = async (friendId: string, dmRoomId: string | null) => {
    if (dmRoomId) {
      router.push(`/chat/dm/${dmRoomId}`);
      return;
    }
    try {
      setOpeningId(friendId);
      const res = await getOrCreateDm(friendId);
      router.push(`/chat/dm/${res.data.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't open the conversation."));
    } finally {
      setOpeningId(null);
    }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    const { kind, user } = confirm;
    setConfirm(null);
    try {
      if (kind === "REMOVE") {
        await removeFriend(user.id);
        toast.success(`${user.username} was removed from your friends.`);
      } else {
        await blockUser({ targetUserId: user.id });
        toast.success(`${user.username} is blocked.`);
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "Something went wrong. Try again."));
    }
  };

  return (
    <>
      <ListBody
        list={list}
        q={q}
        emptyTitle="No friends yet"
        emptyText="Send a friend request from a room's member list. Once they accept, you can message each other."
        getKey={(item) => item.friendshipId}
        renderItem={(item) => (
          <PersonRow
            user={item.friend}
            isOnline={item.friend.presenceStatus === "ONLINE" || !!activeViewers[item.friend.id]}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={openingId === item.friend.id}
              onClick={() => openDm(item.friend.id, item.dmRoomId)}
              aria-label={`Message ${item.friend.username}`}
              className="h-9 w-9 px-0 sm:w-auto sm:px-3"
            >
              {/* An icon on phones, so the name gets the room. */}
              {openingId === item.friend.id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin sm:mr-2" />
              ) : (
                <MessageSquare className="h-4 w-4 sm:hidden" />
              )}
              <span className="hidden sm:inline">Message</span>
            </Button>
            {item.dmRoomId && !isMuted(unreadByRoom.get(item.dmRoomId)?.mutedUntil) && (
              <UnreadCount count={unreadByRoom.get(item.dmRoomId)?.unreadCount ?? 0} />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`More for ${item.friend.username}`}
                className="p-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground"
              >
                <MoreVertical className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem asChild className="cursor-pointer">
                  <Link
                    href={profileHref(item.friend.username, {
                      href: "/chat?tab=FRIENDS&list=FRIENDS",
                      label: "Friends",
                    })}
                  >
                    View profile
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer"
                  onClick={() => setConfirm({ kind: "REMOVE", user: item.friend })}
                >
                  Remove friend
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                  onClick={() => setConfirm({ kind: "BLOCK", user: item.friend })}
                >
                  Block
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </PersonRow>
        )}
      />

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "BLOCK"
                ? `Block ${confirm.user.username}?`
                : `Remove ${confirm?.user.username} from your friends?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "BLOCK"
                ? "They'll be removed from your friends, can't message you or send you requests. You can unblock them later from Blocked."
                : "You won't be able to message each other until one of you sends a new request and the other accepts."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={runConfirmed}
              className={cn(
                confirm?.kind === "BLOCK" &&
                  "bg-destructive text-white hover:bg-destructive/90",
              )}
            >
              {confirm?.kind === "BLOCK" ? "Block" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ReceivedList({ q }: { q: string }) {
  const list = toPagedList<FriendshipDto>(useReceivedFriendRequests(q));
  const { mutateAsync: respond } = useRespondToFriendRequest();
  const [busyId, setBusyId] = useState<string | null>(null);

  const answer = async (requestId: string, username: string, status: "ACCEPTED" | "REJECTED") => {
    try {
      setBusyId(requestId);
      await respond({ requestId, status });
      toast.success(
        status === "ACCEPTED"
          ? `You and ${username} are friends now. You can message each other.`
          : "Request declined.",
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't answer the request."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ListBody
      list={list}
      q={q}
      emptyTitle="No requests waiting"
      emptyText="When someone sends you a friend request, it shows up here."
      getKey={(request) => request.id}
      renderItem={(request) =>
        request.requester && (
          <PersonRow user={request.requester} subtitle="Wants to be your friend">
            <Button
              size="sm"
              disabled={busyId === request.id}
              onClick={() => answer(request.id, request.requester!.username, "ACCEPTED")}
            >
              Accept
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busyId === request.id}
              onClick={() => answer(request.id, request.requester!.username, "REJECTED")}
            >
              Decline
            </Button>
          </PersonRow>
        )
      }
    />
  );
}

function SentList({ q }: { q: string }) {
  const list = toPagedList<FriendshipDto>(useSentFriendRequests(q));
  const { mutateAsync: cancelRequest } = useCancelFriendRequest();
  const [busyId, setBusyId] = useState<string | null>(null);

  const cancel = async (requestId: string) => {
    try {
      setBusyId(requestId);
      await cancelRequest(requestId);
      toast.success("Request cancelled.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't cancel the request."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ListBody
      list={list}
      q={q}
      emptyTitle="No requests sent"
      emptyText="Requests you send wait here until the other person answers."
      getKey={(request) => request.id}
      renderItem={(request) =>
        request.addressee && (
          <PersonRow user={request.addressee} subtitle="Waiting for an answer">
            <Button
              size="sm"
              variant="outline"
              disabled={busyId === request.id}
              onClick={() => cancel(request.id)}
            >
              Cancel request
            </Button>
          </PersonRow>
        )
      }
    />
  );
}

function BlockedList({ q }: { q: string }) {
  const list = toPagedList<ChatUserSnippet>(useBlockedUserList(q));
  const { mutateAsync: unblock } = useUnblockUser();
  const [busyId, setBusyId] = useState<string | null>(null);

  const runUnblock = async (user: ChatUserSnippet) => {
    try {
      setBusyId(user.id);
      await unblock(user.id);
      toast.success(`${user.username} is unblocked.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't unblock."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ListBody
      list={list}
      q={q}
      emptyTitle="No one is blocked"
      emptyText="People you block can't message you or send you friend requests."
      getKey={(user) => user.id}
      renderItem={(user) => (
        <PersonRow user={user}>
          <Button
            size="sm"
            variant="outline"
            disabled={busyId === user.id}
            onClick={() => runUnblock(user)}
          >
            Unblock
          </Button>
        </PersonRow>
      )}
    />
  );
}

// ------------------------------------------------------------------ the tab

/** The lobby's Friends tab: friends, received and sent requests, and blocked people. */
export default function FriendsDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [activeList, setActiveList] = useState<FriendsList>(() => {
    const fromUrl = searchParams.get("list");
    return isFriendsList(fromUrl) ? fromUrl : "CHATS";
  });
  const [searchTerm, setSearchTerm] = useState("");
  const q = useDebounce(searchTerm, 300).trim();

  const { data: pendingData } = usePendingRequests();
  const receivedCount = pendingData?.data.incoming.length ?? 0;
  const { data: unreadData } = useUnread();
  const unreadDirectMessages = unreadTotals(unreadData?.data).directMessages;

  const changeList = (list: FriendsList) => {
    setActiveList(list);
    setSearchTerm("");
    const params = new URLSearchParams(window.location.search);
    if (list === "CHATS") params.delete("list");
    else params.set("list", list);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {LISTS.map((list) => (
          <Button
            key={list.value}
            size="sm"
            variant={activeList === list.value ? "default" : "outline"}
            onClick={() => changeList(list.value)}
            className="gap-2"
          >
            {list.label}
            {list.value === "CHATS" && unreadDirectMessages > 0 && (
              <span
                className={cn(
                  "min-w-5 px-1 text-xs font-bold",
                  activeList === "CHATS"
                    ? "bg-primary-foreground text-primary"
                    : "bg-primary text-primary-foreground",
                )}
              >
                {unreadDirectMessages > 99 ? "99+" : unreadDirectMessages}
              </span>
            )}
            {list.value === "RECEIVED" && receivedCount > 0 && (
              <span
                className={cn(
                  "min-w-5 px-1 text-xs font-bold",
                  activeList === "RECEIVED"
                    ? "bg-primary-foreground text-primary"
                    : "bg-primary text-primary-foreground",
                )}
              >
                {receivedCount}
              </span>
            )}
          </Button>
        ))}
      </div>

      <Card className="gap-0 overflow-hidden border bg-card p-0">
        <div className="border-b p-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/50" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={SEARCH_PLACEHOLDERS[activeList]}
              className="h-10 bg-background/50 pl-9 text-base md:text-sm"
            />
          </div>
        </div>

        {activeList === "CHATS" && <ChatsList q={q} />}
        {activeList === "FRIENDS" && <FriendList q={q} />}
        {activeList === "RECEIVED" && <ReceivedList q={q} />}
        {activeList === "SENT" && <SentList q={q} />}
        {activeList === "BLOCKED" && <BlockedList q={q} />}
      </Card>
    </div>
  );
}
