//src/components/pages/chat/ChatLobby.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useForm, useWatch, Resolver } from "react-hook-form";
import { isMuted, muteLabel, unreadTotals } from "@/lib/features/chat/chatUnread";
import { UnreadCount, UnreadDot } from "./ChatUnreadBadge";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";

import { useMe } from "@/lib/features/auth/authQueries";
import {
  useCreateRoom,
  useJoinRoom,
  usePendingRequests,
  usePublicRooms,
  useUnread,
} from "@/lib/features/chat/chatQueries";
import {
  joinRoomSchema,
  JoinRoomFormValues,
  createRoomSchema,
  CreateRoomFormValues,
} from "@/lib/features/chat/chatSchema";
import type { ChatRoomScope, ChatRoomSummary } from "@/lib/features/chat/chatTypes";
import {
  CHAT_ROOM_CATEGORIES,
  CHAT_ROOM_CATEGORY_LABELS,
  isChatRoomCategory,
  type ChatRoomCategory,
} from "@/lib/features/chat/chatCategories";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { BellOff, GraduationCap, Loader2, Lock, Search, Users, X } from "lucide-react";
import { FlourishOrnate } from "@/components/shared/flourishes";
import { cn } from "@/lib/utils";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";

import FriendsDashboard from "./FriendsDashboard";

const PRESET_COLORS = [
  "#10b981",
  "#ef4444",
  "#3b82f6",
  "#eab308",
  "#d946ef",
  "#f97316",
];

type LobbyTab = "ALL" | "JOINED" | "FRIENDS";

const TABS: { value: LobbyTab; label: string }[] = [
  { value: "ALL", label: "All rooms" },
  { value: "JOINED", label: "Joined" },
  { value: "FRIENDS", label: "Friends" },
];

const isLobbyTab = (value: string | null): value is LobbyTab =>
  TABS.some((tab) => tab.value === value);

const numberFormat = new Intl.NumberFormat("en-US");

const RoomCardSkeleton = () => (
  <div className="flex flex-col gap-3 border bg-card p-5">
    <Skeleton className="h-3 w-24" />
    <Skeleton className="h-5 w-2/3" />
    <Skeleton className="h-4 w-full" />
    <Skeleton className="h-4 w-4/5" />
    <Skeleton className="mt-2 h-9 w-full" />
  </div>
);

function RoomCard({
  room,
  onOpen,
  onJoin,
}: {
  room: ChatRoomSummary;
  onOpen: () => void;
  onJoin: () => void;
}) {
  // Mentions as a number; new messages with nothing for you as a dot. Muted: dot only.
  const { data: unread } = useUnread(room.isMember);
  const unreadRow = unread?.data?.find((r) => r.roomId === room.id);
  const muted = isMuted(unreadRow?.mutedUntil);
  const mentions = unreadRow && !muted ? unreadRow.mentionCount : 0;
  const hasNew = !!unreadRow && unreadRow.unreadCount > 0;
  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-5 transition-colors hover:border-primary/60">
      {/* The site's corner flourishes, shown on hover like the other cards. */}
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-bold text-muted-foreground">
          {room.learnClassId ? (
            <>
              <GraduationCap className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="text-primary">Class</span>
              <span>· Private</span>
            </>
          ) : room.isPrivate ? (
            <>
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Private</span>
            </>
          ) : (
            CHAT_ROOM_CATEGORY_LABELS[room.category]
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {muted && <BellOff className="h-3.5 w-3.5 text-muted-foreground" aria-label={muteLabel(unreadRow?.mutedUntil)} />}
          {mentions > 0 ? (
            <UnreadCount count={mentions} label={`${mentions} for you`} />
          ) : (
            hasNew && <UnreadDot />
          )}
        </span>
      </div>

      <h2 className="line-clamp-1 break-all text-lg font-semibold" title={room.name}>
        {room.name}
      </h2>

      <p
        className={cn(
          "line-clamp-2 min-h-10 text-sm leading-5",
          room.description ? "text-muted-foreground" : "italic text-muted-foreground/60",
        )}
      >
        {room.description || "No description yet."}
      </p>

      <div className="mt-auto flex items-center justify-between gap-3 pt-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          {numberFormat.format(room.membersCount)}{" "}
          {room.membersCount === 1 ? "member" : "members"}
        </span>
        {room.isMember ? (
          <Button size="sm" variant="secondary" onClick={onOpen} className="font-bold">
            Open
          </Button>
        ) : (
          <Button size="sm" onClick={onJoin} className="font-bold">
            Join
          </Button>
        )}
      </div>
    </Card>
  );
}

function RoomBrowser({
  scope,
  onOpenRoom,
  onJoinRoom,
  onCreateRoom,
}: {
  scope: ChatRoomScope;
  onOpenRoom: (room: ChatRoomSummary) => void;
  onJoinRoom: (room: ChatRoomSummary) => void;
  onCreateRoom: (() => void) | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [searchTerm, setSearchTerm] = useState(searchParams.get("q") || "");
  const [category, setCategory] = useState<ChatRoomCategory | null>(() => {
    const fromUrl = searchParams.get("category");
    return isChatRoomCategory(fromUrl) ? fromUrl : null;
  });
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const q = debouncedSearchTerm.trim();

  // Keep the filters in the address, so a refresh or a shared link shows the same list.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (q) params.set("q", q);
    else params.delete("q");
    if (category) params.set("category", category);
    else params.delete("category");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [q, category, pathname, router]);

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
  } = usePublicRooms({ scope, q, category });

  // A room already shown is never shown twice (new rooms can shift the pages).
  const rooms: ChatRoomSummary[] = [];
  const seenRoomIds = new Set<string>();
  for (const page of data?.pages ?? []) {
    for (const room of page.data) {
      if (seenRoomIds.has(room.id)) continue;
      seenRoomIds.add(room.id);
      rooms.push(room);
    }
  }

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  };

  const sentinelRef = useIntersectionObserver({
    onIntersect: loadMore,
    enabled: hasNextPage && !isFetchNextPageError,
  });

  const hasActiveFilters = searchTerm !== "" || category !== null;
  const clearFilters = () => {
    setSearchTerm("");
    setCategory(null);
  };

  const showingText =
    rooms.length === 0
      ? "No rooms"
      : `Showing ${rooms.length} ${rooms.length === 1 ? "room" : "rooms"}`;

  return (
    <div className="space-y-6">
      <Card className="border bg-card p-4 md:p-5">
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="relative grow">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/50" />
            <Input
              placeholder="Search rooms by name or description..."
              className="h-11 border bg-background/50 pl-9 text-base md:text-sm"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 hover:bg-transparent"
                onClick={() => setSearchTerm("")}
                aria-label="Clear search"
              >
                <X className="h-3 w-3 text-muted-foreground/30" />
              </Button>
            )}
          </div>
          <Select
            value={category ?? "all"}
            onValueChange={(value) => setCategory(isChatRoomCategory(value) ? value : null)}
          >
            <SelectTrigger className="h-11 border-border/40 bg-background/50 text-xs font-bold md:w-52">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs font-medium">
                All categories
              </SelectItem>
              {CHAT_ROOM_CATEGORIES.map((value) => (
                <SelectItem key={value} value={value} className="text-xs font-medium">
                  {CHAT_ROOM_CATEGORY_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Card>

      <div>
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-bold text-muted-foreground/60">
            {isFetching && !isFetchingNextPage ? "Fetching rooms..." : showingText}
          </p>
          {hasActiveFilters && (
            <Button
              variant="link"
              size="sm"
              onClick={clearFilters}
              className="h-auto p-0 text-xs font-bold text-primary decoration-primary/30"
            >
              Reset filters
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <RoomCardSkeleton key={i} />
            ))}
          </div>
        ) : isError && rooms.length === 0 ? (
          <div className="flex flex-col items-center justify-center border border-dashed bg-muted/20 p-12">
            <h3 className="font-bold">Connection error</h3>
            <p className="mt-1 text-xs font-medium text-muted-foreground">
              We couldn&apos;t load the rooms.
            </p>
            <Button
              onClick={() => refetch()}
              variant="outline"
              size="sm"
              className="mt-4 text-xs font-bold"
            >
              Retry
            </Button>
          </div>
        ) : rooms.length > 0 ? (
          <>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {rooms.map((room) => (
                <RoomCard
                  key={room.id}
                  room={room}
                  onOpen={() => onOpenRoom(room)}
                  onJoin={() => onJoinRoom(room)}
                />
              ))}
            </div>

            <div
              ref={sentinelRef}
              className="flex min-h-25 flex-col items-center justify-center py-10"
            >
              {isFetchingNextPage && (
                <div className="flex flex-col items-center gap-2 animate-in fade-in zoom-in duration-300">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <span className="text-xs font-bold text-muted-foreground/40">
                    Loading more...
                  </span>
                </div>
              )}
              {isFetchNextPageError && (
                <div className="flex flex-col items-center gap-3 animate-in slide-in-from-bottom-2 duration-300">
                  <span className="text-xs font-bold text-destructive/60">
                    Failed to load more rooms
                  </span>
                  <Button
                    onClick={() => fetchNextPage()}
                    variant="outline"
                    size="sm"
                    className="border-destructive/20 px-6 text-xs font-bold text-destructive/70 hover:bg-destructive/5"
                  >
                    Try again
                  </Button>
                </div>
              )}
              {!hasNextPage && (
                <div className="flex w-full items-center gap-4">
                  <div className="h-px flex-1 bg-border/30" />
                  <span className="text-xs font-bold text-muted-foreground/40">
                    End of the line
                  </span>
                  <div className="h-px flex-1 bg-border/30" />
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center border border-dashed bg-muted/10 p-16 text-center">
            <h3 className="text-lg font-bold">
              {q
                ? `No rooms match "${q}"`
                : scope === "joined" && !category
                  ? "You haven't joined any rooms yet"
                  : "No rooms here yet"}
            </h3>
            <p className="mt-1 text-sm font-medium text-muted-foreground">
              {q || category
                ? "Try different words or another category."
                : scope === "joined"
                  ? "Find one you like under All rooms and join it."
                  : "Be the first to start one."}
            </p>
            {onCreateRoom && !q && (
              <Button variant="outline" size="sm" onClick={onCreateRoom} className="mt-4 text-xs font-bold">
                Create a room
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ChatLobby() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: currentUser } = useMe();

  const { mutateAsync: joinRoom, isPending: isJoining } = useJoinRoom();
  const { mutateAsync: createRoom, isPending: isCreating } = useCreateRoom();

  const [activeTab, setActiveTab] = useState<LobbyTab>(() => {
    const fromUrl = searchParams.get("tab");
    return isLobbyTab(fromUrl) ? fromUrl : "ALL";
  });
  const [selectedRoom, setSelectedRoom] = useState<ChatRoomSummary | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const changeTab = (tab: LobbyTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(window.location.search);
    if (tab === "ALL") params.delete("tab");
    else params.set("tab", tab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const openRoom = (room: ChatRoomSummary) => {
    router.push(`/chat/pub/${room.id}`);
  };

  const joinForm = useForm<JoinRoomFormValues>({
    resolver: zodResolver(joinRoomSchema),
    defaultValues: { textColor: "#10b981" },
  });

  const selectedColor = useWatch({ control: joinForm.control, name: "textColor" });

  const handleOpenJoinModal = (room: ChatRoomSummary) => {
    setSelectedRoom(room);
    joinForm.reset({ textColor: "#10b981" });
  };

  const onJoinSubmit = async (data: JoinRoomFormValues) => {
    if (!selectedRoom) return;
    try {
      await joinRoom({
        roomId: selectedRoom.id,
        textColor: data.textColor,
      });
      toast.success(`You joined ${selectedRoom.name}.`);
      openRoom(selectedRoom);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't join the room."));
    }
  };

  const createForm = useForm<CreateRoomFormValues>({
    resolver: zodResolver(createRoomSchema) as Resolver<CreateRoomFormValues>,
    defaultValues: { name: "", description: "", category: undefined },
  });

  const nameWatch = useWatch({ control: createForm.control, name: "name" }) || "";
  const descWatch = useWatch({ control: createForm.control, name: "description" }) || "";

  const onCreateSubmit = async (data: CreateRoomFormValues) => {
    try {
      const res = await createRoom({ ...data, isPublic: true, slowModeDelay: 0 });
      toast.success("Room created.");
      setIsCreateModalOpen(false);
      createForm.reset();
      router.push(`/chat/pub/${res.data.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't create the room."));
    }
  };

  const openCreate = currentUser ? () => setIsCreateModalOpen(true) : null;

  const { data: unreadNow } = useUnread();
  const unreadTotalsNow = unreadTotals(unreadNow?.data);
  const { data: pendingNow } = usePendingRequests();
  const incomingRequestCount = pendingNow?.data?.incoming?.length ?? 0;

  return (
    <Page className="space-y-5 sm:space-y-8">
      <PageHeader
        title="Chat"
        // On phones chat's top bar already says where you are: keep the first screen for rooms.
        description={<span className="hidden sm:inline">Talk in public rooms or message your friends.</span>}
        actions={
          openCreate &&
          activeTab !== "FRIENDS" && (
            <Button variant="outline" onClick={openCreate}>
              Create room
            </Button>
          )
        }
      />

      <div className="flex gap-6 border-b">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => changeTab(tab.value)}
            className={cn(
              "-mb-px border-b-2 px-1 pb-3 text-sm font-medium transition-colors",
              activeTab === tab.value
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {tab.value === "JOINED" && unreadTotalsNow.roomMentions > 0 && (
              <UnreadCount count={unreadTotalsNow.roomMentions} className="ml-1.5" label={`${unreadTotalsNow.roomMentions} mentions`} />
            )}
            {tab.value === "FRIENDS" && unreadTotalsNow.directMessages + incomingRequestCount > 0 && (
              <UnreadCount
                count={unreadTotalsNow.directMessages + incomingRequestCount}
                className="ml-1.5"
                label={`${unreadTotalsNow.directMessages} unread messages, ${incomingRequestCount} friend requests`}
              />
            )}
          </button>
        ))}
      </div>

      {activeTab === "FRIENDS" ? (
        <FriendsDashboard />
      ) : (
        <RoomBrowser
          key={activeTab}
          scope={activeTab === "JOINED" ? "joined" : "all"}
          onOpenRoom={openRoom}
          onJoinRoom={handleOpenJoinModal}
          onCreateRoom={openCreate}
        />
      )}

      {/* Create room */}
      <Dialog
        open={isCreateModalOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsCreateModalOpen(false);
            createForm.reset();
          }
        }}
      >
        <DialogContent className="border bg-background sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">Create a room</DialogTitle>
            <DialogDescription>
              Anyone can find and join it. You&apos;ll be its owner and can choose moderators.
            </DialogDescription>
          </DialogHeader>
          <Form {...createForm}>
            <form onSubmit={createForm.handleSubmit(onCreateSubmit)} className="space-y-6 py-2">
              <FormField
                control={createForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>
                        Room name <span className="font-bold text-destructive">*</span>
                      </FormLabel>
                      <span
                        className={cn(
                          "text-xs font-bold transition-colors",
                          nameWatch.length > 50 ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {nameWatch.length} / 50
                      </span>
                    </div>
                    <FormControl>
                      <Input
                        placeholder="e.g. Rust beginners"
                        {...field}
                        className="border focus-visible:border-primary focus-visible:ring-0"
                      />
                    </FormControl>
                    <FormMessage className="text-xs font-bold" />
                  </FormItem>
                )}
              />
              <FormField
                control={createForm.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Category <span className="font-bold text-destructive">*</span>
                    </FormLabel>
                    <Select value={field.value ?? ""} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full border">
                          <SelectValue placeholder="Pick what the room is about" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {CHAT_ROOM_CATEGORIES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {CHAT_ROOM_CATEGORY_LABELS[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage className="text-xs font-bold" />
                  </FormItem>
                )}
              />
              <FormField
                control={createForm.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>Description</FormLabel>
                      <span
                        className={cn(
                          "text-xs font-bold transition-colors",
                          descWatch.length > 200 ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {descWatch.length} / 200
                      </span>
                    </div>
                    <FormControl>
                      <Textarea
                        placeholder="What is this room about? Who should join?"
                        {...field}
                        className="resize-none border text-base md:text-sm focus-visible:border-primary focus-visible:ring-0"
                        rows={3}
                      />
                    </FormControl>
                    <FormMessage className="text-xs font-bold" />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="text-xs font-bold"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isCreating} className="px-8 text-xs font-bold">
                  {isCreating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Create
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Join room: pick a name colour, then join */}
      <Dialog open={!!selectedRoom} onOpenChange={(open) => !open && setSelectedRoom(null)}>
        <DialogContent className="border bg-background sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">Join {selectedRoom?.name}</DialogTitle>
            <DialogDescription>
              Pick the colour your name shows in. You can change it later.
            </DialogDescription>
          </DialogHeader>
          <Form {...joinForm}>
            <form onSubmit={joinForm.handleSubmit(onJoinSubmit)} className="space-y-6 py-2">
              <FormField
                control={joinForm.control}
                name="textColor"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name colour</FormLabel>
                    <div className="mb-2 flex flex-wrap gap-3">
                      {PRESET_COLORS.map((color) => (
                        <button
                          type="button"
                          key={color}
                          aria-label={`Use ${color}`}
                          onClick={() =>
                            joinForm.setValue("textColor", color, { shouldValidate: true })
                          }
                          className={cn(
                            "h-9 w-9 cursor-pointer border-2 transition-all",
                            selectedColor === color
                              ? "scale-110 border-foreground"
                              : "border-transparent opacity-60 hover:opacity-100",
                          )}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                    <FormControl>
                      <Input
                        {...field}
                        className="border font-mono focus-visible:border-primary focus-visible:ring-0"
                        placeholder="#000000"
                      />
                    </FormControl>
                    <FormMessage className="text-xs font-bold" />
                  </FormItem>
                )}
              />

              <div className="border bg-muted/20 p-4">
                <p className="mb-1 text-xs font-bold text-muted-foreground">Preview</p>
                <p className="text-sm">
                  <span className="font-bold" style={{ color: selectedColor }}>
                    {currentUser?.username ?? "you"}
                  </span>{" "}
                  <span className="text-muted-foreground">Hi everyone!</span>
                </p>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedRoom(null)}
                  className="text-xs font-bold"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isJoining} className="px-8 text-xs font-bold">
                  {isJoining && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Join room
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
