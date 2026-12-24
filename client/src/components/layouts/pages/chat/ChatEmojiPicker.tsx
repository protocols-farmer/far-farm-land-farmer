// src/components/layouts/pages/chat/ChatEmojiPicker.tsx
"use client";

import { useState, type ReactNode } from "react";
import { EmojiPicker } from "frimousse";
import { Loader2, Smile } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface ChatEmojiPickerProps {
  onPick: (emoji: string) => void;
  disabled?: boolean;
  /** Its own button instead of the smiley (e.g. the "+" next to a message's reactions). */
  trigger?: ReactNode;
  /** Opened from elsewhere too (e.g. "More reactions" in a message's menu). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "end";
}

// The emoji button beside the message field. Search, categories, keyboard
// navigation and skin tones come from frimousse; the look is ours.
export default function ChatEmojiPicker({
  onPick,
  disabled,
  trigger,
  open: controlledOpen,
  onOpenChange,
  align = "start",
}: ChatEmojiPickerProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled}
          aria-label="Add an emoji"
          className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <Smile className="h-5 w-5" />
        </Button>
        )}
      </PopoverTrigger>
      <PopoverContent side="top" align={align} collisionPadding={8} className="w-auto p-0">
        <EmojiPicker.Root
          columns={8}
          onEmojiSelect={({ emoji }) => {
            onPick(emoji);
            setOpen(false);
          }}
          // 8 columns of 36px fit a 320px phone; the height leaves room for the keyboard.
          className="isolate flex h-[min(360px,50dvh)] w-[20rem] max-w-[calc(100vw-1rem)] flex-col"
        >
          <div className="flex items-center gap-2 border-b border-border p-2">
            <EmojiPicker.Search
              autoFocus
              placeholder="Search emoji..."
              className="h-8 min-w-0 flex-1 border border-input bg-background px-2.5 text-base md:text-sm outline-none focus:ring-1 focus:ring-primary/50"
            />
            <EmojiPicker.SkinToneSelector
              aria-label="Change skin tone"
              className="flex h-8 w-8 shrink-0 items-center justify-center text-lg hover:bg-muted"
            />
          </div>
          <EmojiPicker.Viewport className="relative flex-1 outline-none">
            <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </EmojiPicker.Loading>
            <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
              No emoji found.
            </EmojiPicker.Empty>
            <EmojiPicker.List
              className="select-none pb-1.5"
              components={{
                CategoryHeader: ({ category, ...props }) => (
                  <div
                    className="bg-popover px-3 pb-1.5 pt-3 text-xs font-medium text-muted-foreground"
                    {...props}
                  >
                    {category.label}
                  </div>
                ),
                Row: ({ children, ...props }) => (
                  <div className="scroll-my-1.5 px-1.5" {...props}>
                    {children}
                  </div>
                ),
                Emoji: ({ emoji, ...props }) => (
                  <button
                    className="flex size-9 items-center justify-center text-xl data-[active]:bg-muted"
                    {...props}
                  >
                    {emoji.emoji}
                  </button>
                ),
              }}
            />
          </EmojiPicker.Viewport>
          <div className="flex h-9 items-center border-t border-border px-3 text-xs text-muted-foreground">
            <EmojiPicker.ActiveEmoji>
              {({ emoji }) =>
                emoji ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="text-lg">{emoji.emoji}</span>
                    <span className="truncate">{emoji.label}</span>
                  </span>
                ) : (
                  <span>Pick an emoji</span>
                )
              }
            </EmojiPicker.ActiveEmoji>
          </div>
        </EmojiPicker.Root>
      </PopoverContent>
    </Popover>
  );
}
