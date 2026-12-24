//src/components/pages/chat/MuteMenu.tsx
"use client";

// "Mute" in a room's or a conversation's menu: no numbers for it (only a quiet dot)
// for 8 hours, a week, or until unmuted. Private: nobody else knows.
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";
import { BellOff, Bell } from "lucide-react";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { useMuteRoom, useUnread } from "@/lib/features/chat/chatQueries";
import type { MuteDuration } from "@/lib/features/chat/chatTypes";
import { isMuted, muteLabel } from "@/lib/features/chat/chatUnread";

const OPTIONS: { duration: MuteDuration; label: string }[] = [
  { duration: "8h", label: "For 8 hours" },
  { duration: "1w", label: "For 1 week" },
  { duration: "forever", label: "Until I unmute" },
];

export default function MuteMenu({ roomId, className }: { roomId: string; className?: string }) {
  const { data: unread } = useUnread();
  const { mutateAsync: muteRoom, isPending: isLoading } = useMuteRoom();
  const mutedUntil = unread?.data?.find((r) => r.roomId === roomId)?.mutedUntil ?? null;
  const muted = isMuted(mutedUntil);

  const save = async (duration: MuteDuration | null) => {
    try {
      await muteRoom({ roomId, duration });
      toast.success(duration ? "Muted. You'll only see a dot for new messages." : "Unmuted.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't change that. Try again."));
    }
  };

  if (muted) {
    return (
      <DropdownMenuItem
        className={className}
        disabled={isLoading}
        onSelect={() => void save(null)}
        title={muteLabel(mutedUntil)}
      >
        <Bell className="mr-2 h-4 w-4" />
        Unmute
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={className} disabled={isLoading}>
        <BellOff className="mr-2 h-4 w-4" />
        Mute
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {OPTIONS.map((option) => (
          <DropdownMenuItem key={option.duration} onSelect={() => void save(option.duration)}>
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
