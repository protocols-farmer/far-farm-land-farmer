//src/components/pages/chat/RoomInfoDialog.tsx
"use client";

import React from "react";
import toast from "react-hot-toast";
import { isApiError } from "@/lib/api/client";
import { format } from "date-fns";
import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import { ChatRole, type ChatRoomSummary, type RoomRosterMember } from "@/lib/features/chat/chatTypes";
import { CHAT_ROOM_CATEGORY_LABELS } from "@/lib/features/chat/chatCategories";
import { PERMISSION_TEXT, ROLE_LABELS } from "@/lib/features/chat/chatPermissions";
import { formatSlowMode, SLOW_MODE_OPTIONS } from "@/lib/features/chat/chatActivity";
import { useSetSlowMode } from "@/lib/features/chat/chatQueries";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const numberFormat = new Intl.NumberFormat("en-US");

const roleLabel = (member: RoomRosterMember, ownerId: string | null) => {
  if (member.id === ownerId) return "Owner, Red moderator";
  return ROLE_LABELS[member.role];
};

const slowModeText = (seconds: number) => {
  if (seconds <= 0) return "Off";
  if (seconds === 1) return "One message per second";
  if (seconds < 60) return `One message every ${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return `One message every ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
};

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Everything about a room: what it is, who runs it, and its modes. */
export default function RoomInfoDialog({
  room,
  open,
  onOpenChange,
}: {
  room: ChatRoomSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: currentUser } = useMe();
  const roster = useChatStore((state) => state.roomRoster);
  const activeViewers = useChatStore((state) => state.activeViewers);

  const owner = roster.find((m) => m.id === room.ownerId) ?? null;
  const staff = roster
    .filter((m) => m.id === room.ownerId || m.role === ChatRole.RED_MOD || m.role === ChatRole.YELLOW_MOD)
    .sort((a, b) => {
      // Owner first, then red, then yellow moderators, each A-Z.
      const rank = (m: RoomRosterMember) =>
        m.id === room.ownerId ? 0 : m.role === ChatRole.RED_MOD ? 1 : 2;
      return rank(a) - rank(b) || a.username.localeCompare(b.username);
    });
  const me = roster.find((m) => m.id === currentUser?.id) ?? null;
  const onlineCount = Object.keys(activeViewers).length;
  const membersCount = roster.length > 0 ? roster.length : room.membersCount;
  const isOwner = !!currentUser?.id && currentUser.id === room.ownerId;
  const {
    mutateAsync: setSlowMode,
    isPending: isSavingSlowMode,
    variables: slowModeArgs,
  } = useSetSlowMode();

  const changeSlowMode = async (seconds: number) => {
    if (seconds === room.slowModeDelay) return;
    try {
      await setSlowMode({ roomId: room.id, seconds });
      toast.success(seconds === 0 ? "Slow mode is off." : `Slow mode set to ${formatSlowMode(seconds)}.`);
    } catch (error) {
      const message = (isApiError(error) ? error.message : undefined);
      toast.error(message ?? "Couldn't change slow mode.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <p className="text-xs font-bold text-muted-foreground">
            {CHAT_ROOM_CATEGORY_LABELS[room.category]}
          </p>
          <DialogTitle className="break-words text-2xl">{room.name}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap leading-relaxed">
            {room.description || "This room has no description yet."}
          </DialogDescription>
        </DialogHeader>

        <section>
          <h3 className="mb-1 text-xs font-bold text-muted-foreground">Details</h3>
          <dl className="divide-y">
            <Detail label="Owner">{owner ? `@${owner.username}` : "Unknown"}</Detail>
            <Detail label="Category">{CHAT_ROOM_CATEGORY_LABELS[room.category]}</Detail>
            <Detail label="Created">{format(new Date(room.createdAt), "d MMMM yyyy")}</Detail>
            <Detail label="Members">
              {numberFormat.format(membersCount)}
              {onlineCount > 0 && (
                <span className="text-muted-foreground">, {numberFormat.format(onlineCount)} online</span>
              )}
            </Detail>
            <Detail label="Visibility">
              {room.isPrivate || room.learnClassId
                ? "Private class room. Only members of this class can open or chat here."
                : "Public. Anyone can find and join it."}
            </Detail>
            <Detail label="Slow mode">{slowModeText(room.slowModeDelay)}</Detail>
          </dl>
        </section>

        {/* Room settings: only the owner sees them. */}
        {isOwner && (
          <section className="border-t pt-4">
            <h3 className="mb-1 text-xs font-bold text-muted-foreground">Room settings</h3>
            <p className="mb-3 text-xs text-muted-foreground">
              Slow mode makes members wait between messages. Moderators aren&apos;t limited.
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Slow mode">
              {SLOW_MODE_OPTIONS.map((seconds) => {
                const isCurrent = room.slowModeDelay === seconds;
                const isSaving = isSavingSlowMode && slowModeArgs?.seconds === seconds;
                return (
                  <button
                    key={seconds}
                    type="button"
                    aria-pressed={isCurrent}
                    disabled={isSavingSlowMode}
                    onClick={() => changeSlowMode(seconds)}
                    className={cn(
                      "min-w-12 border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60",
                      isCurrent
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {isSaving ? "…" : formatSlowMode(seconds)}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {staff.length > 0 && (
          <section className="border-t pt-4">
            <h3 className="mb-3 text-xs font-bold text-muted-foreground">Owner and moderators</h3>
            <ul className="space-y-3">
              {staff.map((member) => (
                <li key={member.id} className="flex items-center gap-3">
                  <Avatar className="h-8 w-8 border">
                    <AvatarImage src={member.profileImage || undefined} />
                    <AvatarFallback className="text-xs font-bold">
                      {member.username.slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold" style={{ color: member.textColor }}>
                      {member.username}
                    </p>
                    <p className="text-xs text-muted-foreground">{roleLabel(member, room.ownerId)}</p>
                  </div>
                  {activeViewers[member.id] && (
                    <span className="text-xs font-bold text-primary">Online</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="border-t pt-4">
          <h3 className="mb-3 text-xs font-bold text-muted-foreground">Who can do what</h3>
          <p className="mb-3 text-sm text-muted-foreground">
            Red moderators give each moderator any of three permissions: Time out, Kick and Ban.
          </p>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="font-bold">{ROLE_LABELS[ChatRole.RED_MOD]}</dt>
              <dd className="text-muted-foreground">
                Has all three, and gives or takes permissions from others.
              </dd>
            </div>
            <div>
              <dt className="font-bold">{ROLE_LABELS[ChatRole.YELLOW_MOD]}</dt>
              <dd className="text-muted-foreground">Has one or two of them.</dd>
            </div>
            <div>
              <dt className="font-bold">Members</dt>
              <dd className="text-muted-foreground">Chat, start polls, react and report messages.</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            Every moderator can delete messages and handle the reports members send.
          </p>
          <p className="mt-3 text-xs text-muted-foreground">
            The owner created the room. No one can moderate them or change their role.
          </p>
        </section>

        {me && (
          <section className="border-t pt-4">
            <h3 className="mb-1 text-xs font-bold text-muted-foreground">You in this room</h3>
            <dl className="divide-y">
              <Detail label="Role">{roleLabel(me, room.ownerId)}</Detail>
              <Detail label="Permissions">
                {(me.permissions ?? []).length > 0
                  ? (me.permissions ?? []).map((p) => PERMISSION_TEXT[p].label).join(", ")
                  : "None"}
              </Detail>
              <Detail label="Name colour">
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 border" style={{ backgroundColor: me.textColor }} />
                  <span className="font-bold" style={{ color: me.textColor }}>
                    {me.username}
                  </span>
                </span>
              </Detail>
              {me.isMutedUntil && new Date(me.isMutedUntil) > new Date() && (
                <Detail label="Timed out until">
                  {format(new Date(me.isMutedUntil), "d MMM yyyy, HH:mm")}
                </Detail>
              )}
            </dl>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
