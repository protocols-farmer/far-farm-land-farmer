//src/components/pages/chat/MemberPermissionsDialog.tsx
"use client";

import React, { useState } from "react";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";
import { Loader2 } from "lucide-react";

import { useChatStore } from "@/lib/stores/chatStore";
import { useSetMemberPermissions } from "@/lib/features/chat/chatQueries";
import { ChatRole, type RoomRosterMember } from "@/lib/features/chat/chatTypes";
import {
  PERMISSION_TEXT,
  ROLE_LABELS,
  ROOM_PERMISSIONS,
  roleFromPermissions,
  type RoomPermission,
} from "@/lib/features/chat/chatPermissions";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const ROLE_COLOR: Record<ChatRole, string> = {
  [ChatRole.RED_MOD]: "text-destructive",
  [ChatRole.YELLOW_MOD]: "text-amber-600 dark:text-amber-500",
  [ChatRole.USER]: "text-muted-foreground",
};

/**
 * A red moderator picks which moderation permissions a member has. All three make a red
 * moderator, one or two a yellow one, none a member.
 */
export default function MemberPermissionsDialog({
  roomId,
  member,
  isClassRoom = false,
  open,
  onOpenChange,
}: {
  roomId: string;
  member: RoomRosterMember;
  isClassRoom?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const updateMemberRole = useChatStore((state) => state.updateMemberRole);
  const { mutateAsync: setMemberPermissions, isPending: isLoading } = useSetMemberPermissions();
  const [selected, setSelected] = useState<RoomPermission[]>(member.permissions ?? []);

  // Start from what they have now each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSelected(member.permissions ?? []);
  }

  const toggle = (permission: RoomPermission, on: boolean) =>
    setSelected((current) =>
      on ? [...current, permission] : current.filter((p) => p !== permission),
    );

  const newRole = roleFromPermissions(selected);
  const currentPermissions = member.permissions ?? [];
  const isUnchanged =
    selected.length === currentPermissions.length &&
    selected.every((p) => currentPermissions.includes(p));

  const save = async () => {
    const permissions = ROOM_PERMISSIONS.filter((p) => selected.includes(p));
    try {
      const res = await setMemberPermissions({
        roomId,
        targetUserId: member.id,
        permissions,
      });
      updateMemberRole(member.id, res.data.role, res.data.permissions);
      toast.success(
        res.data.role === ChatRole.USER
          ? `${member.username} is a member again.`
          : `${member.username} is now a ${ROLE_LABELS[res.data.role].toLowerCase()}.`,
      );
      onOpenChange(false);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't save the permissions."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Permissions for {member.username}</DialogTitle>
          <DialogDescription>
            Choose what they can do in this room. All three make a red moderator, who can also give
            permissions. One or two make a yellow moderator. Every moderator can delete messages.
          </DialogDescription>
        </DialogHeader>

        <div className="divide-y border">
          {ROOM_PERMISSIONS.filter((p) => !isClassRoom || (p !== "KICK" && p !== "BAN")).map((permission) => (
            <label
              key={permission}
              className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-muted/40"
            >
              <Checkbox
                checked={selected.includes(permission)}
                onCheckedChange={(checked) => toggle(permission, checked === true)}
                className="mt-0.5"
              />
              <span className="flex flex-col">
                <span className="text-sm font-medium">{PERMISSION_TEXT[permission].label}</span>
                <span className="text-xs text-muted-foreground">{PERMISSION_TEXT[permission].hint}</span>
              </span>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p>
            Role: <span className={cn("font-bold", ROLE_COLOR[newRole])}>{ROLE_LABELS[newRole]}</span>
          </p>
          <div className="flex gap-3 text-xs">
            <button
              type="button"
              className="font-bold text-primary hover:underline"
              onClick={() => setSelected([...ROOM_PERMISSIONS])}
            >
              Select all (red)
            </button>
            <button
              type="button"
              className="font-bold text-muted-foreground hover:underline"
              onClick={() => setSelected([])}
            >
              Clear (member)
            </button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={isLoading || isUnchanged}>
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
