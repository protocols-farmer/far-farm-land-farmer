//src/components/pages/chat/RoomOwnerDialogs.tsx
"use client";

// What only the room's owner can do, from the room's menu: edit the room, hand it to
// another member (then the owner can leave), or delete it for good.
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { useForm, Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";

import { useMe } from "@/lib/features/auth/authQueries";
import {
  useDeleteRoom,
  useEditRoom,
  useSearchRoomMembers,
  useTransferRoom,
} from "@/lib/features/chat/chatQueries";
import { isApiError } from "@/lib/api/client";
import type { ChatRoomSummary } from "@/lib/features/chat/chatTypes";
import { createRoomSchema, type CreateRoomFormValues } from "@/lib/features/chat/chatSchema";
import { CHAT_ROOM_CATEGORIES, CHAT_ROOM_CATEGORY_LABELS } from "@/lib/features/chat/chatCategories";
import { useDebounce } from "@/hooks/useDebounce";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type OwnerDialog = "EDIT" | "TRANSFER" | "DELETE" | null;

const errorMessage = (error: unknown, fallback: string) =>
  isApiError(error) ? error.message : fallback;

export default function RoomOwnerDialogs({
  room,
  open,
  onOpenChange,
}: {
  room: ChatRoomSummary;
  open: OwnerDialog;
  onOpenChange: (open: OwnerDialog) => void;
}) {
  const close = () => onOpenChange(null);
  return (
    <>
      <EditRoomDialog room={room} open={open === "EDIT"} onClose={close} />
      {/* A new key each time they open: they start empty. */}
      <TransferRoomDialog key={`transfer-${open === "TRANSFER"}`} room={room} open={open === "TRANSFER"} onClose={close} />
      <DeleteRoomDialog key={`delete-${open === "DELETE"}`} room={room} open={open === "DELETE"} onClose={close} />
    </>
  );
}

function EditRoomDialog({ room, open, onClose }: { room: ChatRoomSummary; open: boolean; onClose: () => void }) {
  const { mutateAsync: editRoom, isPending: isLoading } = useEditRoom();
  const form = useForm<CreateRoomFormValues>({
    resolver: zodResolver(createRoomSchema) as Resolver<CreateRoomFormValues>,
    defaultValues: { name: room.name, description: room.description ?? "", category: room.category },
  });

  // Each time it opens, start from the room as it is now.
  useEffect(() => {
    if (open) form.reset({ name: room.name, description: room.description ?? "", category: room.category });
  }, [open, room.name, room.description, room.category, form]);

  const onSubmit = async (values: CreateRoomFormValues) => {
    try {
      await editRoom({
        roomId: room.id,
        name: values.name.trim(),
        description: values.description?.trim() ? values.description.trim() : null,
        category: values.category,
      });
      toast.success("Room saved.");
      onClose();
    } catch (error) {
      const fields = isApiError(error) ? error.fields : undefined;
      if (fields?.name?.[0]) form.setError("name", { message: errorMessage(error, fields.name[0]) });
      else toast.error(errorMessage(error, "Couldn't save the room. Try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold">Edit room</DialogTitle>
          <DialogDescription>Members see the changes right away.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6 py-2">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Room name <span className="font-bold text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <Input {...field} className="border focus-visible:border-primary focus-visible:ring-0" />
                  </FormControl>
                  <FormMessage className="text-xs font-bold" />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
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
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea {...field} rows={3} className="resize-none border focus-visible:ring-0" />
                  </FormControl>
                  <FormMessage className="text-xs font-bold" />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
                Cancel
              </Button>
              <Button type="submit" disabled={isLoading}>
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function TransferRoomDialog({ room, open, onClose }: { room: ChatRoomSummary; open: boolean; onClose: () => void }) {
  const { data: currentUser } = useMe();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query.trim(), 300);
  const [picked, setPicked] = useState<{ id: string; username: string } | null>(null);
  const { mutateAsync: transferRoom, isPending: isLoading } = useTransferRoom();
  const { data, isFetching } = useSearchRoomMembers({ roomId: room.id, q: debouncedQuery }, open);
  const members = (data?.pages.flatMap((page) => page.data) ?? []).filter((m) => m.id !== currentUser?.id);

  const confirm = async () => {
    if (!picked) return;
    try {
      await transferRoom({ roomId: room.id, userId: picked.id });
      toast.success(`${picked.username} owns ${room.name} now. You're still a red moderator.`);
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't hand the room over. Try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold">Hand over the room</DialogTitle>
          <DialogDescription>
            The new owner runs the room and gets every moderator power. You stay a red moderator and can
            leave afterwards. Only they can give it back.
          </DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search members"
          aria-label="Search members"
          maxLength={20}
        />
        <div className="max-h-64 min-h-24 overflow-y-auto border">
          {isFetching && members.length === 0 ? (
            <p className="flex items-center justify-center gap-2 p-6 text-xs font-bold text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching...
            </p>
          ) : members.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No other members found.</p>
          ) : (
            members.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => setPicked(member)}
                className={cn(
                  "flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted",
                  picked?.id === member.id && "bg-primary/10 font-bold",
                )}
              >
                <Avatar className="h-7 w-7 border">
                  <AvatarImage src={member.profileImage || undefined} />
                  <AvatarFallback className="text-[10px] font-bold">
                    {member.username.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {member.username}
              </button>
            ))
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm} disabled={!picked || isLoading}>
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {picked ? `Give it to ${picked.username}` : "Pick a member"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteRoomDialog({ room, open, onClose }: { room: ChatRoomSummary; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const { mutateAsync: deleteRoom, isPending: isLoading } = useDeleteRoom();

  const confirm = async () => {
    try {
      await deleteRoom(room.id);
      toast.success(`${room.name} was deleted.`);
      onClose();
      router.replace("/chat");
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't delete the room. Try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold">Delete {room.name}?</DialogTitle>
          <DialogDescription>
            Every message, file and poll in it is deleted for good, and its {room.membersCount}{" "}
            {room.membersCount === 1 ? "member is" : "members are"} sent back to the lobby. This can&apos;t be
            undone.
          </DialogDescription>
        </DialogHeader>
        <label className="space-y-2 text-sm">
          <span>
            Type <b>{room.name}</b> to confirm
          </span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Room name to confirm" />
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={confirm}
            disabled={typed.trim() !== room.name || isLoading}
          >
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Delete room
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
