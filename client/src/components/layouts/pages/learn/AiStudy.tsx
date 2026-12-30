// src/components/layouts/pages/learn/AiStudy.tsx
//
// /learn/ai: chats with the AI that aren't about one document. On the left, the chats
// (newest first) and "New chat"; on the right, the open chat (?chat=). A chat can read
// up to 5 documents of the library. On phones the list and the chat take turns.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import toast from "react-hot-toast";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  useAiChat,
  useAiChats,
  useAiSettings,
  useCreateAiChat,
  useUpdateAiChat,
} from "@/lib/features/learn/learnAiQueries";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import AiConversation from "./AiConversation";
import { AiChatMenu, AiModelPicker, AiNeedsKey } from "./AiChatControls";
import { LearnInlineError } from "./LearnInlineError";

const GENERAL_STARTERS = [
  "What can I do in Far Farm Land?",
  "Where do I create a post or guide?",
  "How do shelves, classes, and homework work?",
  "Help me study a topic step by step",
];

const WHOLE_APP_STARTERS = [
  "Summarize my shelves and classes",
  "What homework do I have coming up?",
  "Find recent community posts or guides I might like",
  "Are there any matching opportunities open right now?",
];

export default function AiStudy() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const chatId = searchParams.get("chat");
  const { data, isLoading } = useAiChats({ scope: "general" });
  const chats = data?.data.chats ?? [];
  const { data: chatData, isError } = useAiChat(chatId);
  const chat = chatData?.data.chat;
  const createChat = useCreateAiChat();
  const updateChat = useUpdateAiChat();
  const { data: settingsData } = useAiSettings();
  const noKey = settingsData?.data.settings.provider === null;
  const [pageError, setPageError] = useState<string | null>(null);

  const open = (id: string | null) => router.replace(id ? `/learn/ai?chat=${id}` : "/learn/ai", { scroll: false });

  const startChat = async (appContext = false) => {
    setPageError(null);
    try {
      const result = await createChat.mutateAsync(appContext ? { appContext: true } : {});
      open(result.data.chat.id);
    } catch (error) {
      setPageError(getErrorMessage(error, "We couldn't start a chat."));
    }
  };

  const toggleWholeApp = async (enabled: boolean) => {
    if (!chat) return;
    setPageError(null);
    try {
      await updateChat.mutateAsync({ chatId: chat.id, appContext: enabled });
      toast.success(enabled ? "Whole-app mode turned on." : "Whole-app mode turned off.");
    } catch (error) {
      setPageError(getErrorMessage(error, "We couldn't update whole-app mode."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <aside
        className={cn("w-full shrink-0 flex-col border-r bg-card/40 md:flex md:w-72", chatId ? "hidden" : "flex")}
        aria-label="Your AI chats"
      >
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-primary">Learn</p>
            <h1 className="text-lg font-bold">Ask AI</h1>
          </div>
          <Button size="sm" onClick={() => void startChat(false)} disabled={createChat.isPending} className="font-bold">
            {createChat.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            New chat
          </Button>
        </div>
        {noKey && <AiNeedsKey compact />}
        <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Chats">
          {isLoading && Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="mx-2 my-3 h-8" />)}
          {!isLoading && chats.length === 0 && (
            <p className="px-3 py-4 text-sm text-muted-foreground">No chats yet. Start one to ask anything.</p>
          )}
          {chats.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => open(item.id)}
              className={cn(
                "flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left transition-colors hover:bg-accent",
                item.id === chatId && "bg-accent",
              )}
              aria-current={item.id === chatId ? "true" : undefined}
            >
              <span className="flex w-full items-center gap-1.5 text-sm font-semibold">
                <span className="truncate">{item.title}</span>
                {item.appContext && (
                  <span
                    className="shrink-0 bg-primary/15 px-1.5 py-px text-[10px] font-semibold text-primary"
                    title="Whole-app mode enabled"
                  >
                    Whole-app
                  </span>
                )}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {formatDistanceToNow(new Date(item.updatedAt), { addSuffix: true })}
              </span>
            </button>
          ))}
        </nav>
      </aside>

      <section className={cn("min-w-0 flex-1 flex-col", chatId ? "flex" : "hidden md:flex")}>
        <LearnInlineError message={pageError} onDismiss={() => setPageError(null)} className="mx-3 mt-2" />
        {chatId && chat ? (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 md:hidden" onClick={() => open(null)} aria-label="Back to the chats">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-bold md:text-base" title={chat.title}>
                  {chat.title}
                </h2>
                <p className="truncate text-xs text-muted-foreground">
                  {chat.appContext
                    ? "Whole-app mode · knows your shelves, classes, homework & public community"
                    : chat.contextDocuments.length === 0
                      ? "Reads no documents"
                      : `Reads ${chat.contextDocuments.map((document) => document.title).join(", ")}`}
                </p>
              </div>
              <div
                className="flex shrink-0 items-center gap-1.5 border bg-muted/30 px-2 py-1"
                title="Give this AI live awareness of Far Farm Land features, your shelves, classes, homework, and public posts/opportunities"
              >
                <Label htmlFor="whole-app-mode-switch" className="cursor-pointer text-xs font-bold">
                  Whole-app
                </Label>
                <Switch
                  id="whole-app-mode-switch"
                  aria-label="Whole-app mode"
                  checked={chat.appContext}
                  disabled={updateChat.isPending}
                  onCheckedChange={(checked) => void toggleWholeApp(checked)}
                />
              </div>
              <AiModelPicker chat={chat} onError={setPageError} />
              <AiChatMenu chat={chat} onDeleted={() => open(null)} onError={setPageError} />
            </div>
            <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
              <AiConversation
                key={chat.id}
                chatId={chat.id}
                emptyHint={
                  chat.appContext
                    ? "Whole-app mode is on. Ask about Far Farm Land features, your shelves, classes, homework, or community posts and opportunities."
                    : "Ask about anything or how to use Far Farm Land. You can also attach up to 5 documents from your shelves using the counter above."
                }
                starterPrompts={chat.appContext ? WHOLE_APP_STARTERS : GENERAL_STARTERS}
                placeholder={chat.appContext ? "Ask anything about Far Farm Land..." : "Ask a question..."}
              />
            </div>
          </>
        ) : chatId && isError ? (
          <div className="flex flex-1 flex-col items-start justify-center gap-3 p-8 text-left">
            <h2 className="text-lg font-bold">We couldn&apos;t open this chat</h2>
            <p className="text-sm text-muted-foreground">It may have been deleted.</p>
            <Button variant="outline" onClick={() => open(null)} className="font-bold">
              Back to your chats
            </Button>
          </div>
        ) : chatId ? (
          <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading the chat">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : noKey ? (
          <AiNeedsKey />
        ) : (
          <div className="flex flex-1 flex-col items-start justify-center gap-3 p-8 text-left">
            <h2 className="text-xl font-bold">Ask the AI anything</h2>
            <p className="max-w-md text-sm text-muted-foreground">
              Ask general questions, turn on Whole-app mode to search across your shelves, classes, homework, and public
              community posts, or attach up to 5 specific documents. To study one document side-by-side, open it in your{" "}
              <Link href="/learn" className="font-semibold text-primary hover:underline">
                library
              </Link>
              .
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void startChat(false)} disabled={createChat.isPending} className="font-bold">
                {createChat.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Start a chat
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void startChat(true)}
                disabled={createChat.isPending}
                className="font-bold"
              >
                <Sparkles className="mr-2 h-4 w-4 text-primary" />
                Ask about Far Farm Land
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
