//src/components/pages/chat/ChatMessageItem.tsx
"use client";

import React, { useState } from "react";
import Image from "next/image";
import { formatDistanceToNowStrict } from "date-fns";
import {
  ChatMessage,
  ChatMessageType,
  WsClientAction,
} from "@/lib/features/chat/chatTypes";
import type { User } from "@/lib/features/auth/authTypes";

import { useChatStore } from "@/lib/stores/chatStore";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Dice5, MoreVertical, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Reply, SmilePlus, Video } from "lucide-react";
import { describeCall } from "@/lib/features/chat/chatTypes";
import { startCall } from "@/lib/features/chat/callEngine";
import { useCallStore } from "@/lib/stores/callStore";
import { canDo } from "@/lib/features/chat/chatPermissions";

import PollWidget from "./PollWidget";
import MessageAttachments from "./MessageAttachments";
import { isVoiceAttachment } from "@/lib/features/chat/chatAttachments";
import ChatEmojiPicker from "./ChatEmojiPicker";

// One tap from the message's menu; anything else through the full picker.
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
import ReportAnomalyModal from "./ReportAnomalyModal";

interface ChatMessageItemProps {
  message: ChatMessage;
  currentUser: User | null;
  /** Same sender as the message just above, a moment later: no avatar or name again. */
  isContinuation?: boolean;
  /** Just jumped to from search: lit up for a moment. */
  isHighlighted?: boolean;
  sendWebSocketMessage: (action: any, roomId: string, payload: any) => void;
}

export default function ChatMessageItem({
  message,
  currentUser,
  isContinuation: isContinuationProp = false,
  isHighlighted = false,
  sendWebSocketMessage,
}: ChatMessageItemProps) {
  const roster = useChatStore((state) => state.roomRoster);
  const setReplyingToMessage = useChatStore((state) => state.setReplyingToMessage);
  const setEditingMessage = useChatStore((state) => state.setEditingMessage);
  const setJumpToMessage = useChatStore((state) => state.setJumpToMessage);
  const senderRosterData = roster.find((m) => m.id === message.senderId);
  const nameColor = senderRosterData?.textColor;
  const isMe = currentUser?.id === message.senderId;
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isReactionPickerOpen, setIsReactionPickerOpen] = useState(false);

  const myRosterData = roster.find((m) => m.id === currentUser?.id);

  // Every moderator, red or yellow, can delete anyone's message (chatPermissions.ts).
  const canDeleteOthers = canDo(myRosterData, "DELETE_MESSAGE");

  // For me: named with @, a reply to my message, or @everyone (set by the server).
  const isRepliedToMe =
    !!currentUser && !!message.replyTo && message.replyTo.sender.username === currentUser.username;
  const isMentioningMe =
    !!currentUser &&
    (message.mentionsEveryone === true || (message.mentionedUserIds ?? []).includes(currentUser.id));
  // A message for me always starts its own group, so "Mentioned you" is shown.
  const isContinuation = isContinuationProp && !(isMentioningMe && !isMe && !message.isDeleted);
  const mentionLabel = message.mentionsEveryone
    ? "@everyone"
    : isRepliedToMe
      ? "Replied to you"
      : "Mentioned you";

  const isEdited =
    message.updatedAt &&
    new Date(message.updatedAt).getTime() >
      new Date(message.createdAt).getTime() + 1000;

  if (message.type === ChatMessageType.CALL && message.call) {
    return <CallMessage message={message} iCalled={isMe} myId={currentUser?.id ?? null} />;
  }

  if (message.type === ChatMessageType.SYSTEM) {
    // Room events (joins, moderation, dice): plain centred text, no icon except the die.
    const isDice = /rolled a \d/i.test(message.content);

    return (
      <div id={`chat-message-${message.id}`} className="flex w-full justify-center my-8">
        <div className="flex items-center gap-2.5 border border-dashed border-primary/40 bg-primary/5 px-6 py-2.5 text-center">
          {isDice && <Dice5 className="h-4 w-4 shrink-0 text-primary" />}
          <span className="font-medium text-primary text-sm">
            {message.content}
          </span>
        </div>
      </div>
    );
  }

  // Adds my reaction, or takes it back if I already reacted with that emoji.
  const toggleReaction = (emoji: string) =>
    sendWebSocketMessage(WsClientAction.ADD_REACTION, message.roomId, {
      messageId: message.id,
      emoji,
    });

  // Same emoji together, in the order they first appeared, with a count and whether
  // I'm one of them.
  const reactionGroups: { emoji: string; count: number; isMine: boolean }[] = [];
  for (const reaction of message.reactions ?? []) {
    const group = reactionGroups.find((g) => g.emoji === reaction.emoji);
    const isMine = reaction.userId === currentUser?.id;
    if (group) {
      group.count++;
      group.isMine ||= isMine;
    } else {
      reactionGroups.push({ emoji: reaction.emoji, count: 1, isMine });
    }
  }

  const handleReply = () => setReplyingToMessage(message);
  const handleEdit = () => setEditingMessage(message);

  const confirmDelete = () => {
    sendWebSocketMessage(WsClientAction.DELETE_MESSAGE, message.roomId, {
      messageId: message.id,
    });
    setIsConfirmingDelete(false);
  };

  const actions = !message.isDeleted && (
    // Hidden until hover only where there is a mouse; on touch screens there is no
    // hover, so the button is always shown.
    <div className="flex shrink-0 items-start pt-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Message actions"
          className="p-1.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground"
        >
          <MoreVertical className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align={isMe ? "end" : "start"} className="w-60 border border-border">
          <div className="flex items-center justify-between gap-0.5 px-1 pb-1" role="group" aria-label="React">
            {QUICK_REACTIONS.map((emoji) => (
              <DropdownMenuItem
                key={emoji}
                onClick={() => toggleReaction(emoji)}
                aria-label={`React with ${emoji}`}
                className="flex h-8 w-8 cursor-pointer items-center justify-center p-0 text-lg"
              >
                {emoji}
              </DropdownMenuItem>
            ))}
          </div>
          <DropdownMenuItem
            onSelect={() => setIsReactionPickerOpen(true)}
            className="cursor-pointer border-t border-border text-sm"
          >
            <SmilePlus className="mr-2 h-3.5 w-3.5" />
            More reactions
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleReply} className="cursor-pointer text-sm">
            <Reply className="mr-2 h-3.5 w-3.5" />
            Reply
          </DropdownMenuItem>

          {/* Voice messages have no text to edit. */}
          {isMe && message.type === ChatMessageType.TEXT && !message.attachments?.some(isVoiceAttachment) && (
            <DropdownMenuItem onClick={handleEdit} className="cursor-pointer text-sm">
              Edit
            </DropdownMenuItem>
          )}

          {(isMe || canDeleteOthers) && (
            <DropdownMenuItem
              onSelect={(e) => {
                e.preventDefault();
                setIsConfirmingDelete(true);
              }}
              className="cursor-pointer text-sm text-destructive focus:bg-destructive/10 focus:text-destructive"
            >
              Delete
            </DropdownMenuItem>
          )}

          {!isMe && (
            <DropdownMenuItem
              onClick={() => setIsReportModalOpen(true)}
              className="mt-1 cursor-pointer border-t border-border pt-1 text-sm text-destructive focus:bg-destructive/10 focus:text-destructive"
            >
              Report
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const time = new Date(message.createdAt);

  return (
    <>
      <div
        id={`chat-message-${message.id}`}
        className={cn(
          "group flex w-full scroll-my-24 gap-2 transition-colors duration-700 sm:gap-3",
          isContinuation ? "mt-1.5" : "mt-6 first:mt-0",
          isMe ? "flex-row-reverse" : "flex-row",
          isHighlighted && "-mx-3 bg-primary/15 px-3 py-2 outline outline-primary/40",
        )}
      >
        {/* Avatar, or an empty space the same width so grouped bubbles line up. */}
        {isContinuation ? (
          <div className="w-8 shrink-0 sm:w-9" />
        ) : (
          <Avatar className={cn("mt-0.5 h-8 w-8 shrink-0 border sm:h-9 sm:w-9", isMe && "border-primary/50")}>
            <AvatarImage
              src={(isMe ? currentUser?.avatarUrl : message.sender.profileImage) || undefined}
            />
            <AvatarFallback
              className={cn("text-xs font-bold", isMe ? "bg-primary/10 text-primary" : "bg-muted")}
            >
              {message.sender.username.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
        )}

        <div
          className={cn(
            "flex min-w-0 max-w-[85%] flex-col sm:max-w-[70%]",
            isMe ? "items-end" : "items-start",
          )}
        >
          {/* --- NAME AND TIME (first message of a group only) --- */}
          {!isContinuation && (
            <div
              className={cn(
                "mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 px-1",
                isMe && "flex-row-reverse",
              )}
            >
              <span
                className="text-sm font-bold text-foreground"
                style={nameColor ? { color: nameColor } : undefined}
              >
                {isMe ? "You" : message.sender.username}
              </span>
              <time
                dateTime={message.createdAt}
                title={time.toLocaleString()}
                className="text-xs text-muted-foreground"
              >
                {formatDistanceToNowStrict(time)} ago
              </time>
              {isMentioningMe && !isMe && !message.isDeleted && (
                <Badge className="h-5 border-none bg-accent px-1.5 text-xs font-bold text-accent-foreground hover:bg-accent/80">
                  {mentionLabel}
                </Badge>
              )}
            </div>
          )}

          <div className={cn("flex max-w-full items-start gap-1", isMe && "flex-row-reverse")}>
            {/* --- THE BUBBLE --- */}
            <div
              title={isContinuation ? time.toLocaleString() : undefined}
              className={cn(
                "relative flex min-w-0 flex-col border",
                message.isDeleted
                  ? "border-dashed border-muted-foreground/30 bg-muted/20 px-4 py-2.5 text-muted-foreground"
                  : isMe
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : isMentioningMe
                      ? "border-accent/50 bg-accent/10 text-foreground"
                      : "border-border bg-card",
              )}
            >
              {/* Context: is this a reply? */}
              {!message.isDeleted && message.replyTo && (
                // Click to scroll up to the original message (unless it was deleted).
                <button
                  type="button"
                  disabled={message.replyTo.isDeleted}
                  onClick={() => setJumpToMessage(message.replyTo!.id)}
                  aria-label={`Go to the message from @${message.replyTo.sender.username}`}
                  className="mx-3 mt-3 flex flex-col gap-0.5 border-l-2 border-l-primary/50 bg-background/40 px-3 py-1.5 text-left text-xs transition-colors hover:bg-background/70 disabled:cursor-default disabled:hover:bg-background/40"
                >
                  <span className="font-bold text-muted-foreground">
                    Replying to @{message.replyTo.sender.username}
                  </span>
                  <span className="line-clamp-1 max-w-full opacity-70 sm:max-w-[260px]">
                    {message.replyTo.isDeleted
                      ? "Message deleted"
                      : message.replyTo.isVoice
                        ? "Voice message"
                        : message.replyTo.content || "Files"}
                  </span>
                </button>
              )}

              <div className={cn(!message.isDeleted && "px-4 py-2.5")}>
                {/* --- INLINE DELETE CONFIRMATION --- */}
                {isConfirmingDelete && !message.isDeleted && (
                  <div className="mb-2 flex flex-col gap-2 border border-destructive/30 bg-destructive/10 p-2.5">
                    <span className="text-xs font-bold text-destructive">Delete this message?</span>
                    <div className="flex gap-2">
                      <Button size="sm" variant="destructive" className="h-7 px-3 text-xs" onClick={confirmDelete}>
                        Yes, delete
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-3 text-xs hover:bg-muted"
                        onClick={() => setIsConfirmingDelete(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {message.isDeleted ? (
                  <div className="text-sm italic opacity-70">Message deleted</div>
                ) : message.type === ChatMessageType.TEXT ? (
                  <>
                    {message.content && (
                      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                        <MessageText text={message.content} myUsername={currentUser?.username} />
                        {isEdited && (
                          <span className="ml-1.5 text-xs text-muted-foreground">(edited)</span>
                        )}
                      </p>
                    )}
                    {message.attachments && message.attachments.length > 0 && (
                      <MessageAttachments attachments={message.attachments} />
                    )}
                  </>
                ) : message.type === ChatMessageType.MEDIA ? (
                  <div className="relative aspect-video w-full max-w-[350px] overflow-hidden border border-dashed border-primary/50 bg-muted">
                    <Image src={message.content} alt="Media upload" fill className="object-cover" unoptimized />
                  </div>
                ) : message.type === ChatMessageType.POLL ? (
                  <PollWidget pollId={message.content} />
                ) : null}
              </div>
            </div>

            {actions}
          </div>

          {/* Reactions */}
          {/* Tap one to add or take back yours; "+" opens the full picker. */}
          {!message.isDeleted && (reactionGroups.length > 0 || isReactionPickerOpen) && (
            <div className={cn("mt-1.5 flex flex-wrap items-center gap-1.5 px-1", isMe && "justify-end")}>
              {reactionGroups.map((group) => (
                <button
                  key={group.emoji}
                  type="button"
                  onClick={() => toggleReaction(group.emoji)}
                  aria-pressed={group.isMine}
                  aria-label={`${group.emoji} ${group.count}${group.isMine ? ", including you" : ""}`}
                  className={cn(
                    "inline-flex h-7 items-center gap-1 border px-2 text-sm transition-colors",
                    group.isMine
                      ? "border-primary/60 bg-primary/15 text-foreground"
                      : "border-border bg-background hover:bg-muted",
                  )}
                >
                  <span>{group.emoji}</span>
                  <span className="text-xs font-medium text-muted-foreground">{group.count}</span>
                </button>
              ))}
              <ChatEmojiPicker
                open={isReactionPickerOpen}
                onOpenChange={setIsReactionPickerOpen}
                onPick={toggleReaction}
                align={isMe ? "end" : "start"}
                trigger={
                  <button
                    type="button"
                    aria-label="Add a reaction"
                    className="inline-flex h-7 items-center border border-dashed border-border px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <SmilePlus className="h-3.5 w-3.5" />
                  </button>
                }
              />
            </div>
          )}
        </div>
      </div>

      {!isMe && isReportModalOpen && (
        <ReportAnomalyModal
          roomId={message.roomId}
          isOpen={isReportModalOpen}
          onClose={() => setIsReportModalOpen(false)}
          prefillOffenderId={message.senderId}
          prefillMessageId={message.id}
          messagePreview={message.content}
          offenderUsername={message.sender.username}
        />
      )}
    </>
  );
}

// @names stand out; @you and @everyone the most.
const MENTION_SPLIT = /(?<![a-zA-Z0-9._@])(@[a-zA-Z0-9_][a-zA-Z0-9._]{1,18}[a-zA-Z0-9_])(?![a-zA-Z0-9_])/g;

function MessageText({ text, myUsername }: { text: string; myUsername?: string }) {
  const parts = text.split(MENTION_SPLIT);
  return (
    <>
      {parts.map((part, index) => {
        if (index % 2 === 0) return <React.Fragment key={index}>{part}</React.Fragment>;
        const name = part.slice(1).toLowerCase();
        const isMe = !!myUsername && name === myUsername.toLowerCase();
        return (
          <span
            key={index}
            className={cn(
              "font-semibold",
              isMe || name === "everyone" ? "bg-accent/30 px-0.5 text-accent-foreground" : "text-primary",
            )}
          >
            {part}
          </span>
        );
      })}
    </>
  );
}

// A call in the conversation: its kind, how it went for this side, when, and a button
// to call back (or again).
function CallMessage({ message, iCalled, myId }: { message: ChatMessage; iCalled: boolean; myId: string | null }) {
  const roster = useChatStore((state) => state.roomRoster);
  const isInCall = useCallStore((state) => state.phase !== "idle");
  const call = message.call!;
  const text = describeCall(call, iCalled);
  const friend = roster.find((member) => member.id !== myId);
  const DirectionIcon = text.missed ? PhoneMissed : iCalled ? PhoneOutgoing : PhoneIncoming;
  const time = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <div id={`chat-message-${message.id}`} className={cn("my-3 flex w-full", iCalled ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "flex min-w-[220px] max-w-[85%] items-center gap-3 border bg-card px-3 py-2.5",
          text.missed ? "border-destructive/50" : "border-primary/40",
        )}
      >
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center",
            text.missed ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary",
          )}
        >
          {call.kind === "video" ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("text-sm font-semibold", text.missed && "text-destructive")}>{text.title}</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <DirectionIcon className="h-3 w-3 shrink-0" />
            {text.detail ? `${text.detail} · ${time}` : time}
          </span>
        </span>
        {friend && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isInCall}
            onClick={() =>
              void startCall(message.roomId, call.kind, {
                id: friend.id,
                username: friend.username,
                profileImage: friend.profileImage ?? null,
              })
            }
            className="h-8 shrink-0 text-xs"
          >
            {iCalled ? "Call again" : "Call back"}
          </Button>
        )}
      </div>
    </div>
  );
}
