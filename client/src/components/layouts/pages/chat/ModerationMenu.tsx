//src/components/pages/chat/ModerationMenu.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";
import { Check } from "lucide-react";

import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import {
  useFriends,
  usePendingRequests,
  useRespondToFriendRequest,
  useRoom,
  useSendFriendRequest,
} from "@/lib/features/chat/chatQueries";
import {
  WsClientAction,
  type RoomRosterMember,
} from "@/lib/features/chat/chatTypes";
import { modActionSchema, ModActionFormValues } from "@/lib/features/chat/chatSchema";
import { profileHref } from "@/lib/features/profile/profileReturn";
import {
  canActOn,
  canDo,
  PERMISSION_TEXT,
  ROLE_LABELS,
} from "@/lib/features/chat/chatPermissions";
import MemberPermissionsDialog from "./MemberPermissionsDialog";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type SanctionType = "TIMEOUT" | "KICK" | "BAN";

const TIMEOUT_CHOICES = [
  { minutes: 5, label: "5 minutes" },
  { minutes: 10, label: "10 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 1440, label: "1 day" },
  { minutes: 10080, label: "1 week" },
  { minutes: 43200, label: "30 days" },
];

const SANCTION_TEXT: Record<SanctionType, { title: string; description: string; button: string }> = {
  TIMEOUT: {
    title: "Time out",
    description: "They stay in the room but can't write until the time is up. You can remove it early.",
    button: "Time out",
  },
  KICK: {
    title: "Kick",
    description: "They're removed from the room, and can join again whenever they like.",
    button: "Kick",
  },
  BAN: {
    title: "Ban",
    description:
      "They're removed and can't join again until a red moderator removes the ban (Moderation, Sanctions).",
    button: "Ban",
  },
};

interface ModerationMenuProps {
  roomId: string;
  /** The room's creator: no one can change their role or moderate them. */
  ownerId: string | null;
  member: RoomRosterMember;
  /** The thing that opens the menu (the member's row). */
  children: React.ReactNode;
  sendWebSocketMessage: (action: WsClientAction, roomId: string, payload: any) => void;
}

/**
 * A room member's menu: their profile, their permissions (red moderators can change
 * them), and the moderation actions your own permissions allow.
 */
export default function ModerationMenu({
  roomId,
  ownerId,
  member,
  children,
  sendWebSocketMessage,
}: ModerationMenuProps) {
  const { data: currentUser } = useMe();
  // "View profile" remembers this room, so the profile offers "Back to <room>".
  const pathname = usePathname();
  const { data: roomResponse } = useRoom(roomId);
  const roomName = roomResponse?.data.name ?? "the chat";
  const isClassRoom = Boolean(roomResponse?.data.learnClassId || roomResponse?.data.isPrivate);
  const roster = useChatStore((state) => state.roomRoster);
  const [isPermissionsOpen, setIsPermissionsOpen] = useState(false);
  // Friends and requests, so the menu knows if you're friends already.
  const { data: friendsData } = useFriends();
  const { data: pendingData } = usePendingRequests();
  const friendList = friendsData?.data ?? [];
  const pendingRequests = pendingData?.data ?? { incoming: [], outgoing: [] };
  const { mutateAsync: sendFriendRequest, isPending: isSendingRequest } = useSendFriendRequest();
  const { mutateAsync: respondToRequest, isPending: isAccepting } = useRespondToFriendRequest();

  const [sanction, setSanction] = useState<SanctionType | null>(null);
  const [minutes, setMinutes] = useState(10);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<Pick<ModActionFormValues, "reason">>({
    resolver: zodResolver(modActionSchema.pick({ reason: true })),
    defaultValues: { reason: "" },
  });

  const me = roster.find((m) => m.id === currentUser?.id) ?? null;
  const myRole = me?.role ?? null;
  const isOwner = member.id === ownerId;
  const isMe = member.id === currentUser?.id;
  const mayActOn = canActOn({
    actorId: currentUser?.id,
    actorRole: myRole,
    targetId: member.id,
    targetRole: member.role,
    ownerId,
  });
  const isTimedOut = Boolean(member.isMutedUntil && new Date(member.isMutedUntil) > new Date());

  const mayChangePermissions = mayActOn && canDo(me, "CHANGE_PERMISSIONS");
  const mayTimeout = mayActOn && canDo(me, "TIMEOUT") && !isTimedOut;
  const mayRemoveTimeout = mayActOn && canDo(me, "UNTIMEOUT") && isTimedOut;
  const mayKick = !isClassRoom && mayActOn && canDo(me, "KICK");
  const mayBan = !isClassRoom && mayActOn && canDo(me, "BAN");
  const hasModActions = mayTimeout || mayRemoveTimeout || mayKick || mayBan;

  const roleText = isOwner ? "Owner, Red moderator" : ROLE_LABELS[member.role];
  const permissionsText =
    (member.permissions ?? []).length > 0
      ? `Can: ${(member.permissions ?? []).map((p) => PERMISSION_TEXT[p].label).join(", ")}`
      : "No moderation permissions";

  const isFriend = friendList.some((f) => f.friend.id === member.id);
  const outgoingRequest = pendingRequests.outgoing.find((r) => r.addresseeId === member.id);
  const incomingRequest = pendingRequests.incoming.find((r) => r.requesterId === member.id);

  const addFriend = async () => {
    try {
      await sendFriendRequest({ targetUserId: member.id });
      toast.success(`Friend request sent to ${member.username}.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't send the friend request."));
    }
  };

  const acceptFriend = async () => {
    if (!incomingRequest) return;
    try {
      await respondToRequest({ requestId: incomingRequest.id, status: "ACCEPTED" });
      toast.success(`You and ${member.username} are friends now.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't accept the request."));
    }
  };

  const openSanction = (type: SanctionType) => {
    setSanction(type);
    setMinutes(10);
    reset({ reason: "" });
  };

  const onSubmit = (data: Pick<ModActionFormValues, "reason">) => {
    if (!sanction) return;
    sendWebSocketMessage(WsClientAction.MOD_ACTION, roomId, {
      targetUserId: member.id,
      actionType: sanction,
      reason: data.reason,
      durationMinutes: sanction === "TIMEOUT" ? minutes : undefined,
    });
    setSanction(null);
  };

  const removeTimeout = () => {
    sendWebSocketMessage(WsClientAction.UNTIMEOUT_USER, roomId, {
      targetUserId: member.id,
      actionType: "UNTIMEOUT",
    });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="w-64 p-0">
          <div className="border-b px-3 py-2.5">
            <p className="truncate text-sm font-bold">
              {member.username}
              {isMe && " (you)"}
            </p>
            <p className="text-xs text-muted-foreground">{roleText}</p>
            <p className="text-xs text-muted-foreground">{permissionsText}</p>
            {isTimedOut && member.isMutedUntil && (
              <p className="mt-1 text-xs font-bold text-destructive">
                Timed out until {format(new Date(member.isMutedUntil), "MMM d, HH:mm")}
              </p>
            )}
          </div>

          <div className="p-1">
            <DropdownMenuItem asChild className="cursor-pointer">
              <Link href={profileHref(member.username, { href: pathname, label: roomName })}>
                View profile
              </Link>
            </DropdownMenuItem>
            {!isMe &&
              (isFriend ? (
                <DropdownMenuItem disabled className="gap-2">
                  <Check className="h-4 w-4 text-primary" />
                  Already friends
                </DropdownMenuItem>
              ) : outgoingRequest ? (
                <DropdownMenuItem disabled>Friend request sent</DropdownMenuItem>
              ) : incomingRequest ? (
                <DropdownMenuItem className="cursor-pointer" disabled={isAccepting} onClick={acceptFriend}>
                  Accept friend request
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem className="cursor-pointer" disabled={isSendingRequest} onClick={addFriend}>
                  Add friend
                </DropdownMenuItem>
              ))}

            {mayChangePermissions && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer" onClick={() => setIsPermissionsOpen(true)}>
                  Edit permissions...
                </DropdownMenuItem>
              </>
            )}

            {hasModActions && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs text-muted-foreground">Moderation</DropdownMenuLabel>
                {mayTimeout && (
                  <DropdownMenuItem className="cursor-pointer" onClick={() => openSanction("TIMEOUT")}>
                    Time out...
                  </DropdownMenuItem>
                )}
                {mayRemoveTimeout && (
                  <DropdownMenuItem className="cursor-pointer" onClick={removeTimeout}>
                    Remove timeout
                  </DropdownMenuItem>
                )}
                {mayKick && (
                  <DropdownMenuItem className="cursor-pointer" onClick={() => openSanction("KICK")}>
                    Kick...
                  </DropdownMenuItem>
                )}
                {mayBan && (
                  <DropdownMenuItem
                    className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                    onClick={() => openSanction("BAN")}
                  >
                    Ban...
                  </DropdownMenuItem>
                )}
              </>
            )}

          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {mayChangePermissions && (
        <MemberPermissionsDialog
          roomId={roomId}
          member={member}
          isClassRoom={isClassRoom}
          open={isPermissionsOpen}
          onOpenChange={setIsPermissionsOpen}
        />
      )}

      <Dialog open={sanction !== null} onOpenChange={(open) => !open && setSanction(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {sanction && SANCTION_TEXT[sanction].title} {member.username}
            </DialogTitle>
            <DialogDescription>{sanction && SANCTION_TEXT[sanction].description}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            {sanction === "TIMEOUT" && (
              <div className="space-y-2">
                <label className="text-sm font-medium">How long</label>
                <Select value={String(minutes)} onValueChange={(value) => setMinutes(Number(value))}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEOUT_CHOICES.map((choice) => (
                      <SelectItem key={choice.minutes} value={String(choice.minutes)}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <label htmlFor="mod-reason" className="text-sm font-medium">
                Reason
              </label>
              <Input
                id="mod-reason"
                {...register("reason")}
                autoFocus
                autoComplete="off"
                placeholder="Shown to the room in quotes"
              />
              {errors.reason && (
                <p className="text-xs font-bold text-destructive">{errors.reason.message}</p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSanction(null)}>
                Cancel
              </Button>
              <Button type="submit" variant={sanction === "BAN" ? "destructive" : "default"}>
                {sanction && SANCTION_TEXT[sanction].button}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
