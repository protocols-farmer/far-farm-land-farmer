//src/components/pages/chat/DirectMessageRoom.tsx
"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";

import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { isAdminRole } from "@/lib/features/admin/adminQueries";
import type { UserRole } from "@/lib/features/auth/authTypes";
import { profileHref } from "@/lib/features/profile/profileReturn";

import { useChatWebSocket } from "@/hooks/useChatWebSocket";
import { useRoomRead } from "@/hooks/useRoomRead";
import MuteMenu from "./MuteMenu";
import { WsClientAction } from "@/lib/features/chat/chatTypes";

import MessageFeed from "./MessageFeed";
import ChatInput from "./ChatInput";
import { useBlockUser, useRemoveFriend, useRoom } from "@/lib/features/chat/chatQueries";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ArrowLeft, Loader2, MoreVertical, Phone, Shield, Video } from "lucide-react";
import { startCall } from "@/lib/features/chat/callEngine";
import { useCallStore } from "@/lib/stores/callStore";
import { cn } from "@/lib/utils";

interface DirectMessageRoomProps {
  roomId: string;
}

export default function DirectMessageRoom({ roomId }: DirectMessageRoomProps) {
  const router = useRouter();
  const pathname = usePathname();
  const setActiveRoom = useChatStore((state) => state.setActiveRoom);
  const clearChatState = useChatStore((state) => state.clearChatState);

  const { data: currentUser } = useMe();
  const isAuthenticated = Boolean(currentUser);
  const roomRoster = useChatStore((state) => state.roomRoster);
  const activeViewers = useChatStore((state) => state.activeViewers);

  const { sendWebSocketMessage, isConnected } = useChatWebSocket();

  // Opened from a link or after a refresh: only the two friends can be here.
  const { data: roomResponse, isError: isRoomMissing } = useRoom(roomId, isAuthenticated);
  const room = roomResponse?.data;
  useEffect(() => {
    if (isRoomMissing) {
      toast.error("That conversation doesn't exist.", { id: "dm-missing" });
      router.replace("/chat?tab=FRIENDS");
      return;
    }
    if (room && !room.isDirectMessage) router.replace(`/chat/pub/${roomId}`);
  }, [isRoomMissing, room, roomId, router]);
  const { marker: unreadMarker, isNoted: isUnreadNoted } = useRoomRead(roomId, room?.isMember === true);
  const { mutateAsync: removeFriend } = useRemoveFriend();
  const { mutateAsync: blockUser } = useBlockUser();
  const [confirm, setConfirm] = useState<"REMOVE" | "BLOCK" | null>(null);

  useEffect(() => {
    if (roomId) {
      setActiveRoom(roomId);
    }
    if (isConnected && roomId && room?.isMember) {
      sendWebSocketMessage(WsClientAction.SUBSCRIBE_ROOM, roomId, {});
    }
    return () => {
      if (isConnected && roomId && room?.isMember) {
        sendWebSocketMessage(WsClientAction.UNSUBSCRIBE_ROOM, roomId, {});
      }
      clearChatState();
    };
  }, [isConnected, roomId, room?.isMember, sendWebSocketMessage, setActiveRoom, clearChatState]);

  const friendMember = roomRoster.find((m) => m.id !== currentUser?.id);
  // One call at a time: the call buttons rest while one is on.
  const isInCall = useCallStore((s) => s.phase !== "idle");

  const isOnline = friendMember ? !!activeViewers[friendMember.id] : false;

  if (!friendMember || !isUnreadNoted) {
    return (
      <div className="flex min-h-0 flex-1 w-full items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Kept out of sight in the header menu, behind a confirmation.
  const runConfirmed = async () => {
    const kind = confirm;
    setConfirm(null);
    try {
      if (kind === "REMOVE") {
        await removeFriend(friendMember.id);
        toast.success(`${friendMember.username} was removed from your friends.`);
      } else if (kind === "BLOCK") {
        await blockUser({ targetUserId: friendMember.id });
        toast.success(`${friendMember.username} is blocked.`);
      }
      router.push("/chat?tab=FRIENDS");
    } catch (error) {
      toast.error(getErrorMessage(error, "Something went wrong. Try again."));
    }
  };

  return (
    <div className="flex flex-col min-h-0 flex-1 w-full bg-background relative overflow-hidden">
      {/* --- DM HEADER --- */}
      <header className="z-10 flex shrink-0 items-center justify-between gap-2 border-b bg-card px-2 py-2 sm:gap-4 sm:px-4 sm:py-3 md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-4">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push("/chat?tab=FRIENDS")}
            aria-label="Back to friends"
            title="Back to friends"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>

          <div className="flex min-w-0 items-center gap-3">
            <div className="relative shrink-0">
              <Avatar className="h-9 w-9 border border-border sm:h-10 sm:w-10">
                <AvatarImage src={friendMember.profileImage || undefined} />
                <AvatarFallback className="bg-muted text-sm font-bold">
                  {friendMember.username.slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div
                className={cn(
                  "absolute -bottom-1 -right-1 h-3 w-3 border border-background",
                  isOnline ? "bg-primary" : "bg-muted-foreground/40",
                )}
              />
            </div>
            <div className="flex flex-col min-w-0">
              <h1 className="flex min-w-0 items-center gap-2 text-base font-bold sm:text-lg">
                <span className="truncate">{friendMember.username}</span>
                {isAdminRole(friendMember.systemRole as UserRole | undefined) && (
                  <span title="Site admin" className="flex items-center">
                    <Shield className="h-4 w-4 text-primary" />
                  </span>
                )}
              </h1>
              <p
                className={cn(
                  "text-xs font-bold ",
                  isOnline ? "text-primary" : "text-muted-foreground",
                )}
              >
                {isOnline ? "Online" : "Offline"}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
        {(["audio", "video"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() =>
              void startCall(roomId, kind, {
                id: friendMember.id,
                username: friendMember.username,
                profileImage: friendMember.profileImage ?? null,
              })
            }
            disabled={isInCall}
            aria-label={kind === "video" ? `Video call ${friendMember.username}` : `Voice call ${friendMember.username}`}
            title={kind === "video" ? "Video call" : "Voice call"}
            className="p-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            {kind === "video" ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Conversation options"
            className="p-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground"
          >
            <MoreVertical className="h-5 w-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem asChild className="cursor-pointer">
              <Link
                href={profileHref(friendMember.username, {
                  href: pathname,
                  label: `your chat with ${friendMember.username}`,
                })}
              >
                View profile
              </Link>
            </DropdownMenuItem>
            <MuteMenu roomId={roomId} className="cursor-pointer" />
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer" onClick={() => setConfirm("REMOVE")}>
              Remove friend
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
              onClick={() => setConfirm("BLOCK")}
            >
              Block
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </header>

      {/* --- DM BODY --- */}
      <div className="flex flex-1 overflow-hidden">
        {/* Main Feed */}
        <main className="flex-1 flex flex-col relative min-w-0 min-h-0 bg-muted/5">
          <MessageFeed
            roomId={roomId}
            roomName={`your conversation with ${friendMember.username}`}
            sendWebSocketMessage={sendWebSocketMessage}
            unreadMarker={unreadMarker}
          />
          <div className="shrink-0 border-t bg-card">
            <div className="mx-auto w-full max-w-4xl px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4 sm:py-4 md:px-8">
              <ChatInput roomId={roomId} />
            </div>
          </div>
        </main>

      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "BLOCK"
                ? `Block ${friendMember.username}?`
                : `Remove ${friendMember.username} from your friends?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "BLOCK"
                ? "They'll be removed from your friends and can't message you or send you requests. You can unblock them from Chat, Friends, Blocked."
                : "You won't be able to message each other until one of you sends a new request and the other accepts."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={runConfirmed}
              className={confirm === "BLOCK" ? "bg-destructive text-white hover:bg-destructive/90" : undefined}
            >
              {confirm === "BLOCK" ? "Block" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
