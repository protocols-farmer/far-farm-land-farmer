//src/components/pages/chat/ChatRoomLayout.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Crown, GraduationCap, LogOut, MoreVertical, PanelRight, Pencil, Search, ShieldCheck, Trash2, Users, X } from "lucide-react";
import toast from "react-hot-toast";
import { isApiError } from "@/lib/api/client";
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
import { useLeaveRoom } from "@/lib/features/chat/chatQueries";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import ChatSearchDrawer from "./ChatSearchDrawer";
import AdminCommandCenter from "./AdminCommandCenter";
import CommandHelpDialog from "./CommandHelpDialog";
import RoomInfoDialog from "./RoomInfoDialog";
import RoomOwnerDialogs, { type OwnerDialog } from "./RoomOwnerDialogs";
import MuteMenu from "./MuteMenu";
import type { ChatRoomSummary } from "@/lib/features/chat/chatTypes";
import { cn } from "@/lib/utils";

import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { isRoomModerator } from "@/lib/features/chat/chatPermissions";

interface ChatRoomLayoutProps {
  roomId: string;
  roomName?: string;
  /** The room, for the About dialog (not for direct messages). */
  room?: ChatRoomSummary | null;
  children: React.ReactNode;
  sidebar: React.ReactNode;
  input: React.ReactNode;
}

export default function ChatRoomLayout({
  roomId,
  roomName = "Room",
  room = null,
  children,
  sidebar,
  input,
}: ChatRoomLayoutProps) {
  const router = useRouter();
  const setCommandHelpOpen = useChatStore((state) => state.setCommandHelpOpen);
  const setJumpToMessage = useChatStore((state) => state.setJumpToMessage);
  const [searchInput, setSearchInput] = useState("");
  const [activeSearchQuery, setActiveSearchQuery] = useState("");
  const [isSearchDrawerOpen, setIsSearchDrawerOpen] = useState(false);
  const [isSearchOpenOnMobile, setIsSearchOpenOnMobile] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMembersSheetOpen, setIsMembersSheetOpen] = useState(false);
  const [view, setView] = useState<"CHAT" | "MODERATION">("CHAT");
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [ownerDialog, setOwnerDialog] = useState<OwnerDialog>(null);

  const { data: currentUser } = useMe();
  const roomRoster = useChatStore((state) => state.roomRoster);
  const activeViewers = useChatStore((state) => state.activeViewers);

  const myRosterData = roomRoster?.find((m) => m.id === currentUser?.id);
  // The room is run by its own moderators (the owner is the top one); site admins
  // don't moderate rooms.
  const isModerator = isRoomModerator(myRosterData);
  const isOwner = !!currentUser?.id && room?.ownerId === currentUser.id;
  const classHref = room?.learnClassId ? `/learn/classes/${room.learnClassId}` : null;

  const [isLeaveConfirmOpen, setIsLeaveConfirmOpen] = useState(false);
  const { mutateAsync: leaveRoom, isPending: isLeaving } = useLeaveRoom();
  const confirmLeave = async () => {
    try {
      await leaveRoom({ roomId });
      toast.success(`You left ${roomName}.`);
      router.push("/chat");
    } catch (error) {
      const message = (isApiError(error) ? error.message : undefined);
      toast.error(message ?? "Couldn't leave the room.");
    }
  };

  const onlineCount = Object.keys(activeViewers).length;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = searchInput.trim();
    if (query.length >= 2) {
      setActiveSearchQuery(query);
      setIsSearchDrawerOpen(true);
    }
  };

  const searchForm = (
    <form onSubmit={handleSearchSubmit} className="group relative flex w-full items-center">
      <Search className="absolute left-3 h-4 w-4 text-muted-foreground transition-colors group-focus-within:text-primary" />
      <Input
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search messages..."
        aria-label="Search messages in this room"
        className="h-10 w-full border bg-background/50 pl-9 text-base md:text-sm focus-visible:ring-1 focus-visible:ring-primary"
      />
    </form>
  );

  return (
    <div className="relative flex min-h-0 flex-1 w-full flex-col overflow-hidden bg-background">
      {/* --- ROOM HEADER ---
          Phones: back, name, then icons (search, members, moderation) and a "⋯" with
          About and Commands. Wider screens show the words. */}
      <header className="z-10 flex shrink-0 items-center gap-1 border-b bg-card px-2 py-2 sm:gap-3 sm:px-4 sm:py-3 md:gap-4 md:px-6">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => router.push("/chat")}
          aria-label="Back to rooms"
          title="Back to rooms"
          className="shrink-0"
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>

        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-base font-bold leading-tight sm:text-lg">{roomName}</h1>
          <p className="truncate text-xs text-muted-foreground">
            <span>
              {roomRoster.length} {roomRoster.length === 1 ? "member" : "members"}
            </span>
            {/* Under 360px there's only room for the member count. */}
            <span className="ml-3 max-[359px]:hidden">{onlineCount} online</span>
          </p>
        </div>

        <div className="hidden w-full max-w-xs md:block">{searchForm}</div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          {classHref && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="hidden h-9 gap-1.5 font-bold sm:inline-flex"
              title="Back to class"
            >
              <Link href={classHref}>
                <GraduationCap className="h-4 w-4" />
                <span>Class</span>
              </Link>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            onClick={() => setIsSearchOpenOnMobile((open) => !open)}
            aria-label={isSearchOpenOnMobile ? "Close search" : "Search messages"}
          >
            {isSearchOpenOnMobile ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
          </Button>

          {/* About and Commands: words from 640px, a "⋯" menu below. */}
          {room && (
            <Button
              variant="ghost"
              size="sm"
              className="hidden sm:inline-flex"
              onClick={() => setIsAboutOpen(true)}
              title="About this room"
            >
              About
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="hidden sm:inline-flex"
            onClick={() => setCommandHelpOpen(true)}
            title="Chat commands"
          >
            Commands
          </Button>

          {isModerator && (
            <Button
              variant={view === "MODERATION" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setView(view === "MODERATION" ? "CHAT" : "MODERATION")}
              className="h-9 w-9 gap-2 px-0 sm:w-auto sm:px-3"
              aria-label={view === "MODERATION" ? "Back to the chat" : "Moderation"}
              title={view === "MODERATION" ? "Back to the chat" : "Moderation"}
            >
              <ShieldCheck className="h-4 w-4" />
              <span className="hidden sm:inline">
                {view === "MODERATION" ? "Back to chat" : "Moderation"}
              </span>
            </Button>
          )}

          {/* Members: a drawer below 1024px, the side panel from 1024px. */}
          {sidebar && view === "CHAT" && (
            <>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsMembersSheetOpen(true)}
                className="lg:hidden"
                aria-label="Show members"
                title="Members"
              >
                <Users className="h-5 w-5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsSidebarOpen((open) => !open)}
                className="hidden lg:inline-flex"
                aria-label={isSidebarOpen ? "Hide members" : "Show members"}
                title={isSidebarOpen ? "Hide members" : "Show members"}
              >
                <PanelRight className="h-5 w-5" />
              </Button>
            </>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="More"
                // Mute is always here; the owner also edits, hands over and deletes here.
                className={cn(!room && "sm:hidden")}
              >
                <MoreVertical className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {room && (
                <DropdownMenuItem className="sm:hidden" onSelect={() => setIsAboutOpen(true)}>
                  About this room
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="sm:hidden" onSelect={() => setCommandHelpOpen(true)}>
                Commands
              </DropdownMenuItem>
              {classHref && (
                <DropdownMenuItem asChild className="sm:hidden">
                  <Link href={classHref}>
                    <GraduationCap className="mr-2 h-4 w-4" />
                    Open class
                  </Link>
                </DropdownMenuItem>
              )}
              {room && <MuteMenu roomId={roomId} />}
              {room && isOwner && !classHref && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setOwnerDialog("EDIT")}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit room
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setOwnerDialog("TRANSFER")}>
                    <Crown className="mr-2 h-4 w-4" />
                    Hand over room
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => setOwnerDialog("DELETE")}
                    className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete room
                  </DropdownMenuItem>
                </>
              )}
              {/* The owner hands the room over first, then can leave. Class rooms are left via the class page. */}
              {room && !isOwner && !classHref && (
                <DropdownMenuItem
                  onSelect={() => setIsLeaveConfirmOpen(true)}
                  className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Leave room
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {isSearchOpenOnMobile && (
        <div className="shrink-0 border-b bg-card px-3 py-2 md:hidden">{searchForm}</div>
      )}

      {/* --- ROOM BODY --- */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="relative flex min-w-0 flex-1 flex-col bg-muted/5">
          {view === "MODERATION" && isModerator ? (
            <AdminCommandCenter
              roomId={roomId}
              onJumpToMessage={(messageId) => {
                setJumpToMessage(messageId);
                setView("CHAT");
              }}
            />
          ) : (
            <>
              {children}
              <div className="shrink-0 border-t bg-card">
                <div className="mx-auto w-full max-w-4xl px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4 sm:py-4 md:px-8">
                  {input}
                </div>
              </div>
            </>
          )}
        </main>

        {view === "CHAT" && sidebar && isSidebarOpen && (
          <aside className="hidden w-72 shrink-0 flex-col border-l bg-card lg:flex xl:w-80">
            {sidebar}
          </aside>
        )}
      </div>

      {/* Members on phones and tablets: the same list, in a drawer. */}
      {sidebar && (
        <Sheet open={isMembersSheetOpen} onOpenChange={setIsMembersSheetOpen}>
          <SheetContent side="right" className="w-[85vw] max-w-sm gap-0 p-0 lg:hidden">
            <SheetTitle className="sr-only">Room members</SheetTitle>
            {sidebar}
          </SheetContent>
        </Sheet>
      )}

      <AlertDialog open={isLeaveConfirmOpen} onOpenChange={setIsLeaveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave {roomName}?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves your rooms. You can join again from the lobby whenever you like.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLeaving}>Stay</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                confirmLeave();
              }}
              disabled={isLeaving}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isLeaving ? "Leaving..." : "Leave room"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CommandHelpDialog isModerator={isModerator} />
      {room && <RoomInfoDialog room={room} open={isAboutOpen} onOpenChange={setIsAboutOpen} />}
      {room && isOwner && <RoomOwnerDialogs room={room} open={ownerDialog} onOpenChange={setOwnerDialog} />}

      {isSearchDrawerOpen && (
        <ChatSearchDrawer
          roomId={roomId}
          searchQuery={activeSearchQuery}
          isOpen={isSearchDrawerOpen}
          onClose={() => setIsSearchDrawerOpen(false)}
        />
      )}
    </div>
  );
}
