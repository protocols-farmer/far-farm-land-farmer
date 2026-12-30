// src/components/layouts/pages/learn/AiTutorPanel.tsx
//
// The AI tutor beside a document (the reader's right side; a sheet on phones). Each
// document has its own chats: the newest opens, others are picked from the list, and
// "New chat" starts a fresh one. Questions can carry the page being read, the selected
// text and a picture of the page.
"use client";

import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiChat, useAiChats, useAiSettings, useCreateAiChat } from "@/lib/features/learn/learnAiQueries";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import AiConversation, { type AiAskContext } from "./AiConversation";
import { AiChatMenu, AiModelPicker, AiNeedsKey } from "./AiChatControls";
import { LearnInlineError } from "./LearnInlineError";

export default function AiTutorPanel({
  documentId,
  documentTitle,
  context,
  onClose,
}: {
  documentId: string;
  documentTitle: string;
  context: AiAskContext;
  onClose: () => void;
}) {
  const { data, isLoading } = useAiChats({ documentId });
  const chats = data?.data.chats ?? [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [deletedId, setDeletedId] = useState<string | null>(null);
  const remainingChats = deletedId ? chats.filter((c) => c.id !== deletedId) : chats;
  const chatId = chosenId ?? remainingChats[0]?.id ?? null;
  const { data: chatData } = useAiChat(chatId);
  const chat = chatData?.data.chat;
  const createChat = useCreateAiChat();
  const { data: settingsData } = useAiSettings();
  const noKey = settingsData?.data.settings.provider === null;
  const [panelError, setPanelError] = useState<string | null>(null);

  const startChat = async () => {
    setPanelError(null);
    try {
      const result = await createChat.mutateAsync({ documentId });
      setChosenId(result.data.chat.id);
    } catch (error) {
      setPanelError(getErrorMessage(error, "We couldn't start a chat."));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="ai-tutor">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-sm font-bold">AI tutor</h2>
        </div>
        <div className="flex items-center gap-1">
          {chat && <AiModelPicker chat={chat} onError={setPanelError} />}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} aria-label="Close the AI tutor">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <LearnInlineError message={panelError} onDismiss={() => setPanelError(null)} className="mx-3 mt-2" />

      {noKey && chatId !== null && <AiNeedsKey compact />}
      {isLoading ? (
        <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading the chats">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : chatId === null && noKey ? (
        <AiNeedsKey />
      ) : chatId === null ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-3 p-6 text-left">
          <div className="space-y-1">
            <p className="text-sm font-bold">Ask about &ldquo;{documentTitle}&rdquo;</p>
            <p className="text-xs text-muted-foreground">
              The AI reads the page you&apos;re on, the text you select, or a picture of the page, and tells you where its
              answer comes from.
            </p>
          </div>
          <Button size="sm" onClick={() => void startChat()} disabled={createChat.isPending} className="font-bold">
            {createChat.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Start a chat
          </Button>
        </div>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
            <Select value={chatId} onValueChange={setChosenId}>
              <SelectTrigger className="h-8 min-w-0 flex-1 text-xs font-semibold" aria-label="Chat">
                <SelectValue placeholder={chat?.title ?? "Chat"} />
              </SelectTrigger>
              <SelectContent>
                {chats.map((item) => (
                  <SelectItem key={item.id} value={item.id} className="text-xs">
                    {item.title}
                  </SelectItem>
                ))}
                {chat && !chats.some((item) => item.id === chat.id) && (
                  <SelectItem value={chat.id} className="text-xs">
                    {chat.title}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={() => void startChat()}
              disabled={createChat.isPending}
              aria-label="New chat"
              title="New chat"
            >
              <Plus className="h-4 w-4" />
            </Button>
            {chat && (
              <AiChatMenu
                chat={chat}
                onDeleted={() => {
                  setDeletedId(chat.id);
                  setChosenId(null);
                }}
                onError={setPanelError}
              />
            )}
          </div>
          <AiConversation
            key={chatId}
            chatId={chatId}
            context={context}
            emptyHint="Ask anything about this document. Select text in it to ask about a passage."
            placeholder="Ask about this document..."
          />
        </>
      )}
    </div>
  );
}
