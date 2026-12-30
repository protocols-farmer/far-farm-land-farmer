//src/components/pages/chat/ChatInput.tsx
"use client";

import React, { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import toast from "react-hot-toast";
import { isApiError } from "@/lib/api/client";

import { useChatStore } from "@/lib/stores/chatStore";
import {
  useRoom,
  useRoomMessages,
  useSearchRoomMembers,
  useUploadChatAttachment,
} from "@/lib/features/chat/chatQueries";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
  formatBytes,
  isVoiceAttachment,
  type ChatAttachment,
} from "@/lib/features/chat/chatAttachments";
import { CHAT_COMMANDS, isModCommand, mayUseCommand } from "@/lib/features/chat/chatCommands";
import { canDo, isRoomModerator } from "@/lib/features/chat/chatPermissions";
import { formatSlowMode } from "@/lib/features/chat/chatActivity";
import { checkCommand } from "@/lib/features/chat/chatCommandValidation";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { WsClientAction } from "@/lib/features/chat/chatTypes";
import { useChatWebSocket } from "@/hooks/useChatWebSocket";
import { useMe } from "@/lib/features/auth/authQueries";
import { useDebounce } from "@/hooks/useDebounce";

import { Button } from "@/components/ui/button";
import {
  MessageSquare,
  Mic,
  Send,
  Command,
  AtSign,
  Lock,
  Loader2,
  Search,
  X,
  Reply,
  Edit2,
  Paperclip,
  FileText,
  AlertCircle,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import ChatEmojiPicker from "./ChatEmojiPicker";
import VoiceRecorder, { canRecordVoice } from "./VoiceRecorder";
import TypingIndicator from "./TypingIndicator";

const uiInputSchema = z.object({
  content: z
    .string()
    // Empty text is fine when files are attached; onSubmit checks there is something.
    .max(2000, "Message is too long"),
});

// A file in the tray above the field: it uploads as soon as it is chosen.
interface PendingAttachment {
  key: string;
  file: File;
  /** A local preview for pictures, freed when the file leaves the tray. */
  previewUrl: string | null;
  status: "uploading" | "done" | "error";
  error?: string;
  attachment?: ChatAttachment;
}
type UIInputValues = z.infer<typeof uiInputSchema>;

interface ChatInputProps {
  roomId: string;
}

const TARGET_COMMANDS = CHAT_COMMANDS.filter((c) => c.targetsUser).map((c) => c.cmd);

export default function ChatInput({ roomId }: ChatInputProps) {
  const { data: currentUser } = useMe();
  const { sendWebSocketMessage } = useChatWebSocket(Boolean(currentUser));
  const roster = useChatStore((state) => state.roomRoster);

  const replyingToMessage = useChatStore((state) => state.replyingToMessage);
  const editingMessage = useChatStore((state) => state.editingMessage);
  const setReplyingToMessage = useChatStore((state) => state.setReplyingToMessage);
  const setEditingMessage = useChatStore((state) => state.setEditingMessage);
  const setCommandHelpOpen = useChatStore((state) => state.setCommandHelpOpen);
  const updateUserTimeout = useChatStore((state) => state.updateUserTimeout);

  const { data: messageHistory } = useRoomMessages(roomId);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    reset,
    formState: { isSubmitting },
  } = useForm<UIInputValues>({
    resolver: zodResolver(uiInputSchema),
    defaultValues: { content: "" },
  });

  const content = useWatch({ control, name: "content" });

  const { mutateAsync: uploadAttachment } = useUploadChatAttachment();
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isUploading = pending.some((p) => p.status === "uploading");
  const [isRecording, setIsRecording] = useState(false);
  const readyAttachments = pending.flatMap((p) => (p.attachment ? [p.attachment] : []));

  const freePreviews = (items: PendingAttachment[]) => {
    for (const item of items) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  };

  const addFiles = (incoming: FileList | File[]) => {
    const list = Array.from(incoming);
    if (list.length === 0) return;
    if (editingMessage) {
      toast.error("Files can't be added while editing a message.");
      return;
    }
    const room = ATTACHMENT_MAX_FILES - pending.length;
    if (room <= 0) {
      toast.error(`You can send up to ${ATTACHMENT_MAX_FILES} files at once.`);
      return;
    }
    if (list.length > room) {
      toast.error(`Only ${room} more file${room === 1 ? "" : "s"} fit in this message.`);
    }
    const accepted: PendingAttachment[] = [];
    for (const file of list.slice(0, room)) {
      if (file.size > ATTACHMENT_MAX_BYTES) {
        toast.error(`"${file.name}" is over ${formatBytes(ATTACHMENT_MAX_BYTES)}.`);
        continue;
      }
      if (file.size === 0) {
        toast.error(`"${file.name}" is empty.`);
        continue;
      }
      accepted.push({
        key: crypto.randomUUID(),
        file,
        previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
        status: "uploading",
      });
    }
    if (accepted.length === 0) return;
    setPending((current) => [...current, ...accepted]);
    for (const item of accepted) void startUpload(item);
  };

  const startUpload = async (item: PendingAttachment) => {
    setPending((current) =>
      current.map((p) => (p.key === item.key ? { ...p, status: "uploading", error: undefined } : p)),
    );
    try {
      const response = await uploadAttachment({ roomId, file: item.file });
      setPending((current) =>
        current.map((p) =>
          p.key === item.key ? { ...p, status: "done", attachment: response.data } : p,
        ),
      );
    } catch (error) {
      const message =
        (isApiError(error) ? error.message : undefined) ?? "Upload failed.";
      setPending((current) =>
        current.map((p) => (p.key === item.key ? { ...p, status: "error", error: message } : p)),
      );
    }
  };

  const removePending = (key: string) => {
    setPending((current) => {
      freePreviews(current.filter((p) => p.key === key));
      return current.filter((p) => p.key !== key);
    });
  };

  const clearPending = () => {
    freePreviews(pending);
    setPending([]);
  };

  // Puts the emoji where the cursor is (or replaces the selected text).
  const insertAtCursor = (text: string) => {
    const textarea = document.getElementById("chat-input-textarea") as HTMLTextAreaElement | null;
    const start = textarea?.selectionStart ?? content.length;
    const end = textarea?.selectionEnd ?? content.length;
    const next = content.slice(0, start) + text + content.slice(end);
    setValue("content", next, { shouldValidate: true });
    setTimeout(() => {
      if (!textarea) return;
      textarea.focus();
      const caret = start + text.length;
      textarea.setSelectionRange(caret, caret);
    }, 0);
  };
  // The text someone tried to send while it had a problem: show the problem right away.
  const [attemptedContent, setAttemptedContent] = useState<string | null>(null);


  const myRosterData = roster?.find((m) => m.id === currentUser?.id);
  const { data: roomResponse } = useRoom(roomId);
  const isRoomOwner = !!currentUser?.id && roomResponse?.data.ownerId === currentUser.id;
  const isMuted = Boolean(
    myRosterData?.isMutedUntil &&
    new Date(myRosterData.isMutedUntil) > new Date(),
  );

  useEffect(() => {
    if (myRosterData?.isMutedUntil && currentUser?.id) {
      const unlockTime = new Date(myRosterData.isMutedUntil).getTime();
      const timeRemaining = unlockTime - Date.now();

      if (timeRemaining > 0) {
        const timer = setTimeout(() => {
          updateUserTimeout(currentUser.id, null);
        }, timeRemaining);

        return () => clearTimeout(timer);
      } else if (isMuted) {
        updateUserTimeout(currentUser.id, null);
      }
    }
  }, [myRosterData?.isMutedUntil, currentUser?.id, updateUserTimeout, isMuted]);

  const words = content.split(" ");
  const lastWord = words[words.length - 1];

  let searchMode: "COMMAND" | "COMMAND_TARGET" | "MENTION" | null = null;
  let searchQuery = "";

  if (content.startsWith("/")) {
    if (words.length === 1) {
      searchMode = "COMMAND";
      searchQuery = words[0].slice(1).toLowerCase();
    } else if (
      words.length === 2 &&
      TARGET_COMMANDS.includes(words[0].slice(1).toLowerCase())
    ) {
      searchMode = "COMMAND_TARGET";
      searchQuery = words[1].startsWith("@") ? words[1].slice(1) : words[1];
    }
  } else if (lastWord.startsWith("@")) {
    searchMode = "MENTION";
    searchQuery = lastWord.slice(1);
  }

  const debouncedQuery = useDebounce(searchQuery, 300);

  const {
    data: memberSearch,
    isLoading: isSearchingUsers,
    hasNextPage: hasMoreMembers,
    isFetchingNextPage: isFetchingMoreMembers,
    isFetchNextPageError: isMoreMembersError,
    fetchNextPage: fetchMoreMembers,
  } = useSearchRoomMembers(
    { roomId, q: debouncedQuery },
    !isMuted &&
      (searchMode === "MENTION" || searchMode === "COMMAND_TARGET") &&
      debouncedQuery.length >= 2,
  );
  const memberResults = memberSearch?.pages.flatMap((page) => page.data) ?? [];

  // The suggestion list loads more members as it is scrolled.
  const memberSentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (hasMoreMembers && !isFetchingMoreMembers) fetchMoreMembers();
    },
    enabled: !!hasMoreMembers && !isMoreMembersError,
    rootMargin: "40px",
  });

  const filteredCommands =
    searchMode === "COMMAND"
      ? CHAT_COMMANDS.filter(
          (c) =>
            c.cmd.includes(searchQuery) &&
            // Moderator and owner commands are only suggested to those who can use them.
            mayUseCommand(c, (p) => canDo(myRosterData, p), isRoomOwner),
        )
      : [];

  const setFocusToEnd = () => {
    setTimeout(() => {
      const textarea = document.getElementById(
        "chat-input-textarea",
      ) as HTMLTextAreaElement;
      if (textarea) {
        textarea.focus();
        const len = textarea.value.length;
        textarea.setSelectionRange(len, len);
      }
    }, 0);
  };

  // Editing or replying: put the text (when editing) in the box and the cursor at its end.
  useEffect(() => {
    if (editingMessage) {
      setValue("content", editingMessage.content);
      setFocusToEnd();
    } else if (replyingToMessage) {
      setFocusToEnd();
    }
  }, [editingMessage, replyingToMessage, setValue]);

  const handleSelectUser = (username: string) => {
    if (searchMode === "MENTION") {
      const lastAtIndex = content.lastIndexOf("@");
      const newContent = content.substring(0, lastAtIndex) + `@${username} `;
      setValue("content", newContent, { shouldValidate: true });
    } else if (searchMode === "COMMAND_TARGET") {
      const newContent = `${words[0]} ${username} `;
      setValue("content", newContent, { shouldValidate: true });
    }
    setFocusToEnd();
  };

  const handleSelectCommand = (cmd: string) => {
    setValue("content", `/${cmd} `, { shouldValidate: true });
    setFocusToEnd();
  };


  // Tell the room "I'm typing" at most every 3 seconds while writing a message (not a
  // command, not an edit).
  const lastTypingSentRef = useRef(0);
  useEffect(() => {
    if (!content.trim() || content.startsWith("/") || editingMessage) return;
    if (Date.now() - lastTypingSentRef.current < 3000) return;
    lastTypingSentRef.current = Date.now();
    sendWebSocketMessage(WsClientAction.TYPING, roomId, {});
  }, [content, editingMessage, roomId, sendWebSocketMessage]);

  // Slow mode: members wait between messages; moderators don't. The server checks it
  // too; this only shows the countdown and keeps Send off meanwhile.
  const slowModeDelay = roomResponse?.data.slowModeDelay ?? 0;
  const isSlowModeLimited = slowModeDelay > 0 && !isRoomModerator(myRosterData);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const slowModeWait =
    isSlowModeLimited && lastSentAt
      ? Math.max(0, Math.ceil((lastSentAt + slowModeDelay * 1000 - clock) / 1000))
      : 0;
  const isWaitingForSlowMode = slowModeWait > 0;
  useEffect(() => {
    if (!isWaitingForSlowMode) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isWaitingForSlowMode]);
  const ownerUsername =
    roster.find((m) => m.id === roomResponse?.data.ownerId)?.username ?? null;
  const rosterByName = (username: string) => {
    const lower = username.toLowerCase();
    return roster.find((m) => m.username.toLowerCase() === lower) ?? null;
  };

  const firstWord = words[0].toLowerCase();
  const isRecognizedCommand = CHAT_COMMANDS.some(
    (c) => `/${c.cmd}` === firstWord,
  );

  // A username counts as a member when the room roster, the loaded history or the
  // member search knows it.
  const isKnownMember = (username: string) => {
    const lower = username.toLowerCase();
    return (
      roster.some((m) => m.username.toLowerCase() === lower) ||
      (messageHistory?.pages.some((page) =>
        page.data.some((m) => m.sender.username.toLowerCase() === lower),
      ) ??
        false) ||
      memberResults.some((m) => m.username.toLowerCase() === lower)
    );
  };

  // What stops the message from being sent, and what is shown under the field. While
  // the person is still choosing a command or a username from the suggestions, the
  // problem isn't shown yet (it would flash on every key), but sending stays blocked.
  let submitError: string | null = null;
  let activeCommandHint: string | null = null;
  if (!editingMessage && content.startsWith("/")) {
    const check = checkCommand(content, {
      me: myRosterData ?? null,
      myUsername: currentUser?.username ?? null,
      ownerUsername,
      isMember: isKnownMember,
      roleOf: (username) => rosterByName(username)?.role ?? null,
      isTimedOut: (username) => {
        const member = rosterByName(username);
        if (!member) return null;
        return Boolean(member.isMutedUntil && new Date(member.isMutedUntil) > new Date());
      },
    });
    submitError = check.error;
    activeCommandHint = check.command?.usage ?? null;
    if (!submitError && check.command && pending.length > 0) {
      submitError = "Commands can't carry files. Send the files on their own.";
    }
  }
  const isStillChoosing =
    (searchMode === "COMMAND" && filteredCommands.length > 0) ||
    searchMode === "COMMAND_TARGET";
  const inlineError =
    isStillChoosing && attemptedContent !== content ? null : submitError;

  // The React Compiler memoizes this; no useMemo needed.
  const modeData = (() => {
    if (inlineError)
      return {
        icon: Lock,
        label: "Error",
        color: "text-destructive",
        border: "border-destructive/80",
        bg: "bg-destructive/5",
      };
    if (editingMessage)
      return {
        icon: Edit2,
        label: "Editing",
        color: "text-primary",
        border: "border-primary",
        bg: "bg-primary/10",
      };
    if (replyingToMessage)
      return {
        icon: Reply,
        label: "Replying",
        color: "text-accent-foreground",
        border: "border-accent",
        bg: "bg-accent/10",
      };
    if (content.startsWith("/") && (words.length === 1 || isRecognizedCommand))
      return {
        icon: Command,
        label: "Command",
        color: "text-primary",
        border: "border-primary/80",
        bg: "bg-primary/5",
      };
    if (searchMode === "MENTION" || content.includes("@"))
      return {
        icon: AtSign,
        label: "Mention",
        color: "text-accent-foreground",
        border: "border-accent",
        bg: "bg-accent/10",
      };
    return {
      icon: MessageSquare,
      label: "Chat",
      color: "text-muted-foreground",
      border: "border-border",
      bg: "bg-background",
    };
  })();

  const cancelContext = () => {
    if (editingMessage) {
      setEditingMessage(null);
      setValue("content", "");
    }
    if (replyingToMessage) {
      setReplyingToMessage(null);
    }
  };

  if (isMuted && myRosterData?.isMutedUntil) {
    const mutedUntil = new Date(myRosterData.isMutedUntil);
    return (
      <div className="w-full flex items-center justify-center p-4 border border-destructive/50 bg-destructive/10 text-destructive">
        <div className="flex flex-col">
          <span className="font-bold text-sm">Input locked</span>
          <span className="text-xs text-destructive/80">
            Timeout expires at {mutedUntil.toLocaleTimeString()}
          </span>
        </div>
      </div>
    );
  }

  const onSubmit = async (data: UIInputValues) => {
    if (submitError) {
      setAttemptedContent(content);
      return;
    }

    const text = data.content.trim();
    if (isUploading) {
      toast.error("Wait for the files to finish uploading.");
      return;
    }
    if (!text && (editingMessage || readyAttachments.length === 0)) return;

    try {
      if (editingMessage) {
        sendWebSocketMessage(WsClientAction.EDIT_MESSAGE, roomId, {
          messageId: editingMessage.id,
          newContent: text,
        });
        setEditingMessage(null);
      } else {
        const splitWords = text.split(" ");
        const potentialCommand = splitWords[0].toLowerCase();
        const isValidCommand = CHAT_COMMANDS.some(
          (c) => `/${c.cmd}` === potentialCommand,
        );

        if (isValidCommand) {
          const command = potentialCommand.slice(1);
          const args = splitWords.slice(1).join(" ");
          sendWebSocketMessage(WsClientAction.SLASH_COMMAND, roomId, {
            command,
            args,
          });
        } else {
          if (isWaitingForSlowMode) {
            toast.error(`Slow mode: you can send again in ${slowModeWait}s.`, { id: "slow-mode" });
            return;
          }
          sendWebSocketMessage(WsClientAction.SEND_MESSAGE, roomId, {
            content: text,
            replyToId: replyingToMessage?.id,
            ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {}),
          });
          // Files that failed stay out of the message; the tray is cleared either way.
          clearPending();
          if (isSlowModeLimited) {
            const sentAt = Date.now();
            setLastSentAt(sentAt);
            setClock(sentAt);
          }
        }

        if (replyingToMessage) setReplyingToMessage(null);
      }

      reset();
    } catch (error) {
      toast.error("Failed to process message.");
    }
  };

  // A recorded voice message, uploaded: sent on its own, as a reply if one is open.
  const sendVoiceMessage = (attachment: ChatAttachment) => {
    setIsRecording(false);
    sendWebSocketMessage(WsClientAction.SEND_MESSAGE, roomId, {
      content: "",
      replyToId: replyingToMessage?.id,
      attachments: [attachment],
    });
    if (replyingToMessage) setReplyingToMessage(null);
    if (isSlowModeLimited) {
      const sentAt = Date.now();
      setLastSentAt(sentAt);
      setClock(sentAt);
    }
  };

  const startRecording = () => {
    if (!canRecordVoice()) {
      toast.error("This browser can't record sound.");
      return;
    }
    if (isWaitingForSlowMode) {
      toast.error(`Slow mode: you can send again in ${slowModeWait}s.`, { id: "slow-mode" });
      return;
    }
    setIsRecording(true);
  };

  // An empty field offers the microphone in place of Send (as in WhatsApp).
  const showMicrophone = !editingMessage && content.trim() === "" && pending.length === 0;

  const canSend =
    !isSubmitting &&
    !isUploading &&
    (content.trim().length > 0 || (!editingMessage && readyAttachments.length > 0)) &&
    // Commands and edits aren't messages, so slow mode doesn't hold them.
    (!isWaitingForSlowMode || !!editingMessage || content.startsWith("/"));

  return (
    <div
      className="w-full flex flex-col gap-2 relative"
      onDragOver={(e) => {
        if (editingMessage || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setIsDragging(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center gap-2 border-2 border-dashed border-primary bg-background/90 text-sm font-medium text-primary">
          <Upload className="h-4 w-4" />
          Drop files to attach them
        </div>
      )}
      {!(searchMode && (searchMode === "COMMAND" || searchQuery.length > 0)) && (
        <TypingIndicator className="pointer-events-none absolute bottom-full left-0 z-30 mb-1" />
      )}

      {/* --- AUTOCOMPLETE POPOVER --- */}
      {searchMode && (searchMode === "COMMAND" || searchQuery.length > 0) && (
        <div className="absolute bottom-full left-0 w-full md:max-w-md bg-popover border border-border z-50 mb-2 overflow-hidden flex flex-col max-h-[300px]">
          <div className="flex flex-col overflow-y-auto scrollbar-thin scrollbar-thumb-muted">
            {/* 1. COMMAND AUTOCOMPLETE */}
            {searchMode === "COMMAND" &&
              (filteredCommands.length > 0 ? (
                filteredCommands.map((c) => (
                  <button
                    key={c.cmd}
                    type="button"
                    onClick={() => handleSelectCommand(c.cmd)}
                    className="flex flex-col gap-1 text-left px-4 py-3 hover:bg-muted focus:bg-muted outline-none transition-colors border-b border-border/50 last:border-0"
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sm text-primary">
                        {c.usage}
                      </span>
                      {isModCommand(c) && (
                        <span className="text-xs font-bold text-muted-foreground">
                          Moderators
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {c.description}
                    </span>
                  </button>
                ))
              ) : (
                <div className="p-3 text-xs text-muted-foreground text-center">
                  No matching commands found.
                </div>
              ))}

            {/* 2. USER AUTOCOMPLETE (Mentions & Targets) */}
            {(searchMode === "MENTION" || searchMode === "COMMAND_TARGET") && (
              <>
                {/* @everyone: the room's owner and moderators only (the server checks too). */}
                {searchMode === "MENTION" &&
                  isRoomModerator(myRosterData) &&
                  "everyone".startsWith(searchQuery.toLowerCase()) && (
                    <button
                      type="button"
                      onClick={() => handleSelectUser("everyone")}
                      className="flex items-center gap-3 px-3 py-2 hover:bg-muted focus:bg-muted outline-none transition-colors border-b border-border/50"
                    >
                      <span className="flex h-6 w-6 items-center justify-center bg-accent/30 text-accent-foreground">
                        <AtSign className="h-3.5 w-3.5" />
                      </span>
                      <span className="flex flex-col text-left">
                        <span className="font-bold text-sm">everyone</span>
                        <span className="text-xs text-muted-foreground">Notify every member of the room</span>
                      </span>
                    </button>
                  )}
                {searchQuery.length < 2 ? (
                  <div className="flex items-center justify-center p-4 text-muted-foreground gap-2">
                    <Search className="h-4 w-4" />
                    <span className="text-xs font-medium">
                      Type at least 2 characters to search directory...
                    </span>
                  </div>
                ) : isSearchingUsers ? (
                  <div className="flex items-center justify-center p-4 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    <span className="text-xs">Searching users...</span>
                  </div>
                ) : memberResults.length > 0 ? (
                  <>
                  {memberResults.map((user) => (
                    <button
                      key={user.id}
                      type="button"
                      onClick={() => handleSelectUser(user.username)}
                      className="flex items-center gap-3 px-3 py-2 hover:bg-muted focus:bg-muted outline-none transition-colors border-b border-border/50 last:border-0"
                    >
                      <Avatar className="h-6 w-6">
                        <AvatarImage src={user.profileImage || undefined} />
                        <AvatarFallback className="text-xs">
                          {user.username.slice(0, 2)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="font-bold text-sm">{user.username}</span>
                    </button>
                  ))}
                  <div
                    ref={memberSentinelRef}
                    className="flex min-h-9 items-center justify-center px-3 py-2"
                  >
                    {isFetchingMoreMembers ? (
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading more members...
                      </span>
                    ) : isMoreMembersError ? (
                      <button
                        type="button"
                        onClick={() => fetchMoreMembers()}
                        className="text-xs font-bold text-destructive/70 hover:underline"
                      >
                        Couldn&apos;t load more. Try again
                      </button>
                    ) : null}
                  </div>
                  </>
                ) : (
                  <div className="p-3 text-xs text-muted-foreground text-center">
                    No matching users found.
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* --- CONTEXT BANNER (Reply / Edit) --- */}
      {(replyingToMessage || editingMessage) && (
        <div className="flex items-center justify-between bg-muted/50 border border-border px-3 py-2 -mb-2 z-10 text-xs">
          <div className="flex flex-col max-w-[85%]">
            <span
              className={cn(
                "font-bold",
                editingMessage ? "text-primary" : "text-accent-foreground",
              )}
            >
              {editingMessage
                ? "Editing your message"
                : `Replying to @${replyingToMessage?.sender.username}`}
            </span>
            <span className="truncate text-muted-foreground mt-0.5">
              {editingMessage
                ? editingMessage.content
                : replyingToMessage?.attachments?.some(isVoiceAttachment)
                  ? "Voice message"
                  : replyingToMessage?.content || "Files"}
            </span>
          </div>
          <button
            type="button"
            onClick={cancelContext}
            className="p-1 hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Input Form */}
      <form
        onSubmit={(e) => handleSubmit(onSubmit)(e)}
        className="relative z-20 flex items-end gap-2 sm:gap-3"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {isRecording ? (
          <VoiceRecorder
            roomId={roomId}
            onRecorded={sendVoiceMessage}
            onClose={() => setIsRecording(false)}
          />
        ) : (
          <>
            <div
              className={cn(
                "flex flex-1 flex-col border transition-all focus-within:ring-1",
                modeData.border,
                modeData.bg,
                inlineError
                  ? "focus-within:ring-destructive/50"
                  : "focus-within:ring-primary/50",
                (replyingToMessage || editingMessage) && "border-t-0",
              )}
            >
              {pending.length > 0 && (
                <div className="flex gap-2 overflow-x-auto border-b border-border/60 p-2 scrollbar-thin scrollbar-thumb-muted">
                  {pending.map((item) => (
                    <div
                      key={item.key}
                      className={cn(
                        "relative flex h-14 w-40 shrink-0 sm:w-48 items-center gap-2 border bg-background p-1.5 pr-7",
                        item.status === "error" ? "border-destructive/60" : "border-border",
                      )}
                      title={item.error ?? item.file.name}
                    >
                      {item.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.previewUrl} alt="" className="h-10 w-10 shrink-0 object-cover" />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary/10 text-primary">
                          <FileText className="h-5 w-5" />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-xs font-medium">{item.file.name}</span>
                        {item.status === "uploading" ? (
                          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Loader2 className="h-3 w-3 animate-spin" /> Uploading...
                          </span>
                        ) : item.status === "error" ? (
                          <button
                            type="button"
                            onClick={() => void startUpload(item)}
                            className="flex items-center gap-1 text-left text-[11px] text-destructive hover:underline"
                          >
                            <AlertCircle className="h-3 w-3 shrink-0" /> Failed. Retry
                          </button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">{formatBytes(item.file.size)}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePending(item.key)}
                        aria-label={`Remove ${item.file.name}`}
                        className="absolute right-1 top-1 p-0.5 text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-end">
              <div className="flex shrink-0 items-center gap-0.5 py-1 pl-1 sm:py-1.5 sm:pl-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!!editingMessage}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach files"
                  title={`Attach files (up to ${ATTACHMENT_MAX_FILES} files, ${Math.round(ATTACHMENT_MAX_BYTES / (1024 * 1024))} MB each)`}
                  className="h-9 w-9 text-muted-foreground hover:text-foreground"
                >
                  <Paperclip className="h-5 w-5" />
                </Button>
                <ChatEmojiPicker onPick={insertAtCursor} />
              </div>
              <textarea
                id="chat-input-textarea"
                {...register("content")}
                placeholder={
                  editingMessage ? "Edit your message..." : "Write a message..."
                }
                aria-label="Message"
                className={cn(
                  "max-h-40 min-h-11 w-full resize-none border-none bg-transparent px-2 py-2.5 text-base sm:min-h-12 sm:py-3 sm:text-[15px] leading-relaxed scrollbar-thin scrollbar-thumb-muted focus:outline-none focus:ring-0",
                  inlineError ? "text-destructive" : "text-foreground",
                )}
                rows={1}
                onPaste={(e) => {
                  if (e.clipboardData.files.length > 0) {
                    e.preventDefault();
                    addFiles(e.clipboardData.files);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(onSubmit)();
                  } else if (e.key === "Escape") {
                    cancelContext();
                  }
                }}
              />
              </div>
            </div>


            {showMicrophone ? (
              <Button
                type="button"
                size="icon"
                onClick={startRecording}
                aria-label="Record voice message"
                className="h-11 w-11 shrink-0 bg-primary text-primary-foreground transition-all hover:bg-primary/90 sm:h-12 sm:w-12"
              >
                <Mic className="h-5 w-5" />
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={!canSend}
                size="icon"
                aria-label={editingMessage ? "Save" : "Send"}
                className={cn(
                  "h-11 w-11 shrink-0 transition-all sm:h-12 sm:w-12",
                  inlineError
                    ? "cursor-not-allowed bg-destructive/50 text-destructive-foreground hover:bg-destructive/50"
                    : "bg-primary text-primary-foreground hover:bg-primary/90",
                )}
              >
                <Send className="h-5 w-5" />
              </Button>
            )}
          </>
        )}
      </form>

      {/* One quiet line under the field: an error, the command's usage, or the tips. */}
      {/* On phones the tips are hidden (no room, and no keyboard shortcuts); errors and a
          command's usage still show. */}
      <div
        className={cn(
          "min-h-5 items-center gap-2 px-1 text-xs",
          inlineError || activeCommandHint || isSlowModeLimited ? "flex" : "hidden sm:flex",
        )}
      >
        {inlineError ? (
          <span className="truncate font-medium text-destructive">{inlineError}</span>
        ) : activeCommandHint ? (
          <span className="truncate font-mono text-muted-foreground">{activeCommandHint}</span>
        ) : isSlowModeLimited ? (
          <span className="truncate text-muted-foreground">
            {isWaitingForSlowMode
              ? `Slow mode: you can send again in ${slowModeWait}s`
              : `Slow mode: one message every ${formatSlowMode(slowModeDelay)}`}
          </span>
        ) : (
          <span className="truncate text-muted-foreground/70">
            <kbd className="font-mono">/</kbd> for commands, <kbd className="font-mono">@</kbd> to mention,
            drop or paste files, Shift + Enter for a new line,{" "}
            <button
              type="button"
              onClick={() => setCommandHelpOpen(true)}
              className="underline-offset-2 hover:text-foreground hover:underline"
            >
              See all commands
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
